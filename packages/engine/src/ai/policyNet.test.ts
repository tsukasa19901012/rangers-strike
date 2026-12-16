import { describe, expect, it } from "vitest";
import { createPolicyNet, type PolicyNetWeights } from "./policyNet";
import { ACTION_EXTRA_COLUMNS, ACTION_FEATURE_DIM, ACTION_TYPES, encodeAction } from "./actionFeatures";
import { FEATURE_DIM, FEATURE_VERSION } from "./valueFeatures";
import { CARD_ZONES } from "./cardSlots";
import { deckCards, inst, st } from "../cardSpec/RK1-001-021.helpers";
import type { GameAction } from "../types/actions";

const board = () =>
  st({
    phase: "battle",
    player1: { battle: [inst("RS-508", "a1")], hand: [inst("RS-508", "h1")], deck: deckCards(5) },
    player2: { battle: [inst("RS-508", "e1")], hand: [inst("RS-508", "eh1")], deck: deckCards(5, "e") },
  });

/**
 * 手書きの小さな p2: 盤面の塔は 1 ユニット（0 を出す）、手の塔は「手の種類が battle なら 2、動かすカードの埋め込み（1 次元）× 3」。
 */
function tinyP2(): PolicyNetWeights {
  const Z = CARD_ZONES.length;
  const A = ACTION_TYPES.length + ACTION_EXTRA_COLUMNS.length;
  const headIn = 1 + A + 2 + FEATURE_DIM + Z;
  const w = new Array(headIn).fill(0);
  w[1 + ACTION_TYPES.indexOf("battle")] = 2;
  w[1 + A] = 3; // 動かすカードの埋め込み
  return {
    kind: "action",
    featureVersion: FEATURE_VERSION,
    mean: new Array(FEATURE_DIM).fill(0),
    std: new Array(FEATURE_DIM).fill(1),
    diffStd: new Array(FEATURE_DIM).fill(1),
    embed: { dim: 1, zones: CARD_ZONES.map(([z, n]) => [z, n]), vocab: ["RS-508"], table: [[0], [0.5]] },
    actionTypes: [...ACTION_TYPES],
    state: [{ w: [new Array(FEATURE_DIM + Z).fill(0)], b: [0] }],
    head: [{ w: [w], b: [0.25] }],
  };
}

describe("方策ネットワーク p2（policyNet / actionFeatures）", () => {
  it("手の種類と、動かすカード・対象のカードを特徴にする（相手の手札のカードは ID を出さない）", () => {
    const s = board();
    const battle = { type: "battle", playerId: "player1", attackerInstanceId: "RS-508:a1", defenderInstanceId: "RS-508:e1" } as unknown as GameAction;
    const enc = encodeAction(s, battle, "player1");
    expect(enc.features.length).toBe(ACTION_FEATURE_DIM);
    expect(enc.typeIndex).toBe(ACTION_TYPES.indexOf("battle"));
    expect(enc.features[enc.typeIndex]).toBe(1);
    expect(enc.actorCardId).toBe("RS-508");
    expect(enc.targetCardId).toBe("RS-508");
    expect(enc.features[ACTION_TYPES.length]).toBe(1); // 対象は相手のカード
    const peek = { type: "resolve_effect_choice", playerId: "player1", instanceId: "RS-508:eh1" } as unknown as GameAction;
    expect(encodeAction(s, peek, "player1").actorCardId).toBe("");
  });

  it("盤面の塔・手の塔を手計算どおりに通し、手の種類の並びは名前で合わせる", () => {
    const s = board();
    const battle = { type: "battle", playerId: "player1", attackerInstanceId: "RS-508:a1", defenderInstanceId: "RS-508:e1" } as unknown as GameAction;
    const endPhase = { type: "end_phase", playerId: "player1" } as unknown as GameAction;
    const net = createPolicyNet(tinyP2());
    // battle: 0.25 + 2 + 3 × 0.5 = 3.75。end_phase（カードなし）: 0.25
    expect(net.logit(s, battle, s, "player1")).toBeCloseTo(3.75, 5);
    expect(net.logit(s, endPhase, s, "player1")).toBeCloseTo(0.25, 5);
    // 重みの手の種類の並びが違っても、名前で合わせる。
    const w = tinyP2();
    const order = [...ACTION_TYPES].reverse();
    const head = w.head[0]!.w[0]!;
    const moved = [...head];
    ACTION_TYPES.forEach((t, i) => (moved[1 + order.indexOf(t)] = head[1 + i]!));
    const net2 = createPolicyNet({ ...w, actionTypes: order, head: [{ w: [moved], b: w.head[0]!.b }] });
    expect(net2.logit(s, battle, s, "player1")).toBeCloseTo(3.75, 5);
  });

  it("p2 でない重みや、カードの枠が違う重みは読まない", () => {
    expect(() => createPolicyNet({ ...tinyP2(), kind: "board" as never })).toThrow();
    expect(() => createPolicyNet({ ...tinyP2(), embed: { ...tinyP2().embed, zones: [["self_battle", 1]] } })).toThrow();
  });
});
