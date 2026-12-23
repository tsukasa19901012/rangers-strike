/**
 * 「ユニット」を選ぶ効果でビークルを選べない — どのタイミングの効果でも（ビークルはユニットではない。R-TGT-01）。
 * 2026-12-14、RS-336 レジェンドマジピンク（NC）・RS-018 隠流忍術（カウンター）と、タイミングごとの sweep が見ていない場所で
 * 続けて見つかったので、タイミングを決め打ちしない確認として、ビークルの入ったデッキ（arena-decks）どうしで
 * ランダムな合法手の対戦を進め、効果の選択・カードを使うときの対象にビークルが入らないかを見る（スタートフェイズ・
 * ターン終了時・JC・敵軍ターン中の誘発など、vehicleNotUnitAllCards / vehicleNotUnitCounters が組まない盤面も通る）。
 * 本文に「ビークル」「カード」とある効果（ビークルを選ぶ・場のカードを選ぶ）は除く。
 */
import { expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { applyAction, createGame, getLegalActions } from "../index";
import { getDefinition } from "../core/catalog";
import { arenaDeck, arenaDeckIds } from "../../scripts/arenaDecks";

const GAMES = Number(process.env.VEHICLE_MONKEY_GAMES ?? 60);
const MAX_STEPS = 3000;

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** ビークルのカードを 4 枚以上入れたデッキ。 */
const vehicleDecks = arenaDeckIds()
  .map((id) => ({ id, cards: arenaDeck(id)! }))
  .filter((d) => d.cards && d.cards.filter((c) => c.type === "vehicle").length >= 4);

const mayPickVehicle = (text: string) => /ビークル/.test(text.normalize("NFKC"));
/** 対象を指す手（アタック・ライド・バトルエリアに出す等は対象の選択ではない）。 */
const TARGETING = /^(resolve_|play_counter|play_operation|initiate_command_payment|activate_)/;

/** 場にあるビークルのカードの instanceId。 */
function fieldVehicles(s: GameState): Map<string, string> {
  const out = new Map<string, string>();
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = s.players[pid];
    for (const c of [...p.battle, ...p.rush]) if (getDefinition(s.definitions, c.cardId)?.type === "vehicle") out.set(c.instanceId, c.cardId);
  }
  return out;
}

/** 手の発生源のカード（効果の選択ならその効果のカード、使うカードなら手札のそのカード）。 */
function sourceOf(s: GameState, a: GameAction): CardDefinition | undefined {
  if (a.type.startsWith("resolve_") && s.pendingEffectChoice) return getDefinition(s.definitions, s.pendingEffectChoice.sourceCardId ?? "");
  const id = (a as { instanceId?: string; sourceInstanceId?: string; unitInstanceId?: string }).sourceInstanceId ?? (a as { instanceId?: string }).instanceId ?? (a as { unitInstanceId?: string }).unitInstanceId;
  if (!id) return undefined;
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = s.players[pid];
    const c = [...p.hand, ...p.battle, ...p.rush, ...p.command, ...p.operation].find((x) => x.instanceId === id);
    if (c) return getDefinition(s.definitions, c.cardId);
  }
  return undefined;
}

function check(s: GameState, actions: GameAction[], hits: Set<string>, seed: number, step: number) {
  const vehicles = fieldVehicles(s);
  if (vehicles.size === 0) return;
  for (const a of actions) {
    if (!TARGETING.test(a.type)) continue;
    // バトルエリアに出すためのコマンドの支払い（「コマンドをホールドしなければバトルエリアに出られない」）の vehicleInstanceId は、いっしょに乗るビークル。
    // 「バトルエリアに出す・ライド」なので対象の選択ではない（2026-12-23、デッキの取り込みで seed 25 の対戦が変わって見つかった）。
    if (a.type === "initiate_command_payment" && a.kind === "battle_entry") continue;
    const src = sourceOf(s, a);
    if (!src || mayPickVehicle(src.text ?? "")) continue;
    // 手の中で、そのカード自身・支払いに使うカード以外に、場のビークルを指しているもの
    for (const [k, v] of Object.entries(a)) {
      if (/^(commandInstanceIds|powerInstanceIds|paymentInstanceIds|sourceInstanceId|unitInstanceId)$/.test(k)) continue;
      for (const id of Array.isArray(v) ? v : [v]) {
        if (typeof id !== "string" || !vehicles.has(id)) continue;
        const effect = s.pendingEffectChoice?.effectId ?? "";
        hits.add(`${src.id} ${src.name} (${a.type}${effect ? `, ${effect}` : ""}) → ${vehicles.get(id)} [seed ${seed} step ${step}]`);
      }
    }
  }
}

it("ランダムな対戦のどのタイミングでも、「ユニット」を選ぶ効果・使うときの対象にビークルが入らない", async () => {
  expect(vehicleDecks.length).toBeGreaterThan(10);
  const hits = new Set<string>();
  const byCard = new Map<string, string>();
  const first = Number(process.env.VEHICLE_MONKEY_FIRST ?? 1);
  for (let seed = first; seed < first + GAMES; seed++) {
    await new Promise((resolve) => setImmediate(resolve));
    const rng = mulberry32(seed);
    const a = vehicleDecks[(seed * 7) % vehicleDecks.length]!;
    const b = vehicleDecks[(seed * 13 + 3) % vehicleDecks.length]!;
    let state = createGame({ player1Deck: a.cards, player2Deck: b.cards, firstPlayer: seed % 2 ? "player1" : "player2", rng });
    for (let step = 0; step < MAX_STEPS && !state.winner; step++) {
      const actions = getLegalActions(state);
      if (actions.length === 0) break;
      const local = new Set<string>();
      check(state, actions, local, seed, step);
      for (const h of local) {
        const key = h.replace(/ \[seed.*$/, "");
        if (!byCard.has(key)) byCard.set(key, h);
      }
      // ターンを終える手ばかり選ばないよう、終える手は他に手がないときだけ選ぶ（場が育つように）
      const moves = actions.filter((x) => !/^end_(phase|turn)$/.test(x.type));
      const pool = moves.length > 0 && rng() < 0.85 ? moves : actions;
      const r = applyAction(state, pool[Math.floor(rng() * pool.length)]!);
      if (!r.ok) break;
      state = r.state;
    }
  }
  for (const v of byCard.values()) hits.add(v);
  expect([...hits].sort()).toEqual([]);
}, 900_000);
