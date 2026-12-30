/**
 * 効果で常駐を置いたとき（rules/residentByEffect.ts）も、手札から使ったときと同じ置き方・同じ「これを配置するとき」になる。
 *
 * - XG5-051 カブトHF【天の道】: 自軍パワーゾーンのオモテ向きの、OT を持つ常駐を置く。クロックアップを置いても、カードを重ねる効果が
 *   起きなかった（ユーザー 2026-12-30「７件の食い違いに関しては直して。」の6）。
 * - RS-411 冥府神ダゴン【今は俺が戒律だ】: 自軍山札の DA の常駐を置く。「ルールに則って配置するようにして。ルール上配置できなければ
 *   捨て札にしてから、配置を行う。」（同じく7）。
 *
 * 対象の常駐はカタログの全カードから取るので、カードが増えればそのまま対象に入る。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { pickCpuAction } from "../ai";
import { isPermanentOperation } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { createMatch, deadlineOf, joinMatch, matchTick, matchView, type MatchDeps } from "../match/match";
import type { CardInstance, GameState } from "../types/game";
import { checkView } from "../view/viewChecks";
import { redactNewLogLines, visibleInstanceIds } from "../view/viewFor";
import { act, canSkip, choiceIds, inst, legal, pick, playOp, powerCards, releasedCat, resolveAll, skip, zoneIds, zoneOf } from "../cardSpec/RK1-001-021.helpers";
import { rushBoard } from "../cardSpec/RM1-001-021.helpers";
import { allCards } from "./allTriggers";

const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const isTag = (id: string) => text(allCards.find((d) => d.id === id)!).includes("※タッグ");
const residents = allCards.filter((d) => isPermanentOperation(d));
const N = "RS-434"; // ライフバード（常駐）
const T1 = "RS-521"; // スーパー戦隊魂（タッグ）
const T2 = "RS-525"; // 頼もしい相棒（タッグ）
const NEW = "new";
const commands = () => (["WB", "MA", "OT", "ET", "DA"] as const).flatMap((cat) => releasedCat(cat, 1));
/** 「これを配置するとき」に選ぶカード（「DEN-O」のユニット・モーフを持つユニット）を足した山札。 */
const searched = [
  ...allCards.filter((d) => d.type === "unit" && d.features?.includes("DEN-O")).slice(0, 2),
  ...allCards.filter((d) => d.type === "unit" && /※モーフ/.test(text(d))).slice(0, 2),
];
const deckCards = () => [...Array.from({ length: 16 }, (_, i) => inst("TST-UNIT-0", `d${i}`)), ...searched.map((d, i) => inst(d.id, `s${i}`))];
type Side = Partial<GameState["players"]["player1"]>;
const boardOf = (p1: Side) => rushBoard({ command: commands(), power: powerCards(9), deck: deckCards(), ...p1 }, { deck: deckCards() }, [...residents, ...searched, ...allCards.filter((d) => ["XG5-051", "RS-411"].includes(d.id))]);

