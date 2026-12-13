import type { CardInstance, GameState, PendingChase, PlayerId } from "../types/game";
import { rk9EnemyKeywordsNullified } from "../rules/rk/rk9Fields";
import { getDefinition } from "../core/catalog";
import { buildSimpleLogEntry } from "../log/formatLog";
import { findInZone, updatePlayer } from "../core/helpers";
import {
  finalizeLeaveReaction,
  type LeaveIntent,
} from "../rules/operationCounters";
import { cardHasKeyword, playerHasChaseUnitInField } from "./cardKeywords";
import { prepareWingUnitReturnedToRush } from "./battleKeywords";
import { canRiderMountVehicle, findRiddenVehicleInField } from "./ride";
import { rmChaseVehicleCandidate } from "../rules/rm/rm2Fields";

function chaseVehicleCandidate(state: GameState, playerId: PlayerId, card: CardInstance): boolean {
  return rmChaseVehicleCandidate(state, playerId, card, (id) => cardHasKeyword(state.definitions, id, "chase"));
}

export function listValidChaseVehicleIds(
  state: GameState,
  pending: PendingChase,
): string[] {
  const player = state.players[pending.chaserPlayerId];
  const allowBattleVehicle = pending.mode !== "vehicle_destroyed";
  return pending.validVehicleInstanceIds.filter((instanceId) => {
    if (!findInZone(player, "rush", instanceId) && !(allowBattleVehicle && findInZone(player, "battle", instanceId))) return false;
    const chaser = findInZone(player, pending.leaveIntent.fromZone, pending.chaserInstanceId);
    if (!chaser) return false;
    if (instanceId === chaser.card.mountedOnInstanceId) return false;
    return canRiderMountVehicle(state, pending.chaserPlayerId, chaser.card, instanceId, { allowBattleVehicle });
  });
}

export function applyResolveChase(
  state: GameState,
  pending: PendingChase,
  newVehicleInstanceId: string,
): { state: GameState; log: string } {
  if (pending.mode === "vehicle_destroyed") {
    return applyResolveVehicleChase(state, pending, newVehicleInstanceId);
  }

  const playerId = pending.chaserPlayerId;
  const player = state.players[playerId];
  const chaserZone = pending.leaveIntent.fromZone;

  const chaserFound = findInZone(player, chaserZone, pending.chaserInstanceId);
  const oldVehicleLocated = findRiddenVehicleInField(
    state,
    playerId,
    pending.targetInstanceId,
  );
  const newVehicle = findInZone(player, "rush", newVehicleInstanceId);
  const newBattleVehicle = newVehicle ? null : findInZone(player, "battle", newVehicleInstanceId);

  if (!chaserFound || !oldVehicleLocated || (!newVehicle && !newBattleVehicle)) {
    return { state, log: "" };
  }

  if (newBattleVehicle) {
    // ルール: R-KW-CHASE-02 — バトルエリアにあるライドされていないビークルにも乗り換えられる（atwiki/page-156
    // 「対象として適切ならばバトルエリアにあるビークルにライドできることもある」）。ビークルは動かず、
    // 乗り換えたユニットはそのビークルの並び（ビークルのすぐ後ろ）に入る。バトルエリアに「出た」扱いにはしない。
    const remounted = { ...chaserFound.card, mountedOnInstanceId: newVehicleInstanceId };
    const without = (zone: CardInstance[]) =>
      zone.filter((c) => c.instanceId !== pending.chaserInstanceId && c.instanceId !== pending.targetInstanceId);
    const battleWithout = without(player.battle);
    const vehicleIndex = battleWithout.findIndex((c) => c.instanceId === newVehicleInstanceId);
    const battle = [...battleWithout.slice(0, vehicleIndex + 1), remounted, ...battleWithout.slice(vehicleIndex + 1)];
    const nextPlayer = {
      ...player,
      battle,
      rush: without(player.rush),
      discard: [...player.discard, oldVehicleLocated.card],
    };
    const log = buildSimpleLogEntry(playerId, "resolve_chase", pending.chaserInstanceId);
    return {
      state: {
        ...state,
        pendingChase: undefined,
        activePlayer: pending.phasePlayerId,
        ...updatePlayer(state, playerId, nextPlayer),
        log: [...state.log, log],
      },
      log,
    };
  }
  if (!newVehicle) return { state, log: "" };

  const rushAfterVehicleRemoval = player.rush.filter(
    (c) => c.instanceId !== pending.targetInstanceId,
  );
  const chaserSource =
    chaserZone === "rush" ? rushAfterVehicleRemoval : player[chaserZone];
  const remountedChaser = prepareWingUnitReturnedToRush({
    ...chaserFound.card,
    mountedOnInstanceId: newVehicleInstanceId,
  });

  let nextPlayer: typeof player;
  if (chaserZone === "battle") {
    nextPlayer = {
      ...player,
      battle: player.battle.filter(
        (c) =>
          c.instanceId !== pending.chaserInstanceId &&
          c.instanceId !== pending.targetInstanceId,
      ),
      rush: [...rushAfterVehicleRemoval, remountedChaser],
      discard: [...player.discard, oldVehicleLocated.card],
    };
  } else if (chaserZone === "rush") {
    const updatedRush = chaserSource.map((c) =>
      c.instanceId === pending.chaserInstanceId ? remountedChaser : c,
    );
    nextPlayer = {
      ...player,
      rush: updatedRush,
      discard: [...player.discard, oldVehicleLocated.card],
    };
  } else {
    const updatedChaserZone = chaserSource.map((c) =>
      c.instanceId === pending.chaserInstanceId ? remountedChaser : c,
    );
    const zoneWithoutVehicle =
      oldVehicleLocated.zone === chaserZone
        ? updatedChaserZone.filter((c) => c.instanceId !== pending.targetInstanceId)
        : updatedChaserZone;
    nextPlayer = {
      ...player,
      rush: rushAfterVehicleRemoval,
      [chaserZone]: zoneWithoutVehicle,
      discard: [...player.discard, oldVehicleLocated.card],
    };
  }

  const log = buildSimpleLogEntry(playerId, "resolve_chase", pending.chaserInstanceId);

  return {
    state: {
      ...state,
      pendingChase: undefined,
      activePlayer: pending.phasePlayerId,
      ...updatePlayer(state, playerId, nextPlayer),
      log: [...state.log, log],
    },
    log,
  };
}

