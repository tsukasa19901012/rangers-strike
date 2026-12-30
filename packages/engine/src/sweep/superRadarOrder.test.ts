/**
 * RS-124 超電子レーダーと、同じときに処理するほかの効果・ほかのラッシュが重なる場面で、戻すカードを持ち主が選べること。
 * 2026-12-29 報告: パワーゾーンからデモスト（XG3-083）をラッシュすると、どちらを先に処理しても選べず先頭が戻っていた。
 * 全 S ユニットは superRadarChoiceAllCards.test.ts。ここは報告の盤面と、選択が重なる経路。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { returnFusionPartnersFromDiscard } from "../rules/fusionReturn";
import type { GameState } from "../types/game";
import { choiceIds, deckCards, faceUp, inst, powerCards, releasedCat, rushBoard, rushFromHand, selfRush, sUnit } from "../cardSpec/XG3-063-083.helpers";
import { pick, skip } from "../cardSpec/RK1-001-021.helpers";
import { attack, st } from "../cardSpec/RS3-123-150.helpers";

const C3 = sUnit("SPEC-C3", { bp: 1000, powerCost: 3 });
const WB = sUnit("SPEC-WBS", { category: "WB", bp: 1000, powerCost: 1 });
const EXTRA = [C3, WB];
type P1 = Partial<GameState["players"]["player1"]>;
const enemy = { battle: [inst("SPEC-C3", "c3")] };
const DM = "XG3-083:dm";
const [A, B, C] = ["TST-P:pw0", "TST-P:pw1", "TST-P:pw2"] as [string, string, string];

const handIds = (s: GameState) => s.players.player1.hand.map((c) => c.instanceId);
const powerIds = (s: GameState) => s.players.player1.power.map((c) => c.instanceId);
const effect = (s: GameState) => s.pendingEffectChoice?.effectId;

const demost = (p1: P1 = {}, p2: Partial<GameState["players"]["player2"]> = {}) =>
  selfRush(
    rushBoard({ discard: deckCards(6, "dd"), operation: [inst("RS-124", "radar")], power: [faceUp("XG3-083", "dm"), ...powerCards(2)], ...p1 }, { ...enemy, ...p2 }, EXTRA),
    "power",
    DM,
  );

describe("RS-124 超電子レーダー × XG3-083 宇宙忍デモスト（パワーゾーンからのラッシュ）", () => {
  it("レーダーを先に処理: 戻すカードを選んでから、【暗黒剣】を選ぶ（出典: atwiki/page-362「1枚選んで」、faq-card-2 RS-092 Q1）", () => {
    let s = demost();
    expect(effect(s)).toBe("rush_trigger_order");
    s = pick(s, "super_radar");
    expect(effect(s)).toBe("super_radar_return");
    expect(choiceIds(s)).toEqual([A, B]);
    s = pick(s, B);
    expect(handIds(s)).toEqual([B]);
    expect(powerIds(s)).toEqual([A]);
    expect(effect(s)).toBe("xg3083_ankokuken");
    s = pick(s, "SPEC-C3:c3");
    expect(s.players.player2.discard.map((c) => c.instanceId)).toContain("SPEC-C3:c3");
    expect(s.pendingEffectChoice).toBeFalsy();
    expect(handIds(s)).toEqual([B]);
    expect(s.effectRushTriggerQueue ?? []).toEqual([]);
  });

  for (const kill of [true, false]) {
    it(`デモストの効果を先に処理（【暗黒剣】を${kill ? "使う" : "見送る"}）: そのあとで戻すカードを選ぶ`, () => {
      let s = pick(demost(), DM);
      expect(effect(s)).toBe("xg3083_ankokuken");
      expect(handIds(s)).toEqual([]);
      s = kill ? pick(s, "SPEC-C3:c3") : skip(s);
      expect(effect(s)).toBe("super_radar_return");
      expect(choiceIds(s)).toEqual([A, B]);
      s = pick(s, B);
      expect(handIds(s)).toEqual([B]);
      expect(powerIds(s)).toEqual([A]);
      expect(s.pendingEffectChoice).toBeFalsy();
      expect(s.effectRushTriggerQueue ?? []).toEqual([]);
    });
  }

  it("戻せるカードが1枚だけなら、選ぶ窓を出さずに戻す（どちらの順でも）", () => {
    const one = { power: [faceUp("XG3-083", "dm"), ...powerCards(1)] };
    const radarFirst = pick(demost(one), "super_radar");
    expect(effect(radarFirst)).toBe("xg3083_ankokuken");
    expect(handIds(radarFirst)).toEqual([A]);
    const selfFirst = pick(pick(demost(one), DM), "SPEC-C3:c3");
    expect(selfFirst.pendingEffectChoice).toBeFalsy();
    expect(handIds(selfFirst)).toEqual([A]);
  });

  for (const first of ["super_radar", DM]) {
    it(`両プレイヤーが1枚ずつ置いていれば、2枚を選ぶ（${first === DM ? "デモスト" : "レーダー"}が先。R-TIME-05）`, () => {
      let s = pick(demost({ power: [faceUp("XG3-083", "dm"), ...powerCards(3)] }, { operation: [inst("RS-124", "radar2")] }), first);
      if (first === DM) s = pick(s, "SPEC-C3:c3");
      expect(effect(s)).toBe("super_radar_return");
      expect(s.pendingEffectChoice?.selectCount).toBe(2);
      s = pick(pick(s, C), A);
      expect(handIds(s).sort()).toEqual([A, C]);
      expect(powerIds(s)).toEqual([B]);
    });

    it(`常駐のネコマル（RS-433）もあるとき、どちらも処理する（${first === DM ? "デモスト" : "レーダー"}が先）`, () => {
      let s = pick(demost({ operation: [inst("RS-124", "radar"), inst("RS-433", "nk")], hand: [inst("TST-OP", "h1")] }), first);
      const seen: string[] = [];
      for (let i = 0; i < 6 && s.pendingEffectChoice; i++) {
        seen.push(s.pendingEffectChoice.sourceCardId);
        s = s.pendingEffectChoice.sourceCardId === "RS-433" ? skip(s) : pick(s, choiceIds(s).at(-1)!);
      }
      expect([...seen].sort()).toEqual(["RS-124", "RS-433", "XG3-083"]);
      expect(handIds(s)).toContain(B);
      expect(s.effectRushTriggerQueue ?? []).toEqual([]);
    });
  }

  it("ライドラプター（RS-180）で続けて出した S ユニットの分も、1体ごとに選ぶ", () => {
    const r = rushFromHand(
      rushBoard(
        { discard: deckCards(6, "dd"), operation: [inst("RS-180", "rr"), inst("RS-124", "radar")], hand: [inst("XG3-083", "dm"), inst("SPEC-WBS", "w")], power: powerCards(8), command: [...releasedCat("MA", 1), ...releasedCat("OT", 1), ...releasedCat("WB", 1)] },
        enemy,
        EXTRA,
      ),
      "player1",
      DM,
    );
    expect(r.ok, r.error).toBe(true);
    let s = pick(r.state, DM);
    const returned: string[] = [];
    let raptor = false;
    for (let i = 0; i < 10 && s.pendingEffectChoice; i++) {
      const pc = s.pendingEffectChoice;
      if (pc.sourceCardId === "RS-180") raptor = true;
      const last = choiceIds(s).at(-1)!;
      if (pc.effectId === "super_radar_return") {
        expect(choiceIds(s)).toEqual(s.players.player1.power.filter((c) => !c.faceDown).map((c) => c.instanceId).sort());
        returned.push(last);
      }
      s = pick(s, last);
    }
    expect(raptor).toBe(true);
    expect(s.players.player1.rush.map((c) => c.instanceId).sort()).toEqual(["SPEC-WBS:w", DM]);
    expect(returned).toHaveLength(2);
    expect(handIds(s).sort()).toEqual([...returned].sort());
    expect(s.pendingEffectRush).toBeFalsy();
    expect(s.effectRushTriggerQueue ?? []).toEqual([]);
  });
});

/** 開いた選択を順に答えて終わらせ、レーダーの選択で手札に戻したカードを順に返す（最後の候補を選ぶ）。 */
function answerAll(start: GameState, owner: "player1" | "player2", prefer: string[] = []): { s: GameState; returned: string[] } {
  let s = start;
  const returned: string[] = [];
  for (let i = 0; i < 16 && s.pendingEffectChoice; i++) {
    const pc = s.pendingEffectChoice;
    const want = pc.validInstanceIds.find((id) => prefer.includes(id)) ?? pc.validInstanceIds.at(-1)!;
    if (pc.effectId === "super_radar_return") {
      expect(pc.playerId).toBe(owner);
      expect([...pc.validInstanceIds].sort()).toEqual(s.players[owner].power.filter((c) => !c.faceDown).map((c) => c.instanceId).sort());
      returned.push(want);
    }
    const r = applyAction(s, { type: "resolve_effect_choice", playerId: pc.playerId, instanceId: want });
    expect(r.ok, r.ok ? "" : `${pc.effectId}: ${r.error}`).toBe(true);
    if (!r.ok) break;
    s = r.state;
  }
  return { s, returned };
}

