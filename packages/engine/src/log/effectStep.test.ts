import { describe, expect, it } from "vitest";
import "./formatLog";
import { noteFinalEffectTarget, noteIntermediateEffectStep } from "./effectStep";
import { createTestState, inst } from "../testing/fixtures";
import type { GameState, PendingEffectChoice } from "../types/game";

// 2026-12-02 横展開: 何段かある効果の選択の途中の行は |step、結果の出ない最後の行は |tg=（選んだ公開カード）。
describe("効果の選択の途中・最後の行の印", () => {
  const pending = (effectId: string, ids: string[]): PendingEffectChoice =>
    ({ playerId: "player1", phasePlayerId: "player1", sourceInstanceId: "SRC-1", sourceCardId: "TST-OP", effectId, kind: "select_unit", validInstanceIds: ids, selectCount: 1, optional: false }) as unknown as PendingEffectChoice;
  const base = createTestState({ player2: { battle: [inst("TST-UNIT-0", "e")] } } as never);
  const line = "player1|resolve_effect_choice|TST-OP|Test Operation|some_pick:TST-UNIT-0:e";
  const act = { type: "resolve_effect_choice", playerId: "player1", instanceId: "TST-UNIT-0:e" } as const;

  it("同じカードの次の選択が開くなら、中身のない行に |step を足す（行の数は同じ）", () => {
    const before = { ...base, pendingEffectChoice: pending("some_pick", ["TST-UNIT-0:e"]) } as GameState;
    const after = { ...before, pendingEffectChoice: pending("some_next", ["a", "b"]), log: [...before.log, line] } as GameState;
    const out = noteIntermediateEffectStep(before, after, act);
    expect(out.log).toHaveLength(after.log.length);
    expect(out.log[out.log.length - 1]).toBe(`${line}|step`);
  });

  it("最後の選択（次の選択なし）で選んだのが場のカードなら |tg= を足す", () => {
    const before = { ...base, pendingEffectChoice: pending("some_pick", ["TST-UNIT-0:e"]) } as GameState;
    const after = { ...before, pendingEffectChoice: undefined, log: [...before.log, line] } as GameState;
    expect(noteIntermediateEffectStep(before, after, act)).toBe(after);
    const out = noteFinalEffectTarget(before, after, act);
    expect(out.log[out.log.length - 1]).toBe(`${line}|tg=TST-UNIT-0:e,player2`);
  });

  it("手札・山札のカード（見えない）は書かない", () => {
    const hidden = createTestState({ player2: { hand: [inst("TST-UNIT-0", "e")] } } as never);
    const before = { ...hidden, pendingEffectChoice: pending("some_pick", ["TST-UNIT-0:e"]) } as GameState;
    const after = { ...before, pendingEffectChoice: undefined, log: [...before.log, line] } as GameState;
    expect(noteFinalEffectTarget(before, after, act)).toBe(after);
  });
});
