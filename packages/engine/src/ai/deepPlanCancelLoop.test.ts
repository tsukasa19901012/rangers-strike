// 深い読み（deepPlan）は Lv5 が候補から外した手も全部比べるが、CPU が最後まで払えずに取り消すゾード・セットアップ
// （RS-386 ラッシュ時の支払い）まで候補に入れていた。読みの点は配り直しの運で揺れるので、「始める→払えない→取り消す」を
// 5,000 手以上くり返し、1 局 40 分かけて決着しなかった（自己対戦 --seed 13000000 の 2 局目、2026-12-17）。
// 払えなかったのは、別のカードに使った ET のコマンドがホールド状態で残っていると、【母艦】のホールドのあとで RS-386 の分を
// ホールドできなかったため（2026-12-30 に直した。rules/commandPayment.ts continueAfterMothershipPayment）。いまは最後まで払える。
// 盤面は自己対戦で実際に指した 441 手を並べ直して作る（fixtures/deepPlanZordCancelLoop.json）。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { isLookOnlyEffect } from "../rules/deckLook";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import { cpuWouldCancelProcedure } from "./helpers";
import { pickCpuAction, setCpuLevelOverrides } from "./index";

type Replay = { d1: string; d2: string; seed: number; firstPlayer: "player1" | "player2"; actions: GameAction[] };

function loopState(): GameState {
  const replay = JSON.parse(readFileSync(new URL("./fixtures/deepPlanZordCancelLoop.json", import.meta.url), "utf8")) as Replay;
  let state = createStarterGame({
    player1Starter: replay.d1 as never,
    player2Starter: replay.d2 as never,
    seed: replay.seed,
    firstPlayer: replay.firstPlayer,
  });
  for (const action of replay.actions) {
    // 記録した後にできた、山札を見るだけの窓（選べるカードがないとき。rules/deckLook.ts、2026-12-26）は閉じて続ける。
    const look = state.pendingEffectChoice;
    if (isLookOnlyEffect(look?.effectId) && action.type !== "skip_effect_choice") {
      const closed = applyAction(state, { type: "skip_effect_choice", playerId: look!.playerId });
      if (closed.ok) state = closed.state;
    }
    // 同じく後からできた、発動するかの確認（rules/revealGate.ts）: 記録でカードを選んでいれば発動し、選択がなかったなら発動しない。
    const gate = state.pendingEffectChoice;
    if (gate?.revealGate && !/^(skip|confirm)_effect_choice$/.test(action.type)) {
      const type = action.type === "resolve_effect_choice" ? "confirm_effect_choice" : "skip_effect_choice";
      const answered = applyAction(state, { type, playerId: gate.playerId });
      if (answered.ok) state = answered.state;
    }
    const result = applyAction(state, action);
    if (!result.ok) throw new Error(`replay failed: ${result.error}`);
    state = result.state;
  }
  return state;
}

const isRs386Setup = (a: GameAction) => a.type === "begin_zord_setup" && a.zordInstanceId === "RS-386-68";

describe("深い読みが払えないゾード・セットアップをくり返さない", () => {
  it("並べ直した盤面の RS-386 は、【母艦】の1つとラッシュの1つをホールドして最後まで払えて、CPU も取り消さない", () => {
    let state = loopState();
    const setup = getLegalActions(state).find(isRs386Setup);
    expect(setup).toBeDefined();
    expect(cpuWouldCancelProcedure(state, "player2", setup!)).toBe(false);
    const held = () => state.players.player2.command.filter((c) => c.commandHeld).length;
    const before = held();
    let next: GameAction | undefined = setup;
    for (let step = 0; next && step < 4; step++) {
      const result = applyAction(state, next);
      if (!result.ok) throw new Error(result.error);
      state = result.state;
      next = getLegalActions(state).find((a) => a.type === "resolve_zord_setup" || a.type === "resolve_command_payment");
    }
    expect(state.players.player2.rush.some((c) => c.instanceId === "RS-386-68")).toBe(true);
    expect(held()).toBe(before + 2);
  }, 60_000);

  it("深い読みの Lv6 は、支払いの取り消しをくり返さない", () => {
    setCpuLevelOverrides({ 6: { deepPlan: { samples: 1, candidates: 16, steps: 30 } } });
    try {
      let state = loopState();
      const turn = state.turn;
      let cancels = 0;
      for (let step = 0; step < 40 && !state.winner && state.turn === turn; step++) {
        const legal = getLegalActions(state);
        if (legal.length === 0) break;
        const action = pickCpuAction(state, legal[0]!.playerId, 6) ?? legal[0]!;
        if (action.type === "cancel_command_payment" || action.type === "cancel_zord_setup") cancels++;
        const result = applyAction(state, action);
        if (!result.ok) throw new Error(result.error);
        state = result.state;
      }
      expect(cancels).toBeLessThan(2);
      // ラッシュフェイズを抜けて、ターンが先へ進む。
      expect(state.turn === turn && state.phase === "rush").toBe(false);
    } finally {
      setCpuLevelOverrides({});
    }
  }, 300_000);
});
