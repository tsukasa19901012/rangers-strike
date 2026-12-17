/**
 * RS-003 バトルダンス「常駐：自分のバトルフェイズ中、自軍のリリース状態のコマンドを2つホールドして、自軍Sユニットを1体ラッシュエリアに
 * 戻してもよい。戻したユニットはこのターン、再びバトルエリアに出られない。」
 *
 * - コマンドを指定した battle_dance_retreat（テスト・CPU・リリース状態のコマンドがちょうど2つのとき）は、その2つをホールドしてすぐ戻す。
 * - コマンドを指定しない battle_dance_retreat は、ホールドするコマンドを2つ選ぶ選択（select_command・selectCount 2）を開く。
 *   GUI はチェック式の窓で2つ選ぶ（2026-12-11 ユーザー要望: 「ホールドするコマンドは窓を出してチェック式で2つ選ぶ形にして欲しい」。
 *   それまではコマンドの組み合わせ × ユニットの数だけ行動が並んでいた）。選ばない（skip）ときは何もしない。
 * - ライド中のユニットは、ライドしているビークルと一緒にラッシュエリアに戻る（ライドしたまま。2026-12-11 報告: ジェイクロッサーに
 *   ライドしたブルービートを戻すと、ジェイクロッサーだけバトルエリアに残っていた）。
 * - 戻したあと RS-441【コサックダンス】の「自軍ユニットがバトルエリアからラッシュエリアに戻るたび」を誘発させる（同じ報告: 誘発しなかった）。
 */
import { isSmallUnitOnField } from "./unitNow";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { hasOperationEffect } from "../core/catalog";
import { findInZone, updatePlayer } from "../core/helpers";
import { buildLogEntry } from "../log/formatLog";
import { markBattleBlocked } from "./turnModifiers";
import { tryLegend3BattleToRush } from "./legend3/restrictions";
import { afterUnitsReturnedToRush } from "./legend1/set7NamedEffectsA";
import { xg2ReturnToRushBlocked } from "./xg2/xg2Fields";
import { openEffectChoice } from "./pendingChoices";
import { promoteDeferredBattleEntry } from "./battleEntry";

export const BATTLE_DANCE_HOLD_EFFECT_ID = "rs003_battle_dance_hold";

type Outcome = { state: GameState; log?: string } | { error: string };

/** バトルダンスで戻せる自軍の S ユニット（バトルエリア）。 */
export function battleDanceUnits(state: GameState, playerId: PlayerId): CardInstance[] {
  if (state.phase !== "battle") return [];
  const player = state.players[playerId];
  if (!hasOperationEffect(player, "battle_dance", state.definitions)) return [];
  if (xg2ReturnToRushBlocked(state, playerId)) return [];
  return player.battle.filter((card) => isSmallUnitOnField(state, card));
}

export function releasedCommandIds(state: GameState, playerId: PlayerId): string[] {
  return state.players[playerId].command.filter((c) => !c.commandHeld).map((c) => c.instanceId);
}

/** コマンド2つをホールドして S ユニットをラッシュエリアに戻す。 */
export function performBattleDanceRetreat(
  state: GameState,
  playerId: PlayerId,
  battleInstanceId: string,
  commandIds: readonly string[],
): Outcome {
  if (commandIds.length !== 2 || new Set(commandIds).size !== 2) return { error: "invalid_command_payment" };
  let nextPlayer = state.players[playerId];
  for (const commandInstanceId of commandIds) {
    const cmdFound = findInZone(nextPlayer, "command", commandInstanceId);
    if (!cmdFound || cmdFound.card.commandHeld) return { error: "invalid_command_payment" };
    nextPlayer = {
      ...nextPlayer,
      command: nextPlayer.command.map((c) => (c.instanceId === commandInstanceId ? { ...c, commandHeld: true, mothershipHold: false } : c)),
    };
  }

  const found = findInZone(nextPlayer, "battle", battleInstanceId);
  if (!found || !isSmallUnitOnField(state, found.card)) return { error: "invalid_target" };

  const vehicleId = found.card.mountedOnInstanceId;
  const vehicle = vehicleId ? nextPlayer.battle.find((c) => c.instanceId === vehicleId) : undefined;
  const moving = new Set([found.card.instanceId, ...(vehicle ? [vehicle.instanceId] : [])]);
  const battle = nextPlayer.battle.filter((c) => !moving.has(c.instanceId));
  nextPlayer = markBattleBlocked(
    { ...nextPlayer, battle, rush: [...nextPlayer.rush, ...(vehicle ? [vehicle] : []), found.card] },
    found.card.instanceId,
  );

  let next: GameState = { ...state, ...updatePlayer(state, playerId, nextPlayer) };
  next = tryLegend3BattleToRush(next, playerId, found.card, playerId);
  next = afterUnitsReturnedToRush(next, playerId, [found.card.instanceId], playerId);
  return { state: next, log: buildLogEntry(playerId, "battle_dance", "RS-003", state.definitions) };
}

/** ホールドするコマンドを2つ選ぶ選択を開く（チェック式の窓）。 */
export function openBattleDanceHoldChoice(state: GameState, playerId: PlayerId, battleInstanceId: string): Outcome {
  const found = findInZone(state.players[playerId], "battle", battleInstanceId);
  if (!found || !isSmallUnitOnField(state, found.card)) return { error: "invalid_target" };
  const ids = releasedCommandIds(state, playerId);
  if (ids.length < 2) return { error: "invalid_command_payment" };
  const choice: PendingEffectChoice = {
    playerId,
    phasePlayerId: playerId,
    effectId: BATTLE_DANCE_HOLD_EFFECT_ID,
    sourceCardId: "RS-003",
    kind: "select_command",
    validInstanceIds: ids,
    selectCount: 2,
    selectedInstanceIds: [],
    optional: true,
    battleDanceUnitInstanceId: battleInstanceId,
  };
  return { state: openEffectChoice(state, choice) };
}

export function isBattleDanceChoiceEffect(effectId: string): boolean {
  return effectId === BATTLE_DANCE_HOLD_EFFECT_ID;
}

function close(state: GameState, pending: PendingEffectChoice): GameState {
  return { ...state, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId };
}

/** 1つずつ選び、2つそろったらホールドして戻す。 */
export function tryResolveBattleDanceChoice(state: GameState, playerId: PlayerId, instanceId: string): Outcome | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.playerId !== playerId || !isBattleDanceChoiceEffect(pending.effectId)) return null;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const selected = [...(pending.selectedInstanceIds ?? []), instanceId];
  if (selected.length < 2) {
    return {
      state: {
        ...state,
        pendingEffectChoice: { ...pending, selectedInstanceIds: selected, validInstanceIds: pending.validInstanceIds.filter((id) => !selected.includes(id)) },
      },
    };
  }
  const closed = close(state, pending);
  const out = performBattleDanceRetreat(closed, playerId, pending.battleDanceUnitInstanceId ?? "", selected);
  if ("error" in out) return { state: promoteDeferredBattleEntry(closed) };
  return { state: out.state.pendingEffectChoice ? out.state : promoteDeferredBattleEntry(out.state), log: out.log };
}

/** 選ばない: 何もしない（コマンドはホールドしない・ユニットも戻さない）。 */
export function trySkipBattleDanceChoice(state: GameState, playerId: PlayerId): Outcome | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.playerId !== playerId || !isBattleDanceChoiceEffect(pending.effectId)) return null;
  return { state: promoteDeferredBattleEntry(close(state, pending)) };
}
