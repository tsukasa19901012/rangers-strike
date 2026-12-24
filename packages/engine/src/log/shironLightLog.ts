import type { PlayerId } from "../types/game";

/** RS-013 シーロンの光の行の細目（rules/shironLight.ts・core/applyAction.ts）。 */
export const SHIRON_START = "start";
export const SHIRON_PICKED_PREFIX = "picked:";
export const SHIRON_RUSH_PREFIX = "rush:";
export const SHIRON_PASS_PREFIX = "pass:";
export const SHIRON_NOT_UNIT = "not_unit";

/**
 * RS-013 シーロンの光のログの行。相手が選んだカードは「選ばせ見せる」ので公開情報で、何が選ばれたかを書く（利用者の報告
 * 2026-12-24「相手が選んだカードが何かわからない」。前はどの行も「あなたの「シーロンの光」の効果」だけだった）。
 *
 * - `shiron_light|…|start` → 「あなたが「シーロンの光」を発動 → CPUがあなたの手札から1枚選ぶ」
 * - `shiron_light|…|picked:カード名` → 「CPUが「シーロンの光」であなたの手札から「X」を選んだ」
 * - `shiron_light|…|rush:カード名` → 「あなたは「シーロンの光」で「X」をラッシュしてよい」
 * - `shiron_light|…|pass:カード名` → 「あなたは「シーロンの光」で「X」をラッシュしなかった」
 * - `shiron_light|…|not_unit` → 「選ばれたのがユニットカードではないので、「シーロンの光」ではラッシュできない」
 *
 * 当てはまらない行（前の版のログの `picked`・カード名だけの行を含む）は null。
 */
export function formatShironLightLine(parts: readonly string[], labels: Readonly<Record<PlayerId, string>>): string | null {
  const [ownerId, action, , , detail] = parts as [PlayerId, string, string, string, string | undefined];
  if (action !== "shiron_light" || !detail) return null;
  const owner = labels[ownerId] ?? ownerId;
  const picker = labels[ownerId === "player1" ? "player2" : "player1"];
  if (detail === SHIRON_START) return `${owner}が「シーロンの光」を発動 → ${picker}が${owner}の手札から1枚選ぶ`;
  if (detail.startsWith(SHIRON_PICKED_PREFIX)) return `${picker}が「シーロンの光」で${owner}の手札から「${detail.slice(SHIRON_PICKED_PREFIX.length)}」を選んだ`;
  if (detail === SHIRON_NOT_UNIT) return "選ばれたのがユニットカードではないので、「シーロンの光」ではラッシュできない";
  if (detail.startsWith(SHIRON_RUSH_PREFIX)) return `${owner}は「シーロンの光」で「${detail.slice(SHIRON_RUSH_PREFIX.length)}」をラッシュしてよい`;
  if (detail.startsWith(SHIRON_PASS_PREFIX)) return `${owner}は「シーロンの光」で「${detail.slice(SHIRON_PASS_PREFIX.length)}」をラッシュしなかった`;
  return null;
}
