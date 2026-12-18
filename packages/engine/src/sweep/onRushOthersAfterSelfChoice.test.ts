/**
 * ラッシュしたユニット自身の「ラッシュしたとき」の選択が開いたときも、同じタイミングの他のカードの「ラッシュしたとき」
 * （RS-433 ネコマル・RS-180 ライドラプター等）は、その選択を終えたあと「ラッシュされたとき」の窓より前に処理する
 * （R-SIM-01・R-RUSH-30。rules/onRushUnitEffects.ts runDeferredOtherRushSteps）。
 *
 * 2026-12-18 報告: ネコマルが常駐にある状態でデモスト（XG3-083）をパワーゾーンからラッシュしても、ネコマルの効果が発動しなかった
 * （【暗黒剣】の選択が開いていたので、ネコマルの処理を飛ばしていた）。ラッシュの経路（手札・パワーゾーン・効果）ごとに確かめる。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { choiceIds, deckCards, faceUp, inst, powerCards, releasedCat, rushBoard, rushFromHand, selfRush, sUnit } from "../cardSpec/XG3-063-083.helpers";
import { pick, skip } from "../cardSpec/RK1-001-021.helpers";

const C3 = sUnit("SPEC-C3", { bp: 1000, powerCost: 3 });
const WB = sUnit("SPEC-WBS", { category: "WB", bp: 1000, powerCost: 1 });
const EXTRA = [C3, WB];
type P1 = Partial<GameState["players"]["player1"]>;
const enemy = { battle: [inst("SPEC-C3", "c3")] };

describe("自身の「ラッシュしたとき」の選択のあとに、他のカードの「ラッシュしたとき」を処理する", () => {
  const withNekomaru = (p1: P1) =>
    rushBoard({ discard: deckCards(6, "dd"), operation: [inst("RS-433", "nk")], hand: [inst("TST-OP", "h1")], ...p1, }, enemy, EXTRA);

  it("報告の盤面: ネコマル（常駐）＋パワーゾーンからデモストをラッシュ → 【暗黒剣】で撃破したあとネコマルの選択が開く（窓より前）", () => {
    let s = selfRush(withNekomaru({ power: [faceUp("XG3-083", "dm")] }), "power", "XG3-083:dm");
    expect(s.pendingEffectChoice?.effectId).toBe("xg3083_ankokuken");
    s = pick(s, "SPEC-C3:c3");
    expect(s.players.player2.discard.map((c) => c.instanceId)).toContain("SPEC-C3:c3");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
    expect(s.pendingRush).toBeUndefined();
    expect(choiceIds(s)).toEqual(["TST-OP:h1"]);
  });

  it("【暗黒剣】を見送っても、ネコマルの選択が開く", () => {
    let s = selfRush(withNekomaru({ power: [faceUp("XG3-083", "dm")] }), "power", "XG3-083:dm");
    s = skip(s);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
  });

  it("手札からデモストをラッシュしても同じ（【暗黒剣】→ ネコマル）", () => {
    const r = rushFromHand(withNekomaru({ hand: [inst("XG3-083", "dm"), inst("TST-OP", "h1")], power: powerCards(6), command: [...releasedCat("MA", 1), ...releasedCat("OT", 1)] }), "player1", "XG3-083:dm");
    expect(r.ok, r.error).toBe(true);
    let s = r.state;
    expect(s.pendingEffectChoice?.effectId).toBe("xg3083_ankokuken");
    s = pick(s, "SPEC-C3:c3");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
  });

  it("ネコマルの選択を終えたら「ラッシュされたとき」の窓へ進み、ネコマルは2回目を開かない", () => {
    let s = selfRush(withNekomaru({ power: [faceUp("XG3-083", "dm")] }), "power", "XG3-083:dm");
    s = skip(pick(s, "SPEC-C3:c3"));
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("RS-433");
    expect(s.effectRushTriggerQueue ?? []).toEqual([]);
  });

  it("特徴「忍者」を持たないユニットなら、選択のあとでもネコマルは開かない", () => {
    let s = selfRush(withNekomaru({ power: [faceUp("XG3-083", "dm")] }), "power", "XG3-083:dm");
    s = pick(s, "SPEC-C3:c3");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
    const plain = rushFromHand(withNekomaru({ hand: [inst("SPEC-WBS", "w"), inst("TST-OP", "h1")], power: powerCards(1), command: releasedCat("WB", 1) }), "player1", "SPEC-WBS:w");
    expect(plain.state.pendingEffectChoice?.sourceCardId).not.toBe("RS-433");
  });

  it("RS-180 ライドラプター: コマンドをホールドしてデモストをラッシュ → 【暗黒剣】のあとにライドラプターの選択が開く", () => {
    const r = rushFromHand(
      rushBoard({ discard: deckCards(6, "dd"), operation: [inst("RS-180", "rr")], hand: [inst("XG3-083", "dm"), inst("SPEC-WBS", "w")], power: powerCards(6), command: [...releasedCat("MA", 1), ...releasedCat("OT", 1)] }, enemy, EXTRA),
      "player1",
      "XG3-083:dm",
    );
    expect(r.ok, r.error).toBe(true);
    let s = r.state;
    expect(s.pendingEffectChoice?.effectId).toBe("xg3083_ankokuken");
    s = pick(s, "SPEC-C3:c3");
    expect(s.pendingEffectRush?.sourceCardId ?? s.pendingEffectChoice?.sourceCardId).toBe("RS-180");
  });
});
