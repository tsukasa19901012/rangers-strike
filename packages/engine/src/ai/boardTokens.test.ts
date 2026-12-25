/**
 * 価値ネットワークの「盤面を再現できる」入力（ai/boardTokens.ts）。
 * CPU 同士の対戦の途中の盤面で、
 *  - トークンから、そのプレイヤーに見える盤面（view/viewFor.ts）を組み立て直せること
 *  - 見えないカード（相手の手札・山札、お互いのウラ向きのカード、山札の順番）を入れ替えても、トークンが1つも変わらないこと
 *  - トークンに出てくるカードは、そのプレイヤーが自分のデッキか、これまでに見たカードだけであること
 *  - CPU の探索の中（withSearchCache）でも、流れの記録が同じになること
 * を確かめる。
 */
import { describe, expect, it } from "vitest";
import { allCardsCatalog } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { withSearchCache } from "../core/searchCache";
import { HISTORY_ZONES, startBoardHistory } from "../history/boardHistory";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import { createIdAliasTable, viewFor, visibleCardIds } from "../view/viewFor";
import { arenaDeck } from "../../scripts/arenaDecks";
import { EVENT_SCHEMA, FIELD_SCHEMA, FIELD_ZONES, GLOBAL_NAMES, PLAIN_ZONES, encodeBoardTokens, type BoardTokens } from "./boardTokens";
import { pickCpuAction } from "./index";
import { encodeState } from "./valueFeatures";

const vocab = [...new Set(allCardsCatalog.cards.map((c) => c.id))].sort();
const index = new Map(vocab.map((id, i) => [id, i + 1]));
const indexOf = (id: string) => index.get(id) ?? 0;
const cardOf = (i: number) => (i === 0 ? "" : vocab[i - 1]!);
const PLAYERS = ["player1", "player2"] as const;
const FIELD_ORDER = ["battle", "rush", "command", "operation"] as const;

type Row = Record<string, number>;
function rows(data: Int16Array, schema: typeof FIELD_SCHEMA): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < data.length; i += schema.length) out.push(Object.fromEntries(schema.map((c, k) => [c.name, data[i + k]!])));
  return out;
}

function decode(t: BoardTokens) {
  const plain: Record<string, string[]> = Object.fromEntries(PLAIN_ZONES.map((z) => [z, []]));
  for (let i = 0; i < t.plain.length; i += 2) plain[PLAIN_ZONES[t.plain[i]!]!]!.push(cardOf(t.plain[i + 1]!));
  return {
    plain,
    field: rows(t.field, FIELD_SCHEMA).map((r) => ({ ...r, zoneName: FIELD_ZONES[r.zone!]! }) as Row & { zoneName: string }),
    events: rows(t.events, EVENT_SCHEMA),
    global: (name: string) => t.globals[GLOBAL_NAMES.indexOf(name)]! / 100,
  };
}

const hidden = (c: CardInstance) => c.cardId === "?";
const sorted = (ids: string[]) => [...ids].sort();

