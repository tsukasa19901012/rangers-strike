import { unitFeatures } from "./addedFeatures";
import type { GameState, PlayerId } from "../types/game";
import { getDefinition } from "../core/catalog";
import { findInZone } from "../core/helpers";
import { cardHasGrantKeyword } from "../dsl/promotedKeywordBridge";
import { hasTurnRuleModifier } from "../core/scopedModifiers";
import { buildLogEntry } from "../log/formatLog";
import { noteEnterHandled } from "./zoneTransits";
import { tryLeaveField } from "./operationCounters";
import { rk5ImaginContractSuppresses } from "./rk/rk5Fields";

/** RK-242 タッグ等: イマジンの撃破テキスト無効化（将来の常駐効果用）。 */
export const IMAGIN_DESTROY_ON_ENTER_SUPPRESSED = "imagin_destroy_on_enter_suppressed";

export function cardHasDestroyOnEnterBattle(cardId: string): boolean {
  return cardHasGrantKeyword(cardId, "destroy_on_enter_battle");
}

function isDestroyOnEnterBattleSuppressed(
  state: GameState,
  playerId: PlayerId,
  cardId: string,
  instanceId: string,
): boolean {
  // RK-088 イマジンとの契約（重ねたユニットが自軍エリアにある間。rules/rk/rk5Fields.ts）。
  const entering = findInZone(state.players[playerId], "battle", instanceId)?.card;
  if (entering && rk5ImaginContractSuppresses(state, playerId, entering)) return true;
  const features = entering ? unitFeatures(state, playerId, entering) : getDefinition(state.definitions, cardId)?.features ?? [];
  if (!features.includes("イマジン")) return false;
  return hasTurnRuleModifier(
    state.players[playerId],
    IMAGIN_DESTROY_ON_ENTER_SUPPRESSED,
  );
}

/** バトル進入の tail 後: 「※バトルエリアに出たとき撃破される」を解決する。 */
export function applyDestroyOnEnterBattle(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  phasePlayerId: PlayerId,
): { state: GameState; logs: string[] } {
  const player = state.players[playerId];
  const found = findInZone(player, "battle", instanceId);
  if (!found) return { state, logs: [] };

  if (!cardHasDestroyOnEnterBattle(found.card.cardId)) {
    return { state, logs: [] };
  }

  // 効果で出した直後に処理済み（destroyOnEnterAfterEffectPlacement）。その場に留まったユニットを2度撃破しない。
  if (state.enterDestroyDoneIds?.includes(instanceId)) return { state, logs: [] };

  if (isDestroyOnEnterBattleSuppressed(state, playerId, found.card.cardId, instanceId)) {
    return { state, logs: [] };
  }

  const leaveResult = tryLeaveField(state, {
    ownerPlayerId: playerId,
    instanceId,
    fromZone: "battle",
    toZone: "discard",
    leavingCardId: found.card.cardId,
    phasePlayerId,
  });

  // 別の選択が開いていると deferred になるが、撃破そのものは済んでいることがある（効果で出した選択の解決中に呼んだとき）。
  // バトルエリアに残っているときだけ、撃破を待っている（ログは撃破したときに出る）。
  if (leaveResult.deferred && findInZone(leaveResult.state.players[playerId], "battle", instanceId)) {
    return { state: leaveResult.state, logs: [] };
  }

  return {
    state: leaveResult.state,
    logs: [
      buildLogEntry(
        playerId,
        "enter_battle",
        found.card.cardId,
        state.definitions,
        "destroy_on_enter_battle",
      ),
    ],
  };
}

/**
 * 効果でユニットをバトルエリアに出した直後に呼ぶ: 「※これはバトルエリアに出たとき撃破される」を解決し、ログを足す。
 * 「出したユニットの効果は発動しない」効果（RS-194【ビートハンマー】・RS-351【ニューレッドビュート】・XG2-049 等）でも
 * ※では撃破される（grnrngr/faq-rider-2 RK-142 Q1・Q2）。ここで処理したユニットは、あとで「バトルエリアに出たとき」の効果
 * （rules/effectEnteredBattle.ts）を発動させるときに、もう一度は撃破しない（enterDestroyDoneIds）。
 *
 * 2026-12-18 X の報告「ダイナロボでコマンドのキンタロスをバトルエリアに読んだ際撃破されませんでした」。効果で敵軍のユニットを出す
 * カードの多く（RS-049・RS-108・RS-135・RS-141・RS-351・RS-658・PK-008・RK-074・RM-012・XG1-004・XG2-049）で同じだった。
 */
export function destroyOnEnterAfterEffectPlacement(
  state: GameState,
  ownerId: PlayerId,
  instanceIds: readonly string[],
  phasePlayerId: PlayerId,
): GameState {
  let next = state;
  for (const id of instanceIds) {
    const placed = findInZone(next.players[ownerId], "battle", id)?.card;
    if (placed && cardHasDestroyOnEnterBattle(placed.cardId)) next = noteEnterHandled(next, "enter_destroy", ownerId, placed);
    const r = applyDestroyOnEnterBattle(next, ownerId, id, phasePlayerId);
    next = r.logs.length > 0 ? { ...r.state, log: [...r.state.log, ...r.logs] } : r.state;
  }
  return next;
}
