/**
 * 場を離れたカードに、場で付いた値やウラ向きの印を残さない（R-ZONE-04。rules/resist.ts clearRegisterHoldOffField）。
 * 全カードの効果を通す確認は sweep/offFieldMarksAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import { inst, specState } from "./cardSpec/RS1-001-023.helpers";
import { clearRegisterHoldOffField } from "./rules/resist";
import type { CardInstance } from "./types/game";

const card = (extra: Partial<CardInstance>) => ({ ...inst("RS-001", "c"), ...extra });
const state = (zone: string, c: CardInstance) => specState([], { phase: "rush", activePlayer: "player1", player1: { [zone]: [c] } });

describe("場を離れたカードの印（R-ZONE-04）", () => {
  it("RK-154【頭が高い！】の「BP500になる」等は、手札・山札・捨札・パワー・コマンドに持ち込まない", () => {
    const marks: Partial<CardInstance> = { bpSetValue: 500, sizeOverride: "S", spUntilLeave: 1, electroBeamTurn: 3, xg7Turn: { cross: 1 }, tempDiscardAtTurnEnd: true };
    for (const zone of ["hand", "deck", "discard", "power", "command"] as const) {
      expect(clearRegisterHoldOffField(state(zone, card(marks))).players.player1[zone][0]).toEqual({ instanceId: "RS-001:c", cardId: "RS-001" });
    }
    // 場にある間は残る。
    expect(clearRegisterHoldOffField(state("battle", card({ bpSetValue: 500 }))).players.player1.battle[0]!.bpSetValue).toBe(500);
  });

  it("ウラ向きの印は、手札・山札・コマンド・捨札では外し、パワー（ダメージ）と常駐置き場では残す", () => {
    for (const zone of ["hand", "deck", "command", "discard"] as const) {
      expect(clearRegisterHoldOffField(state(zone, card({ faceDown: true }))).players.player1[zone][0]!.faceDown).toBeUndefined();
    }
    expect(clearRegisterHoldOffField(state("power", card({ faceDown: true }))).players.player1.power[0]!.faceDown).toBe(true);
    // 常駐置き場には、ウラ向きのカードが置かれることがある（BK-011・RK-184 等）。
    expect(clearRegisterHoldOffField(state("operation", card({ faceDown: true }))).players.player1.operation[0]!.faceDown).toBe(true);
  });

  it("捨札をウラ向きにしてシャッフルする効果（RS-475・XG3-049）の選択の間は、捨札のウラ向きを残す", () => {
    const s = { ...state("discard", card({ faceDown: true })), pendingEffectChoice: { playerId: "player2", effectId: "x", sourceCardId: "RS-475", kind: "select_hand", phasePlayerId: "player1", validInstanceIds: ["RS-001:c"], optional: false } } as ReturnType<typeof specState>;
    expect(clearRegisterHoldOffField(s).players.player1.discard[0]!.faceDown).toBe(true);
  });

  it("使い終えた常駐の印は、常駐置き場を離れたら外す", () => {
    expect(clearRegisterHoldOffField(state("hand", card({ residentActivatedThisRush: true }))).players.player1.hand[0]!.residentActivatedThisRush).toBeUndefined();
    expect(clearRegisterHoldOffField(state("operation", card({ residentActivatedThisRush: true }))).players.player1.operation[0]!.residentActivatedThisRush).toBe(true);
  });
});
