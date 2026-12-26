import { describe, expect, it } from "vitest";
import { createValueNet, type ValueNetWeights } from "./valueNet";
import { FEATURE_DIM, FEATURE_NAMES, FEATURE_VERSION, encodeState } from "./valueFeatures";
import { evaluateState, heuristicEvaluate, setValueEvaluator } from "./scoring";
import { deckCards, inst, st } from "../cardSpec/RK1-001-021.helpers";
import { VALUE_NET_V1 } from "./weights/valueNetV1";
import { getCpuLevelConfig } from "./types";
import { pickCpuAction } from "./index";
import { CARD_ZONES } from "./cardSlots";
import { BOARD_SCHEMA, EVENT_SCHEMA, FIELD_SCHEMA, FIELD_ZONES, GLOBAL_NAMES, PLAIN_SCALES, PLAIN_ZONES, type TokenColumn } from "./boardTokens";

/** 隠れ層 1 つ（2 ユニット）の小さなネット。self_battle の列だけを見る。 */
function tinyNet(): ValueNetWeights {
  const col = FEATURE_NAMES.indexOf("self_battle");
  const row = (v: number) => Array.from({ length: FEATURE_DIM }, (_, i) => (i === col ? v : 0));
  return {
    featureVersion: FEATURE_VERSION,
    mean: new Array(FEATURE_DIM).fill(0),
    std: new Array(FEATURE_DIM).fill(1),
    layers: [
      { w: [row(7), row(-7)], b: [0, 0] },
      { w: [[1, -1]], b: [-0.5] },
    ],
  };
}

const board = (battle: number) =>
  st({
    phase: "battle",
    player1: { battle: Array.from({ length: battle }, (_, i) => inst("RS-508", `b${i}`)), deck: deckCards(5) },
    player2: { deck: deckCards(5, "e") },
  });

/** カード埋め込みつきの小さなネット: 特徴は見ず、自分のバトルエリアの RS-508 のベクトル（1 次元、値 2）だけを出力に通す。 */
function tinyEmbedNet(): ValueNetWeights {
  const zone = CARD_ZONES.findIndex(([z]) => z === "self_battle");
  const inp = FEATURE_DIM + CARD_ZONES.length;
  return {
    featureVersion: FEATURE_VERSION,
    mean: new Array(FEATURE_DIM).fill(0),
    std: new Array(FEATURE_DIM).fill(1),
    layers: [{ w: [Array.from({ length: inp }, (_, i) => (i === FEATURE_DIM + zone ? 1 : 0))], b: [0] }],
    embed: { dim: 1, zones: CARD_ZONES.map(([z, n]) => [z, n]), vocab: ["RS-508"], table: [[0], [2]] },
  };
}

/** 列の始まり（カード 1 次元・種類 1 次元のとき。カード・種類の列が先、残りが後）。 */
function columnAt(schema: readonly TokenColumn[], name: string): number {
  const vector = (c: TokenColumn) => c.type === "card" || c.type === "kind";
  const ordered = [...schema.filter(vector), ...schema.filter((c) => !vector(c))];
  let at = 0;
  for (const c of ordered) {
    if (c.name === name) return at;
    at += c.type === "bits" ? c.names.length : "n" in c ? c.n : 1;
  }
  return at;
}

/**
 * 盤面を再現できる入力の小さなネット。RS-508 のベクトルは 1 次元で値 2。出力は
 * 自分のバトルエリアの RS-508 の和（plain）＋ 行動済みの RS-508 だけを数える field の和（2 層目まで通す）。
 */
function tinyBoardNet(): ValueNetWeights {
  const row = (n: number, set: Record<number, number>) => Array.from({ length: n }, (_, i) => set[i] ?? 0);
  const fieldIn = columnAt(FIELD_SCHEMA, "");
  const acted = columnAt(FIELD_SCHEMA, "flags_a") + (FIELD_SCHEMA.find((c) => c.name === "flags_a") as { names: string[] }).names.indexOf("battle_acted");
  const plainAt = FEATURE_DIM + GLOBAL_NAMES.length;
  const fieldAt = plainAt + PLAIN_ZONES.length;
  const inp = fieldAt + FIELD_ZONES.length + 2;
  return {
    featureVersion: FEATURE_VERSION,
    mean: new Array(FEATURE_DIM).fill(0),
    std: new Array(FEATURE_DIM).fill(1),
    layers: [{ w: [row(inp, { [plainAt + PLAIN_ZONES.indexOf("self_battle")]: 1, [fieldAt + FIELD_ZONES.indexOf("self_battle")]: 1 })], b: [0] }],
    board: {
      schema: JSON.parse(JSON.stringify(BOARD_SCHEMA)),
      vocab: ["RS-508"],
      cardDim: 1,
      cards: [[0], [2]],
      kindDim: 1,
      kinds: Array.from({ length: BOARD_SCHEMA.kindBuckets }, () => [0]),
      // カード（2）＋ 行動済み（1）− 2 → 行動済みの RS-508 だけ 1、2 層目で 3 倍。
      field: [{ w: [row(fieldIn, { 0: 1, [acted]: 1 })], b: [-2] }, { w: [[3]], b: [0] }],
      events: [{ w: [row(columnAt(EVENT_SCHEMA, ""), {})], b: [0] }, { w: [[1]], b: [0] }],
    },
  };
}

