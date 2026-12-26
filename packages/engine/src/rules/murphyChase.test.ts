import { describe, expect, it } from "vitest";
import { canonicalCardName, generatedCorePlayableCatalog as corePlayableCatalog } from "@rangers-strike/cards";
import { applyAction, getLegalActions } from "../index";
import { createTestState, inst, TEST_DEFINITIONS, heldOtCommand, withCostWindow } from "../testing/fixtures";
import { MURPHY_CHASE_EFFECT_ID } from "../rules/murphyChase";

const defs = {
  ...TEST_DEFINITIONS,
  ...Object.fromEntries(corePlayableCatalog.cards.map((card) => [card.id, card])),
};

describe("RS-404 Murphy K9 chase", () => {
  it("opens unit selection after rush and adds matching deck card to hand", () => {
    const murphy = inst("RS-404", "murphy");
    const ally = inst("RS-405", "ally");
    const deckTwin = inst("RS-405", "deck-twin");
    const power = inst("TST-P", "pwr");

    let state = createTestState({
      definitions: defs,
      phase: "rush",
      player1: {
        hand: [murphy],
        deck: [deckTwin],
        rush: [],
        power: [{ ...power, faceDown: false }],
        command: [heldOtCommand("ot")],
        ...withCostWindow("rush_category"),
      },
      player2: {
        battle: [ally],
      },
    });

    const rush = applyAction(state, {
      type: "rush",
      playerId: "player1",
      instanceId: murphy.instanceId,
    });
    expect(rush.ok).toBe(true);
    if (!rush.ok) return;
    state = rush.state;

    expect(state.pendingEffectChoice?.effectId).toBe(MURPHY_CHASE_EFFECT_ID);
    expect(state.pendingEffectChoice?.kind).toBe("select_unit");
    expect(state.pendingEffectChoice?.validInstanceIds).toContain(ally.instanceId);

    const pickUnit = applyAction(state, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: ally.instanceId,
    });
    expect(pickUnit.ok).toBe(true);
    if (!pickUnit.ok) return;
    state = pickUnit.state;

    expect(state.pendingEffectChoice?.kind).toBe("scry_keep_one");
    expect(state.pendingEffectChoice?.validInstanceIds).toContain(deckTwin.instanceId);

    const pickDeck = applyAction(state, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: deckTwin.instanceId,
    });
    expect(pickDeck.ok).toBe(true);
    if (!pickDeck.ok) return;
    state = pickDeck.state;

    expect(state.pendingEffectChoice).toBeUndefined();
    expect(state.players.player1.hand).toHaveLength(1);
    expect(
      canonicalCardName(state.definitions[state.players.player1.hand[0]!.cardId]!.name),
    ).toBe(canonicalCardName(state.definitions["RS-405"]!.name));
    expect(state.players.player2.battle).toHaveLength(1);
    expect(state.players.player1.deck).toHaveLength(0);
  });

  it("can skip the entire chase effect", () => {
    const murphy = inst("RS-404", "murphy");
    const ally = inst("RS-405", "ally");
    const power = inst("TST-P", "pwr");

    let state = createTestState({
      definitions: defs,
      phase: "rush",
      player1: {
        hand: [murphy],
        rush: [],
        power: [{ ...power, faceDown: false }],
        command: [heldOtCommand("ot")],
        ...withCostWindow("rush_category"),
      },
      player2: { battle: [ally] },
    });

    const rushed = applyAction(state, {
      type: "rush",
      playerId: "player1",
      instanceId: murphy.instanceId,
    });
    expect(rushed.ok).toBe(true);
    if (!rushed.ok) return;

    const skipped = applyAction(rushed.state, {
      type: "skip_effect_choice",
      playerId: "player1",
    });
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(skipped.state.pendingEffectChoice).toBeUndefined();
    expect(getLegalActions(skipped.state).some((a) => a.type === "skip_effect_choice")).toBe(
      false,
    );
  });

  it("does not target S units with the mecha feature", () => {
    const murphy = inst("RS-404", "murphy");
    const mechaUnit = inst("RS-404", "meka");
    const power = inst("TST-P", "pwr");

    const state = createTestState({
      definitions: defs,
      phase: "rush",
      player1: {
        hand: [murphy],
        rush: [],
        power: [{ ...power, faceDown: false }],
        command: [heldOtCommand("ot")],
        ...withCostWindow("rush_category"),
      },
      player2: { battle: [mechaUnit] },
    });

    const rushed = applyAction(state, {
      type: "rush",
      playerId: "player1",
      instanceId: murphy.instanceId,
    });
    expect(rushed.ok).toBe(true);
    if (!rushed.ok) return;

    expect(rushed.state.pendingEffectChoice).toBeUndefined();
  });

  // 「…自分の手札に加えてもよい。その後、山札をシャッフルする。」 山札を見たら、選ばなくても・選べるカードがなくてもシャッフルする
  // （公式Q&A RS-251 と同じ。ユーザー報告・依頼 2026-12-26）。シャッフルは RS-571 デカバイクロボ（山札がシャッフルされたとき「SP1」）で見る。
  describe("shuffles the deck once it has been looked at", () => {
    const rushed = (deckIds: string[]) => {
      const murphy = inst("RS-404", "murphy");
      const result = applyAction(
        createTestState({
          definitions: defs,
          phase: "rush",
          player1: {
            hand: [murphy],
            deck: deckIds.map((id, i) => inst(id, `deck-${i}`)),
            rush: [],
            power: [{ ...inst("TST-P", "pwr"), faceDown: false }],
            command: [heldOtCommand("ot")],
            ...withCostWindow("rush_category"),
          },
          player2: { battle: [inst("RS-405", "ally"), inst("RS-571", "bike")] },
        }),
        { type: "rush", playerId: "player1", instanceId: murphy.instanceId },
      );
      if (!result.ok) throw new Error(result.error);
      return result.state;
    };
    const act = (state: ReturnType<typeof rushed>, instanceId?: string) => {
      const result = applyAction(state, instanceId ? { type: "resolve_effect_choice", playerId: "player1", instanceId } : { type: "skip_effect_choice", playerId: "player1" });
      if (!result.ok) throw new Error(result.error);
      return result.state;
    };
    const shuffled = (state: ReturnType<typeof rushed>) => state.players.player2.battle.find((c) => c.cardId === "RS-571")!.spOverride === 1;

    it("when declining to take the card", () => {
      const looking = act(rushed(["RS-405", "RS-001", "RS-002", "RS-003"]), "RS-405:ally");
      expect(looking.pendingEffectChoice?.kind).toBe("scry_keep_one");
      expect(shuffled(looking)).toBe(false);
      const declined = act(looking);
      expect(declined.pendingEffectChoice).toBeUndefined();
      expect(declined.players.player1.deck).toHaveLength(4);
      expect(shuffled(declined)).toBe(true);
    });

    it("when the deck has no card of that name", () => {
      const looking = act(rushed(["RS-001", "RS-002", "RS-003"]), "RS-405:ally");
      expect(looking.pendingEffectChoice?.effectId).toBe("deck_look");
      const closed = act(looking);
      expect(closed.pendingEffectChoice).toBeUndefined();
      expect(shuffled(closed)).toBe(true);
    });

    it("but not when the effect is declined before looking", () => {
      const declined = act(rushed(["RS-405", "RS-001", "RS-002"]));
      expect(declined.pendingEffectChoice).toBeUndefined();
      expect(shuffled(declined)).toBe(false);
      expect(declined.players.player1.deck.map((c) => c.cardId)).toEqual(["RS-405", "RS-001", "RS-002"]);
    });
  });
});
