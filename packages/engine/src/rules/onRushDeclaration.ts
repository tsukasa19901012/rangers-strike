/**
 * ユニット自身の「ラッシュしたとき」の効果が、発動を宣言するもの（「…してもよい」「発動できる」）か、必ず行うものか。
 *
 * RK-208 クレインオルフェノク激情態【迎撃の毒矢】の「その効果を実行する前に」は、相手が効果の発動を宣言した後
 * （grnrngr/faq-rider-3 RK-208 Q1・Q2「「発動」の宣言がなければ、その効果は実行されませんので…」）。XG7-059 トリガー・ドーパント
 * 【ゲームスタート……】の「その効果を発動するとき、それを実行する前に」も同じに読む。
 * - `declared`: 持ち主が使うかを決める。最初の選択に答えた（発動を宣言した）ところで止める側に聞く。
 * - `mandatory`: 必ず行う。宣言は無いので、実行する前に聞く。
 * - `none`: 「ラッシュしたとき」の効果が無い。聞かない。
 *
 * もとは DSL の on_rush の `optional` で決めていたが、これは「選択の窓に見送るボタンを出すか」等の都合で付いていて文面と合わず、
 * 47枚は相手が使うか決める前に聞いていた（2026-12-30）。文面との対応は sweep/onRushDeclarationAllCards.test.ts が全カードで見る。
 */
import { listDslEffectsForTrigger } from "../dsl/effectLookup";

export type OnRushDeclaration = "none" | "declared" | "mandatory";

/** DSL の on_rush は強制だが、文面は「…してもよい」「発動できる」。 */
const DECLARED: ReadonlySet<string> = new Set([
  "RK-113", "RK-136", "RK-150", "RK-154", "RK-287", "RK-319",
  "RS-088", "RS-136", "RS-177", "RS-397", "RS-439", "RS-612", "RS-620", "RS-621", "RS-688",
  "XG1-056", "XG2-018", "XG2-051", "XG2-087",
  "XG3-027", "XG3-035", "XG3-037", "XG3-038", "XG3-039", "XG3-050", "XG3-076", "XG3-081", "XG3-083", "XG3-090",
  "XG4-026", "XG4-096", "XG5-030", "XG5-051", "XG6-009", "XG6-012",
  "XG7-001", "XG7-002", "XG7-003", "XG7-004", "XG7-005", "XG7-009", "XG7-046", "XG7-051", "XG7-053", "XG7-060", "XG7-061", "XG7-062",
]);

/**
 * RK-198「相手は1枚ドローしてもよい」: 決めるのは相手で、持ち主は発動を選べない（DSL は任意）。
 * RS-128・RS-129 バイオジェットの※「これをラッシュしたとき、自軍パワーゾーンに…捨札にする」: DSL の on_rush を持たない（rules/legend3/rushEffects.ts）。
 */
const MANDATORY: ReadonlySet<string> = new Set(["RK-198", "RS-128", "RS-129"]);

/**
 * DSL の on_rush はあるが、「ラッシュしたとき」の効果ではない。
 * RK-121「これをラッシュしたターン」、XG2-060・XG5-061〜063「これをラッシュするとき、ラッシュエリアに出すかわりに」、XG4-008「…Lユニットをラッシュするとき」。
 */
const NOT_ON_RUSH: ReadonlySet<string> = new Set(["RK-121", "XG2-060", "XG4-008", "XG5-061", "XG5-062", "XG5-063"]);

export function onRushDeclaration(cardId: string): OnRushDeclaration {
  if (NOT_ON_RUSH.has(cardId)) return "none";
  if (MANDATORY.has(cardId)) return "mandatory";
  if (DECLARED.has(cardId)) return "declared";
  const effects = listDslEffectsForTrigger(cardId, "on_rush");
  if (effects.length === 0) return "none";
  return effects.some((e) => !e.optional) ? "mandatory" : "declared";
}