/** トークンから組み立て直した盤面が、viewFor の盤面と同じか。 */
function checkRebuild(state: GameState, viewer: PlayerId, t: BoardTokens) {
  let n = 0;
  const view = viewFor(state, viewer, { aliases: createIdAliasTable(), newAliasBody: () => String(n++) }).state;
  const d = decode(t);
  for (const side of ["self", "enemy"] as const) {
    const id = side === "self" ? viewer : viewer === "player1" ? "player2" : "player1";
    const p = view.players[id];
    for (const zone of ["battle", "rush", "command", "operation", "discard", "power", "exile", "commander"] as const) {
      expect(d.plain[`${side}_${zone}`], `${viewer} ${side}_${zone}`).toEqual(sorted((p[zone] ?? []).filter((c) => !hidden(c)).map((c) => c.cardId)));
    }
    if (side === "self") expect(d.plain.self_hand).toEqual(sorted(p.hand.map((c) => c.cardId)));
    expect(d.global(`${side}_deck`)).toBeCloseTo(p.deck.length / 10);
    expect(d.global(`${side}_hand`)).toBeCloseTo(p.hand.length / 5);
    expect(d.global(`${side}_power_down`)).toBeCloseTo(p.power.filter((c) => c.faceDown).length / 5);
    expect(d.global(`${side}_damage`)).toBeCloseTo(p.damage / 7, 1);
    // 場・コマンド・常駐は、並び順と、カードごとの状態も戻る。
    for (const zone of FIELD_ORDER) {
      const got = d.field.filter((r) => r.zoneName === `${side}_${zone}`).sort((a, b) => a.pos_n! - b.pos_n!);
      expect(got.map((r) => [cardOf(r.card!), r.flags_a! & 1, (r.flags_b! >> 3) & 1])).toEqual(
        p[zone].map((c) => [hidden(c) ? "" : c.cardId, c.commandHeld ? 1 : 0, c.faceDown ? 1 : 0]),
      );
      // 乗っているビークル。
      const byId = new Map(p.battle.concat(p.rush).map((c) => [c.instanceId, c.cardId]));
      if (zone === "battle") expect(got.map((r) => cardOf(r.card2!))).toEqual(p.battle.map((c) => byId.get(c.mountedOnInstanceId ?? c.ridePausedOnInstanceId ?? "") ?? ""));
    }
  }
}

/** 見えないカードを、番号の違う別のカードに入れ替える（枚数と、本人に見える分は変えない）。own = 自分の見えないカードも入れ替える。 */
function swapHidden(state: GameState, viewer: PlayerId, rand: () => number, own: boolean): GameState {
  const ids = Object.keys(state.definitions);
  const other = (c: CardInstance): CardInstance => ({ ...c, cardId: ids[Math.floor(rand() * ids.length)]! });
  const enemy = viewer === "player1" ? "player2" : "player1";
  const e = state.players[enemy];
  const down = (cards: CardInstance[]) => cards.map((c) => (c.faceDown ? other(c) : c));
  const me = state.players[viewer];
  // 自分の分は中身の組が分かっているので、山札とウラ向きのパワーの間で入れ替える。
  if (!own) return { ...state, players: { ...state.players, [enemy]: { ...e, hand: e.hand.map(other), deck: e.deck.map(other), power: down(e.power) } } };
  const pool = [...me.deck, ...me.power.filter((c) => c.faceDown)].map((c) => c.cardId);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  let k = 0;
  const redeal = (c: CardInstance) => ({ ...c, cardId: pool[k++]! });
  return {
    ...state,
    players: {
      ...state.players,
      [enemy]: { ...e, hand: e.hand.map(other), deck: e.deck.map(other), power: down(e.power) },
      [viewer]: { ...me, deck: me.deck.map(redeal), power: me.power.map((c) => (c.faceDown ? redeal(c) : c)) },
    },
  };
}

