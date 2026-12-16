// 方策ネットワーク p2（scripts/nn/train_policy.py --arch action が書いた JSON）で、手そのものに点を付ける。
// p1 は「指した直後の盤面」を価値ネットと同じ形で採点していた（ai/valueNet.ts で読む）。p2 は
//   1. 指す前の盤面 → 盤面の塔（全結合、全層 ReLU）→ h（決定の中の候補で共通なので 1 回だけ計算する）
//   2. [h, 手の特徴（ai/actionFeatures.ts）, 動かすカード・対象のカードの埋め込み, 盤面の変化（指した後 − 指す前、
//      数値の特徴とゾーンごとのカード埋め込みの和の両方）] → 手の塔（最後の層以外 ReLU）→ logit
// 外部ライブラリは使わない（Vita でも動かすため）。
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { FEATURE_DIM, FEATURE_VERSION, encodeState } from "./valueFeatures";
import { CARD_ZONES, encodeCardSlots } from "./cardSlots";
import { ACTION_EXTRA_COLUMNS, ACTION_TYPES, encodeAction } from "./actionFeatures";

type Layer = { w: number[][]; b: number[] };

export type PolicyNetWeights = {
  kind: "action";
  featureVersion: number;
  mean: number[];
  std: number[];
  /** 盤面の変化（数値の特徴）を割る値。 */
  diffStd: number[];
  embed: { dim: number; zones: [string, number][]; vocab: string[]; table: number[][] };
  /** 手の種類の並び（学習したときの ACTION_TYPES）。 */
  actionTypes: string[];
  state: Layer[];
  head: Layer[];
};

export type PolicyNet = {
  /** `before` で `playerId` が `action` を指して `after` になったときの logit（同じ決定の候補どうしで比べる）。 */
  logit(before: GameState, action: GameAction, after: GameState, playerId: PlayerId): number;
  /** 学習側との突き合わせ用: 特徴・カードの枠を直接渡す。slots は語彙の番号（0 は空き）。 */
  logitFromInputs(
    beforeFeatures: Float32Array,
    beforeSlots: Uint16Array,
    afterFeatures: Float32Array,
    afterSlots: Uint16Array,
    actionFeatures: Float32Array,
    actorCard: number,
    targetCard: number,
  ): number;
  /** カード ID を語彙の番号にする（無いカードは 0）。 */
  indexOf(cardId: string): number;
};

type Dense = { out: number; inp: number; w: Float32Array; b: Float32Array };
const dense = (layers: Layer[]): Dense[] =>
  layers.map((l) => ({ out: l.b.length, inp: l.w[0]!.length, w: Float32Array.from(l.w.flat()), b: Float32Array.from(l.b) }));

function forward(layers: Dense[], input: Float32Array, reluLast: boolean): Float32Array {
  let x = input;
  for (let li = 0; li < layers.length; li++) {
    const { out, inp, w, b } = layers[li]!;
    const y = new Float32Array(out);
    for (let o = 0; o < out; o++) {
      let s = b[o]!;
      const row = o * inp;
      for (let i = 0; i < inp; i++) {
        const v = x[i]!;
        if (v !== 0) s += w[row + i]! * v;
      }
      y[o] = (reluLast || li < layers.length - 1) && s < 0 ? 0 : s;
    }
    x = y;
  }
  return x;
}

