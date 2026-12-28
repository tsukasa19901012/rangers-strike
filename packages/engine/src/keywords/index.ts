import { rmChaseVehicleCandidate } from "../rules/rm/rm2Fields";
import { hasUnnamedRule } from "@rangers-strike/cards";
import type { CardInstance, GameState, PendingChase, PlayerId } from "../types/game";
import { cardHasGrantKeyword } from "../dsl/promotedKeywordBridge";
import { getDefinition } from "../core/catalog";
import { findInZone, opponent } from "../core/helpers";
import { cardHasKeyword, playerHasChaseUnitInField } from "./cardKeywords";
import { battleChaseVehicleIds, buildPendingChaseFromIntent } from "./chase";
import { findRiddenVehicleInField } from "./ride";
import { unitHasWing } from "../rules/wingNow";

export type { PendingChase, WingBattleRule, CommanderZoneRule } from "../types/keywords";
export {
  applyPassChase,
  applyResolveChase,
  buildPendingChaseFromIntent,
  buildPendingChaseOnVehicleDestroyed,
  listValidChaseVehicleIds,
} from "./chase";
export {
  applyRegisterHoldToCard,
  canRegisterUnit,
  cardHasRegisterKeyword,
  unitHasRegister,
} from "./registerReaction";
export {
  attachRideForBattleEntry,
  attachRideIfEligible,
  applyMountRide,
  canMountRideIntoBattle,
  canRiderMountVehicle,
  findMountedVehicle,
  findRiddenVehicleInField,
  findRideVehicleForRider,
  restoreMountedVehicleIfMistakenlyDiscarded,
  sanitizeUnitLeavingField,
  rushCardsForDisplay,
  battleCardsForDisplay,
} from "./ride";
export {
  defenderCanMorphAgainstRush,
  featuresExactlyMatch,
  listMorphReplacementCandidates,
} from "./morph";
export {
  applyMorphSwap,
  listMorphReactors,
  openMorphReactionWindow,
  passMorphReaction,
  resolveMorphReplacementChoice,
} from "./morphReaction";
export {
  applyActiveFeatureMorphSwap,
  applyKamenRideMorphSwap,
  beginKamenRideMorphChoice,
  isKamenRideMorphTargetValid,
  listActiveMorphCandidatesByEffectName,
  resolveKamenRideMorphChoice,
} from "./activeMorph";
export {
  blastBypassesRushAdditionalCondition,
  breakerBlocksEffectTarget,
  breakerBlocksSameNameRush,
  canWingAttackFromRush,
  canHoldForWing,
  applyHoldForWing,
  canCancelWingHold,
  applyCancelWingHold,
  prepareWingUnitReturnedToRush,
  resetWingUnitForReuse,
  wingTurnBlocksStrike,
  rideOffBlocksStrike,
  applyNoStrikeAfterRideOff,
  crossReducedNumber,
  crossReductionFor,
  crossShiftLeftOf,
  crossValueForCard,
  isBloodVesselStrikeActive,
  parseTaxisCategory,
  scrumBlocksAttack,
  taxisSpFloor,
} from "./battleKeywords";

/** チェイス: ライド中ユニットが離場するとき乗り換え可能。 */
export function canInitiateChase(
  state: GameState,
  ownerPlayerId: PlayerId,
  leavingCard: CardInstance,
): boolean {
  if (!leavingCard.mountedOnInstanceId) return false;
  if (!cardHasKeyword(state.definitions, leavingCard.cardId, "chase")) return false;
  if (!playerHasChaseUnitInField(state, ownerPlayerId)) return false;

  const rider = findInZone(state.players[ownerPlayerId], "rush", leavingCard.instanceId)
    ?? findInZone(state.players[ownerPlayerId], "battle", leavingCard.instanceId);
  if (!rider) return false;

  const vehicle = findRiddenVehicleInField(
    state,
    ownerPlayerId,
    leavingCard.mountedOnInstanceId,
  );
  if (!vehicle) return false;

  // RM-020 電子星獣ドル・RM-023 スクーパー（ビークルとして扱うユニットカード）も乗り換え先にできる（rules/rm/rm2Fields.ts）。
  const unmounted = state.players[ownerPlayerId].rush.filter(
    (c) =>
      rmChaseVehicleCandidate(state, ownerPlayerId, c, (id) => cardHasKeyword(state.definitions, id, "chase")) &&
      c.instanceId !== leavingCard.mountedOnInstanceId,
  );
  // R-KW-CHASE-02: バトルエリアにあるライドされていない自軍ビークルも乗り換え先になる（keywords/chase.ts）。
  return unmounted.length > 0 || battleChaseVehicleIds(state, ownerPlayerId, rider.card).length > 0;
}

/** @deprecated Use buildPendingChaseFromIntent */
export function buildPendingChase(
  state: GameState,
  ownerPlayerId: PlayerId,
  leavingCard: CardInstance,
  phasePlayerId: PlayerId,
): PendingChase | null {
  const fromZone =
    findInZone(state.players[ownerPlayerId], "rush", leavingCard.instanceId) ? "rush" : "battle";
  return buildPendingChaseFromIntent(state, {
    ownerPlayerId,
    instanceId: leavingCard.instanceId,
    fromZone,
    toZone: "discard",
    leavingCardId: leavingCard.cardId,
    phasePlayerId,
  });
}

/** ウイング: 自軍バトルが空でも、ウイング持ちユニットのみならストライク可能。 */
export function wingAllowsEmptyBattleStrike(
  state: GameState,
  playerId: PlayerId,
  striker: CardInstance,
): boolean {
  if (!unitHasWing(state, playerId, striker)) {
    return false;
  }
  const battle = state.players[playerId].battle;
  if (battle.length === 0) return true;
  return battle.length === 1 && battle[0]?.instanceId === striker.instanceId;
}

/** 敵ラッシュゾーンをアタック対象にできる別能力（※ウイング本体とは別）。 */
export function wingCanAttackEnemyRush(
  _state: GameState,
  _attackerPlayerId: PlayerId,
  attackerCardId: string,
): boolean {
  if (cardHasGrantKeyword(attackerCardId, "wing_attack_enemy_rush")) return true;
  return hasUnnamedRule(attackerCardId, "can_attack_enemy_rush_s");
}

/** コマンダーゾーンにカードがあるか。 */
export function hasActiveCommander(state: GameState, playerId: PlayerId): boolean {
  return (state.players[playerId].commander?.length ?? 0) > 0;
}

/** コマンダー破壊時の敗北判定（コマンダーゾーンが空になったとき）。 */
export function checkCommanderDefeat(
  state: GameState,
  ownerPlayerId: PlayerId,
  leavingCardId: string,
  fromZone: string,
): PlayerId | null {
  if (fromZone !== "commander") return null;
  const def = state.definitions[leavingCardId];
  if (def?.type !== "commander") return null;
  if ((state.players[ownerPlayerId].commander?.length ?? 0) > 0) return null;
  return opponent(ownerPlayerId);
}
