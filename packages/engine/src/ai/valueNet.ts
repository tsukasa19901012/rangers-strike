// 学習した価値ネットワーク（scripts/nn/train.py が書いた JSON）で盤面を評価する（ロードマップ Phase 3〜4）。
// 外部ライブラリは使わず、全結合層の掛け算だけを行う（Vita でも動かすため）。
import type { GameState, PlayerId } from "../types/game";
import { FEATURE_DIM, FEATURE_DIM_V2, FEATURE_VERSION, encodeState } from "./valueFeatures";
import { CARD_ZONES, encodeCardSlots } from "./cardSlots";
import {
  BOARD_SCHEMA, EVENT_POOL_SCALE, EVENT_SCHEMA, FIELD_POOL_SCALE, FIELD_SCHEMA, FIELD_ZONES, GLOBAL_NAMES, GLOBAL_SCALE, PLAIN_SCALES, PLAIN_ZONES,
  encodeBoardTokens, type BoardTokens, type TokenColumn,
} from "./boardTokens";

/** 層の重み。w は [出力][入力]、または float16（リトルエンディアン）を base64 にした文字列（scripts/nn/pack.py。out・inp に形を持つ）。 */
export type LayerWeights = { w: number[][]; b: number[] } | { out: number; inp: number; w: string; b: number[] };

/**
 * 盤面を再現できる入力（ai/boardTokens.ts、scripts/nn/train_board.py）の重み。
 * plain はカードのベクトルを置き場ごとに足す。field・events は 1 件ごとに [カード, カード2, 種類, 効果, 残りの列] を 2 層（どちらも ReLU）に
 * 通して、置き場ごと（events はターンごと）に足す。最初の層には [標準化した特徴, globals, plain, field, events] の順につないで入れる。
 */
export type BoardWeights = {
  schema: unknown;
  /** table[0] は空き、table[i] は vocab[i-1] のカード。 */
  vocab: string[];
  cardDim: number;
  cards: number[][] | string;
  kindDim: number;
  kinds: number[][] | string;
  field: LayerWeights[];
  events: LayerWeights[];
};

export type ValueNetWeights = {
  featureVersion: number;
  mean: number[];
  std: number[];
  /** 最後の層以外は ReLU を通す。 */
  layers: LayerWeights[];
  /**
   * カード埋め込み（試し、scripts/nn/train.py --embed）。table[0] は空き、table[i] は vocab[i-1] のカードのベクトル。
   * ai/cardSlots.ts の枠のカードをゾーンごとに足して 1/sqrt(枠の数) 倍し、標準化した特徴の後ろにつないで最初の層に入れる。
   * 同梱用に詰めたもの（pack.py）は table が float16 の base64 文字列。
   */
  embed?: { dim: number; zones: [string, number][]; vocab: string[]; table: number[][] | string };
  /** 盤面を再現できる入力（embed とは一緒に使わない）。 */
  board?: BoardWeights;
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
  /** 特徴と盤面のトークン（カードは cardVocab の番号）から logit を出す（学習側との突き合わせ用）。 */
  logitFromTokens(features: Float32Array, tokens: BoardTokens, cardVocab: readonly string[]): number;
};

type Layer = { out: number; inp: number; w: Float32Array; b: Float32Array };
const readTable = (t: number[][] | string) => (typeof t === "string" ? decodeFloat16(t) : Float32Array.from(t.flat()));
const readLayer = (l: LayerWeights): Layer =>
  typeof l.w === "string"
    ? { out: l.b.length, inp: (l as { inp: number }).inp, w: decodeFloat16(l.w), b: Float32Array.from(l.b) }
    : { out: l.b.length, inp: l.w[0]!.length, w: Float32Array.from(l.w.flat()), b: Float32Array.from(l.b) };
/** 重みを [入力][出力] の順に並べ替える（0 でない入力の列だけを足せるように）。 */
function byInput(l: Layer): Float32Array {
  const wt = new Float32Array(l.inp * l.out);
  for (let o = 0; o < l.out; o++) for (let i = 0; i < l.inp; i++) wt[i * l.out + o] = l.w[o * l.inp + i]!;
  return wt;
}

type TokenNet = { dim: number; pools: number; addTo(x: Float32Array, base: number, data: Int16Array): void };