function mulberry(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lv2 同士で最後まで回し、1手ごとに見る。 */
function playThrough(d1: string, d2: string, seed: number, look: (s: GameState, step: number) => void) {
  let s = startBoardHistory(createStarterGame({ player1Starter: d1 as never, player2Starter: d2 as never, player1Deck: arenaDeck(d1), player2Deck: arenaDeck(d2), seed }));
  look(s, 0);
  for (let i = 1; i < 1500 && !s.winner; i++) {
    const legal = getLegalActions(s);
    if (legal.length === 0) break;
    const action = pickCpuAction(s, legal[0]!.playerId, 2) ?? legal[0]!;
    const r = applyAction(s, action);
    if (!r.ok) break;
    if (i % 5 === 0) {
      const searched = withSearchCache(() => applyAction(s, action));
      expect(searched.ok && searched.state.boardHistory).toEqual(r.state.boardHistory);
    }
    s = r.state;
    look(s, i);
  }
  return s;
}

const GAMES: [string, string, number][] = [
  ["abarenoh", "dekaranger", 11],
  ["record-dmvw9pcnr3p", "custom-decade-houou-dekapink", 12],
];

describe("盤面を再現できる入力（boardTokens）", () => {
  for (const [d1, d2, seed] of GAMES) {
    it(`${d1} 対 ${d2}: 見える盤面を組み立て直せて、見えない情報は入っていない`, () => {
      const rand = mulberry(seed);
      const ever: Record<PlayerId, Set<string>> = { player1: new Set(), player2: new Set() };
      let events = 0;
      const end = playThrough(d1, d2, seed, (s, step) => {
        for (const viewer of PLAYERS) {
          if (step === 0) for (const c of [...s.players[viewer].deck, ...s.players[viewer].hand]) ever[viewer].add(c.cardId);
          for (const id of visibleCardIds(s, viewer)) ever[viewer].add(id);
          // 使って、同じ操作の中で見えない場所に移ったカード（使ったことは公開）。
          for (const pid of PLAYERS) for (const id of Object.keys(s.boardHistory!.used[pid])) ever[viewer].add(id);
          // 続いている効果の名札（modifiers の sourceCardId）は、そのカードが場に無くても書かれる公開の情報（view/viewChecks.ts と同じ扱い）。
          for (const pid of PLAYERS) for (const m of s.players[pid].modifiers ?? []) if (m.sourceCardId) ever[viewer].add(m.sourceCardId);
          const t = encodeBoardTokens(s, viewer, indexOf);
          const d = decode(t);
          const cards = [...Object.values(d.plain).flat(), ...d.field.flatMap((r) => [cardOf(r.card!), cardOf(r.card2!)]), ...d.events.flatMap((r) => [cardOf(r.card!), cardOf(r.card2!)])];
          for (const c of new Set(cards)) if (c) expect(ever[viewer].has(c), `${viewer} step ${step}: ${c}`).toBe(true);
          events += d.events.length;
          if (step % 3 !== 0) continue;
          checkRebuild(s, viewer, t);
          expect(encodeBoardTokens(swapHidden(s, viewer, rand, true), viewer, indexOf)).toEqual(t);
          // 前からある数値の特徴（valueFeatures）は、相手の見えないカードでは変わらない。
          // 自分の山札の中身の列は、自分のウラ向きのパワーを除いた分を数えているので、自分の分を入れ替えると変わる。
          expect(encodeState(swapHidden(s, viewer, rand, false), viewer)).toEqual(encodeState(s, viewer));
        }
      });
      expect(end.winner).toBeDefined();
      expect(events).toBeGreaterThan(100);
    }, 60_000);
  }

  it("流れを残しても、CPU の選ぶ手・ログは変わらない（Lv6、探索あり）", () => {
    let a = createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 21 });
    let b = startBoardHistory(a);
    for (let i = 0; i < 60 && !a.winner; i++) {
      const who = getLegalActions(a)[0]!.playerId;
      const action = pickCpuAction(a, who, 6)!;
      expect(pickCpuAction(b, who, 6)).toEqual(action);
      const [ra, rb] = [applyAction(a, action), applyAction(b, action)];
      if (!ra.ok || !rb.ok) throw new Error(`step ${i} failed`);
      const { boardHistory, ...rest } = rb.state;
      expect(boardHistory!.step).toBe(i + 1);
      expect(rest).toEqual(ra.state);
      [a, b] = [ra.state, rb.state];
    }
  }, 60_000);

  it("対人戦で渡す盤面（viewFor）には、流れの記録を入れない", () => {
    let n = 0;
    const s = startBoardHistory(createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 }));
    expect("boardHistory" in viewFor(s, "player1", { aliases: createIdAliasTable(), newAliasBody: () => String(n++) }).state).toBe(false);
  });

  it("流れを残していない盤面でも読める（has_history が 0）", () => {
    const s = createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 });
    const d = decode(encodeBoardTokens(s, "player1", indexOf));
    expect(d.global("has_history")).toBe(0);
    expect(d.events).toEqual([]);
    expect(d.plain.self_hand).toHaveLength(s.players.player1.hand.length);
    expect(d.plain.enemy_hand_known).toEqual([]);
  });

  it("出来事の場所の表は 1 列に入る", () => {
    expect(EVENT_SCHEMA.find((c) => c.name === "from")).toMatchObject({ n: HISTORY_ZONES.length });
  });
});
