import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { legend1Catalog, getCardEffect } from "@rangers-strike/cards";
import { applyAction } from "./core/applyAction";
import { getLegalActions } from "./core/legalActions";
import { placePermanentOperation } from "./effects/resolveOperation";
import { formatGameLog } from "./log/formatLog";
import { createTestState, inst } from "./testing/fixtures";

function def(id: string): CardDefinition {
  const card = legend1Catalog.cards.find((c) => c.id === id);
  if (!card) throw new Error(`missing ${id}`);
  return card;
}

const RS073: CardDefinition = {
  id: "RS-073",
  name: "サンバルカンロボ",
  type: "unit",
  category: "ET",
  rarity: "N",
  expansion: "legend2",
  powerCost: "6+",
  rushAdditionalCondition: {
    conditionId: "discard_fusion_unit",
    text: "自軍合体ユニットを捨札にする",
  },
  bp: 9000,
  sp: 1,
  size: "L",
};

const RS074: CardDefinition = {
  id: "RS-074",
  name: "コスモバルカン",
  type: "unit",
  category: "ET",
  rarity: "N",
  expansion: "legend2",
  powerCost: "4+",
  bp: 4000,
  size: "M",
};

const RS075: CardDefinition = {
  id: "RS-075",
  name: "ブルバルカン",
  type: "unit",
  category: "ET",
  rarity: "N",
  expansion: "legend2",
  powerCost: "5+",
  bp: 5000,
  size: "M",
};

function runShironReveal(
  state: ReturnType<typeof createTestState>,
  handInstanceId: string,
) {
  const started = applyAction(state, {
    type: "shiron_light",
    playerId: "player1",
    operationInstanceId: state.players.player1.operation[0]!.instanceId,
  });
  expect(started.ok).toBe(true);
  if (!started.ok) return null;

  const picked = applyAction(started.state, {
    type: "resolve_effect_choice",
    playerId: "player2",
    instanceId: handInstanceId,
  });
  expect(picked.ok).toBe(true);
  if (!picked.ok) return null;

  const revealed = applyAction(picked.state, {
    type: "confirm_shiron_reveal",
    playerId: "player2",
  });
  expect(revealed.ok).toBe(true);
  if (!revealed.ok) return null;
  return revealed.state;
}