type Placer = { name: string; candidates: CardDefinition[]; rush(cardId: string, operation: CardInstance[], extra?: Side): GameState; from: "power" | "deck" };
const rushFromHand = (s0: GameState, instanceId: string, holds: string[]): GameState => {
  const start = legal(s0).find((a) => a.type === "initiate_command_payment" && a.sourceInstanceId === instanceId);
  let s = start ? act(s0, start) : s0;
  for (let i = 0; i < 4 && !zoneIds(s, "player1", "rush").includes(instanceId); i++) {
    const a = legal(s).find((x) => JSON.stringify(x).includes(instanceId) && /rush|payment/.test(x.type) && (holds.length === 0 || holds.some((h) => JSON.stringify(x).includes(h)))) ?? legal(s).find((x) => /payment/.test(x.type));
    if (!a) break;
    s = act(s, a);
  }
  expect(zoneIds(s, "player1", "rush"), JSON.stringify(legal(s).slice(0, 6))).toContain(instanceId);
  return s;
};
const TEN: Placer = {
  name: "XG5-051【天の道】",
  from: "power",
  candidates: residents.filter((d) => [d.category].flat().includes("OT")),
  rush: (id, operation, extra = {}) => rushFromHand(boardOf({ hand: [inst("XG5-051", "kb")], operation, power: [{ ...inst(id, NEW), faceDown: false }, ...powerCards(8)], ...extra }), "XG5-051:kb", []),
};
const DAGON: Placer = {
  name: "RS-411【今は俺が戒律だ】",
  from: "deck",
  candidates: residents.filter((d) => [d.category].flat().includes("DA")),
  rush: (id, operation, extra = {}) => rushFromHand(boardOf({ hand: [inst("RS-411", "dg")], operation, deck: [...deckCards().slice(0, 5), inst(id, NEW), ...deckCards().slice(5)], ...extra }), "RS-411:dg", ["cDA0"]),
};
const ops = (s: GameState) => zoneIds(s, "player1", "operation");

/** いまの常駐 → 新しい常駐を置いたとき、残る常駐（2枚から選ぶなら "pick"）。 */
const cases = (incoming: string): Array<[string, CardInstance[], string[] | "pick"]> => {
  const tag = isTag(incoming);
  return [
    ["常駐なし", [], []],
    ["常駐1枚", [inst(N, "n")], tag ? [`${N}:n`] : []],
    ["タッグ1枚", [inst(T1, "t")], [`${T1}:t`]],
    ["常駐とタッグ", [inst(N, "n"), inst(T1, "t")], tag ? "pick" : [`${T1}:t`]],
    ["タッグと常駐", [inst(T1, "t"), inst(N, "n")], tag ? "pick" : [`${T1}:t`]],
    ["タッグ2枚", [inst(T1, "t"), inst(T2, "u")], "pick"],
  ];
};

for (const placer of [TEN, DAGON]) {
  describe(`${placer.name}: 常駐のルールどおりに置く`, () => {
    it("対象のカードを読めている", () => expect(placer.candidates.length).toBeGreaterThanOrEqual(8));

    for (const d of placer.candidates) {
      const id = `${d.id}:${NEW}`;
      it(`${d.id} ${d.name}: 一緒に置ける常駐は残し、置けない常駐だけ捨札にする。どちらを残してもよければ選ぶ`, () => {
        for (const [name, zone, want] of cases(d.id)) {
          const s = placer.rush(d.id, zone);
          expect(choiceIds(s), name).toContain(id);
          expect(canSkip(s), name).toBe(true);
          const picked = pick(s, id);
          if (want !== "pick") {
            expect(ops(picked), name).toEqual([...want, id]);
            for (const c of zone) expect(zoneOf(picked, "player1", c.instanceId), name).toBe(want.includes(c.instanceId) ? "operation" : "discard");
            continue;
          }
          const both = zone.map((c) => c.instanceId);
          expect([...choiceIds(picked)].sort(), name).toEqual([...both].sort());
          expect(canSkip(picked), name).toBe(false);
          // 選ぶまでは何も動かない。
          expect(ops(picked), name).toEqual(both);
          expect(zoneOf(picked, "player1", id), name).toBe(placer.from);
          for (const drop of both) {
            const t = pick(picked, drop);
            expect(ops(t), name).toEqual([both.find((x) => x !== drop)!, id]);
            expect(zoneOf(t, "player1", drop), name).toBe("discard");
          }
        }
      });

      it(`${d.id} ${d.name}: 手札から使ったときと同じ「これを配置するとき」が起きる`, () => {
        const byEffect = pick(placer.rush(d.id, []), id);
        const base = placer.rush(d.id, []);
        const fromHand = playOp({ ...boardOf({ hand: [inst(d.id, NEW)], power: base.players.player1.power.filter((c) => c.instanceId !== id), deck: base.players.player1.deck.filter((c) => c.instanceId !== id) }) }, "player1", id);
        expect(fromHand.ok, fromHand.error).toBe(true);
        const stacked = (s: GameState) => s.players.player1.operation.find((c) => c.instanceId === id)!.stackedCards?.length ?? 0;
        const seen = (s: GameState) => ({ window: s.pendingEffectChoice?.effectId, source: s.pendingEffectChoice?.sourceCardId, ids: [...(s.pendingEffectChoice?.validInstanceIds ?? [])].sort(), stacked: stacked(s) });
        expect(seen(byEffect)).toEqual(seen(fromHand.state));
        if (text(d).includes("これを配置するとき")) expect(stacked(byEffect) > 0 || !!byEffect.pendingEffectChoice).toBe(true);
        const end = resolveAll(byEffect);
        expect(end.pendingEffectChoice).toBeUndefined();
        expect(end.activePlayer).toBe("player1");
        expect(end.phase).toBe("rush");
      });
    }
  });
}

