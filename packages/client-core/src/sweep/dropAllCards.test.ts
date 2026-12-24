// #125 (ダイタンケンをラッシュエリアへドラッグすると「そこへは動かせません」): app/dropSweep.test.ts looks at the moves that come up in 24
// real-card games. Here every card is put in the hand and in the rush area, with the cards its text names beside it, and every
// move the person has in the rush and battle phases must start by dragging the card where it goes.
import { describe, expect, it } from "vitest";
import { applyAction, createFullPromotedGame, getLegalActions, type GameState } from "@rangers-strike/engine";
import { CATALOG_IDS, PLACEMENTS, rowsBoard } from "../testing/rowsBoards";
import { checkDrops, type DropFindings } from "../testing/drops";

const ALL_DEFINITIONS = createFullPromotedGame({ rng: () => 0.5 }).definitions;

describe("every card's moves start by dragging it", () => {
  it("in the hand and in the rush area, in the rush and battle phases", async () => {
    const found: DropFindings = { missing: new Map(), undecided: new Map(), seenTypes: new Set() };
    let boards = 0;
    for (const id of CATALOG_IDS) {
      await new Promise((r) => setTimeout(r, 0));
      for (const where of ["hand", "rush"] as const)
        for (const placement of PLACEMENTS)
          for (const phase of ["rush", "battle"] as const) {
            const base = rowsBoard(id, placement, where).state;
            const state: GameState = { ...base, phase, definitions: ALL_DEFINITIONS };
            const actions = getLegalActions(state);
            if (actions.length === 0) continue;
            boards += 1;
            checkDrops(state, actions, found, `${id}（${where}・${phase}）`);
            // Once the unit is in the battle area it can attack, strike or ride: the moves right after it enters.
            const enter = phase === "battle" && placement === "rush" ? actions.find((a) => a.type === "move_to_battle" && a.instanceId === `${id}~u`) : undefined;
            const r = enter ? applyAction(state, enter) : undefined;
            if (r?.ok) checkDrops(r.state, getLegalActions(r.state), found, `${id}（出た後）`);
          }
    }
    expect(Object.fromEntries(found.missing)).toEqual({});
    expect(Object.fromEntries(found.undecided)).toEqual({});
    expect(boards).toBeGreaterThan(10_000);
    for (const type of ["rush", "initiate_command_payment", "begin_zord_setup", "self_rush_from_zone", "move_to_battle", "mount_ride", "battle", "strike", "hold_for_wing"]) expect(found.seenTypes, type).toContain(type);
  }, 600_000);
});
