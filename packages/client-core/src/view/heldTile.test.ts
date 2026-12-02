import { describe, expect, it } from "vitest";
import { testEngine } from "../testing/engine";
import { cardTile } from "./gui";

// A held card lies on its side (GuiTile.held). Its badge says what an upright card's would:
// a unit's BP in the battle/rush area, 「コマンド」 in the command area (it used to say 「ホールド」, clipped to 「ホール」).
describe("held card tiles", () => {
  const fit = { fontPx: 12, maxWidthPx: 200 };
  const setup = () => {
    const state = testEngine.createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 });
    const me = state.players.player1;
    const unit = me.deck.find((c) => state.definitions[c.cardId]?.type === "unit" && state.definitions[c.cardId]?.bp !== undefined)!;
    me.deck = me.deck.filter((c) => c !== unit);
    return { state, unit };
  };

  for (const zone of ["battle", "rush"] as const) {
    it(`shows a held unit's BP in the ${zone} area`, () => {
      const { state, unit } = setup();
      state.players.player1[zone].push(unit);
      const upright = cardTile(testEngine, state, "player1", zone, unit, fit);
      unit.commandHeld = true;
      const held = cardTile(testEngine, state, "player1", zone, unit, fit);
      expect(held.held).toBe(true);
      expect(held.sub).toBe(String(testEngine.effectiveBp(state, "player1", unit)));
      expect(held.sub).toBe(upright.sub);
    });
  }

  it("labels a held command 「コマンド」 like a released one", () => {
    const { state, unit } = setup();
    state.players.player1.command.push(unit);
    unit.commandHeld = true;
    const held = cardTile(testEngine, state, "player1", "command", unit, fit);
    expect(held.held).toBe(true);
    expect(held.sub).toBe("コマンド");
  });
});