/** field・events の 1 件ずつを 2 層に通して足す計算。カード・種類の分は、最初の層を通した後の値を先に作っておく。 */
function createTokenNet(schema: readonly TokenColumn[], layers: readonly LayerWeights[], tables: { card: Float32Array; cardDim: number; kind: Float32Array; kindDim: number }, scale: number): TokenNet {
  const [l1, l2] = layers.map(readLayer) as [Layer, Layer];
  const w1 = byInput(l1);
  const w2 = byInput(l2);
  const H = l1.out;
  const D = l2.out;
  const stride = schema.length;
  // 列ごとの、最初の層の入力の始まり。先にカード・種類のベクトル、続けて残りの列（学習側 scripts/nn/board_net.py と同じ順）。
  let at = 0;
  const start = new Map<string, number>();
  const project = (table: Float32Array, dim: number, from: number) => {
    const n = table.length / dim;
    const out = new Float32Array(n * H);
    for (let r = 0; r < n; r++) for (let d = 0; d < dim; d++) {
      const v = table[r * dim + d]!;
      if (v !== 0) for (let h = 0; h < H; h++) out[r * H + h]! += v * w1[(from + d) * H + h]!;
    }
    return out;
  };
  const lookup = new Map<string, Float32Array>();
  for (const c of schema) {
    if (c.type !== "card" && c.type !== "kind") continue;
    const [table, dim] = c.type === "card" ? [tables.card, tables.cardDim] : [tables.kind, tables.kindDim];
    lookup.set(c.name, project(table, dim, at));
    at += dim;
  }
  for (const c of schema) {
    if (c.type === "card" || c.type === "kind") continue;
    start.set(c.name, at);
    at += c.type === "bits" ? c.names.length : "n" in c ? c.n : 1;
  }
  if (at !== l1.inp || l1.out !== l2.inp) throw new Error(`value net token layer expects ${l1.inp} inputs, engine has ${at}`);
  const poolCol = schema.findIndex((c) => c.type === "pool");
  const h1 = new Float64Array(H);
  const h2 = new Float64Array(D);
  const addRow = (table: Float32Array, row: number, v: number) => {
    const base = row * H;
    for (let h = 0; h < H; h++) h1[h]! += table[base + h]! * v;
  };
  const steps = schema.map((c) => ({ c, from: start.get(c.name) ?? 0, table: lookup.get(c.name) }));
  return {
    dim: D,
    pools: (schema[poolCol] as { n: number }).n,
    addTo(x, base, data) {
      for (let i = 0; i < data.length; i += stride) {
        for (let h = 0; h < H; h++) h1[h] = l1.b[h]!;
        for (let k = 0; k < stride; k++) {
          const v = data[i + k]!;
          const { c, from, table } = steps[k]!;
          if (table) {
            if (v !== 0) addRow(table, v, 1);
          } else if (c.type === "num") {
            if (v !== 0) addRow(w1, from, v * c.scale);
          } else if (c.type === "bits") {
            for (let bit = 0; v >> bit !== 0; bit++) if ((v >> bit) & 1) addRow(w1, from + bit, 1);
          } else addRow(w1, from + v, 1);
        }
        for (let d = 0; d < D; d++) h2[d] = l2.b[d]!;
        for (let h = 0; h < H; h++) {
          const v = h1[h]!;
          if (v <= 0) continue;
          for (let d = 0; d < D; d++) h2[d]! += w2[h * D + d]! * v;
        }
        const to = base + data[i + poolCol]! * D;
        for (let d = 0; d < D; d++) if (h2[d]! > 0) x[to + d]! += h2[d]! * scale;
      }
    },
  };
}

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
  const raw = weights.layers.map(readLayer);

  const embed = weights.embed;
  if (embed && JSON.stringify(embed.zones) !== JSON.stringify(CARD_ZONES)) throw new Error("value net card zones differ from ai/cardSlots.ts");
  const vocab = new Map((embed?.vocab ?? []).map((id, i) => [id, i + 1]));
  const table = embed ? readTable(embed.table) : new Float32Array(0);
  const embDim = embed?.dim ?? 0;

  const board = weights.board;
  if (board && JSON.stringify(board.schema) !== JSON.stringify(BOARD_SCHEMA)) throw new Error("value net board schema differs from ai/boardTokens.ts");
  if (board && embed) throw new Error("value net has both embed and board");
  const boardVocab = new Map((board?.vocab ?? []).map((id, i) => [id, i + 1]));
  const cardDim = board?.cardDim ?? 0;
  const cardTable = board ? readTable(board.cards) : new Float32Array(0);
  const tables = board && { card: cardTable, cardDim, kind: readTable(board.kinds), kindDim: board.kindDim };
  const fieldNet = board && createTokenNet(FIELD_SCHEMA, board.field, tables!, FIELD_POOL_SCALE);
  const eventNet = board && createTokenNet(EVENT_SCHEMA, board.events, tables!, EVENT_POOL_SCALE);
  const plainAt = dim + GLOBAL_NAMES.length;
  const fieldAt = plainAt + PLAIN_ZONES.length * cardDim;
  const eventsAt = fieldAt + FIELD_ZONES.length * (fieldNet?.dim ?? 0);
  const inputDim = board ? eventsAt + eventNet!.pools * eventNet!.dim : dim + embDim * CARD_ZONES.length;
  if (raw[0]!.inp !== inputDim) throw new Error(`value net expects ${raw[0]!.inp} inputs, engine has ${inputDim}`);

  // 速くするための並べ替え（2026-12-17、深い読みの時間の約 3 割がこの計算だった）: 重みを [入力][出力] の順に並べ替え、
  // 0 でない入力ごとに出力の列をまとめて足す（メモリを順に読む）。足す順（入力の番号の順）・倍精度で足して層ごとに
  // float32 に丸めるのは前と同じなので、結果は前の計算と 1 ビットも変わらない（変わると同じ seed でも選ぶ手が変わる）。
  const layers = raw.map((l) => ({ out: l.out, inp: l.inp, wt: byInput(l), b: l.b }));
  const width = Math.max(inputDim, ...layers.map((l) => Math.max(l.inp, l.out)));
  // 計算用の作業領域（呼び出しごとに作らない。中で他の評価を呼ばないので使い回せる）。
  const bufA = new Float32Array(width);
  const bufB = new Float32Array(width);
  const acc = new Float64Array(width);

  /** slots: ai/cardSlots.ts の枠（この net の語彙の番号、0 は空き）。 */
  const logitFromInputs = (features: Float32Array, slots: Uint16Array | null, tokens: BoardTokens | null = null): number => {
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
    if (tokens) {
      for (let i = 0; i < tokens.globals.length; i++) x[dim + i] = tokens.globals[i]! * GLOBAL_SCALE;
      for (let i = 0; i < tokens.plain.length; i += 2) {
        const base = plainAt + tokens.plain[i]! * cardDim;
        const row = tokens.plain[i + 1]! * cardDim;
        const scale = PLAIN_SCALES[tokens.plain[i]!]!;
        for (let d = 0; d < cardDim; d++) x[base + d]! += cardTable[row + d]! * scale;
      }
      fieldNet!.addTo(x, fieldAt, tokens.field);
      eventNet!.addTo(x, eventsAt, tokens.events);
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
  const boardIndexOf = (id: string) => boardVocab.get(id) ?? 0;
  const logit = (state: GameState, playerId: PlayerId) =>
    logitFromInputs(
      encodeState(state, playerId),
      embed ? encodeCardSlots(state, playerId, indexOf) : null,
      board ? encodeBoardTokens(state, playerId, boardIndexOf) : null,
    );

  return {
    winProbability: (state, playerId) => 1 / (1 + Math.exp(-logit(state, playerId))),
    evaluate: (state, playerId) => logit(state, playerId) * LOGIT_SCALE,
    logitFromFeatures,
    logitFromCards: (features, cardIds) => logitFromInputs(features, Uint16Array.from(cardIds, (id) => (id ? indexOf(id) : 0))),
    logitFromTokens: (features, tokens, cardVocab) => {
      const map = (data: Int16Array, stride: number, columns: number[]) =>
        data.map((v, i) => (columns.includes(i % stride) ? (v > 0 ? boardIndexOf(cardVocab[v - 1]!) : 0) : v));
      const cardColumns = (schema: readonly TokenColumn[]) => schema.flatMap((c, i) => (c.type === "card" ? [i] : []));
      // 語彙に無いカードは、plain では書かれない（encodeBoardTokens と同じ）。番号 0 は 0 ベクトルなので残っていても変わらない。
      return logitFromInputs(features, null, {
        ...tokens,
        plain: map(tokens.plain, 2, [1]),
        field: map(tokens.field, FIELD_SCHEMA.length, cardColumns(FIELD_SCHEMA)),
        events: map(tokens.events, EVENT_SCHEMA.length, cardColumns(EVENT_SCHEMA)),
      });
    },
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
