import type { PendingEffectChoice } from "../types/game";

/*
 * 同じ結果になる手を、画面に2つ並べないための判定。どちらも、合法手に出さなくなった手は今も受け付ける（前の記録と、窓が開いた
 * ままの対戦のため。core/legalActions.ts isLegalActionBase）。
 */

/**
 * 「〜してもよい」の確認で、「行う」が選択肢1つ（"accept" か効果の id）だけのもの。
 *
 * その1つを選ぶことと確定（confirm_effect_choice）は同じ処理なので、合法手には選ぶほうだけを出す。両方を出していた間は、画面に
 * 「発動する」と「選択を確定」が並んでいた（RS-142・RS-384・RS-387・RS-389。2026-12-24 のユーザー指示で片方にした）。
 */
export function isSingleUseConfirm(pending: PendingEffectChoice | undefined): boolean {
  // 山札の上をオモテにする前の確認（rules/revealGate.ts）の間は、確定が「発動する」。中の選択の選択肢はまだ選べない。
  if (!pending || pending.revealGate || pending.kind !== "confirm" || !pending.optional) return false;
  const ids = pending.validInstanceIds;
  return ids.length === 1 && (ids[0] === "accept" || ids[0] === pending.effectId);
}

/** 「好きな枚数選ぶ」の途中で、選び終えるための疑似 ID（xg6Common.ts の XG6_DONE・xg7cEffects.ts の CONFIRM）。 */
const FINISH_TOKENS = new Set(["xg6_done", "confirm"]);

/**
 * 「好きな枚数選ぶ」の途中の選び終える手か。確定（confirm_effect_choice）と同じ処理なので、確定を出せるときは合法手に出さない。
 *
 * 両方を出していた間は、1枚選んだあとの画面に「選択を確定」と「選ぶ: 選ぶのを終える」（XG7-051 は「決定」）が並んでいた
 * （XG6-004・XG6-050・XG7-051。同じ部品を使う XG6-010・XG6-046・XG6-049・XG6-056 も。2026-12-24 のユーザー指示で片方にした）。
 */
export function isFinishToken(pending: PendingEffectChoice, instanceId: string): boolean {
  return !pending.revealGate && pending.kind !== "confirm" && pending.mayConfirm === true && (pending.selectedInstanceIds?.length ?? 0) > 0 && FINISH_TOKENS.has(instanceId);
}

/**
 * 「好きな枚数選ぶ」（上の疑似 ID を使う7枚）で、1枚以上選んだ途中か。
 *
 * この途中の見送り（skip_effect_choice）は、選んだカードのまま効果を行う＝確定と同じ処理なので、合法手に出さない。「選ばない」と
 * 出していた間は、押すと選んだカードに効果が出ていた（XG6-004 で2枚選んで「選ばない」→ 2点ダメージ。2026-12-24 のユーザー指示
 * 「選ばないも消して」）。1枚も選んでいないときの「選ばない」は、効果を使わない手として残す。
 */
export function isMidMultiPick(pending: PendingEffectChoice | undefined): boolean {
  return !!pending && pending.validInstanceIds.some((id) => isFinishToken(pending, id));
}
