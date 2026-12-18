/**
 * 「数字を1つ宣言する」「必要パワーの数字を宣言（解答）させる」で選べる数字。
 *
 * 宣言できる数字に上限はない（RS-460 花忍者ラン: atwiki/page-823 Q1/A1「2桁以上であっても宣言できます」）。
 * 必要パワーの数字は 13（RM-016 スターピース）や 25（XP-021 ファイナルカメンアタックフォームライド）もある。
 * 画面の選択肢として 0・1〜50・999 を並べる（2026-12-18 ユーザー指定「1-50と999にしてもらえる？」「0も残す」）。
 * 必要パワー0のカードも多いので 0 は外さない。
 * 使う効果: RS-460【忍法花爆弾】、RK-135【潜行捜索】、XG2-069/XP-007【カウント】、RS-412【質問には回答を】、RS-493 の宣言。
 */
export const DECLARABLE_NUMBERS: readonly number[] = [0, ...Array.from({ length: 50 }, (_, i) => i + 1), 999];

export function declarableNumberIds(): string[] {
  return DECLARABLE_NUMBERS.map(String);
}
