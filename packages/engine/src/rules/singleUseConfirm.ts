import type { PendingEffectChoice } from "../types/game";

/**
 * 「〜してもよい」の確認で、「行う」が選択肢1つ（"accept" か効果の id）だけのもの。
 *
 * その1つを選ぶことと確定（confirm_effect_choice）は同じ処理なので、合法手には選ぶほうだけを出す。両方を出していた間は、画面に
 * 「発動する」と「選択を確定」が並んでいた（RS-142・RS-384・RS-387・RS-389。2026-12-24 のユーザー指示で片方にした）。
 * 前の記録や、窓が開いたままの対戦のために、確定は今も受け付ける（core/legalActions.ts isLegalActionBase）。
 */
export function isSingleUseConfirm(pending: PendingEffectChoice | undefined): boolean {
  if (!pending || pending.kind !== "confirm" || !pending.optional) return false;
  const ids = pending.validInstanceIds;
  return ids.length === 1 && (ids[0] === "accept" || ids[0] === pending.effectId);
}
