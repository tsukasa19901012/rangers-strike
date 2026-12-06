// デッキタイプ（アーキタイプ）の判定と、タイプごとの盤面評価の重み（試し、2026-12-02 ユーザー「デッキタイプでプレイングを変える」）。
// 判定は /mnt/project-files/deck-types/classify.py（v5）と同じ: デッキ 40 枚あたりの該当カード枚数を、730 デッキの平均と標準偏差（MU_SD）で
// z にして、z ≥ 1 の型を多い順に最大 3 つ。自分のデッキの中身だけを見る（相手のデッキは見ない）。
import type { GameState, PlayerId } from "../types/game";
import { getDefinition, parsePowerCost } from "../core/catalog";
import type { EvalWeights } from "./scoring";

type Def = NonNullable<ReturnType<typeof getDefinition>>;

const FEAT: Record<string, (d: Def) => boolean> = {
  速攻: (d) => d.type === "unit" && parsePowerCost(d.powerCost) <= 2 && (d.bp ?? 0) >= 1000,
  ビートダウン: (d) => d.type === "unit" && parsePowerCost(d.powerCost) >= 3 && parsePowerCost(d.powerCost) <= 5 && (d.bp ?? 0) >= 3000,
  ストライク特化: (d) => /ストライクできる|もう一度ストライク|SP2|SP3|SP\+|ストライクしたとき|ストライクするとき|「SP1」になる|SP1になる|アタックされない/.test(d.text ?? ""),
  コントロール: (d) => /敵軍[^。]*ユニット[^。]*(撃破|捨札にする|ダメージにして置く|持ち主のパワーゾーンに)/.test(d.text ?? ""),
  ロック: (d) =>
    /敵軍パワー[^。]*(捨札|ウラ|ホールド|コマンドゾーン)|敵軍パワーゾーン(から|の)|相手は自分自身のパワーゾーン|敵軍コマンド[^。]*(ホールド|捨札)|敵軍ユニットは[^。]*バトルエリアに出られない/.test(d.text ?? ""),
  ランプ: (d) => /自軍パワー(ゾーン)?に(置|送)|自軍山札の上から[^。]*パワー/.test(d.text ?? ""),
  捨札活用: (d) => /自軍捨札/.test(d.text ?? ""),
  バレット: (d) => /自軍山札を見て|山札から[^。]*選/.test(d.text ?? ""),
  テンポ: (d) => /敵軍[^。]*手札に戻/.test(d.text ?? ""),
  耐久: (d) => (d.text ?? "").includes("レジスト") || (d.text ?? "").includes("※カウンター"),
  リソース: (d) => /ドロー|手札に加え/.test(d.text ?? ""),
};
/** classify.py v5 で 730 デッキから出した平均と標準偏差（40 枚あたり）。 */
const MU_SD: Record<string, [number, number]> = {
  速攻: [8.492, 4.582],
  ビートダウン: [15.076, 6.114],
  ストライク特化: [4.094, 3.283],
  コントロール: [10.234, 5.714],
  ロック: [2.206, 2.551],
  ランプ: [1.154, 2.198],
  捨札活用: [3.967, 3.666],
  バレット: [4.412, 3.664],
  テンポ: [0.606, 1.283],
  耐久: [3.719, 3.669],
  リソース: [5.919, 3.464],
};
const SUPPORT = new Set(["バレット", "リソース", "耐久", "テンポ"]);

const cache = new WeakMap<object, Partial<Record<PlayerId, readonly string[]>>>();

const zCache = new WeakMap<object, Partial<Record<PlayerId, Map<string, number>>>>();

/** 型ごとの z（40 枚あたりの該当枚数を 730 デッキの平均・標準偏差で割ったもの）。 */
function deckZ(state: GameState, playerId: PlayerId): Map<string, number> {
  const byPlayer = zCache.get(state.definitions) ?? {};
  const hit = byPlayer[playerId];
  if (hit) return hit;
  const p = state.players[playerId];
  const all = [...p.deck, ...p.hand, ...p.rush, ...p.battle, ...p.power, ...p.command, ...p.operation, ...p.discard];
  for (const c of all) for (const st of c.stackedCards ?? []) all.push(st);
  const defs = all.map((c) => getDefinition(state.definitions, c.cardId)).filter((d): d is Def => !!d);
  const n = Math.max(1, defs.length);
  const z = new Map<string, number>();
  for (const [t, f] of Object.entries(FEAT)) {
    let v = (defs.filter(f).length * 40) / n;
    if (t === "コントロール") v += (defs.filter((d) => /敵軍[^。]*ユニット[^。]*ダメージにして置く/.test(d.text ?? "")).length * 40) / n;
    if (t === "バレット") {
      const counts = new Map<string, number>();
      for (const d of defs) counts.set(d.id, (counts.get(d.id) ?? 0) + 1);
      v += [...counts.values()].filter((c) => c <= 1).length * 0.5;
    }
    const [mu, sd] = MU_SD[t]!;
    z.set(t, (v - mu) / sd);
  }
  byPlayer[playerId] = z;
  zCache.set(state.definitions, byPlayer);
  return z;
}

