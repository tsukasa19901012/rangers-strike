/**
 * 手札から新しい常駐オペレーションを使ったとき、捨札にする自軍常駐をプレイヤーが選ぶ窓。
 *
 * 2026-12-29 の報告「常駐とタッグ常駐の2枚が常駐置き場に有る状態で、タッグ常駐を張り替えようと思ったら選択の余地なく常駐が
 * 剥がされてタッグ常駐2枚になってしまう。選べるようにしたい。」— いつも古い方を捨札にしていた。どちらを残してもよいのは、
 * 常駐が2枚あって、新しく置くカードか、いまの2枚ともがタッグのとき（rules/permanentOperation.ts residentDiscardCandidates）。
 *
 * 公式ルールは「元々あったものを捨札にしてから配置します」（atwiki/page-1296 A2）なので、配置する前に選ぶ。使うカードは選び終わるまで
 * 手札に置いたままにして、選んだあとに play_operation を続ける（core/applyAction.ts の後処理。RK-251 ゴルゴムの仕業の窓と同じ進め方）。
 * 効果で配置するとき（XG5-051【天の道】）の窓は rules/xg5/xg5cEffects.ts。
 */
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { openEffectChoice } from "./pendingChoices";
import { residentDiscardCandidates } from "./permanentOperation";
import { registerPromoChoice } from "./promo/promoRegistry";
import { close, logFor } from "./rm/rm1Effects";

export const RESIDENT_DISCARD_PICK_EFFECT_ID = "resident_discard_pick";

export type ResidentPlayOperation = NonNullable<NonNullable<PendingEffectChoice["residentPlaceMeta"]>["operation"]>;

/** 捨札にする常駐を選ぶ窓を開いた盤面。選ぶ必要がなければ（または選び終わっていれば）null。 */
export function openResidentDiscardPick(state: GameState, operation: ResidentPlayOperation, cardId: string): GameState | null {
  if (state.residentDiscardPick?.instanceId === operation.instanceId) return null;
  const ids = residentDiscardCandidates(state, operation.playerId, cardId);
  if (ids.length === 0) return null;
  return openEffectChoice(state, {
    playerId: operation.playerId,
    phasePlayerId: operation.playerId,
    effectId: RESIDENT_DISCARD_PICK_EFFECT_ID,
    sourceCardId: cardId,
    sourceInstanceId: operation.instanceId,
    kind: "select_unit",
    validInstanceIds: ids,
    selectCount: 1,
    selectedInstanceIds: [],
    optional: false,
    residentPlaceMeta: { incomingInstanceId: operation.instanceId, operation },
  });
}

registerPromoChoice(RESIDENT_DISCARD_PICK_EFFECT_ID, (state: GameState, playerId: PlayerId, instanceId: string) => {
  const pending = state.pendingEffectChoice!;
  const operation = pending.residentPlaceMeta?.operation;
  if (!operation) return { error: "invalid_target" };
  return {
    state: {
      ...close(state, pending),
      residentDiscardPick: { instanceId: operation.instanceId, discardInstanceId: instanceId, resume: operation },
    },
    log: logFor(state, playerId, pending.sourceCardId, `${RESIDENT_DISCARD_PICK_EFFECT_ID}:${instanceId}`),
  };
});