describe("「これを配置するとき」（効果で置いたとき）", () => {
  it("この文を持つ常駐は、どれかの効果で置いて確かめている", () => {
    const ids = residents.filter((d) => text(d).includes("これを配置するとき")).map((d) => d.id).sort();
    expect(ids).toEqual(["RK-021", "RK-022", "RK-078", "XG2-070"]);
    const covered = [...TEN.candidates, ...DAGON.candidates].map((d) => d.id);
    for (const id of ids) expect(covered).toContain(id);
  });

  for (const id of ["RK-021", "RK-078"]) {
    it(`${id} クロックアップ: 【天の道】で置くと、残ったパワーゾーンの枚数だけ、自軍山札の上からウラ向きに重ねる`, () => {
      const s = TEN.rush(id, [inst(T1, "t"), inst(T2, "u")]);
      const deck = s.players.player1.deck;
      const mid = pick(s, `${id}:${NEW}`);
      expect(mid.players.player1.deck).toHaveLength(deck.length);
      const t = pick(mid, `${T1}:t`);
      const power = t.players.player1.power.length;
      const op = t.players.player1.operation.find((c) => c.instanceId === `${id}:${NEW}`)!;
      expect(power).toBe(8);
      expect(op.stackedCards!.map((c) => c.instanceId)).toEqual(deck.slice(0, power).map((c) => c.instanceId));
      expect(op.stackedCards!.every((c) => c.faceDown)).toBe(true);
      expect(t.players.player1.deck).toHaveLength(deck.length - power);
    });
  }

  it("RK-022 ライダーパス・XG2-070 ライドブッカー: 【天の道】で置くと、山札から選んだユニットを重ねられる", () => {
    for (const id of ["RK-022", "XG2-070"]) {
      const placed = pick(TEN.rush(id, [inst(N, "n")]), `${id}:${NEW}`);
      expect(placed.pendingEffectChoice?.sourceCardId).toBe(id);
      const first = choiceIds(placed)[0]!;
      const t = resolveAll(pick(placed, first));
      expect(t.players.player1.operation[0]!.stackedCards!.map((c) => c.instanceId)).toContain(first);
      expect(resolveAll(skip(placed)).players.player1.operation[0]!.stackedCards ?? []).toEqual([]);
    }
  });
});