export function createPolicyNet(weights: PolicyNetWeights): PolicyNet {
  if (weights.kind !== "action") throw new Error("not a p2 (action) policy net");
  if (weights.featureVersion !== FEATURE_VERSION) throw new Error(`policy net was trained on FEATURE_VERSION ${weights.featureVersion}, engine has ${FEATURE_VERSION}`);
  if (weights.mean.length !== FEATURE_DIM) throw new Error(`policy net expects ${weights.mean.length} features, engine has ${FEATURE_DIM}`);
  if (JSON.stringify(weights.embed.zones) !== JSON.stringify(CARD_ZONES)) throw new Error("policy net card zones differ from ai/cardSlots.ts");
  const dim = FEATURE_DIM;
  const mean = Float32Array.from(weights.mean);
  const invStd = Float32Array.from(weights.std, (s) => 1 / s);
  const invDiff = Float32Array.from(weights.diffStd, (s) => 1 / s);
  const embDim = weights.embed.dim;
  const table = Float32Array.from(weights.embed.table.flat());
  const vocab = new Map(weights.embed.vocab.map((id, i) => [id, i + 1]));
  const stateLayers = dense(weights.state);
  const headLayers = dense(weights.head);
  const zoneDim = embDim * CARD_ZONES.length;
  const nTypes = weights.actionTypes.length;
  const actDim = nTypes + ACTION_EXTRA_COLUMNS.length;
  // ゲーム側の ACTION_TYPES の番号 → 重みの並びの番号（学習後に種類が増えても名前で合わせる）。
  const typeMap = ACTION_TYPES.map((t) => weights.actionTypes.indexOf(t));

  const zoneSums = (slots: Uint16Array, out: Float32Array, offset: number, sign: number) => {
    let k = 0;
    CARD_ZONES.forEach(([, n], z) => {
      const base = offset + z * embDim;
      const scale = sign / Math.sqrt(n);
      for (let s = 0; s < n; s++) {
        const id = slots[k + s]!;
        if (id === 0) continue;
        const row = id * embDim;
        for (let d = 0; d < embDim; d++) out[base + d]! += table[row + d]! * scale;
      }
      k += n;
    });
  };

  // 盤面の塔の出力は、同じ盤面（同じ決定の候補）ではくり返し使う。
  let lastKey: Float32Array | null = null;
  let lastSlots: Uint16Array | null = null;
  let lastH: Float32Array | null = null;
  const stateTower = (features: Float32Array, slots: Uint16Array): Float32Array => {
    if (lastKey === features && lastSlots === slots && lastH) return lastH;
    const x = new Float32Array(dim + zoneDim);
    for (let i = 0; i < dim; i++) x[i] = (features[i]! - mean[i]!) * invStd[i]!;
    zoneSums(slots, x, dim, 1);
    lastKey = features;
    lastSlots = slots;
    lastH = forward(stateLayers, x, true);
    return lastH;
  };

  const logitFromInputs: PolicyNet["logitFromInputs"] = (bf, bs, af, as, act, actor, target) => {
    const h = stateTower(bf, bs);
    const x = new Float32Array(h.length + actDim + 2 * embDim + dim + zoneDim);
    x.set(h, 0);
    let o = h.length;
    x.set(act.subarray(0, actDim), o);
    o += actDim;
    for (const [id, off] of [[actor, o], [target, o + embDim]] as const) {
      if (id === 0) continue;
      for (let d = 0; d < embDim; d++) x[off + d] = table[id * embDim + d]!;
    }
    o += 2 * embDim;
    for (let i = 0; i < dim; i++) x[o + i] = (af[i]! - bf[i]!) * invDiff[i]!;
    o += dim;
    zoneSums(as, x, o, 1);
    zoneSums(bs, x, o, -1);
    return forward(headLayers, x, false)[0]!;
  };

  const indexOf = (id: string) => vocab.get(id) ?? 0;
  // 盤面の特徴は、同じ決定の候補で同じ before を何度も使うので覚えておく。
  let cachedBefore: GameState | null = null;
  let cachedPlayer: PlayerId | null = null;
  let cachedF: Float32Array | null = null;
  let cachedS: Uint16Array | null = null;

  return {
    indexOf,
    logitFromInputs,
    logit(before, action, after, playerId) {
      if (cachedBefore !== before || cachedPlayer !== playerId) {
        cachedBefore = before;
        cachedPlayer = playerId;
        cachedF = encodeState(before, playerId);
        cachedS = encodeCardSlots(before, playerId, indexOf);
      }
      const enc = encodeAction(before, action, playerId);
      const act = new Float32Array(actDim);
      if (enc.typeIndex >= 0 && typeMap[enc.typeIndex]! >= 0) act[typeMap[enc.typeIndex]!] = 1;
      act.set(enc.features.subarray(ACTION_TYPES.length), nTypes);
      return logitFromInputs(cachedF!, cachedS!, encodeState(after, playerId), encodeCardSlots(after, playerId, indexOf), act, indexOf(enc.actorCardId), indexOf(enc.targetCardId));
    },
  };
}
