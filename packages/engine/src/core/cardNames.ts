import type { CardDefinition } from "@rangers-strike/cards";
import { fusionMaterialAliasNames, fusionMaterialAliasRequiresNoOwnL } from "@rangers-strike/cards";

/**
 * 同名カード判定（カードデータの名前は印刷名なので、そのまま比べる）。
 * glossary「2nd」: カードテキストや種類が異なっても同名カードとして扱う。
 */
export function sameCardName(
  a: string | undefined,
  b: string | undefined,
): boolean {
  if (!a || !b) return false;
  return a === b;
}

/**
 * カード名と「※これは「X」としてつかえる」の別名（XG1-070 ディケイド カブトRF 等）。
 * 「これは「○○」として使える。」は山札・手札・エリア・ゾーン・常駐置き場・捨札などの全ての場で常に有効で、特定のカード名を指定する効果の対象になる
 * （atwiki/page-1668 Q1）。「※自軍Lユニットがなければ、…」（XG6-018）の条件つき別名は場の状態が要るので含めない（rules/zord.ts fusionAliasUsable）。
 */
export function namesWithAliases(def: Pick<CardDefinition, "name" | "text"> | undefined): string[] {
  if (!def) return [];
  if (fusionMaterialAliasRequiresNoOwnL(def.text)) return [def.name];
  return [def.name, ...fusionMaterialAliasNames(def.text)];
}

/** カード名か「※これは「X」としてつかえる」の別名が name と同名か（sameCardName）。 */
export function hasNameOrAlias(def: Pick<CardDefinition, "name" | "text"> | undefined, name: string): boolean {
  return namesWithAliases(def).some((n) => sameCardName(n, name));
}

/**
 * 2枚のカードが、カード名か「※これは「X」としてつかえる」の別名のどれかで同名か。
 * 「同じカード名」「同じ名前」を比べる効果で使う（別名は山札・手札・捨札・場のどこでも有効。atwiki/page-1668 Q1・page-1739）。
 * 例: RS-057 マジレッド（「マジフェニックス」としてつかえる）と RS-576 マジフェニックスは同名。
 */
export function sharesCardName(
  a: Pick<CardDefinition, "name" | "text"> | undefined,
  b: Pick<CardDefinition, "name" | "text"> | undefined,
): boolean {
  if (!a || !b) return false;
  const bNames = namesWithAliases(b);
  return namesWithAliases(a).some((x) => bNames.some((y) => sameCardName(x, y)));
}

/** 追加条件などで「自軍「X」」と名前を指定するときの比較（空白・全角半角の違いだけを無視する完全一致）。 */
function normalizePartnerName(value: string): string {
  return value.normalize("NFKC").replace(/\s/g, "");
}

/**
 * 追加条件の「自軍「X」1体」等で名前が一致するか。カード名は完全一致で比べる（「名前に…を含む」は別の条件
 * discard_name_contains_unit）。例: 「仮面ライダーキバ」に「仮面ライダーキバ GF」は当てはまらない（atwiki/page-1247 コメント）。
 */
export function partnerNameMatches(name: string | undefined, partnerName: string): boolean {
  if (!name) return false;
  return normalizePartnerName(name) === normalizePartnerName(partnerName);
}