describe("価値ネットワーク（valueNet）", () => {
  it("盤面を再現できる入力: カードの和と、1 件ずつ 2 層に通した和を、置き場ごとに最初の層へ入れる", () => {
    const net = createValueNet(tinyBoardNet());
    const plain = PLAIN_SCALES[PLAIN_ZONES.indexOf("self_battle")]!;
    expect(net.evaluate(board(0), "player1")).toBeCloseTo(0, 5);
    expect(net.evaluate(board(2), "player1") / 5_000).toBeCloseTo(4 * plain, 5);
    const s = board(2);
    s.players.player1.battle[0]!.battleActed = true;
    expect(net.evaluate(s, "player1") / 5_000).toBeCloseTo(4 * plain + 3 * BOARD_SCHEMA.fieldPoolScale, 5);
    expect(net.evaluate(s, "player2")).toBeCloseTo(0, 5);
  });

  it("列の表が違う重みは読まない", () => {
    const w = tinyBoardNet();
    (w.board!.schema as { version: number }).version++;
    expect(() => createValueNet(w)).toThrow("board schema");
  });

  it("カード埋め込み: ゾーンのカードのベクトルを足して 1/sqrt(枠の数) 倍し、特徴の後ろにつなぐ", () => {
    const net = createValueNet(tinyEmbedNet());
    const slots = CARD_ZONES.find(([z]) => z === "self_battle")![1];
    expect(net.evaluate(board(0), "player1")).toBeCloseTo(0, 5);
    expect(net.logitFromFeatures(encodeState(board(2), "player1"))).toBeCloseTo(0, 5);
    expect(net.evaluate(board(2), "player1") / 5_000).toBeCloseTo((2 * 2) / Math.sqrt(slots), 5);
  });

  it("全結合層と ReLU を手計算どおりに通す", () => {
    const net = createValueNet(tinyNet());
    const s = board(1);
    // self_battle = 1/7 → 隠れ層 [1, 0] → 1 - 0 - 0.5 = 0.5
    expect(encodeState(s, "player1")[FEATURE_NAMES.indexOf("self_battle")]).toBeCloseTo(1 / 7);
    expect(net.logitFromFeatures(encodeState(s, "player1"))).toBeCloseTo(0.5, 5);
    expect(net.winProbability(s, "player1")).toBeCloseTo(1 / (1 + Math.exp(-0.5)), 5);
  });

  it("特徴の版が違う重みは読まない", () => {
    expect(() => createValueNet({ ...tinyNet(), featureVersion: FEATURE_VERSION + 1 })).toThrow();
  });

  it("setValueEvaluator で evaluateState が差し替わり、外すと手書きに戻る", () => {
    const s = board(2);
    const net = createValueNet(tinyNet());
    setValueEvaluator(net.evaluate);
    try {
      expect(evaluateState(s, "player1")).toBeCloseTo(net.evaluate(s, "player1"));
    } finally {
      setValueEvaluator(null);
    }
    expect(evaluateState(s, "player1")).toBe(heuristicEvaluate(s, "player1"));
  });

  it("同梱用に詰めた重み（float16 の base64）を読み、元の重みと同じ値を出す", () => {
    const base = tinyNet();
    // [[1, -1]] を float16 にすると 00 3C 00 BC。
    const packed: ValueNetWeights = { ...base, layers: [base.layers[0]!, { out: 1, inp: 2, w: "ADwAvA==", b: [-0.5] }] };
    const s = board(1);
    expect(createValueNet(packed).logitFromFeatures(encodeState(s, "player1"))).toBeCloseTo(0.5, 5);
  });

  it("同梱の重みは今の特徴の版で読め、Lv5 だけが使う", () => {
    const net = createValueNet(VALUE_NET_V1);
    expect(Number.isFinite(net.evaluate(board(2), "player1"))).toBe(true);
    expect(getCpuLevelConfig(5).valueNetBlend).toBeGreaterThan(0);
    expect(getCpuLevelConfig(4).valueNetBlend ?? 0).toBe(0);
    // 指し終わったら評価の差し替えは残さない。
    pickCpuAction(board(2), "player1", 5);
    expect(evaluateState(board(2), "player1")).toBe(heuristicEvaluate(board(2), "player1"));
  });
});