export function applyPassChase(state: GameState, pending: PendingChase): GameState {
  if (pending.mode === "vehicle_destroyed") {
    return applyPassVehicleChase(state, pending);
  }
  return finalizeLeaveReaction({ ...state, pendingChase: undefined }, pending.leaveIntent, false);
}

function findChaseRiderOnVehicle(
  state: GameState,
  ownerPlayerId: PlayerId,
  vehicleInstanceId: string,
): { card: CardInstance; zone: "rush" | "battle" } | null {
  const player = state.players[ownerPlayerId];
  for (const zone of ["rush", "battle"] as const) {
    for (const card of player[zone]) {
      if (
        card.mountedOnInstanceId === vehicleInstanceId &&
        cardHasKeyword(state.definitions, card.cardId, "chase")
      ) {
        return { card, zone };
      }
    }
  }
  return null;
}

/** ビークル破壊時: ライド中チェイスユニットの乗り換え窓。 */
export function buildPendingChaseOnVehicleDestroyed(
  state: GameState,
  intent: LeaveIntent,
): PendingChase | null {
  const def = getDefinition(state.definitions, intent.leavingCardId);
  if (def?.type !== "vehicle" || intent.toZone !== "discard" || intent.fromZone !== "rush") {
    return null;
  }
  // RK-175 新1号【ライダーキック】: このターン、敵軍ユニットのチェイスは無効（rules/rk/rk9Fields.ts）。
  if (rk9EnemyKeywordsNullified(state, intent.ownerPlayerId)) return null;
  if (!playerHasChaseUnitInField(state, intent.ownerPlayerId)) return null;

  const rider = findChaseRiderOnVehicle(state, intent.ownerPlayerId, intent.instanceId);
  if (!rider) return null;

  const player = state.players[intent.ownerPlayerId];
  const validVehicleInstanceIds = player.rush
    .filter(
      (c) =>
        chaseVehicleCandidate(state, intent.ownerPlayerId, c) &&
        c.instanceId !== intent.instanceId,
    )
    .map((c) => c.instanceId);
  if (validVehicleInstanceIds.length === 0) return null;

  return {
    chaserPlayerId: intent.ownerPlayerId,
    chaserInstanceId: rider.card.instanceId,
    targetPlayerId: intent.ownerPlayerId,
    targetInstanceId: intent.instanceId,
    phasePlayerId: intent.phasePlayerId,
    leaveIntent: intent,
    validVehicleInstanceIds,
    mode: "vehicle_destroyed",
  };
}

