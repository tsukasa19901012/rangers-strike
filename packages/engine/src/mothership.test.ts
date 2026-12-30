import { describe, expect, it } from "vitest";
import {
  mothershipHoldsRequiredForRush,
  zordSlotsFilledByMaterial,
} from "@rangers-strike/cards";
import { applyAction, getLegalActions } from "./index";
import {
  applyMothershipHolds,
  collectMothershipEligibleCommands,
} from "./rules/mothership";
import { createTestState, heldEtCommand, heldOtCommand, inst, withCostWindow } from "./testing/fixtures";

function unwrap(result: ReturnType<typeof applyAction>) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

describe("jaguar mothership (RS-076)", () => {
  const rs075Def = {
    id: "RS-075",
    name: "ブルバルカン",
    type: "unit" as const,
    category: "ET" as const,
    rarity: "N" as const,
    expansion: "legend2",
    powerCost: "5+" as const,
    bp: 5000,
    size: "M" as const,
  };

  it("allows rushing RS-075 by holding ET command when RS-076 is in rush", () => {
    const zord = inst("RS-075", "rush-zord");
    const mothership = inst("RS-076", "mothership");
    const etCmd = { ...inst("TST-OP-ET", "et-cmd"), commandHeld: false };
    // RS-075 の追加条件は「Sユニット2体をそれぞれ…」なので、母艦で代えるホールドは2つ。
    const etCmd2 = { ...inst("TST-OP-ET", "et-cmd2"), commandHeld: false };
    const state = createTestState({
      phase: "rush",
      player1: {
        hand: [zord],
        rush: [mothership],
        power: Array.from({ length: 5 }, (_, i) => inst("TST-P", `p${i}`)),
        command: [heldEtCommand("held"), etCmd, etCmd2],
        ...withCostWindow("rush_category"),
      },
    });
    state.definitions["RS-075"] = rs075Def;

    const result = applyAction(state, {
      type: "rush",
      playerId: "player1",
      instanceId: zord.instanceId,
      zordMothershipHoldInstanceIds: [etCmd.instanceId, etCmd2.instanceId],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const p = result.state.players.player1;
    expect(p.rush.some((c) => c.cardId === "RS-075")).toBe(true);
    expect(p.command.find((c) => c.instanceId === etCmd.instanceId)?.commandHeld).toBe(
      true,
    );
  });

  it("works when command zone is full (Q4)", () => {
    const zord = inst("RS-075", "rush-zord");
    const mothership = inst("RS-076", "mothership");
    const commands = Array.from({ length: 5 }, (_, i) => ({
      ...inst("TST-OP-ET", `et-${i}`),
      commandHeld: i === 0,
    }));
    const state = createTestState({
      phase: "rush",
      player1: {
        hand: [zord],
        rush: [mothership],
        power: Array.from({ length: 5 }, (_, i) => inst("TST-P", `p${i}`)),
        command: commands,
      },
    });
    state.definitions["RS-075"] = rs075Def;

    const canPayWithMothership = getLegalActions(state).some(
      (a) =>
        a.type === "begin_zord_setup" && a.zordInstanceId === zord.instanceId,
    );
    expect(canPayWithMothership).toBe(true);
  });

  it("does not apply to send_s_unit_to_discard zords (Q5)", () => {
    const zord = inst("RS-096", "rush-zord");
    const mothership = inst("RS-076", "mothership");
    const etCmd = { ...inst("TST-OP-ET", "et-cmd"), commandHeld: false };
    const state = createTestState({
      phase: "rush",
      player1: {
        hand: [zord],
        rush: [mothership],
        power: Array.from({ length: 4 }, (_, i) => inst("TST-P", `p${i}`)),
        command: [heldEtCommand("held"), etCmd],
      },
    });
    state.definitions["RS-096"] = {
      id: "RS-096",
      name: "ハリケンホーク",
      type: "unit",
      category: "MA",
      rarity: "N",
      expansion: "legend2",
      powerCost: "4+",
      bp: 5000,
      size: "M",
    };

    const mothershipRush = getLegalActions(state).filter(
      (a) =>
        a.type === "rush" &&
        a.instanceId === zord.instanceId &&
        (a.zordMothershipHoldInstanceIds?.length ?? 0) > 0,
    );
    expect(mothershipRush).toHaveLength(0);
  });

  it("does not list rush units as mothership payment commands", () => {
    const otUnit = inst("RS-046", "rush-unit");
    const otCmd = { ...inst("TST-OP-OT", "ot-cmd"), commandHeld: false };
    const state = createTestState({
      player1: {
        rush: [otUnit],
        command: [otCmd],
      },
    });
    state.definitions["RS-046"] = {
      id: "RS-046",
      name: "パトアーマー",
      type: "unit",
      category: "OT",
      rarity: "N",
      expansion: "test",
      powerCost: "5+",
      bp: 5000,
      size: "M",
    };

    const eligible = collectMothershipEligibleCommands(
      state.players.player1,
      state.definitions,
      "OT",
    );
    expect(eligible.some((e) => e.card.instanceId === otUnit.instanceId)).toBe(false);
    expect(eligible.some((e) => e.card.instanceId === otCmd.instanceId)).toBe(true);
  });

  it("Q3: can hold ET command placed in rush (gallery-style)", () => {
    const etCmd = { ...inst("TST-OP-ET", "cmd-rush"), commandHeld: false };
    const state = createTestState({
      player1: {
        rush: [etCmd],
        command: [heldEtCommand("held")],
      },
    });

    const eligible = collectMothershipEligibleCommands(
      state.players.player1,
      state.definitions,
      "ET",
    );
    expect(eligible.some((e) => e.zone === "rush" && e.card.instanceId === etCmd.instanceId)).toBe(
      true,
    );

    const after = applyMothershipHolds(state.players.player1, state.definitions, [
      etCmd.instanceId,
    ], "jaguar");
    expect(after?.rush.find((c) => c.instanceId === etCmd.instanceId)?.commandHeld).toBe(
      true,
    );
  });

  it("Q7: one S unit to command as material leaves one mothership hold for RS-075 (2 units)", () => {
    expect(zordSlotsFilledByMaterial("RS-075", true, "command")).toBe(1);
    expect(mothershipHoldsRequiredForRush("RS-075", 1)).toBe(1);
    expect(mothershipHoldsRequiredForRush("RS-074", 1)).toBe(0);
  });

  it("RS-010 prism cannot substitute mothership holds (Q2)", () => {
    const zord = inst("RS-075", "rush-zord");
    const mothership = inst("RS-076", "mothership");
    const prism = inst("RS-010", "prism");
    const cmd1 = { ...inst("TST-OP-ET", "c1"), commandHeld: true };
    const cmd2 = { ...inst("TST-OP-ET", "c2"), commandHeld: true };
    const etPay = { ...inst("TST-OP-ET", "pay"), commandHeld: false };
    const etMothership = { ...inst("TST-OP-ET", "mship"), commandHeld: false };
    // 【母艦】の2つとは別に、ラッシュのための1つがいる（R-CMD-01）
    const etMothership2 = { ...inst("TST-OP-ET", "mship2"), commandHeld: false };

    const state = createTestState({
      phase: "rush",
      player1: {
        hand: [zord],
        rush: [mothership],
        power: Array.from({ length: 5 }, (_, i) => inst("TST-P", `p${i}`)),
        command: [cmd1, cmd2, etPay, etMothership, etMothership2],
        operation: [prism],
      },
    });
    state.definitions["RS-075"] = rs075Def;
    state.definitions["RS-010"] = {
      id: "RS-010",
      name: "プリズムパワー",
      type: "operation",
      category: "OT",
      rarity: "R",
      expansion: "test",
      powerCost: 2,
      tags: ["常駐"],
    };

    const mothershipPay = getLegalActions(state).filter(
      (a) =>
        a.type === "begin_zord_setup" && a.zordInstanceId === zord.instanceId,
    );
    expect(mothershipPay.length).toBeGreaterThan(0);

    // 残り1つしかなければ、母艦の2つを払えないので始められない（ホールド済みの2つは別のラッシュに使ったもの）
    const oneShort = { ...state, players: { ...state.players, player1: { ...state.players.player1, command: [cmd1, cmd2, etPay, etMothership] } } };
    expect(getLegalActions(oneShort).some((a) => a.type === "begin_zord_setup")).toBe(false);

    const prismOnlyHeld = createTestState({
      phase: "rush",
      player1: {
        hand: [zord],
        rush: [mothership],
        power: Array.from({ length: 5 }, (_, i) => inst("TST-P", `p${i}`)),
        command: [cmd1, cmd2],
        operation: [prism],
      },
    });
    prismOnlyHeld.definitions["RS-075"] = rs075Def;
    prismOnlyHeld.definitions["RS-010"] = state.definitions["RS-010"];

    const noMothershipPay = getLegalActions(prismOnlyHeld).filter(
      (a) =>
        a.type === "initiate_command_payment" &&
        a.kind === "category_use" &&
        a.sourceInstanceId === zord.instanceId &&
        (a.zordMothershipHoldInstanceIds?.length ?? 0) > 0 &&
        !a.zordMaterialInstanceId,
    );
    expect(noMothershipPay).toHaveLength(0);
  });
});

describe("dekabase mothership (RS-105)", () => {
  const defs = {
    "RS-046": {
      id: "RS-046",
      name: "パトアーマー",
      type: "unit" as const,
      category: "OT" as const,
      rarity: "N" as const,
      expansion: "legend1",
      powerCost: "5+" as const,
      bp: 5000,
      size: "M" as const,
    },
    "RS-105": {
      id: "RS-105",
      name: "デカベースクローラー",
      type: "unit" as const,
      category: "OT" as const,
      rarity: "N" as const,
      expansion: "legend2",
      powerCost: 5,
      bp: 5000,
      size: "L" as const,
    },
    "TST-OP-OT": {
      id: "TST-OP-OT",
      name: "Test OT Command",
      type: "operation" as const,
      category: "OT" as const,
      rarity: "R" as const,
      expansion: "test",
      powerCost: 1,
    },
    "TST-P": {
      id: "TST-P",
      name: "Test Power",
      type: "operation" as const,
      category: "WB" as const,
      rarity: "N" as const,
      expansion: "test",
      powerCost: 0,
    },
  };

  it("allows RS-046 rush via OT command hold when RS-105 is in rush", () => {
    const zord = inst("RS-046", "rush-zord");
    const mothership = inst("RS-105", "mothership");
    const sUnit = inst("RS-080", "s1");
    const otCmd = { ...inst("TST-OP-OT", "ot-cmd"), commandHeld: false };
    const state = createTestState({
      phase: "rush",
      definitions: {
        ...defs,
        "RS-080": {
          id: "RS-080",
          name: "S",
          type: "unit",
          category: "OT",
          rarity: "N",
          expansion: "test",
          powerCost: 1,
          bp: 1000,
          size: "S",
        },
      },
      player1: {
        hand: [zord],
        rush: [mothership, sUnit],
        power: Array.from({ length: 5 }, (_, i) => inst("TST-P", `p${i}`)),
        command: [heldOtCommand("held"), otCmd],
        ...withCostWindow("rush_category"),
      },
    });

    const result = applyAction(state, {
      type: "rush",
      playerId: "player1",
      instanceId: zord.instanceId,
      zordMothershipHoldInstanceIds: [otCmd.instanceId],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.state.players.player1.command.find((c) => c.instanceId === otCmd.instanceId)
        ?.commandHeld,
    ).toBe(true);
    expect(result.state.players.player1.rush.some((c) => c.cardId === "RS-046")).toBe(true);
  });

  it("completes zord rush after mothership hold and category payment", () => {
    const zord = inst("RS-046", "rush-zord");
    const mothership = inst("RS-105", "mothership");
    const otPay = { ...inst("TST-OP-OT", "ot-pay"), commandHeld: false };
    const otMothership = { ...inst("TST-OP-OT", "ot-mship"), commandHeld: false };
    let state = createTestState({
      phase: "rush",
      definitions: {
        ...defs,
      },
      player1: {
        hand: [zord],
        rush: [mothership],
        power: Array.from({ length: 5 }, (_, i) => inst("TST-P", `p${i}`)),
        command: [otPay, otMothership],
      },
    });

    state = unwrap(
      applyAction(state, {
        type: "begin_zord_setup",
        playerId: "player1",
        zordInstanceId: zord.instanceId,
      }),
    );
    expect(state.pendingZordSetup?.step).toBe("mothership");

    state = unwrap(
      applyAction(state, {
        type: "resolve_zord_setup",
        playerId: "player1",
      }),
    );
    expect(state.pendingCommandPayment?.kind).toBe("mothership_hold");

    state = unwrap(
      applyAction(state, {
        type: "resolve_command_payment",
        playerId: "player1",
        commandInstanceIds: [otMothership.instanceId],
      }),
    );
    expect(state.pendingCommandPayment?.kind).toBe("category_use");

    state = unwrap(
      applyAction(state, {
        type: "resolve_command_payment",
        playerId: "player1",
        commandInstanceIds: [otPay.instanceId],
      }),
    );

    expect(state.pendingCommandPayment).toBeUndefined();
    expect(state.players.player1.rush.some((c) => c.cardId === "RS-046")).toBe(true);
    expect(
      state.players.player1.command.find((c) => c.instanceId === otMothership.instanceId)
        ?.mothershipHold,
    ).toBe(true);
  });
});
