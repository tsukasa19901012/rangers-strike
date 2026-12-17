// 学習した価値ネットワーク（scripts/nn/train.py が書いた JSON）で盤面を評価する（ロードマップ Phase 3〜4）。
// 外部ライブラリは使わず、全結合層の掛け算だけを行う（Vita でも動かすため）。
import type { GameState, PlayerId } from "../types/game";
import { FEATURE_DIM, FEATURE_DIM_V2, FEATURE_VERSION, encodeState } from "./valueFeatures";
import { CARD_ZONES, encodeCardSlots } from "./cardSlots";

export type ValueNetWeights = {
  featureVersion: number;
  mean: number[];
  std: number[];
  /**
   * w は [出力][入力]。最後の層以外は ReLU を通す。
   * 同梱用に詰めたもの（scripts/nn/pack.py）は、w が float16（リトルエンディアン）を base64 にした文字列で、out・inp に形を持つ。
   */
  layers: ({ w: number[][]; b: number[] } | { out: number; inp: number; w: string; b: number[] })[];
  /**
   * カード埋め込み（試し、scripts/nn/train.py --embed）。table[0] は空き、table[i] は vocab[i-1] のカードのベクトル。
   * ai/cardSlots.ts の枠のカードをゾーンごとに足して 1/sqrt(枠の数) 倍し、標準化した特徴の後ろにつないで最初の層に入れる。
   * 同梱用に詰めたもの（pack.py）は table が float16 の base64 文字列。
   */
  embed?: { dim: number; zones: [string, number][]; vocab: string[]; table: number[][] | string };
};

/** 勝つ確率の logit をこの倍率で手書き評価と同じくらいの幅にする（勝ち負けが決まった盤面の ±100000 よりは十分小さい）。 */
const LOGIT_SCALE = 5_000;

export type ValueNet = {
  /** `playerId` がこの盤面から勝つ確率。 */
  winProbability(state: GameState, playerId: PlayerId): number;
  /** evaluateState の代わりに使う値（勝ち負けが決まっていない盤面だけ）。 */
  evaluate(state: GameState, playerId: PlayerId): number;
  /** encodeState の出力から logit を出す（学習側との突き合わせ用）。 */
  logitFromFeatures(features: Float32Array): number;
  /** 特徴とカードの枠（ai/cardSlots.ts の順のカード ID、空きは ""）から logit を出す（学習側との突き合わせ用）。 */
  logitFromCards(features: Float32Array, cardIds: readonly string[]): number;
};

