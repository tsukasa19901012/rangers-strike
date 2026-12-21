import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions, isLegalAction } from "../core/legalActions";
import { inst, playOp, powerCards, releasedN, st } from "../cardSpec/RS4-179-200.helpers";
import type { GameState } from "../types/game";
import { pickCpuAction } from "./index";

// RS-186 プロバイダーベース「…ユニットのカードを5枚まで選び…好きな順で山札の上に戻す」。
// 1 体目を選んだあとは読まずに選ぶ（1 体ごとに全部の候補を読んで 1 手 1 秒以上かかっていた、2026-12-20）。
function providerBase(): GameState {
  const deck = [inst("TST-OP", "z"), ...["a", "b", "c", "d", "e", "f"].map((x) => inst("RS-196", x))];
  const s = st({ phase: "rush", turn: 3, player1: { hand: [inst("RS-186", "c")], command: releasedN(1, "TST-OP-OT"), power: powerCards(3), deck } });
  return playOp(s, "player1", "RS-186:c").state;
}

describe("何体か選ぶ効果の CPU の選び方", () => {
  for (const level of [5, 6] as const) {
    it(`Lv${level}: RS-186 の「5枚まで選ぶ」を、選んでは外すのを繰り返さずに終える`, () => {
      let state = providerBase();
      expect(state.pendingEffectChoice?.effectId).toBe("purobaidabesu_deck_top");
      let steps = 0;
      while (state.pendingEffectChoice && steps < 20) {
        const legal = getLegalActions(state);
        const action = pickCpuAction(state, legal[0]!.playerId, level);
        expect(action).not.toBeNull();
        expect(isLegalAction(state, action!)).toBe(true);
        const result = applyAction(state, action!);
        expect(result.ok).toBe(true);
        if (result.ok) state = result.state;
        steps++;
      }
      // 5 枚選ぶ＋順番 5 回＋確定で 11 手。選び直しのくり返しがあれば上限の 20 手に届く。
      expect(state.pendingEffectChoice).toBeUndefined();
      expect(steps).toBeLessThan(20);
    }, 60_000);
  }
});