describe("RS-411 冥府神ダゴン【今は俺が戒律だ】", () => {
  const DA = "RS-187"; // ゴーマ宮（常駐）
  const da = `${DA}:${NEW}`;

  it("「常駐（…）」と書く RS-071 ヒドラー兵の卵も選べる", () => {
    expect(DAGON.candidates.map((d) => d.id)).toContain("RS-071");
    expect(choiceIds(DAGON.rush("RS-071", []))).toEqual([`RS-071:${NEW}`]);
  });

  it("捨札にした常駐の「常駐置き場を離れるとき」が1回だけ発動する（RK-016 は重ねたカードを手札に、RS-435 アレは自軍ユニットを撃破）", () => {
    const mirror = { ...inst("RK-016", "m"), stackedCards: [inst("TST-UNIT-0", "x")] };
    const a = resolveAll(pick(DAGON.rush(DA, [mirror]), da));
    expect(zoneIds(a, "player1", "hand")).toEqual(["TST-UNIT-0:x"]);
    expect(ops(a)).toEqual([da]);

    const are = { ...inst("RS-435", "a"), stackedCards: [{ ...inst("TST-UNIT-0", "y"), faceDown: true }] };
    const b = pick(DAGON.rush(DA, [are]), da);
    expect(b.pendingEffectChoice?.sourceCardId).toBe("RS-435");
    const c = resolveAll(pick(b, "RS-411:dg"));
    expect(zoneOf(c, "player1", "RS-411:dg")).toBe("discard");
    expect(zoneOf(c, "player1", "TST-UNIT-0:y")).toBe("discard");
    expect(c.pendingEffectChoice).toBeUndefined();
    // タッグなので残した常駐では発動しない。
    const kept = pick(DAGON.rush("RK-248", [are]), `RK-248:${NEW}`);
    expect(kept.pendingEffectChoice).toBeUndefined();
    expect(kept.players.player1.operation[0]!.stackedCards).toHaveLength(1);
  });

  it("置いたあと山札をシャッフルし、ほかの山札のカードはすべて残る", () => {
    const s = DAGON.rush(DA, [inst(T1, "t"), inst(T2, "u")]);
    const rest = s.players.player1.deck.map((c) => c.instanceId).filter((x) => x !== da).sort();
    const t = pick(pick(s, da), `${T1}:t`);
    expect(t.players.player1.deck.map((c) => c.instanceId).sort()).toEqual(rest);
  });
});

describe("捨札にする常駐を選ぶ間（効果で置くとき）も、止まらない・情報がもれない", () => {
  for (const placer of [TEN, DAGON]) {
    it(placer.name, () => {
      for (const d of placer.candidates) {
        const id = `${d.id}:${NEW}`;
        const s0 = placer.rush(d.id, [inst(T1, "t"), inst(T2, "u")]);
        const s = pick(s0, id);
        expect(getLegalActions(s).map((a) => a.type), d.id).toEqual(["resolve_effect_choice", "resolve_effect_choice"]);
        for (const level of [1, 3, 5] as const) expect(getLegalActions(s)).toContainEqual(pickCpuAction(s, "player1", level));
        // 相手のログにも、置く常駐の名前が出る。
        const lines = redactNewLogLines(s0, s, "player2").join("\n");
        expect(lines, d.id).toContain(placer.from === "deck" ? d.name : "XG5-051");
        expect(lines, d.id).not.toContain("？");

        let n = 0;
        const deps: MatchDeps = { now: 1_000_000, newAliasBody: () => (n++).toString(36) + "f", randomSeed: () => 12345 };
        const m = createMatch({ id: "eff", engineVersion: "t", hostDeck: { starter: "abarenoh" }, firstPlayer: "host", now: deps.now });
        joinMatch(m, { starter: "dekaranger" }, deps);
        m.game = JSON.parse(JSON.stringify(s)) as GameState;
        m.clock = { ...m.clock!, actor: getActionPlayerId(m.game) };
        for (const viewer of ["player1", "player2"] as const) {
          const view = matchView(m, viewer, deps);
          expect(checkView(m.game, viewer, view.view!, m.aliases[viewer]), d.id).toEqual([]);
          // 選んでいる本人には、置くカードが見えている（窓の題名に名前を出す）。
          if (viewer === "player1") expect(visibleInstanceIds(m.game, viewer).has(id), d.id).toBe(true);
        }
        const turn = m.game.turn;
        deps.now = deadlineOf(m.clock);
        matchTick(m, deps);
        expect(m.status, d.id).toBe("playing");
        expect(m.game!.turn, d.id).toBeGreaterThan(turn);
        expect(zoneOf(m.game!, "player1", id), d.id).not.toBe(placer.from);
      }
    });
  }
});