export function createValueNet(weights: ValueNetWeights): ValueNet {
  // FEATURE_VERSION 2 の重み（デッキタイプの列が無い）は、先頭の FEATURE_DIM_V2 列だけを見る。
  const legacy = weights.featureVersion === 2 && FEATURE_VERSION === 3;
  if (weights.featureVersion !== FEATURE_VERSION && !legacy) {
    throw new Error(`value net was trained on FEATURE_VERSION ${weights.featureVersion}, engine has ${FEATURE_VERSION}`);
  }
  const dim = legacy ? FEATURE_DIM_V2 : FEATURE_DIM;
  if (weights.mean.length !== dim) throw new Error(`value net expects ${weights.mean.length} features, engine has ${dim}`);
  const mean = Float32Array.from(weights.mean);
  const invStd = Float32Array.from(weights.std, (s) => 1 / s);
  const raw = weights.layers.map((l) =>
    typeof l.w === "string"
      ? { out: l.b.length, inp: (l as { inp: number }).inp, w: decodeFloat16(l.w), b: Float32Array.from(l.b) }
      : { out: l.b.length, inp: l.w[0]!.length, w: Float32Array.from(l.w.flat()), b: Float32Array.from(l.b) },
  );

  const embed = weights.embed;
  if (embed && JSON.stringify(embed.zones) !== JSON.stringify(CARD_ZONES)) throw new Error("value net card zones differ from ai/cardSlots.ts");
  const vocab = new Map((embed?.vocab ?? []).map((id, i) => [id, i + 1]));
  const table = embed ? (typeof embed.table === "string" ? decodeFloat16(embed.table) : Float32Array.from(embed.table.flat())) : new Float32Array(0);
  const embDim = embed?.dim ?? 0;
  const inputDim = dim + embDim * CARD_ZONES.length;

  // 速くするための並べ替え（2026-12-17、深い読みの時間の約 3 割がこの計算だった）: 重みを [入力][出力] の順に並べ替え、
  // 0 でない入力ごとに出力の列をまとめて足す（メモリを順に読む）。足す順（入力の番号の順）・倍精度で足して層ごとに
  // float32 に丸めるのは前と同じなので、結果は前の計算と 1 ビットも変わらない（変わると同じ seed でも選ぶ手が変わる）。
  const layers = raw.map((l) => {
    const wt = new Float32Array(l.inp * l.out);
    for (let o = 0; o < l.out; o++) for (let i = 0; i < l.inp; i++) wt[i * l.out + o] = l.w[o * l.inp + i]!;
    return { out: l.out, inp: l.inp, wt, b: l.b };
  });
  const width = Math.max(inputDim, ...layers.map((l) => Math.max(l.inp, l.out)));
  // 計算用の作業領域（呼び出しごとに作らない。中で他の評価を呼ばないので使い回せる）。
  const bufA = new Float32Array(width);
  const bufB = new Float32Array(width);
  const acc = new Float64Array(width);

  /** slots: ai/cardSlots.ts の枠（この net の語彙の番号、0 は空き）。 */
  const logitFromInputs = (features: Float32Array, slots: Uint16Array | null): number => {
    let x = bufA;
    let y = bufB;
    x.fill(0, 0, inputDim);
    for (let i = 0; i < dim; i++) x[i] = (features[i]! - mean[i]!) * invStd[i]!;
    if (embed && slots) {
      let k = 0;
      CARD_ZONES.forEach(([, n], z) => {
        const base = dim + z * embDim;
        const scale = 1 / Math.sqrt(n);
        for (let s = 0; s < n; s++) {
          const id = slots[k + s]!;
          if (id === 0) continue;
          const row = id * embDim;
          for (let d = 0; d < embDim; d++) x[base + d]! += table[row + d]! * scale;
        }
        k += n;
      });
    }
    for (let li = 0; li < layers.length; li++) {
      const { out, inp, wt, b } = layers[li]!;
      for (let o = 0; o < out; o++) acc[o] = b[o]!;
      // 0 の入力（ReLU で 0 になった中間の値が多い）は足しても変わらないので飛ばす。
      for (let i = 0; i < inp; i++) {
        const v = x[i]!;
        if (v === 0) continue;
        const base = i * out;
        for (let o = 0; o < out; o++) acc[o]! += wt[base + o]! * v;
      }
      const relu = li < layers.length - 1;
      for (let o = 0; o < out; o++) {
        const s = acc[o]!;
        y[o] = relu && s < 0 ? 0 : s;
      }
      const t = x;
      x = y;
      y = t;
    }
    return x[0]!;
  };
  const logitFromFeatures = (features: Float32Array) => logitFromInputs(features, null);
  const indexOf = (id: string) => vocab.get(id) ?? 0;
  const logit = (state: GameState, playerId: PlayerId) =>
    logitFromInputs(encodeState(state, playerId), embed ? encodeCardSlots(state, playerId, indexOf) : null);

  return {
    winProbability: (state, playerId) => 1 / (1 + Math.exp(-logit(state, playerId))),
    evaluate: (state, playerId) => logit(state, playerId) * LOGIT_SCALE,
    logitFromFeatures,
    logitFromCards: (features, cardIds) => logitFromInputs(features, Uint16Array.from(cardIds, (id) => (id ? indexOf(id) : 0))),
  };
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** base64 の float16 列を Float32Array にする（atob の無い実行環境でも動くよう自前で読む）。 */
function decodeFloat16(text: string): Float32Array {
  const lookup = new Uint8Array(128);
  for (let i = 0; i < BASE64.length; i++) lookup[BASE64.charCodeAt(i)] = i;
  const clean = text.replace(/=+$/, "");
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (lookup[clean.charCodeAt(i)]! << 18) | (lookup[clean.charCodeAt(i + 1)]! << 12) | (lookup[clean.charCodeAt(i + 2) || 65]! << 6) | lookup[clean.charCodeAt(i + 3) || 65]!;
    if (o < bytes.length) bytes[o++] = n >> 16;
    if (o < bytes.length) bytes[o++] = (n >> 8) & 255;
    if (o < bytes.length) bytes[o++] = n & 255;
  }
  const out = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const h = bytes[2 * i]! | (bytes[2 * i + 1]! << 8);
    const sign = h & 0x8000 ? -1 : 1;
    const exp = (h >> 10) & 0x1f;
    const frac = h & 0x3ff;
    out[i] = exp === 0 ? sign * frac * 2 ** -24 : exp === 31 ? (frac ? NaN : sign * Infinity) : sign * (1 + frac / 1024) * 2 ** (exp - 15);
  }
  return out;
}