describe("shiron_light QA", () => {
  const definitions = {
    ...createTestState().definitions,
    "RS-013": def("RS-013"),
    "RS-073": RS073,
    "RS-074": RS074,
    "RS-075": RS075,
    "RS-124": {
      id: "RS-124",
      name: "超レーダー",
      type: "operation" as const,
      category: "ET" as const,
      rarity: "N" as const,
      expansion: "legend3",
      powerCost: 3,
      tags: ["常駐"],
    },
  };

  it("Q1: can rush zord using fusion units from rush after shiron reveal with low power", () => {
    const zordInHand = inst("RS-073", "hand");
    const shiron = inst("RS-013", "op");

    const state = createTestState({
      phase: "rush",
      activePlayer: "player1",
      definitions,
      player1: {
        hand: [zordInHand],
        rush: [inst("RS-074", "rush1"), inst("RS-075", "rush2")],
        operation: [shiron],
        power: Array.from({ length: 6 }, (_, i) => inst("TST-P", `p${i}`)),
        command: [],
      },
      player2: { hand: [] },
    });

    const afterReveal = runShironReveal(state, zordInHand.instanceId);
    expect(afterReveal?.players.player1.shironLightRushInstanceId).toBe(zordInHand.instanceId);

    const rush = getLegalActions(afterReveal!).find(
      (a) => a.type === "rush" && a.instanceId === zordInHand.instanceId,
    );
    expect(rush).toBeDefined();

    const rushed = applyAction(afterReveal!, rush!);
    expect(rushed.ok).toBe(true);
    if (!rushed.ok) return;
    expect(
      rushed.state.players.player1.rush.some((c) => c.instanceId === zordInHand.instanceId),
    ).toBe(true);
    expect(rushed.state.players.player1.rush.some((c) => c.cardId === "RS-074")).toBe(
      false,
    );
  });

  it("Q2: replacing RS-013 allows another activation in the same rush phase", () => {
    const shiron1 = inst("RS-013", "op1");
    const shiron2Card = inst("RS-013", "op2hand");

    let state = createTestState({
      phase: "rush",
      activePlayer: "player1",
      definitions,
      player1: {
        hand: [inst("TST-UNIT-0", "h1"), shiron2Card],
        operation: [{ ...shiron1, shironLightUsedThisRush: true }],
        power: Array.from({ length: 4 }, (_, i) => inst("TST-P", `p${i}`)),
      },
      player2: { hand: [] },
    });

    state = placePermanentOperation(state, "player1", shiron2Card);
    const op2 = state.players.player1.operation[0]!;
    expect(op2.shironLightUsedThisRush).toBeUndefined();

    const actions = getLegalActions(state).filter((a) => a.type === "shiron_light");
    expect(actions.some((a) => a.operationInstanceId === op2.instanceId)).toBe(true);
  });

  it("Q4: shiron rush does not require category command hold", () => {
    const etUnit = inst("RS-073", "hand");
    const shiron = inst("RS-013", "op");

    const state = createTestState({
      phase: "rush",
      activePlayer: "player1",
      definitions,
      player1: {
        hand: [etUnit],
        rush: [inst("RS-074", "rush1"), inst("RS-075", "rush2")],
        operation: [shiron],
        power: Array.from({ length: 6 }, (_, i) => inst("TST-P", `p${i}`)),
        command: [{ ...inst("TST-OP-ET", "cmd"), commandHeld: false }],
      },
      player2: { hand: [] },
    });

    const afterReveal = runShironReveal(state, etUnit.instanceId);
    const actions = getLegalActions(afterReveal!);
    expect(
      actions.some(
        (a) =>
          a.type === "initiate_command_payment" &&
          a.kind === "category_use" &&
          a.sourceInstanceId === etUnit.instanceId,
      ),
    ).toBe(false);
    expect(
      actions.some((a) => a.type === "rush" && a.instanceId === etUnit.instanceId),
    ).toBe(true);
  });

  it("Q3: shiron rush triggers on-rush effects like a normal rush", () => {
    const unit = inst("TST-UNIT-0", "hand");
    const shiron = inst("RS-013", "op");
    const faceUpPower = { ...inst("TST-P", "p1"), faceDown: false };

    const state = createTestState({
      phase: "rush",
      activePlayer: "player1",
      definitions: {
        ...createTestState().definitions,
        "RS-013": def("RS-013"),
        "RS-124": definitions["RS-124"]!,
      },
      player1: {
        hand: [unit],
        operation: [shiron, inst("RS-124", "radar")],
        power: [faceUpPower],
      },
      player2: { hand: [] },
    });

    const afterReveal = runShironReveal(state, unit.instanceId);
    const rush = getLegalActions(afterReveal!).find(
      (a) => a.type === "rush" && a.instanceId === unit.instanceId,
    );
    expect(rush).toBeDefined();
    const rushed = applyAction(afterReveal!, rush!);
    expect(rushed.ok).toBe(true);
    if (!rushed.ok) return;
    expect(rushed.state.players.player1.hand.some((c) => c.instanceId === faceUpPower.instanceId)).toBe(
      true,
    );
  });

  it("marks the used RS-013 instance and exposes initiate per unused copy", () => {
    const shiron = inst("RS-013", "op");
    const state = createTestState({
      phase: "rush",
      activePlayer: "player1",
      definitions: {
        ...createTestState().definitions,
        "RS-013": def("RS-013"),
      },
      player1: {
        hand: [inst("TST-UNIT-0", "h1")],
        operation: [shiron],
      },
    });

    const actions = getLegalActions(state).filter((a) => a.type === "shiron_light");
    expect(actions).toHaveLength(1);
    expect(getCardEffect("RS-013")?.effectId).toBe("shiron_light");

    const afterReveal = runShironReveal(state, "TST-UNIT-0:h1");
    expect(afterReveal?.players.player1.operation[0]?.shironLightUsedThisRush).toBe(true);
    expect(
      getLegalActions(afterReveal!).some((a) => a.type === "shiron_light"),
    ).toBe(false);
  });

  // 利用者の報告（2026-12-24）: 「相手が選んだカードが何かわからないから、通知するようして、ログに書いて」。
  describe("相手が選んだカードを両プレイヤーに見せ、ログに書く", () => {
    const board = (hand: ReturnType<typeof inst>[]) =>
      createTestState({
        phase: "rush",
        activePlayer: "player1",
        phasePlayerId: "player1",
        definitions,
        player1: { operation: [inst("RS-013", "op")], hand },
      } as never);
    const lines = (state: ReturnType<typeof createTestState>, from: number, labels?: Record<"player1" | "player2", string>) =>
      state.log.slice(from).map((l) => formatGameLog(l, state.definitions, labels));

    it("ユニットカード: 選ばれたカードを公開し、発動・選んだカード・ラッシュしてよいことをログに書く", () => {
      const start = board([inst("TST-UNIT-0", "h1"), inst("RS-124", "h2")]);
      const name = definitions["TST-UNIT-0"]!.name;
      const after = runShironReveal(start, "TST-UNIT-0:h1")!;
      expect(after.lastReveal).toMatchObject({
        playerId: "player2",
        ownerId: "player1",
        sourceCardId: "RS-013",
        effectLabel: "シーロンの光",
        from: "hand",
        cards: [{ instanceId: "TST-UNIT-0:h1", cardId: "TST-UNIT-0", destination: "stay" }],
      });
      expect(lines(after, start.log.length)).toEqual([
        "あなたが「シーロンの光」を発動 → CPUがあなたの手札から1枚選ぶ",
        `CPUが「シーロンの光」であなたの手札から「${name}」を選んだ`,
        `あなたは「シーロンの光」で「${name}」をラッシュしてよい`,
      ]);
      // 対人戦の相手の画面では「あなた」が選んだ側になる。
      expect(lines(after, start.log.length, { player1: "相手", player2: "あなた" })[1]).toBe(`あなたが「シーロンの光」で相手の手札から「${name}」を選んだ`);
    });

    it("ユニットでないカード: 選ばれたカードを公開し、ラッシュできないことをログに書く", () => {
      const start = board([inst("TST-UNIT-0", "h1"), inst("RS-124", "h2")]);
      const after = runShironReveal(start, "RS-124:h2")!;
      expect(after.lastReveal?.cards.map((c) => c.cardId)).toEqual(["RS-124"]);
      expect(lines(after, start.log.length).slice(1)).toEqual([
        "CPUが「シーロンの光」であなたの手札から「超レーダー」を選んだ",
        "選ばれたのがユニットカードではないので、「シーロンの光」ではラッシュできない",
      ]);
    });
  });

  // 利用者の依頼（2026-12-24）: 「ラッシュする、ラッシュしないの2択にしてその場で決めて進めるようにしたい」。
  describe("ラッシュするか決める窓（窓で選ぶプレイヤーだけ）", () => {
    const board = (over: Record<string, unknown> = {}, fusionPickPlayers: ("player1" | "player2")[] = ["player1"]) => ({
      ...createTestState({
        phase: "rush",
        activePlayer: "player1",
        phasePlayerId: "player1",
        definitions,
        player1: { operation: [inst("RS-013", "op")], hand: [inst("TST-UNIT-0", "h1"), inst("RS-074", "h2"), inst("RS-124", "h3")], ...over },
      } as never),
      fusionPickPlayers,
    });
    const legalTypes = (s: ReturnType<typeof createTestState>) => getLegalActions(s).map((a) => a.type).sort();

    it("ラッシュできるユニットなら窓が開き、選べるのはそのカードのラッシュと「ラッシュしない」だけ", () => {
      const after = runShironReveal(board(), "TST-UNIT-0:h1")!;
      expect(after.pendingEffectChoice).toMatchObject({ playerId: "player1", kind: "shiron_light", shironLightMeta: { step: "rush", pickedInstanceId: "TST-UNIT-0:h1" } });
      expect(legalTypes(after)).toEqual(["rush", "skip_effect_choice"]);
      const rushed = applyAction(after, getLegalActions(after).find((a) => a.type === "rush")!);
      expect(rushed.ok && rushed.state.players.player1.rush.map((c) => c.instanceId)).toEqual(["TST-UNIT-0:h1"]);
      expect(rushed.ok && rushed.state.pendingEffectChoice).toBeUndefined();
    });

    it("「ラッシュしない」で手札に残り、シーロンの光で出す権利はなくなる", () => {
      const after = runShironReveal(board(), "TST-UNIT-0:h1")!;
      const passed = applyAction(after, { type: "skip_effect_choice", playerId: "player1" });
      if (!passed.ok) throw new Error(passed.error);
      expect(passed.state.pendingEffectChoice).toBeUndefined();
      expect(passed.state.players.player1.shironLightRushInstanceId).toBeUndefined();
      expect(passed.state.players.player1.hand).toHaveLength(3);
      expect(formatGameLog(passed.state.log.at(-1)!, definitions)).toBe(`あなたは「シーロンの光」で「${definitions["TST-UNIT-0"]!.name}」をラッシュしなかった`);
    });

    it("必要パワーが足りないユニット・ユニットでないカードなら窓は開かない", () => {
      for (const id of ["RS-074:h2", "RS-124:h3"]) expect(runShironReveal(board(), id)!.pendingEffectChoice).toBeUndefined();
    });

    it("CPU（窓で選ばないプレイヤー）には開かず、相手だけが窓で選ぶときも開かない", () => {
      for (const pickers of [[], ["player2"]] as ("player1" | "player2")[][]) {
        const after = runShironReveal(board({}, pickers), "TST-UNIT-0:h1")!;
        expect(after.pendingEffectChoice).toBeUndefined();
        expect(after.players.player1.shironLightRushInstanceId).toBe("TST-UNIT-0:h1");
      }
    });

    it("窓ができる前の操作の記録は、窓を閉じて続きを行うので、そのまま作り直せる", () => {
      const after = runShironReveal(board(), "TST-UNIT-0:h1")!;
      const next = applyAction(after, { type: "end_phase", playerId: "player1" });
      expect(next.ok && next.state.phase).toBe("battle");
      expect(applyAction(after, { type: "end_phase", playerId: "player2" }).ok).toBe(false);
    });
  });
});
