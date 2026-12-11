/**
 * 「※これが撃破されて捨札になったとき、自軍コマンドゾーンか自軍捨札から「X」のカードを1枚選び、自軍ラッシュエリアに出す」で、
 * 候補が 2 枚以上あるときの選択（XG3-099 ロボタックSM・XG7-063 シャークラーSM。rules/leaveEffects.ts の reanimateNamedToRush）。
 *
 * 候補はコマンドゾーンと捨札の両方から選べる（2026-12-11 全カードの撃破時の効果の掃き出しで、両方にあると捨札のものを
 * 選ばせずに出していたのを直した）。出すのは効果のラッシュ（必要パワー・追加条件を問わない）。選択の登録は
 * promo の選択の登録口（どのセットからでも使える汎用の登録）を使う。
 */
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import { registerPromoChoice } from "./promo/promoRegistry";
import { close, logFor, proceed, stripForZone } from "./rm/rm1Effects";
import { patchPlayer } from "./playerPatches";
import { openEffectChoice } from "./pendingChoices";

export const NAMED_REANIMATE_EFFECT_ID = "named_reanimate_command_or_discard";

/** 候補（自軍コマンドゾーン・自軍捨札のカード）から 1 枚選ぶ選択を開く（見送れない）。 */
export function openNamedReanimateChoice(
  state: GameState,
  ctx: { ownerPlayerId: PlayerId; phasePlayerId: PlayerId; cardId: string; instanceId?: string },
  ids: string[],
): GameState {
  const choice: PendingEffectChoice = {
    playerId: ctx.ownerPlayerId,
    phasePlayerId: ctx.phasePlayerId,
    sourceCardId: ctx.cardId,
    ...(ctx.instanceId ? { sourceInstanceId: ctx.instanceId } : {}),
    effectId: NAMED_REANIMATE_EFFECT_ID,
    kind: "select_unit",
    validInstanceIds: ids,
    selectCount: 1,
    optional: false,
  };
  return openEffectChoice(state, choice);
}

registerPromoChoice(NAMED_REANIMATE_EFFECT_ID, (state, playerId, instanceId) => {
  const pending = state.pendingEffectChoice!;
  const player = state.players[playerId];
  const card = player.command.find((c) => c.instanceId === instanceId) ?? player.discard.find((c) => c.instanceId === instanceId);
  if (!card) return { error: "invalid_target" };
  let next = patchPlayer(close(state, pending), playerId, (p) => ({
    ...p,
    command: p.command.filter((c) => c.instanceId !== instanceId),
    discard: p.discard.filter((c) => c.instanceId !== instanceId),
    rush: [...p.rush, { ...stripForZone(card), commandHeld: undefined }],
  }));
  const rushed = finalizeEffectRush(next, playerId, [instanceId], pending.phasePlayerId);
  next = { ...rushed.state, log: [...rushed.state.log, ...rushed.logs] };
  return { state: proceed(next, pending), log: logFor(state, playerId, pending.sourceCardId ?? "", `${NAMED_REANIMATE_EFFECT_ID}:${instanceId}`) };
});
