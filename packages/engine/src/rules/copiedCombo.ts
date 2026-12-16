/**
 * 「（ほかのカードの）NCまたはRCの効果を、このユニットの効果として発動する」— コピーの共通処理。
 * XG3-041 ディケイドCF【通りすがりの仮面ライダー】・XG3-075【ファイナルカメンアタックフォームライド】・XG5-079【ライダーカード】で使う。
 *
 * NC・RC の効果は DSL だけでなく、効果テーブル（getNumberComboEffect / getRidingComboEffect）やカード固有の処理
 * （例: RK-135 ドレイクMF【潜行捜索】は DSL の riding_combo の grant_keyword、レガシーの NC は applyLegacyNumberComboEffect）でも
 * 実装されている。コピー元の DSL だけを探すと、それ以外の実装の効果は「発動する」を選んでも何も起きなかった（2026-12-14 報告、共有 TEm9GAQD）。
 * ふつうの NC・RC と同じ入口（applyNumberComboEffect / resolveRidingComboOnRideOff）に、カード ID だけをコピー元に替えた
 * このユニットを渡して解決する（RS-421 アカレッド・RS-590 クエスター・レイと同じやり方）。
 */
import { getNumberComboEffect } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { getDefinition } from "../core/catalog";
import { applyNumberComboEffect } from "./numberComboEffects";
import { resolveRidingComboOnRideOff } from "./ridingComboEffects";
import { RIDE_OFF_RC_MARK } from "./legend1/set7NamedEffectsD";
import type { ComboOutcome } from "./comboTypes";

export type CopiedComboKind = "nc" | "rc";

/** 場のユニットがこのターンに発動したのは RC か（ライドオフで RC を発動した印、または印刷のナンバーが RC）。それ以外は NC。 */
export function firedComboKind(state: GameState, unit: CardInstance): CopiedComboKind {
  if ((unit.activatedNcEffects ?? []).includes(RIDE_OFF_RC_MARK)) return "rc";
  return getDefinition(state.definitions, unit.cardId)?.comboNumber === "RC" ? "rc" : "nc";
}

/** copiedCardId の NC／RC の効果を、self（場のこのユニット）の効果として発動する。 */
export function fireCopiedCombo(
  state: GameState,
  playerId: PlayerId,
  self: CardInstance,
  copiedCardId: string,
  kind: CopiedComboKind,
): ComboOutcome {
  const borrowed: CardInstance = { ...self, cardId: copiedCardId };
  return kind === "nc"
    ? applyNumberComboEffect(state, playerId, borrowed, getNumberComboEffect(copiedCardId))
    : resolveRidingComboOnRideOff(state, playerId, borrowed);
}
