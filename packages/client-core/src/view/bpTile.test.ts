import { describe, expect, it } from "vitest";
import { testEngine } from "../testing/engine";
import { cardTile } from "./gui";

// 2026-12-14 report: the board's BP badge stopped at 4 digits (「10000」 was clipped to 「1000…」 on narrow tiles).
// A BP is never clipped, however narrow the tile; the web badge widens to fit it.
describe("BP badge", () => {
  const narrow = { fontPx: 12, maxWidthPx: 30 };
  const setup = (bp: number) => {
    const state = testEngine.createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 });
    const me = state.players.player1;
    const unit = me.deck.find((c) => state.definitions[c.cardId]?.type === "unit" && state.definitions[c.cardId]?.bp !== undefined)!;
    me.deck = me.deck.filter((c) => c !== unit);
    state.definitions[unit.cardId] = { ...state.definitions[unit.cardId]!, bp };
    return { state, unit };
  };

  for (const bp of [3000, 10000, 12000]) {
    it(`shows ${bp} whole in the hand and battle area`, () => {
      const { state, unit } = setup(bp);
      state.players.player1.hand.push(unit);
      expect(cardTile(testEngine, state, "player1", "hand", unit, narrow).sub).toBe(String(bp));
      state.players.player1.hand = state.players.player1.hand.filter((c) => c !== unit);
      state.players.player1.battle.push(unit);
      const sub = cardTile(testEngine, state, "player1", "battle", unit, narrow).sub;
      expect(sub).toBe(String(testEngine.effectiveBp(state, "player1", unit)));
      expect(sub).not.toContain("…");
    });
  }
});