function applyResolveVehicleChase(
  state: GameState,
  pending: PendingChase,
  newVehicleInstanceId: string,
): { state: GameState; log: string } {
  const playerId = pending.chaserPlayerId;
  const player = state.players[playerId];
  const rider = findChaseRiderOnVehicle(state, playerId, pending.targetInstanceId);
  const oldVehicle = findInZone(player, "rush", pending.targetInstanceId);
  const newVehicle = findInZone(player, "rush", newVehicleInstanceId);
  if (!rider || !oldVehicle || !newVehicle) {
    return { state, log: "" };
  }

  const rushWithoutVehicle = player.rush.filter(
    (c) => c.instanceId !== pending.targetInstanceId,
  );
  const updatedZone = (rider.zone === "rush" ? rushWithoutVehicle : player[rider.zone]).map(
    (c) =>
      c.instanceId === rider.card.instanceId
        ? { ...c, mountedOnInstanceId: newVehicleInstanceId }
        : c,
  );

  const nextPlayer =
    rider.zone === "rush"
      ? {
          ...player,
          rush: updatedZone,
          discard: [...player.discard, oldVehicle.card],
        }
      : {
          ...player,
          rush: rushWithoutVehicle,
          [rider.zone]: updatedZone,
          discard: [...player.discard, oldVehicle.card],
        };

  const log = buildSimpleLogEntry(playerId, "resolve_chase", rider.card.instanceId);
  return {
    state: {
      ...state,
      pendingChase: undefined,
      activePlayer: pending.phasePlayerId,
      ...updatePlayer(state, playerId, nextPlayer),
      log: [...state.log, log],
    },
    log,
  };
}

function applyPassVehicleChase(state: GameState, pending: PendingChase): GameState {
  const playerId = pending.chaserPlayerId;
  const player = state.players[playerId];
  const rider = findChaseRiderOnVehicle(state, playerId, pending.targetInstanceId);
  const oldVehicle = findInZone(player, "rush", pending.targetInstanceId);
  if (!oldVehicle) {
    return { ...state, pendingChase: undefined, activePlayer: pending.phasePlayerId };
  }

  const rushWithoutVehicle = player.rush.filter(
    (c) => c.instanceId !== pending.targetInstanceId,
  );
  let nextPlayer = {
    ...player,
    rush: rushWithoutVehicle,
    discard: [...player.discard, oldVehicle.card],
  };

  if (rider) {
    const updatedZone = nextPlayer[rider.zone].map((c) =>
      c.instanceId === rider.card.instanceId
        ? { ...c, mountedOnInstanceId: undefined }
        : c,
    );
    nextPlayer = { ...nextPlayer, [rider.zone]: updatedZone };
  }

  return {
    ...state,
    pendingChase: undefined,
    activePlayer: pending.phasePlayerId,
    ...updatePlayer(state, playerId, nextPlayer),
  };
}

/**
 * チェイスの乗り換え先になる、バトルエリアにあるライドされていない自軍ビークル。
 * ルール: R-KW-CHASE-02（atwiki/page-156「対象として適切ならばバトルエリアにあるビークルにライドできることもある」）。
 * ライドできないビークルは入れない（使えないチェイスの選択を出さない）。
 */
export function battleChaseVehicleIds(state: GameState, playerId: PlayerId, rider: CardInstance): string[] {
  const owner = state.players[playerId];
  return owner.battle
    .filter(
      (c) =>
        c.instanceId !== rider.mountedOnInstanceId &&
        !c.mountedOnInstanceId &&
        getDefinition(state.definitions, c.cardId)?.type === "vehicle" &&
        !owner.battle.some((r) => r.mountedOnInstanceId === c.instanceId) &&
        canRiderMountVehicle(state, playerId, rider, c.instanceId, { allowBattleVehicle: true }),
    )
    .map((c) => c.instanceId);
}

export function buildPendingChaseFromIntent(
  state: GameState,
  intent: LeaveIntent,
): PendingChase | null {
  // RK-175 新1号【ライダーキック】: このターン、敵軍ユニットのチェイスは無効（rules/rk/rk9Fields.ts）。
  if (rk9EnemyKeywordsNullified(state, intent.ownerPlayerId)) return null;
  const owner = state.players[intent.ownerPlayerId];
  const found = findInZone(owner, intent.fromZone, intent.instanceId);
  if (!found?.card.mountedOnInstanceId) return null;

  const validVehicleInstanceIds = owner.rush
    .filter(
      (c) =>
        chaseVehicleCandidate(state, intent.ownerPlayerId, c) &&
        c.instanceId !== found.card.mountedOnInstanceId,
    )
    .map((c) => c.instanceId);
  validVehicleInstanceIds.push(...battleChaseVehicleIds(state, intent.ownerPlayerId, found.card));

  if (validVehicleInstanceIds.length === 0) return null;

  return {
    chaserPlayerId: intent.ownerPlayerId,
    chaserInstanceId: intent.instanceId,
    targetPlayerId: intent.ownerPlayerId,
    targetInstanceId: found.card.mountedOnInstanceId!,
    phasePlayerId: intent.phasePlayerId,
    leaveIntent: intent,
    validVehicleInstanceIds,
    mode: "rider_leave",
  };
}