/** 自分のデッキのタイプ（主タイプが先頭）。勝ち筋の型が無ければ先頭は「グッドスタッフ」。 */
export function deckArchetypes(state: GameState, playerId: PlayerId): readonly string[] {
  const byPlayer = cache.get(state.definitions) ?? {};
  const hit = byPlayer[playerId];
  if (hit) return hit;
  const z = [...deckZ(state, playerId)];
  let picks = z.filter(([, s]) => s >= 1).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
  if (!picks.some((t) => !SUPPORT.has(t))) picks = ["グッドスタッフ", ...picks.slice(0, 2)];
  byPlayer[playerId] = picks;
  cache.set(state.definitions, byPlayer);
  return picks;
}

/** 価値ネットの入力にするデッキタイプの列（ai/valueFeatures.ts の最後に付く）。型ごとの重み（主タイプ 1、副タイプ 0.5）と z/3。 */
export const ARCHETYPE_TYPES = ["グッドスタッフ", ...Object.keys(FEAT)] as const;
export const ARCHETYPE_FEATURE_NAMES: readonly string[] = [
  ...ARCHETYPE_TYPES.map((t) => `self_arch_${t}`),
  ...Object.keys(FEAT).map((t) => `self_archz_${t}`),
];
const vectorCache = new WeakMap<object, Partial<Record<PlayerId, Float32Array>>>();

/** 自分のデッキのタイプの列（ARCHETYPE_FEATURE_NAMES の順）。デッキの中身だけで決まるので対戦ごとに 1 度だけ数える。 */
export function archetypeVector(state: GameState, playerId: PlayerId): Float32Array {
  const byPlayer = vectorCache.get(state.definitions) ?? {};
  const hit = byPlayer[playerId];
  if (hit) return hit;
  const types = deckArchetypes(state, playerId);
  const z = deckZ(state, playerId);
  const out = new Float32Array(ARCHETYPE_FEATURE_NAMES.length);
  ARCHETYPE_TYPES.forEach((t, i) => {
    const at = types.indexOf(t);
    out[i] = at < 0 ? 0 : at === 0 ? 1 : 0.5;
  });
  Object.keys(FEAT).forEach((t, i) => (out[ARCHETYPE_TYPES.length + i] = Math.max(-2, Math.min(3, (z.get(t) ?? 0) / 3))));
  byPlayer[playerId] = out;
  vectorCache.set(state.definitions, byPlayer);
  return out;
}

/**
 * タイプごとに強める評価項目（倍率）。主タイプは 1 倍、副タイプは半分の強さで掛ける。
 * 速攻＝相手へのダメージとストライク、ビートダウン＝自軍の場、ストライク特化＝ストライクの見込み、コントロール＝敵の場を減らす、
 * ロック＝敵のパワーを減らす、ランプ＝自軍パワー、耐久＝被ダメージと敵のストライクの脅威、テンポ＝敵のラッシュエリア、リソース＝手札。
 */
const PROFILE: Record<string, Partial<Record<keyof EvalWeights, number>>> = {
  速攻: { enemyDamage: 1.25, selfTotalStrike: 1.3, selfMaxStrike: 1.2 },
  ビートダウン: { selfBattle: 1.4, selfRush: 1.2, battleWidth: 1.4 },
  ストライク特化: { selfTotalStrike: 1.4, selfMaxStrike: 1.4, battleSelfStrike: 1.3 },
  コントロール: { enemyBattle: 1.5, enemyRush: 1.4, enemyStrikeThreat: 1.2 },
  ロック: { enemyPower: 1.6 },
  ランプ: { selfPower: 1.3 },
  耐久: { selfDamage: 1.2, enemyStrikeThreat: 1.3 },
  テンポ: { enemyRush: 1.3 },
  リソース: { selfHand: 0.4 },
};

const weightCache = new WeakMap<object, Partial<Record<PlayerId, { base: EvalWeights; w: EvalWeights }>>>();

/** 自分のデッキタイプで重みを掛けた評価の重み。 */
export function archetypeWeights(state: GameState, playerId: PlayerId, base: EvalWeights): EvalWeights {
  const byPlayer = weightCache.get(state.definitions) ?? {};
  const hit = byPlayer[playerId];
  if (hit && hit.base === base) return hit.w;
  const w: EvalWeights = { ...base };
  deckArchetypes(state, playerId).forEach((t, i) => {
    const strength = (i === 0 ? 1 : 0.5) * Number(process.env.ARCH_SCALE ?? 1);
    for (const [k, m] of Object.entries(PROFILE[t] ?? {})) {
      const key = k as keyof EvalWeights;
      (w[key] as number) *= 1 + (m! - 1) * strength;
    }
  });
  byPlayer[playerId] = { base, w };
  weightCache.set(state.definitions, byPlayer);
  return w;
}