describe("RS-124 超電子レーダー: 同じときに S ユニットが何体も出る・自身が場を離れるとき", () => {
  it("合体の素材の S ユニットが4体続けてバトルエリアに出たら、1体ごとに選ぶ（出典: grnrngr/faq-card-3 RS-124 Q1「１体出すたび」）", () => {
    // 素材が S ユニット4体の RS-332 マジライオンで、RS-009 パワーバズーカと同じ処理（捨札の素材をバトルエリアに戻す）を行う。
    const s0 = st({
      phase: "rush",
      player1: { operation: [inst("RS-124", "radar")] },
      player2: { discard: ["RS-332", "RS-334", "RS-335", "RS-336", "RS-337"].map((id) => inst(id, "mat")), power: powerCards(6, "ep") },
    });
    const { s, returned } = answerAll(returnFusionPartnersFromDiscard(s0, "player2", "RS-332", "battle"), "player2");
    expect(s.players.player2.battle).toHaveLength(4);
    expect(returned).toHaveLength(4);
    expect(new Set(returned).size).toBe(4);
    expect(s.players.player2.hand.map((c) => c.instanceId).sort()).toEqual([...returned].sort());
    expect(s.players.player2.power).toHaveLength(2);
    expect(s.effectRushTriggerQueue ?? []).toEqual([]);
  });

  it("撃破されたマジライオン（RS-332）が捨札から S ユニットを4体ラッシュエリアに出したら、1体ごとに選ぶ", () => {
    const s0 = st({
      player1: { battle: [inst("RS-092", "atk")], operation: [inst("RS-124", "radar")] },
      player2: { battle: [{ ...inst("RS-332", "lion"), bpModifier: -8000 }], discard: ["RS-334", "RS-335", "RS-336", "RS-337"].map((id) => inst(id, "mat")), power: powerCards(6, "ep") },
    });
    const { s, returned } = answerAll(attack(s0, "RS-092:atk", "RS-332:lion"), "player2");
    expect(s.players.player2.rush).toHaveLength(4);
    expect(returned).toHaveLength(4);
    expect(s.players.player2.power).toHaveLength(2);
    expect(s.effectRushTriggerQueue ?? []).toEqual([]);
  });

  for (const order of ["super_radar", "XG7-003:g"]) {
    it(`ゴーカイレッド（XG7-003）が置き換えでパワーゾーンに置かれても、ゴーカイレッドの分と置き換えで出たユニットの分を、どれも選んで戻す（${order === "super_radar" ? "レーダー" : "置き換え"}が先。出典: atwiki/page-362 コメント「2枚手札に戻す」）`, () => {
      const RED = sUnit("SPEC-RED", { category: "WB", bp: 1000, features: ["レッド"] });
      const r = rushFromHand(
        rushBoard({ hand: [inst("XG7-003", "g")], command: releasedCat("OT", 1), power: [faceUp("SPEC-RED", "r"), ...powerCards(8)], operation: [inst("RS-124", "radar")] }, {}, [RED]),
        "player1",
        "XG7-003:g",
      );
      expect(r.ok, r.error).toBe(true);
      expect(r.state.pendingEffectChoice?.effectId).toBe("rush_trigger_order");
      // 戻すカードを選ぶときは置き換えの相手を選ばない。
      let s = pick(r.state, order);
      if (order === "super_radar") s = pick(s, A);
      expect(effect(s)).toBe("xg7_gokai_swap");
      s = pick(s, "SPEC-RED:r");
      const rest = answerAll(s, "player1");
      const returned = [...(order === "super_radar" ? [A] : []), ...rest.returned];
      expect(rest.s.players.player1.rush.map((c) => c.instanceId)).toEqual(["SPEC-RED:r"]);
      // 置き換えで出たユニットの「ラッシュしたとき」は、いま2回処理されている（この件とは別）。ここでは、選ばずに戻る分がないことを見る。
      expect(returned.length).toBeGreaterThanOrEqual(2);
      expect(handIds(rest.s).sort()).toEqual([...returned].sort());
      expect(rest.s.effectRushTriggerQueue ?? []).toEqual([]);
    });
  }
});
