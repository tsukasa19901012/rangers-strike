import { isSameCardIdentity } from "@rangers-strike/cards";
import { leaveAlreadyCleared, passHeldLeave } from "./leaveHoldState";
import { dropDestroyedFromChoices } from "./battleDestroyStep";
import { shuffleCards } from "../core/deckShuffle";
import { categoriesBeforeLeaving } from "./traitsBeforeLeaving";
import { fieldNamedTextLive } from "./namedTextLive";
import { promoNegatesUnnamedText } from "./promo/promoHooks";
import { destroyOnEnterAfterEffectPlacement } from "./destroyOnEnterBattle";
import { collectCallLeadFieldUnits } from "./callLead";
import { uncountHungerShuffle } from "../log/hungerShuffleLog";
import { isSmallUnitOnField, isUnitNow } from "./unitNow";
import { afterCommandCardsLeft } from "./commandLeaveRefill";
import { magiTicketCounterCandidates, stageMagiTicket } from "./magiTicketStage";
import { applyXg5AttackLostToDiscard, applyXg5AttackWin, applyXg5MutualDestroy, XG5_CONFINE_WINDOW_EFFECT_ID } from "./xg5/xg5Core";
import { xg5BattleUsesPrintedBp } from "./xg5/xg5Fields";
import { rm2AfterBattle } from "./rm/rm2Effects";
import { xg1aAfterBattle } from "./xg1/xg1aEffects";
import { applyXg3OnBattleDestroy, openXg3BeforeBattle, openXg3StayOnLeave } from "./xg3/xg3Effects";
import { isRm1LeaveCounterCard, rm1LeaveCounterConditionMet } from "./rm/rm1Effects";
import { triConcordVanishSource } from "./legend1/set8NamedEffectsC";
import { isRk5BattleCounterCard, rk5BattleCounterConditionMet } from "./rk/rk5UnitEffects";
import { applyRk6AfterUnitLeft, rk6IsNonCraneOrphnoch } from "./rk/rk6UnitEffects";
import { openRk7RengelSubstitute } from "./rk/rk7UnitEffects";
import { rk2RaiaDiscardCandidates, rk2VenomDestroys } from "./rk/rk2UnitEffects";
import { rk3BattleValues, tryOpenRk3BattleChoice } from "./rk/rk3UnitEffects";
import { openGekiryuDraw } from "./xg2/xg2Effects";
import { applyXg2AfterUnitLeft, openXg2LeaveStay, tryOpenXg2BattleChoice, xg2BattleCounterConditionMet } from "./xg2/xg2Effects";
import { rk4OnAttackWin } from "./rk/rk4UnitEffects";
import { isRk9BattleCounterCard, rk9AfterBattle, rk9BattleCounterConditionMet, rk9OnAttackWin, rk9WinButDestroyed } from "./rk/rk9UnitEffects";
import { rk15WinButDestroyed } from "./rk/rk15UnitEffects";
import { rk16OnBattleDestroy } from "./rk/rk16UnitEffects";
import { applyXg4AfterUnitLeft, isXg4BattleCounterCard, xg4BattleCounterConditionMet, xg4DestroyedToDeckInstead, xg4OnAttackWin, xg4OnBattleDestroy, xg4ShuffleInto } from "./xg4/xg4Effects";
import { resolveRk13Kick, rk13OnAttackWin, rk13OnBattleDestroy } from "./rk/rk13UnitEffects";
import { openXg6StayOnLeave, xg6OnAttackWin } from "./xg6/xg6Hooks";
import { xg6WinButDestroyed } from "./xg6/xg6Fields";
import { rk13BattleUsesPrintedBp, rk13BlocksResist, rk13PrintedBp } from "./rk/rk13Fields";
import { rk10OnAttackWin } from "./rk/rk10UnitEffects";
import { rk11KyosukeWinButDestroyed } from "./rk/rk11Fields";
import { openRk12SurviveStay } from "./rk/rk12UnitEffects";
import { isXg7RushCounterCard, openXg7AfterUnitLeft, openXg7LeaveStay, xg7OnAttackWin, xg7RushCounterConditionMet } from "./xg7/xg7Effects";
import { xg7AdjustLeaveIntent, xg7BlocksResist } from "./xg7/xg7Fields";
import { openLiveCommentaryStay, openLoyaltyToEmperor } from "./legend1/set7NamedEffectsA";
import { openKuugaStayOnLeave } from "./legend1/otherLinesNamedEffects";
import {
  openDeathStingerChoice,
  openMirageKnuckleChoice,
  reflectBarrierDestroysWinner,
} from "./legend1/set4NamedEffects";
import { applyProminenceShower, openDaiganganKen } from "./legend1/set6NamedEffectsB";
import type { Category } from "@rangers-strike/cards";
import { getConditionalNamedEffect } from "@rangers-strike/cards";
import { startSagasSniperChoice } from "./pendingChoices";
import { getCardEffect, winButDestroyedVsSp1 } from "@rangers-strike/cards";
import type {
  CardInstance,
  GameState,
  BattleDefendedContext,
  BattleDestroyFx,
  BattleWonContext,
  MutualDestructionMeta,
  PendingBattle,
  PendingLeave,
  PendingRush,
  PendingStrike,
  PlayerId,
  PlayerState,
} from "../types/game";
import { COMMAND_ZONE_MAX } from "../types/game";
import { applyDamageToPlayer } from "./damagePayment";
import { unitFeatures } from "./addedFeatures";
import { addTurnRuleModifier } from "../core/scopedModifiers";
import {
  allCategoriesExistInCommandZone,
  canPlayOperationExceptCommandHold,
  cardCategories,
  cardName,
  effectiveBp,
  getDefinition,
  hasHeldCommandForCategories,
  hasOperationEffect,
  hasReleasedCommandForCategories,
  parsePowerCost,
} from "../core/catalog";
import { countReleasedCommands, hasCommandForCardUse } from "./restrictions";
import { findInZone, leaveCommandZone, opponent, performDeckDraws, removeAt, takeFromDeckTop, turnPlayerOf, updatePlayer } from "../core/helpers";
import { drawToDiscardFromDeck } from "./pendingChoices";
import { emitUnitLeftZoneAndResolve } from "../events/emitUnitLeftZone";
import { emitMaterialsLeftField } from "./fieldLeaveQueue";
import { resolveDestroyedFactEffects } from "./leaveEffects";
import {
  beginDestroyTriggerHold,
  drainDeferredDestroyTriggers,
  endDestroyTriggerHold,
  queueMirageKnuckle,
} from "./destroyTriggerQueue";
import { getCostWindowMetadata, isCostWindowSatisfied } from "../core/costWindow";
import { buildLogEntry } from "../log/formatLog";
import { noteLeaveStarted, recordCardMove, withEffectBattleScope } from "../log/effectScope";
import { currentShuffleEpoch } from "../core/deckShuffle";
import { resolveDestroyerDamageByText } from "./destroyerTextEffects";
import {
  applyRk1DestroyerDamage,
  isRk1BattleCounterCard,
  isRk1LeaveCounterCard,
  rk1BattleCounterConditionMet,
  rk1LeaveCounterConditionMet,
  rk1WinButDestroyed,
  rk1ZoneCardFeatures,
} from "./rk/rk1NamedEffects";
import { finishBattleEntryIf, restorePhaseActivePlayerUnlessBlocked } from "./battleEntry";
import {
  attackerBlocksDefenderCounters,
  battleAttackerBpBonus,
  battleDefenderBp,
  resolveFocusedBreakthroughDamage,
  unitQualifiesForFocusedBreakthrough,
  resolveBlackCondorDestroyDamage,
  hasBattleNcEffect,
} from "./namedUnitEffects";
import { findCardOwner } from "./fieldLookup";
import { canOfferRegister, toPendingRegister } from "./resist";
import { strikeDamageFor } from "./combo";
import { effectiveRushAdditionalCondition } from "./rushAdditionalCondition";
import { opponentInfiniteChainBlocks } from "./turnModifiers";
import { shouldBattleDestroyToPower } from "./turnModifierBridge";
import { returnFusionPartnersFromDiscard } from "./fusionReturn";
import { applyBlueBadosLifeSword, applyMaximumPenetration, openRedBoot, resolveLegend3OnBattleWin } from "./legend3/destroyEffects";
import { shouldMedicalRescueToPower } from "./legend2/fieldEffects";
import {
  shouldOfferToPowerOnDestroy,
  startToPowerOnDestroyChoice,
} from "./toPowerOnDestroy";
import { emitBattleDeclaredAndResolve } from "../events/emitBattleDeclared";
import {
  buildPendingChaseFromIntent,
  buildPendingChaseOnVehicleDestroyed,
  canInitiateChase,
  restoreMountedVehicleIfMistakenlyDiscarded,
  sanitizeUnitLeavingField,
} from "../keywords";
import { findFieldInstanceByKeyword } from "../dsl/fieldKeywords";
import { openCityGuardiansSubstitute } from "./legend1/set5NamedEffectsA";
import { sharesCardName } from "../core/cardNames";

function findUnitInRushOrBattle(
  player: PlayerState,
  instanceId: string,
): { zone: "rush" | "battle"; index: number; card: CardInstance } | null {
  for (const zone of ["battle", "rush"] as const) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index >= 0) return { zone, index, card: player[zone][index]! };
  }
  return null;
}

function markUnitBattleActed(player: PlayerState, instanceId: string): PlayerState {
  for (const zone of ["battle", "rush"] as const) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index < 0) continue;
    return {
      ...player,
      [zone]: player[zone].map((c) =>
        c.instanceId === instanceId ? { ...c, battleActed: true } : c,
      ),
    };
  }
  return player;
}
import { tryResolveDslTriggeredEffects } from "../dsl/triggerResolver";
import { magiMotherSubstitutes, openKasumoShieldChoice, openRaigekiZanChoice } from "./legend1/set5NamedEffects";
import { openBatLeeChoice } from "./legend1/set7NamedEffectsD";
import { applySet8BAfterUnitLeft } from "./legend1/set8NamedEffectsB";
import { registerBattlePendingResolver } from "../events/listeners/battleDeclaredListener";
import { openPromoTriggers, promoOnBattleDestroy, promoStayOnLeave } from "./promo/promoRegistry";
import { fieldUnitSpBlank } from "./legend3/fieldEffects";
import { fieldUnitPowerCost } from "./fieldUnitPowerCost";
import { unitHasWing } from "./wingNow";

function isEnemyTurn(state: GameState, counterPlayerId: PlayerId): boolean {
  return state.activePlayer !== counterPlayerId;
}

function categoriesInclude(
  categories: Category | Category[],
  target: Category,
): boolean {
  const list = Array.isArray(categories) ? categories : [categories];
  return list.includes(target);
}

function isWildBeastUnit(state: GameState, ownerId: PlayerId, instanceId: string, cardId: string): boolean {
  if (getDefinition(state.definitions, cardId)?.type !== "unit") return false;
  return categoriesBeforeLeaving(state, ownerId, instanceId, cardId).includes("WB");
}

/** 超シールド進化 — WB味方を撃破する代わりにシールドを捨てる。 */

/**
 * 「※これは敵軍ターン中、〜を持つユニットとバトルしたときバトルに勝っても撃破される」の相手側の条件。
 * 通常は「SP1以上のユニット」（ストライクできるユニット）。RS-315 バクレンオーは
 * 「特徴「人型」を持つユニット」で判定する（atwiki/page-440。SP は問わない）。
 */
function winDestroyOpponentQualifies(
  state: GameState,
  selfCardId: string,
  opponentCard: CardInstance,
  opponentOwner: PlayerId,
): boolean {
  const text = state.definitions[selfCardId]?.text ?? "";
  const feature = text.match(/※これは敵軍ターン中、特徴「([^」]+)」を持つユニットとバトルしたとき/)?.[1];
  if (feature) return unitFeatures(state, opponentOwner, opponentCard).includes(feature);
  // 「※これは敵軍ターン中、ウイングを持つユニットとバトルしたとき…」（XG6-030）。
  if (/※これは敵軍ターン中、ウイングを持つユニットとバトルしたとき/.test(text)) {
    return unitHasWing(state, opponentOwner, opponentCard);
  }
  // 「SP1以上のユニット」は SP の数字だけで決める（ストライクできるかどうかではない）。分数 SP・※タクスは並びが成立している間 SP1
  // （rules/fractionalSp.ts）。ストライクできない制限（RS-370・RM-018 等）があっても SP1 以上なら当てはまる。
  return strikeDamageFor(state.definitions, opponentCard, state, opponentOwner) >= 1;
}

export function findSuperShieldSubstitute(
  state: GameState,
  intent: LeaveIntent,
): string | undefined {
  if (intent.toZone !== "discard" || intent.superShieldDeclined) return undefined;
  if (intent.notDestruction) return undefined;
  if (!isWildBeastUnit(state, intent.ownerPlayerId, intent.instanceId, intent.leavingCardId)) return undefined;

  // ルール: R-ERR-RS052 — ユニットとして場（ラッシュエリア・バトルエリア）にあるときだけ（faq-card-1 RS-052 Q5）。
  return findFieldInstanceByKeyword(
    state,
    intent.ownerPlayerId,
    "substitute_on_wb_destroy",
    ["battle", "rush"],
    intent.instanceId,
  );
}

/**
 * RS-052【超シールド進化】: 守ったユニットの離場を止めたあと、かわりにトリケラを捨札にする。
 * トリケラの捨札は撃破ではないが「場を離れる」ので、ダイノガッツ等の応答が開く（faq-card-1 RS-052 Q2・Q4）。
 */
export function applySuperShieldSubstitute(
  state: GameState,
  ownerId: PlayerId,
  shieldInstanceId: string,
  phasePlayerId: PlayerId,
  resumePendingStrike?: PendingLeave["resumePendingStrike"],
): { state: GameState; log: string; deferred: boolean } {
  const owner = state.players[ownerId];
  const zone = findInZone(owner, "battle", shieldInstanceId) ? "battle" : "rush";
  const found = findInZone(owner, zone, shieldInstanceId);
  if (!found) {
    return {
      state,
      log: buildLogEntry(ownerId, "named_effect", "RS-052", state.definitions, "super_shield_failed"),
      deferred: false,
    };
  }

  const leave = tryLeaveField(state, {
    ownerPlayerId: ownerId,
    instanceId: shieldInstanceId,
    fromZone: zone,
    toZone: "discard",
    leavingCardId: found.card.cardId,
    phasePlayerId,
    notDestruction: true,
    ...(resumePendingStrike ? { resumePendingStrike } : {}),
  });

  return {
    state: leave.state,
    log: buildLogEntry(
      ownerId,
      "named_effect",
      found.card.cardId,
      state.definitions,
      "super_shield",
    ),
    deferred: leave.deferred,
  };
}

export function isCounterReactionActive(state: GameState): boolean {
  return !!(
    state.pendingBattle ||
    state.pendingRush ||
    state.pendingLeave ||
    state.pendingMorph ||
    // ストライクの反応窓（RS-184 マジパンチ等。使えるカウンターは legalActions の appendStrikeReactionActions）。
    state.pendingStrike ||
    // RS-255 巨大化爆弾の使用の窓。
    state.pendingGiantBomb ||
    // XG5-064 コンファインベント（敵軍バトルフェイズ開始時）の使用の窓（rules/xg5/xg5dEffects.ts）。
    state.pendingEffectChoice?.effectId === XG5_CONFINE_WINDOW_EFFECT_ID
  );
}

export function isHandCounterCard(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const found = findInZone(state.players[playerId], "hand", instanceId);
  if (!found) return false;
  return getCardEffect(found.card.cardId)?.kind === "counter";
}

function counterDefinition(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
) {
  const player = state.players[playerId];
  const found = findInZone(player, "hand", instanceId);
  if (!found) return null;

  const effect = getCardEffect(found.card.cardId);
  if (effect?.kind !== "counter") return null;

  const definition = getDefinition(state.definitions, found.card.cardId);
  if (!definition) return null;

  return { player, found, definition };
}

export function canAffordCounterPower(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const ctx = counterDefinition(state, playerId, instanceId);
  if (!ctx) return false;
  return canPlayOperationExceptCommandHold(state, playerId, ctx.definition);
}

export function canPayCounterCategoryHold(
  player: GameState["players"][PlayerId],
  definitions: GameState["definitions"],
  categories: Category[],
): boolean {
  if (categories.length === 0) return true;
  // RK-036 仮面ライダーライア【運命への反抗】: 同じカテゴリのカードを自軍コマンドゾーンから捨札にして使える（rules/rk/rk2UnitEffects.ts）。
  if (rk2RaiaDiscardCandidates(player, definitions, categories).length > 0) return true;
  // リード（XG7-055 ※リードET 等）を持つ場のユニットも、カウンターを使うためのコマンドとしてホールドできる（R-KW-READ-01・
  // atwiki/page-2250 A2）。単色なら、コマンドゾーンにそのカテゴリがなくてもよい（R-KW-CALL-01 補足）。以前はここで見ておらず、
  // 場のリードしか払えるものがないと「ラッシュされたとき」の窓が開かなかった（atwiki/page-198 Q1）。
  if (
    collectCallLeadFieldUnits(player, definitions, "lead", categories).length > 0 &&
    (categories.length === 1 || allCategoriesExistInCommandZone(player, definitions, categories))
  ) {
    return true;
  }
  if (!allCategoriesExistInCommandZone(player, definitions, categories)) return false;
  if (hasReleasedCommandForCategories(player, definitions, categories)) return true;
  return (
    hasOperationEffect(player, "prism_power", definitions) &&
    countReleasedCommands(player) >= 2
  );
}

export function canInitiateCounterCategoryPayment(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  if (!isCounterReactionActive(state)) return false;

  const ctx = counterDefinition(state, playerId, instanceId);
  if (!ctx) return false;
  // ルール: R-CTR-03 — パンサークロー等のアタック処理中は、撃破時のカウンター（ダイノガッツ等）も発動できない。
  if (state.counterLockedPlayerId === playerId) return false;
  if (!canPlayOperationExceptCommandHold(state, playerId, ctx.definition)) {
    return false;
  }

  const categories = cardCategories(ctx.definition);
  if (!canPayCounterCategoryHold(ctx.player, state.definitions, categories)) {
    return false;
  }
  if (isCostWindowSatisfied(ctx.player, "counter_category")) return false;
  if (canExecuteHandCounter(state, playerId, instanceId)) return false;

  return canPayCounterCategoryHold(ctx.player, state.definitions, categories);
}

export function canExecuteHandCounter(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const ctx = counterDefinition(state, playerId, instanceId);
  if (!ctx) return false;
  if (!canPlayOperationExceptCommandHold(state, playerId, ctx.definition)) {
    return false;
  }

  const categories = cardCategories(ctx.definition);
  if (categories.length === 0) return true;

  return (
    isCostWindowSatisfied(ctx.player, "counter_category") &&
    (hasHeldCommandForCategories(ctx.player, state.definitions, categories) ||
      // リード（XG6-056 ※リードET 等）でホールドしたユニットもカウンターに使える（atwiki/page-2250 A2）。支払いの候補には
      // 出ていたのに、ここで断って支払いごと失敗していた。
      hasCommandForCardUse(ctx.player, state.definitions, categories, "lead") ||
      // RK-036: ホールドのかわりに捨札にして支払った（rules/rk/rk2UnitEffects.ts）。
      getCostWindowMetadata(ctx.player, "counter_category")?.raiaDiscard === true)
  );
}

/** 反応窓を開くかどうかの判定（窓が未成立でも使用可）。 */
export function canPlayHandCounter(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const ctx = counterDefinition(state, playerId, instanceId);
  if (!ctx) return false;
  if (!canPlayOperationExceptCommandHold(state, playerId, ctx.definition)) {
    return false;
  }

  const categories = cardCategories(ctx.definition);
  if (categories.length === 0) return true;
  if (canExecuteHandCounter(state, playerId, instanceId)) return true;
  return canPayCounterCategoryHold(ctx.player, state.definitions, categories);
}

function discardHandCounter(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): { state: GameState; cardId: string } | null {
  const player = state.players[playerId];
  const found = findInZone(player, "hand", instanceId);
  if (!found) return null;

  const [, hand] = removeAt(player.hand, found.index);
  const nextPlayer = {
    ...player,
    hand,
    discard: [...player.discard, found.card],
  };

  return {
    state: { ...state, ...updatePlayer(state, playerId, nextPlayer) },
    cardId: found.card.cardId,
  };
}

export function hasBattleCounterReactions(
  state: GameState,
  defenderId: PlayerId,
  defenderInstanceId: string,
  attackerPlayerId?: PlayerId,
  attackerInstanceId?: string,
): boolean {
  if (hasBattleCounterReactionsFromHand(state, defenderId, defenderInstanceId, attackerPlayerId, attackerInstanceId)) return true;
  // RS-325【マジチケット】: コマンドゾーンのカウンターも手札にあるものとして窓を開くかを見る（rules/magiTicketStage.ts。faq-rider-1 RK-036 Q1）。
  return magiTicketCounterCandidates(state, defenderId).some((c) => {
    const staged = stageMagiTicket(state, defenderId, c.instanceId, "counter_category");
    return !!staged && hasBattleCounterReactionsFromHand(staged, defenderId, defenderInstanceId, attackerPlayerId, attackerInstanceId);
  });
}

function hasBattleCounterReactionsFromHand(
  state: GameState,
  defenderId: PlayerId,
  defenderInstanceId: string,
  attackerPlayerId?: PlayerId,
  attackerInstanceId?: string,
): boolean {
  if (
    attackerPlayerId &&
    attackerInstanceId &&
    attackerBlocksDefenderCounters(state, attackerPlayerId, attackerInstanceId)
  ) {
    return false;
  }

  if (!isEnemyTurn(state, defenderId)) return false;
  if (opponentInfiniteChainBlocks(state, defenderId)) return false;

  const defender = state.players[defenderId];
  // ラッシュエリアのユニットがアタックされたとき（ガオシャーク等）もカウンターを使える（faq-card-1 RS-018 Q10）。
  const defenderCard =
    findInZone(defender, "battle", defenderInstanceId)?.card ??
    findInZone(defender, "rush", defenderInstanceId)?.card;
  if (!defenderCard) return false;

  for (const card of defender.hand) {
    if (!canPlayHandCounter(state, defenderId, card.instanceId)) continue;
    const effectId = getCardEffect(card.cardId)?.effectId;
    if (effectId === "new_gymnastics" && isSmallUnitOnField(state, defenderCard)) {
      return true;
    }
    if (effectId === "hidden_ninja") return true;
    if (isMechanicNinjaCounter(card.cardId) && isSmallUnitOnField(state, defenderCard)) {
      return true;
    }
    // クロスギャザー ザ・ジェットアクセル XG4-021 カラクリマント等（rules/xg4/xg4Effects.ts）。
    if (isXg4BattleCounterCard(card.cardId) && attackerPlayerId && attackerInstanceId && xg4BattleCounterConditionMet(state, defenderId, card.cardId, { attackerPlayerId, attackerInstanceId, defenderPlayerId: defenderId, defenderInstanceId })) return true;
    // RK-085 ガードベント（特徴「ミラーライダー」を持つ自軍ユニットがアタックされたとき。rules/rk/rk5UnitEffects.ts）。
    if (
      isRk5BattleCounterCard(card.cardId) &&
      attackerPlayerId &&
      attackerInstanceId &&
      rk5BattleCounterConditionMet(state, defenderId, card.cardId, {
        attackerPlayerId,
        attackerInstanceId,
        defenderPlayerId: defenderId,
        defenderInstanceId,
      })
    ) {
      return true;
    }
    // RK-172 ルリオオカミ（自軍ユニットがアタックされたとき。rules/rk/rk9UnitEffects.ts）。
    if (
      isRk9BattleCounterCard(card.cardId) &&
      attackerPlayerId &&
      attackerInstanceId &&
      rk9BattleCounterConditionMet(state, defenderId, card.cardId, {
        attackerPlayerId,
        attackerInstanceId,
        defenderPlayerId: defenderId,
        defenderInstanceId,
      })
    ) {
      return true;
    }
    // XG2-061 リョクオオザル（敵軍ユニットにアタックされたとき。rules/xg2/xg2cEffects.ts）。
    if (attackerPlayerId && attackerInstanceId && xg2BattleCounterConditionMet(state, defenderId, card.cardId, { attackerPlayerId, attackerInstanceId, defenderPlayerId: defenderId, defenderInstanceId })) return true;
    // RK-004 ギギの腕輪・RK-009 二人の世紀王（自軍Sユニットが敵軍Sユニットにアタックされたとき）。
    if (
      isRk1BattleCounterCard(card.cardId) &&
      attackerPlayerId &&
      attackerInstanceId &&
      rk1BattleCounterConditionMet(state, defenderId, card.cardId, {
        attackerPlayerId,
        attackerInstanceId,
        defenderPlayerId: defenderId,
        defenderInstanceId,
        phasePlayerId: attackerPlayerId,
      })
    ) {
      return true;
    }
  }

  return false;
}

export const INAZUMA_TONFA_CHOICE_EFFECT_ID = "chikara_tonfua_command_to_damage";

/**
 * RS-211 オーブルー【稲妻超力トンファ】（NC）: 自軍ターン中、これがバトルでユニットを撃破したとき、
 * 相手は自分自身のコマンドゾーンからカードを1枚選び、自分自身のパワーゾーンにダメージにして置く。
 * 撃破したユニットの持ち主は問わない（隠流忍術で選ばれた自軍ユニットでもよい。faq-card-1 RS-018 Q4）。
 */
function openInazumaTonfaChoice(
  state: GameState,
  strikerPlayerId: PlayerId,
  strikerInstanceId: string,
): GameState {
  // アタックしたユニット側の処理なので、常に自軍ターン中（アタックするのはターンプレイヤー）。
  const striker = (state.players[strikerPlayerId].battle.find((c) => c.instanceId === strikerInstanceId) ?? state.players[strikerPlayerId].rush.find((c) => c.instanceId === strikerInstanceId));
  if (!striker || striker.cardId !== "RS-211" || !hasBattleNcEffect(striker, "chikara_tonfua")) return state;
  const enemyId = opponent(strikerPlayerId);
  const commandIds = state.players[enemyId].command.map((c) => c.instanceId);
  if (commandIds.length === 0) return state;
  return {
    ...state,
    pendingEffectChoice: {
      playerId: enemyId,
      effectId: INAZUMA_TONFA_CHOICE_EFFECT_ID,
      sourceCardId: "RS-211",
      sourceInstanceId: strikerInstanceId,
      kind: "select_command",
      phasePlayerId: strikerPlayerId,
      validInstanceIds: commandIds,
      selectedInstanceIds: [],
      selectCount: 1,
      optional: false,
    },
    activePlayer: enemyId,
  };
}

export const MIRACLE_KIKOUDAN_RULE_ID = "rs_catchall::RS-214::hikari_mirakuru_dan";
export const MIRACLE_KIKOUDAN_CHOICE_EFFECT_ID = "hikari_mirakuru_dan_release";

/**
 * RS-214 オーピンク【閃光ミラクル気功弾】（NC）: このターン、自軍 S ユニットがバトルでユニットを撃破するたび、
 * 自軍コマンドを2つまで選び、リリースしてもよい。
 * バトルに勝って撃破したときだけ（相手ユニット自身の「勝っても撃破される」効果での撃破は対象外。faq-card-4 RS-214 Q1）。
 */
export function openMiracleKikoudanChoice(
  state: GameState,
  killerPlayerId: PlayerId,
  killerCardId: string,
): GameState {
  if (state.pendingEffectChoice) return state;
  const player = state.players[killerPlayerId];
  const copies = (player.modifiers ?? []).filter(
    (m) => m.kind === "rule" && m.ruleId === MIRACLE_KIKOUDAN_RULE_ID && m.scope === "turn",
  ).length;
  if (copies === 0) return state;
  if (!isSmallUnitOnField(state, killerCardId)) return state;
  const heldIds = player.command.filter((c) => c.commandHeld).map((c) => c.instanceId);
  if (heldIds.length === 0) return state;
  return {
    ...state,
    pendingEffectChoice: {
      playerId: killerPlayerId,
      effectId: MIRACLE_KIKOUDAN_CHOICE_EFFECT_ID,
      sourceCardId: "RS-214",
      kind: "select_commands",
      phasePlayerId: turnPlayerOf(state),
      validInstanceIds: heldIds,
      selectedInstanceIds: [],
      selectCount: Math.min(2 * copies, heldIds.length),
      commandFilter: "held",
      commandAction: "release",
      optional: true,
    },
    activePlayer: killerPlayerId,
  };
}

/** RK-008 メカニック忍者（自軍Sユニットがアタックされたときのカウンター）。 */
export function isMechanicNinjaCounter(cardId: string): boolean {
  return cardId === "RK-008";
}

/** RK-008: 自軍コマンドゾーンの、追加条件を持たない特徴「改造人間」の S ユニットのカード。 */
export function collectMechanicNinjaRecruits(state: GameState, playerId: PlayerId): string[] {
  const player = state.players[playerId];
  return player.command
    .filter((c) => {
      const def = state.definitions[c.cardId];
      if (!def || def.type !== "unit") return false;
      if (!isSmallUnitOnField(state, c)) return false;
      // RK-001 改造人間で追加された「改造人間」も含む（コマンドゾーンのユニットカード。atwiki/page-190）。
      if (!rk1ZoneCardFeatures(state, playerId, c.cardId).includes("改造人間")) return false;
      return !effectiveRushAdditionalCondition(state, playerId, c.cardId, def);
    })
    .map((c) => c.instanceId);
}

/**
 * RK-008 メカニック忍者: 改造人間の S ユニットのカードをコマンドゾーンからラッシュエリアに出し、
 * その後アタックされたユニットをコマンドゾーンにホールド状態で置く（このときバトルは行われない）。
 * ルール: R-ZONE-08 — コマンドゾーンが5枚で置けないときはその場に留まり、バトルは通常通り行う。
 */
export function applyMechanicNinjaCounter(
  state: GameState,
  defenderId: PlayerId,
  counterInstanceId: string,
  recruitInstanceId: string | undefined,
  pending: PendingBattle,
): { state: GameState; log: string; battleCancelled: boolean; paused?: boolean } {
  const discarded = discardHandCounter(state, defenderId, counterInstanceId);
  if (!discarded) {
    return {
      state,
      log: buildLogEntry(defenderId, "play_counter", "RK-008", state.definitions, "failed"),
      battleCancelled: false,
    };
  }
  let nextState = discarded.state;
  let defender = nextState.players[defenderId];
  let recruited = false;
  if (recruitInstanceId && collectMechanicNinjaRecruits(nextState, defenderId).includes(recruitInstanceId)) {
    const found = findInZone(defender, "command", recruitInstanceId);
    if (found) {
      const [, command] = removeAt(defender.command, found.index);
      const recruit = leaveCommandZone(found.card);
      defender = { ...defender, command, rush: [...defender.rush, recruit] };
      recruited = true;
      // 効果の結果のログ（log/effectScope.ts）。バトルの処理の途中で使うカウンターなので、差分では書けなかった。
      recordCardMove(
        { instanceId: recruitInstanceId, from: { owner: defenderId, zone: "command" }, to: { owner: defenderId, zone: "rush" }, faceDown: false, destroyed: false },
        { epoch: currentShuffleEpoch() },
      );
    }
  }
  nextState = { ...nextState, ...updatePlayer(nextState, defenderId, defender) };
  if (recruited) {
    // カードがコマンドゾーンを離れたとき、RS-238【プロジェットカノン】を処理の途中で発動でき、
    // それを解決してから「その後、」の続きを実行する（grnrngr/faq-rider-1 RK-008 Q1・Q2）。
    const resumeActive = nextState.activePlayer;
    const refilled = afterCommandCardsLeft({ ...nextState, activePlayer: pending.attackerPlayerId }, defenderId, 1);
    if (refilled.pendingEffectChoice) {
      // 選択の間はバトルの反応ウィンドウを止めておき、続きを実行するときに戻す（core/applyAction.ts の後処理）。
      return {
        state: { ...refilled, pendingBattle: undefined, rk1MechanicNinjaResume: { defenderId, activePlayer: resumeActive, pendingBattle: pending } },
        log: buildLogEntry(defenderId, "play_counter", "RK-008", nextState.definitions, "mechanic_ninja:recruit"),
        battleCancelled: false,
        paused: true,
      };
    }
  }
  return finishMechanicNinjaCounter(nextState, defenderId, pending);
}

/** RK-008: 「その後、アタックされたユニットを自軍コマンドゾーンにホールド状態で置く。このとき、バトルは行われない」。 */
export function finishMechanicNinjaCounter(
  state: GameState,
  defenderId: PlayerId,
  pending: PendingBattle,
): { state: GameState; log: string; battleCancelled: boolean } {
  let defender = state.players[defenderId];
  let battleCancelled = false;
  const attacked = findInZone(defender, "battle", pending.defenderInstanceId);
  if (attacked && defender.command.length < COMMAND_ZONE_MAX) {
    const [, battle] = removeAt(defender.battle, attacked.index);
    defender = {
      ...defender,
      battle,
      command: [...defender.command, { instanceId: attacked.card.instanceId, cardId: attacked.card.cardId, commandHeld: true }],
    };
    battleCancelled = true;
    // 効果の結果のログ（log/effectScope.ts）。
    recordCardMove(
      { instanceId: attacked.card.instanceId, from: { owner: defenderId, zone: "battle" }, to: { owner: defenderId, zone: "command" }, faceDown: false, destroyed: false },
      { epoch: currentShuffleEpoch() },
    );
  }
  const nextState = { ...state, ...updatePlayer(state, defenderId, defender) };
  return {
    state: nextState,
    log: buildLogEntry(
      defenderId,
      "play_counter",
      "RK-008",
      nextState.definitions,
      battleCancelled ? "mechanic_ninja" : "mechanic_ninja:stay",
    ),
    battleCancelled,
  };
}

export function hasRushCounterReactions(
  state: GameState,
  defenderId: PlayerId,
  rushedInstanceId: string,
  rusherId: PlayerId,
  allowedCounterInstanceIds?: string[],
): boolean {
  return listUsableRushCounters(state, defenderId, rushedInstanceId, rusherId, allowedCounterInstanceIds).length > 0;
}

/** 「ラッシュされたとき」にいま発動できるカウンター（手札の instanceId）。 */
export function listUsableRushCounters(
  state: GameState,
  defenderId: PlayerId,
  rushedInstanceId: string,
  rusherId: PlayerId,
  allowedCounterInstanceIds?: string[],
): string[] {
  if (!isEnemyTurn(state, defenderId)) return [];
  if (opponentInfiniteChainBlocks(state, defenderId)) return [];

  const defender = state.players[defenderId];
  const ids: string[] = [];
  for (const card of defender.hand) {
    if (allowedCounterInstanceIds && !allowedCounterInstanceIds.includes(card.instanceId)) continue;
    if (!isRushReactionCounterCard(state, card.cardId)) continue;
    if (!rushCounterConditionMet(state, card.cardId, rushedInstanceId, rusherId, defenderId)) continue;
    if (canPlayHandCounter(state, defenderId, card.instanceId)) ids.push(card.instanceId);
  }
  return ids;
}

/** 疾風流超忍法（RS-026 と再録 RS-247 等、同名カード）。 */
export function isShippuNinjaCard(state: GameState, cardId: string): boolean {
  if (getCardEffect(cardId)?.effectId === "shippu_ninja") return true;
  return getDefinition(state.definitions, cardId)?.name === "疾風流超忍法";
}

/** RK-012 宏のオルゴール時計（「BP4000以上のSユニットがラッシュされたとき」のカウンター）。 */
export function isMusicBoxClockCard(state: GameState, cardId: string): boolean {
  if (cardId === "RK-012") return true;
  return getDefinition(state.definitions, cardId)?.name === "宏のオルゴール時計";
}

/** ラッシュ反応窓で使えるカウンター（疾風流超忍法・宏のオルゴール時計）。 */
export function isRushReactionCounterCard(state: GameState, cardId: string): boolean {
  // XG7-027 雷撃ディスク（rules/xg7/xg7Effects.ts）。
  return isShippuNinjaCard(state, cardId) || isMusicBoxClockCard(state, cardId) || isXg7RushCounterCard(cardId);
}

/**
 * ラッシュされたユニット（持ち主は問わない。相手に出された自軍ユニットもある。faq-card-1 RS-026 Q2）。
 * 先のカウンターで場を離れていても、ラッシュされた事実は残る（同じラッシュに2枚目を使える。atwiki/page-424 Q12）。
 */
function findRushedUnit(
  state: GameState,
  rushedInstanceId: string,
  rusherId: PlayerId,
): { ownerId: PlayerId; card: CardInstance; onField: boolean } | null {
  const located = findCardOwner(state, rushedInstanceId);
  if (located) {
    const card = findInZone(state.players[located.playerId], located.zone, rushedInstanceId)?.card;
    if (card) return { ownerId: located.playerId, card, onField: true };
  }
  for (const pid of [rusherId, opponent(rusherId)] as const) {
    const player = state.players[pid];
    for (const zone of ["deck", "discard", "hand", "power", "command"] as const) {
      const card = player[zone].find((c) => c.instanceId === rushedInstanceId);
      if (card) return { ownerId: pid, card, onField: false };
    }
  }
  return null;
}

function rushCounterConditionMet(
  state: GameState,
  counterCardId: string,
  rushedInstanceId: string,
  rusherId: PlayerId,
  userId?: PlayerId,
): boolean {
  const rushed = findRushedUnit(state, rushedInstanceId, rusherId);
  if (!rushed) return false;
  // 3枚とも「ユニットがラッシュされたとき」。ビークルはユニットではない（R-CARD-04。X 報告 2026-12-12: ビークルのラッシュに疾風流超忍法を使えた）。
  if (getDefinition(state.definitions, rushed.card.cardId)?.type === "vehicle") return false;
  const bp = rushed.onField
    ? effectiveBp(state, rushed.ownerId, rushed.card)
    : parseInt(String(getDefinition(state.definitions, rushed.card.cardId)?.bp ?? 0), 10);
  // 「BP8000以下のユニットがラッシュされたとき」— ラッシュされた時点の BP で判定する。その後の
  // 「ラッシュしたとき」で BP が上がっても使える（atwiki/page-424 Q11 ダイカイオーヒガシ）。
  const snapshot = state.rushedBpSnapshot?.instanceId === rushedInstanceId ? state.rushedBpSnapshot.bp : undefined;
  if (isShippuNinjaCard(state, counterCardId)) return (snapshot ?? bp) <= 8000;
  if (isMusicBoxClockCard(state, counterCardId)) {
    // 宏のオルゴール時計も、ラッシュされた時点の BP で判定する（「ラッシュしたとき」の【覚醒】で BP6000 になった
    // XG3-076 仮面ライダーアギトには使えない。atwiki/page-198 Q6）。
    return isSmallUnitOnField(state, rushed.card) && (snapshot ?? bp) >= 4000;
  }
  // XG7-027 雷撃ディスク「敵軍Sユニットがラッシュされたとき」（rules/xg7/xg7Effects.ts）。
  if (isXg7RushCounterCard(counterCardId)) return xg7RushCounterConditionMet(state, rushed.card, rushed.ownerId, rusherId, userId);
  return false;
}

/** ラッシュ反応窓で、このカウンターを今使えるか（条件のみ。コストは canPlayHandCounter）。 */
export function canUseRushReactionCounter(
  state: GameState,
  defenderId: PlayerId,
  counterInstanceId: string,
  pending: PendingRush,
): boolean {
  // 反応窓では手番が使う側に移っているので、ターンプレイヤー（ラッシュした側のフェイズ）で判定する。
  if (pending.phasePlayerId === defenderId) return false;
  if (opponentInfiniteChainBlocks(state, defenderId)) return false;
  // ルール: R-TIME-03 — モーフの解決に入る前に発動できたカウンターだけ（atwiki/page-1828）。
  if (pending.allowedCounterInstanceIds && !pending.allowedCounterInstanceIds.includes(counterInstanceId)) return false;
  const card = findInZone(state.players[defenderId], "hand", counterInstanceId)?.card;
  if (!card || !isRushReactionCounterCard(state, card.cardId)) return false;
  return rushCounterConditionMet(state, card.cardId, pending.rushedInstanceId, pending.rusherPlayerId, defenderId);
}

export const MUSIC_BOX_SKIP_BATTLE_RULE = "skip_battle_phase_this_turn";

/** RK-012 宏のオルゴール時計: このターン、相手（ラッシュしたプレイヤー）はバトルフェイズを飛ばす。 */
export function applyMusicBoxClockCounter(
  state: GameState,
  defenderId: PlayerId,
  counterInstanceId: string,
  _pending: PendingRush,
): { state: GameState; log: string } {
  const discarded = discardHandCounter(state, defenderId, counterInstanceId);
  if (!discarded) {
    return {
      state,
      log: buildLogEntry(defenderId, "play_counter", "RK-012", state.definitions, "failed"),
    };
  }
  // 「相手」はカウンターの使用者から見た相手（＝ターンプレイヤー）。RS-284【スワンウィング】で使用者の
  // ユニットが出されたときも、飛ばすのはスワンウィングを使った相手のバトルフェイズ。
  const targetId = opponent(defenderId);
  const target = addTurnRuleModifier(discarded.state.players[targetId], MUSIC_BOX_SKIP_BATTLE_RULE, {
    sourceCardId: discarded.cardId,
  });
  return {
    state: { ...discarded.state, ...updatePlayer(discarded.state, targetId, target) },
    log: buildLogEntry(defenderId, "play_counter", discarded.cardId, state.definitions, "skip_battle_phase"),
  };
}

export function canPlayDinoGutsLeaveCounter(
  state: GameState,
  ownerId: PlayerId,
  _leavingCardId: string,
  counterInstanceId: string,
  options?: { requireEnemyTurn?: boolean },
): boolean {
  if (options?.requireEnemyTurn !== false && !isEnemyTurn(state, ownerId)) return false;

  const found = findInZone(state.players[ownerId], "hand", counterInstanceId);
  if (!found || found.card.cardId !== "RS-027") return false;
  if (!canPlayHandCounter(state, ownerId, counterInstanceId)) return false;

  // ルール: R-WIN-04 — ダイノガッツは山札が足りなくても使える（途中でひけなければ敗北。公式FAQ RS-027）。
  return true;
}

export function hasPlayableDinoChronicleCounter(
  state: GameState,
  ownerId: PlayerId,
  leavingCardId: string,
  options?: { requireEnemyTurn?: boolean },
): boolean {
  if (options?.requireEnemyTurn !== false && !isEnemyTurn(state, ownerId)) return false;

  const owner = state.players[ownerId];
  const sameNameInDiscard = owner.discard.some(
    // 別名（「としてつかえる」）も同じ名前として数える（atwiki/page-1668 Q1）。
    (c) => sharesCardName(getDefinition(state.definitions, c.cardId), getDefinition(state.definitions, leavingCardId)),
  );
  if (!sameNameInDiscard) return false;

  for (const card of owner.hand) {
    if (card.cardId !== "RS-016") continue;
    if (canPlayHandCounter(state, ownerId, card.instanceId)) return true;
  }

  return false;
}

export function hasDinoChronicleLeaveReaction(
  state: GameState,
  ownerId: PlayerId,
  leavingCardId: string,
): boolean {
  return hasPlayableDinoChronicleCounter(state, ownerId, leavingCardId);
}

/** R-CTR-03 — カウンターを発動できない間か（パンサークロー等のアタック処理中）。 */
function counterLockedFor(state: GameState, playerId: PlayerId): boolean {
  return state.counterLockedPlayerId === playerId || opponentInfiniteChainBlocks(state, playerId);
}

export function hasDinoGutsLeaveReaction(
  state: GameState,
  ownerId: PlayerId,
  leavingCardId: string,
): boolean {
  const owner = state.players[ownerId];
  for (const card of owner.hand) {
    if (card.cardId !== "RS-027") continue;
    if (canPlayDinoGutsLeaveCounter(state, ownerId, leavingCardId, card.instanceId)) {
      return true;
    }
  }
  return false;
}

/** @deprecated hasDinoChronicleLeaveReaction を使用 */
export function hasLeaveCounterReactions(
  state: GameState,
  ownerId: PlayerId,
  leavingCardId: string,
): boolean {
  return hasDinoChronicleLeaveReaction(state, ownerId, leavingCardId);
}

/** 離場の応答で見る、場を離れようとしているユニット（バトルで撃破されて捨札になるときだけ。エリアは問わない）。 */
type BattleDestroyedLeave = Pick<PendingLeave, "ownerPlayerId" | "instanceId" | "fromZone" | "toZone" | "registerEligible" | "battleOpponentInstanceId">;

function smallUnitDestroyedInBattle(state: GameState, leave: BattleDestroyedLeave): CardInstance | null {
  if (leave.toZone !== "discard") return null;
  // バトルによる撃破は、BP の比較によるもの（registerEligible）か、バトルの相手が記録されているもの。効果での撃破では使えない。
  if (leave.registerEligible !== true && leave.battleOpponentInstanceId === undefined) return null;
  const card = state.players[leave.ownerPlayerId][leave.fromZone].find((c) => c.instanceId === leave.instanceId);
  if (!card || !isUnitNow(state, leave.ownerPlayerId, card) || !isSmallUnitOnField(state, card)) return null;
  return card;
}

/**
 * XG3-055 セイジガエル「BP3000以下の自軍Sユニットがバトルで撃破されて捨札になるとき発動できる⇒そのユニットを捨札にするかわりに、自分の
 * 手札に戻す。」（atwiki/page-1919）。サイズと BP はいまの値。ラッシュエリアでアタックされて撃破されるときも使える。
 */
export function canPlaySageAelLeaveCounter(state: GameState, leave: BattleDestroyedLeave, counterInstanceId: string): boolean {
  const unit = smallUnitDestroyedInBattle(state, leave);
  if (!unit || effectiveBp(state, leave.ownerPlayerId, unit) > 3000) return false;
  const found = findInZone(state.players[leave.ownerPlayerId], "hand", counterInstanceId);
  return found?.card.cardId === "XG3-055" && canPlayHandCounter(state, leave.ownerPlayerId, counterInstanceId);
}

export function hasSageAelLeaveReaction(state: GameState, leave: BattleDestroyedLeave): boolean {
  return state.players[leave.ownerPlayerId].hand.some((c) => canPlaySageAelLeaveCounter(state, leave, c.instanceId));
}

/** 捨札にするかわりに手札に戻す（重ねていたカードは捨札、乗っていたビークルは残る。離場の処理は手札に戻すときと同じ）。 */
export function applySageAelCounter(state: GameState, playerId: PlayerId, counterInstanceId: string, pending: PendingLeave): { state: GameState; log: string } {
  const log = (s: GameState, result: string) => buildLogEntry(playerId, "play_counter", "XG3-055", s.definitions, result);
  const discarded = discardHandCounter(state, playerId, counterInstanceId);
  if (!discarded) return { state, log: log(state, "failed") };
  const next = finalizeLeaveReaction(discarded.state, { ...pending, toZone: "hand", skipRegister: true }, false);
  return { state: next, log: log(next, "sage_ael") };
}

/**
 * XG5-083 スパイダーショック「自軍Sユニットがバトルで撃破されて捨札になったとき発動できる⇒そのユニットのカードを自軍コマンドゾーンに
 * ホールド状態で置く。置けなければ手札に加える。」（atwiki/page-2219）。
 */
export function canPlayMagLoadLeaveCounter(state: GameState, leave: BattleDestroyedLeave, counterInstanceId: string): boolean {
  if (!smallUnitDestroyedInBattle(state, leave)) return false;
  const found = findInZone(state.players[leave.ownerPlayerId], "hand", counterInstanceId);
  return found?.card.cardId === "XG5-083" && canPlayHandCounter(state, leave.ownerPlayerId, counterInstanceId);
}

export function hasMagLoadLeaveReaction(state: GameState, leave: BattleDestroyedLeave): boolean {
  return state.players[leave.ownerPlayerId].hand.some((c) => canPlayMagLoadLeaveCounter(state, leave, c.instanceId));
}

/** 捨札になったあとで、そのカードをコマンドゾーンにホールド状態で置く（「撃破されて捨札になったとき」の効果は、そのユニットのものも発動する）。 */
export function applyMagLoadCounter(state: GameState, playerId: PlayerId, counterInstanceId: string, pending: PendingLeave): { state: GameState; log: string } {
  const log = (s: GameState, result: string) => buildLogEntry(playerId, "play_counter", "XG5-083", s.definitions, result);
  const discarded = discardHandCounter(state, playerId, counterInstanceId);
  if (!discarded) return { state, log: log(state, "failed") };
  let next = finalizeLeaveReaction(discarded.state, { ...pending, skipRegister: true }, false);
  const owner = next.players[pending.ownerPlayerId];
  const card = owner.discard.find((c) => c.instanceId === pending.instanceId);
  if (card) {
    const bare = { instanceId: card.instanceId, cardId: card.cardId };
    const placed = owner.command.length < COMMAND_ZONE_MAX ? { command: [...owner.command, { ...bare, commandHeld: true }] } : { hand: [...owner.hand, bare] };
    next = { ...next, ...updatePlayer(next, pending.ownerPlayerId, { ...owner, discard: owner.discard.filter((c) => c.instanceId !== card.instanceId), ...placed }) };
  }
  return { state: next, log: log(next, "mag_load") };
}

export function collectHiddenNinjaSubstitutes(
  state: GameState,
  excludeInstanceIds: string[],
): Array<{ playerId: PlayerId; instanceId: string }> {
  const excluded = new Set(excludeInstanceIds);
  const results: Array<{ playerId: PlayerId; instanceId: string }> = [];
  for (const pid of ["player1", "player2"] as const) {
    const player = state.players[pid];
    for (const card of [...player.rush, ...player.battle]) {
      if (excluded.has(card.instanceId)) continue;
      // 「ユニットを…1体選んで」— ビークル（ビークルとして扱っているユニットも）は選べない（2026-12-14 報告: RK-129 ブルースペイダーがバトルさせられた）。
      if (!isUnitNow(state, pid, card)) continue;
      results.push({ playerId: pid, instanceId: card.instanceId });
    }
  }
  return results;
}

export function applyNewGymnasticsCounter(
  state: GameState,
  defenderId: PlayerId,
  counterInstanceId: string,
  pending: PendingBattle,
): { state: GameState; log: string } {
  const discarded = discardHandCounter(state, defenderId, counterInstanceId);
  if (!discarded) {
    return {
      state,
      log: buildLogEntry(defenderId, "play_counter", "RS-006", state.definitions, "failed"),
    };
  }

  let nextState = discarded.state;
  const defender = nextState.players[defenderId];
  const found = findInZone(defender, "battle", pending.defenderInstanceId);
  if (!found || !isSmallUnitOnField(nextState, found.card)) {
    return {
      state: nextState,
      log: buildLogEntry(defenderId, "play_counter", "RS-006", state.definitions, "failed"),
    };
  }

  const [, battle] = removeAt(defender.battle, found.index);
  const nextDefender = {
    ...defender,
    battle,
    rush: [...defender.rush, found.card],
  };

  nextState = {
    ...nextState,
    ...updatePlayer(nextState, defenderId, nextDefender),
  };

  return {
    state: nextState,
    log: buildLogEntry(defenderId, "play_counter", "RS-006", state.definitions, "new_gymnastics"),
  };
}

export function applyHiddenNinjaCounter(
  state: GameState,
  defenderId: PlayerId,
  counterInstanceId: string,
  substituteInstanceId: string,
  pending: PendingBattle,
): { state: GameState; pending: PendingBattle; log: string } {
  const discarded = discardHandCounter(state, defenderId, counterInstanceId);
  if (!discarded) {
    return {
      state,
      pending,
      log: buildLogEntry(defenderId, "play_counter", "RS-018", state.definitions, "failed"),
    };
  }

  const located = findCardOwner(discarded.state, substituteInstanceId);
  if (!located) {
    return {
      state: discarded.state,
      pending,
      log: buildLogEntry(defenderId, "play_counter", "RS-018", state.definitions, "failed"),
    };
  }

  return {
    state: discarded.state,
    pending: { ...pending, substituteInstanceId },
    log: buildLogEntry(
      defenderId,
      "play_counter",
      "RS-018",
      discarded.state.definitions,
      substituteInstanceId,
    ),
  };
}

export function applyShippuNinjaCounter(
  state: GameState,
  defenderId: PlayerId,
  counterInstanceId: string,
  pending: PendingRush,
): { state: GameState; log: string } {
  const discarded = discardHandCounter(state, defenderId, counterInstanceId);
  if (!discarded) {
    return {
      state,
      log: buildLogEntry(defenderId, "play_counter", "RS-026", state.definitions, "failed"),
    };
  }

  // 「そのユニットを持ち主の山札の上に戻す」— 持ち主はラッシュしたプレイヤーとは限らない（faq-card-1 RS-026 Q2）。
  const located = findCardOwner(discarded.state, pending.rushedInstanceId);
  const ownerId = located?.playerId ?? pending.rusherPlayerId;
  const owner = discarded.state.players[ownerId];
  // 効果で直接バトルエリアに出たユニット（R-RUSH-02）はバトルエリアから戻す。
  const zone = findInZone(owner, "rush", pending.rushedInstanceId) ? "rush" : "battle";
  const found = findInZone(owner, zone, pending.rushedInstanceId);
  if (!found) {
    return {
      state: discarded.state,
      log: buildLogEntry(defenderId, "play_counter", discarded.cardId, state.definitions, "failed"),
    };
  }

  // ラッシュしたユニットの効果で BP0 以下になっていたユニットは、それが山札に戻されても撃破される
  // （RS-210 ゴーマ16世【大地動転の玉】「はい、発動します。」grnrngr/faq-card-4 RS-210 Q1）。撃破は R-BP-02 のルールの撃破で行う。
  const bpZero: string[] = [];
  for (const pid of ["player1", "player2"] as const) {
    for (const zone of ["battle", "rush"] as const) {
      for (const c of discarded.state.players[pid][zone]) {
        if (c.instanceId === pending.rushedInstanceId) continue;
        const def = discarded.state.definitions[c.cardId];
        if (!def || def.type !== "unit" || typeof def.bp !== "number" || def.bp <= 0) continue;
        if (effectiveBp(discarded.state, pid, c) <= 0) bpZero.push(c.instanceId);
      }
    }
  }

  const [, rest] = removeAt(owner[zone], found.index);
  const unmount = (c: CardInstance) => (c.mountedOnInstanceId === pending.rushedInstanceId ? { ...c, mountedOnInstanceId: undefined } : c);
  const nextOwner = {
    ...owner,
    [zone]: rest.map(unmount),
    // 山札に戻したカードは、場での状態（ウラ向き・BP 修正等）を持たない新しいカードになる。以前は faceDown: true を付けて戻していたため、
    // ドローしたカードが手札でウラ向きのまま表示された（X #レンストアプリ改善 の報告 2026-12-12）。
    deck: [{ instanceId: found.card.instanceId, cardId: found.card.cardId }, ...owner.deck],
  };

  const moved: GameState = {
    ...discarded.state,
    ...updatePlayer(discarded.state, ownerId, nextOwner),
    ...(bpZero.length > 0 ? { bpZeroRuleDestroyIds: [...(discarded.state.bpZeroRuleDestroyIds ?? []), ...bpZero] } : {}),
  };
  // 山札の上に戻すのもエリアを離れる動き（2026-12-15 ユーザー裁定「ユニットで無くなるのはエリアを離れる時全てを指す。」）。
  // 以前は山札に移すだけで「ユニットでなくなるとき」を出さず、ラッシュされた RS-580 絶対神ン・マに使っても両者の捨札が
  // 山札に戻らなかった（2026-12-17 網羅テストで判明）。
  return {
    state: emitMaterialsLeftField(discarded.state, moved, ownerId, pending.phasePlayerId),
    log: buildLogEntry(defenderId, "play_counter", discarded.cardId, state.definitions, "shippu_ninja"),
  };
}

export function applyDinoGutsCounter(
  state: GameState,
  ownerId: PlayerId,
  counterInstanceId: string,
  leavingCardId: string,
  phasePlayerId?: PlayerId,
): { state: GameState; log: string; prevented: boolean } {
  const discarded = discardHandCounter(state, ownerId, counterInstanceId);
  if (!discarded) {
    return {
      state,
      log: buildLogEntry(ownerId, "play_counter", "RS-027", state.definitions, "failed"),
      prevented: false,
    };
  }

  // エリアを離れるユニットのいまの必要パワーの数字（RS-460【忍法花爆弾】等。rules/fieldUnitPowerCost.ts）。
  const drawCost = fieldUnitPowerCost(discarded.state, ownerId, { cardId: leavingCardId }, 0);
  // ルール: R-START-05, R-WIN-03 — ひくべきときにひけなければ敗北（公式FAQ RS-027 Q4）。
  // RS-122【海底探査】があれば下からひくことを選べる（faq-card-2 RS-122 Q1）。
  return {
    state: drawToDiscardFromDeck(discarded.state, ownerId, phasePlayerId ?? turnPlayerOf(state), drawCost),
    log: buildLogEntry(
      ownerId,
      "play_counter",
      "RS-027",
      discarded.state.definitions,
      `dino_guts:${drawCost}`,
    ),
    prevented: true,
  };
}

export function applyDinoChronicleCounter(
  state: GameState,
  ownerId: PlayerId,
  counterInstanceId: string,
): { state: GameState; log: string; prevented: boolean } {
  const discarded = discardHandCounter(state, ownerId, counterInstanceId);
  if (!discarded) {
    return {
      state,
      log: buildLogEntry(ownerId, "play_counter", "RS-016", state.definitions, "failed"),
      prevented: false,
    };
  }

  return {
    state: discarded.state,
    log: buildLogEntry(ownerId, "play_counter", "RS-016", state.definitions, "dino_chronicle"),
    prevented: true,
  };
}

type MutualDestructionContext = MutualDestructionMeta;

/**
 * ルール: R-BTL-02, R-SIM-01 — 相打ちで撃破された 2 体を、firstInstanceId のユニットから順に処理する。
 * 守り側を撃破したことによる攻撃側の効果（一点突破・ブラックコンドル）は処理順に依存しない。
 */
export function processMutualDestruction(
  state: GameState,
  ctx: MutualDestructionContext,
  firstInstanceId: string,
): { state: GameState; deferred: boolean } {
  const defenderFirst = firstInstanceId !== ctx.attackerInstanceId;
  const [first, second] = defenderFirst
    ? [ctx.defenderIntent, ctx.attackerIntent]
    : [ctx.attackerIntent, ctx.defenderIntent];
  // R-TIME-01・R-KW-RESIST-05 — どちらかの離場にレジスト・留まる効果などが挟まるなら、2体とも場に置いたまま、互いの「撃破したとき」を先に解決する。
  if (asksToLeaveAfterDestroy(state, [first, second])) {
    return { state: startDestroyerStep(state, { mutual: ctx, line: battleLine(state) }, [first, second]), deferred: true };
  }
  // 攻撃側が守り側を撃破した事実（R-BTL-02「互いに相手を撃破したことになる」）による効果は、
  // 攻撃側がまだ並びにある時点で処理順に関係なく解決する。
  const withDestroyFx = applyMutualDestroyerDamage(state, ctx);
  const left = leaveMutually(withDestroyFx, withDestroyFx, first, second);
  // 中断したぶんの「撃破したとき」は、選択がすべて終わってから解決する（2026-12-24: レジスト持ちと相打ちになると発動しなかった）。
  if (left.interrupted) return { state: waitDestroyFx(left.state, { mutual: ctx, line: battleLine(withDestroyFx) }), deferred: true };
  // 選択が開いたまま（先・後の離場のあとの「撃破したとき」等）なら、呼び出し側は選択の解決を待つ。
  return { state: resolveMutualDestroyed(withDestroyFx, left.state, ctx), deferred: left.deferred };
}

/** 相打ちで、攻撃側が守り側を撃破したことによるダメージ（RS-065・RK-005・RS-685）。 */
function applyMutualDestroyerDamage(state: GameState, ctx: MutualDestructionContext): GameState {
  let next = state;
  if (ctx.attackerCardId === "RS-065") {
    const fb = resolveFocusedBreakthroughDamage(
      next,
      ctx.attackerPlayerId,
      ctx.attackerInstanceId,
      ctx.defenderOwner,
      ctx.defenderCard,
      ctx.focusedBreakthroughQualifies,
    );
    next = { ...fb.state, log: [...fb.state.log, ...fb.logs] };
  }
  {
    // RK-005 超電子ダイナモの能力（相打ちでも撃破した事実は残る。R-BTL-02）。
    const dynamo = applyRk1DestroyerDamage(next, ctx.attackerPlayerId, ctx.attackerInstanceId, ctx.defenderCard.cardId, ctx.defenderSpBlankAtBattle);
    next = { ...dynamo.state, log: [...dynamo.state.log, ...dynamo.logs] };
  }
  if (ctx.attackerCardId === "RS-685") {
    const bc = resolveBlackCondorDestroyDamage(
      next,
      ctx.attackerPlayerId,
      ctx.attackerInstanceId,
      ctx.defenderOwner,
      ctx.defenderCard,
      ctx.attackerCardId,
    );
    next = { ...bc.state, log: [...bc.state.log, ...bc.logs] };
  }
  return next;
}

/** 相打ちの2体を first → second の順に離す。interrupted は、離場の割り込みで先（後）のユニットがまだ場に残っているか。 */
function leaveMutually(pre: GameState, state: GameState, first: LeaveIntent, second: LeaveIntent): { state: GameState; deferred: boolean; interrupted: boolean } {
  const r1 = tryLeaveField(state, { ...first, followUpAttackerLeave: second });
  // 離場の応答・置き換えの選択などで先のユニットがまだ場に残っているときは、その解決後に後のユニットを続ける（followUpAttackerLeave）。
  // 先のユニットが場を離れ終え、そのあとの「撃破したとき」等の選択が開いただけ（XG2-026【激流一刀】のドロー等）なら、
  // 後のユニットもここで離場させる（そうしないと後のユニットが場に残ってしまう。R-BTL-02）。
  if (r1.deferred && !mutualLeaverHasLeft(r1.state, first)) return { state: r1.state, deferred: true, interrupted: true };
  // 後に処理するユニットを撃破したのは、先に場を離れたユニット。撃破した側がバトルの時点の並びにいる形で離場させ、
  // 離場のときに撃破した側を見る効果（XG7-008 の除外・XG2-026【激流一刀】等）が相打ちでも働くようにする（R-BTL-02）。
  // 同じ持ち主どうしのバトル（RS-018 隠流忍術で自軍ユニットと相撃ち等）は、敵軍ユニットを撃破したことにならないので戻さない。
  let secondDeferred = false;
  const leaveSecond = (s: GameState) => {
    const r = tryLeaveField(s, second);
    secondDeferred = r.deferred;
    return r.state;
  };
  const r2State =
    first.ownerPlayerId !== second.ownerPlayerId
      ? withMutualGhost(pre, r1.state, first.ownerPlayerId, first.instanceId, leaveSecond)
      : leaveSecond(r1.state);
  if (secondDeferred && !mutualLeaverHasLeft(r2State, second)) return { state: r2State, deferred: true, interrupted: true };
  return { state: restoreHungerGodMutualPartner(r2State, first, second), deferred: r1.deferred || secondDeferred, interrupted: false };
}

/** 相打ちの2体が場を離れたあと（または留まることが決まったあと）の、互いの「撃破したとき」。pre はバトルの時点。 */
function resolveMutualDestroyed(pre: GameState, afterBoth: GameState, ctx: MutualDestructionContext): GameState {
  // RS-450 地帝忍オヨブー【皇帝への忠義】（お互いに撃破されて捨札になったとき。rules/legend1/set7NamedEffectsA.ts）。
  return openLoyaltyToEmperor(resolveMutualDestroyers(pre, afterBoth, ctx, false), ctx);
}

/** 互いの「撃破したとき」だけ。beforeLeave は、2体ともまだ場にいる（捨札になったあとの RS-212 は、離れてから開く）。 */
function resolveMutualDestroyers(pre: GameState, afterBoth: GameState, ctx: MutualDestructionContext, beforeLeave: boolean): GameState {
  // 「これがバトルで撃破したとき」— 相打ちでも互いに相手を撃破したことになる（R-BTL-02・faq-card-3 RS-178 Q1・Q2）。
  // ターンプレイヤー（攻撃側）の効果から。
  const afterAttackerFx = applyMutualBattleDestroyFx(pre, afterBoth, ctx, "attacker", beforeLeave);
  const afterDefenderFx = applyMutualBattleDestroyFx(pre, afterAttackerFx, ctx, "defender", beforeLeave);
  // XG5-052 電王CF【俺達の必殺技】等（相打ちでも敵軍ユニットを撃破したことになる。rules/xg5/xg5Core.ts MUTUAL_DESTROY_HOOKS）。
  const afterXg5 = applyXg5MutualDestroy(afterDefenderFx, ctx.attackerPlayerId, ctx.attackerCardId, ctx.attackerInstanceId, ctx.defenderCard.instanceId);
  return applySagasSniperOnMutualDestruction(afterXg5, ctx);
}

const battleLine = (state: GameState): BattleDestroyFx["line"] => ({
  player1: { battle: state.players.player1.battle, rush: state.players.player1.rush },
  player2: { battle: state.players.player2.battle, rush: state.players.player2.rush },
});

/**
 * バトルで撃破されたユニットの離場に挟まった選択（レジスト・留まる効果・カウンター・置換・チェイス等）がすべて終わったら、待たせていた
 * 「撃破したとき」を解決する（core/applyAction.ts の後処理から呼ぶ）。レジスト・置換・カウンターで場に残っても、撃破した事実は残る
 * （R-DESTROY-02・R-KW-RESIST-05・XG6-035 Q2）。
 * 2026-12-24: 撃破した相手がレジスト・超シールド進化などを使えると（使わなくても）、RS-126【レッドビュート】等が発動しなかった。相打ちでは、
 * 相手がレジストを持つと RS-211【オーブルー】等も発動しなかった。
 */
export function resolveBattleDestroyFxWhenSettled(state: GameState): GameState {
  let next = state;
  for (let guard = 0; guard < 8 && next.battleDestroyFx; guard += 1) {
    const fx: BattleDestroyFx = next.battleDestroyFx;
    next = fx.step ? settleDestroyerStep(next) : settleWaitingDestroyers(next);
    // 効果で行ったバトルのぶんが済んだら、外側のバトルのぶんを続ける。
    if (next.battleDestroyFx !== fx.outer) break;
  }
  return next;
}

/** 待たせる「撃破したとき」を置く。途中で効果のバトルが挟まったときは、外側のバトルのぶんを outer に残す。 */
function waitDestroyFx(state: GameState, fx: BattleDestroyFx): GameState {
  return { ...state, battleDestroyFx: state.battleDestroyFx ? { ...fx, outer: state.battleDestroyFx } : fx };
}

function settleWaitingDestroyers(state: GameState): GameState {
  const wait = state.battleDestroyFx;
  if (!wait || state.pendingLeave || state.pendingRegister || state.pendingChase || state.pendingEffectChoice || state.pendingDamagePayment || state.queuedFieldLeaves?.length) return state;
  const cleared: GameState = { ...state, battleDestroyFx: state.winner ? undefined : wait.outer };
  if (state.winner) return cleared;
  const pre: GameState = {
    ...cleared,
    players: { player1: { ...cleared.players.player1, ...wait.line.player1 }, player2: { ...cleared.players.player2, ...wait.line.player2 } },
  };
  if (wait.mutual) return resolveMutualDestroyed(pre, cleared, wait.mutual);
  if (wait.won) return resolveBattleWonFx(cleared, pre, wait.won);
  return wait.defended ? resolveBattleDefendedFx(cleared, wait.defended) : cleared;
}

/** 撃破したユニットの行き先を変えるか選べるカード（XG7-008 は選ばずに除外する。rules/xg7/xg7Fields.ts）。 */
const MOVES_DESTROYED_UNIT = ["XG5-052", "XG4-010", "SX-005", "RS-133"];
function movesDestroyedUnit(state: GameState, destroyerInstanceId: string | undefined): boolean {
  const destroyer = (["player1", "player2"] as const).flatMap((p) => [...state.players[p].battle, ...state.players[p].rush]).find((c) => c.instanceId === destroyerInstanceId);
  return !!destroyer && MOVES_DESTROYED_UNIT.some((id) => isSameCardIdentity(destroyer.cardId, id));
}

/**
 * 撃破されたユニットの離場に、「撃破したとき」より後のタイミングの割り込みが挟まるか — レジスト・「撃破されたとき…かわりに」・
 * 「ユニットでなくなるとき」の留まる効果・チェイス・ダイノガッツ等。選ばずに捨札以外へ行く効果（RS-089・XG4-070）は、撃破した側が行き先を変えられるときだけ。
 * RS-052【超シールド進化】だけは「撃破される“とき”」で「撃破したとき」より前なので、先に聞く（R-TIME-01）。
 */
function asksToLeaveAfterDestroy(state: GameState, intents: LeaveIntent[]): boolean {
  const probe: GameState = { ...state, pendingEffectChoice: undefined, pendingLeave: undefined, pendingChase: undefined };
  let asks = false;
  for (const raw of intents) {
    const intent = xg7AdjustLeaveIntent(probe, raw);
    const hit = interceptLeave(probe, intent);
    if (hit?.state.pendingLeave?.superShieldInstanceId) return false;
    const card = findInZone(probe.players[intent.ownerPlayerId], intent.fromZone, intent.instanceId)?.card;
    if (
      hit ||
      canOfferRegister(probe, intent) ||
      (intent.toZone === "discard" &&
        !!card &&
        (shouldOfferToPowerOnDestroy(intent) ||
          !!triConcordVanishSource(probe, intent) ||
          (movesDestroyedUnit(probe, intent.battleOpponentInstanceId) &&
            (shouldMedicalRescueToPower(probe, intent.ownerPlayerId, card) || xg4DestroyedToDeckInstead(card.cardId, intent.ownerPlayerId, intent.phasePlayerId)))))
    ) {
      asks = true;
    }
  }
  return asks;
}

/**
 * 撃破されたユニットを場に置いたまま「撃破したとき」を解決し始める（R-TIME-01・R-KW-RESIST-05。rules/battleDestroyStep.ts）。
 * 解決が終わったら settleDestroyerStep が離す（バトルの解決の終わりと、core/applyAction.ts の後処理から呼ぶ）。
 * 2026-12-26 報告: レジストを先に聞いていたので、レジストを使われると XG5-052 電王CF【俺達の必殺技】が出なかった。
 */
function startDestroyerStep(state: GameState, fx: BattleDestroyFx, intents: LeaveIntent[], mutualDamageDone = false): GameState {
  const phasePlayerId = intents[0]!.phasePlayerId;
  // XG7-008【アースの戦士】の「捨札にするかわりに除外する」は、撃破した時点で決まる。
  const leaves = intents.map((i) => xg7AdjustLeaveIntent(state, i));
  const base = waitDestroyFx({ ...state, activePlayer: phasePlayerId }, { ...fx, step: "leave", leaves });
  if (state.winner) return base;
  const pre = preBattleState(base, fx.line);
  if (fx.won) return resolveBattleWonFx(base, pre, fx.won, true);
  if (fx.defended) return resolveBattleDefendedFx(base, fx.defended);
  return fx.mutual ? resolveMutualDestroyers(pre, mutualDamageDone ? base : applyMutualDestroyerDamage(base, fx.mutual), fx.mutual, true) : base;
}

function preBattleState(state: GameState, line: BattleDestroyFx["line"]): GameState {
  return { ...state, players: { player1: { ...state.players.player1, ...line.player1 }, player2: { ...state.players.player2, ...line.player2 } } };
}

function destroyerStepBlocked(state: GameState): boolean {
  return !!(
    state.pendingLeave ||
    state.pendingRegister ||
    state.pendingChase ||
    state.pendingEffectChoice ||
    state.pendingDamagePayment ||
    state.pendingCommandPayment ||
    state.queuedFieldLeaves?.length
  );
}

/** 「撃破したとき」→ 離場（割り込みを聞く）→ 離れたあとの処理、を操作待ちがなくなるたびに1つずつ進める。 */
function settleDestroyerStep(state: GameState): GameState {
  let next = dropDestroyedFromChoices(state);
  if (next.winner) return { ...next, battleDestroyFx: undefined };
  if (next.battleDestroyFx?.step === "leave") {
    if (destroyerStepBlocked(next)) return next;
    // 後処理で解決する「撃破したとき」（RK-271 の撃破・PM-001 と SX-005 の選択）も、離す前に済ませる。
    next = dropDestroyedFromChoices(openPromoTriggers(resolveRk13Kick(next)));
    if (next.winner) return { ...next, battleDestroyFx: undefined };
    if (destroyerStepBlocked(next)) return next;
    next = leaveAfterDestroy(next);
  }
  const fx = next.battleDestroyFx;
  if (fx?.step !== "after" || destroyerStepBlocked(next)) return next;
  return afterDestroyedLeft({ ...next, battleDestroyFx: fx.outer }, fx);
}

/** 「撃破したとき」を解決し終えたユニットを離す。効果で先に場を離れていれば何もしない。 */
function leaveAfterDestroy(state: GameState): GameState {
  const fx = state.battleDestroyFx!;
  const leaves = (fx.leaves ?? []).flatMap((leave) => {
    const zone = (["battle", "rush"] as const).find((z) => findInZone(state.players[leave.ownerPlayerId], z, leave.instanceId));
    return zone ? [{ ...leave, fromZone: zone }] : [];
  });
  const base: GameState = { ...state, battleDestroyFx: { ...fx, step: "after", leaves: undefined } };
  // 行き先を変えたときは、「そうしたとき」までが「撃破したとき」の効果なので、撃破された側の誘発は待たせる（R-TIME-01）。
  const ready = fx.then?.length ? beginDestroyTriggerHold(base) : base;
  const [first, second] = leaves;
  if (!first) return ready;
  return second ? leaveMutually(preBattleState(ready, fx.line), ready, first, second).state : tryLeaveField(ready, first).state;
}

/** 離場がすべて済んだあと: 「そうしたとき」→ 撃破されて捨札になったあとの効果。 */
function afterDestroyedLeft(state: GameState, fx: BattleDestroyFx): GameState {
  let next = fx.then?.length ? endDestroyTriggerHold(state) : state;
  for (const then of fx.then ?? []) {
    // 場に留まったなら「…に送ってもよい」を実行できていないので、「そうしたとき」以降は行わない（R-RES-06）。
    if (findCardOwner(next, then.instanceId)) continue;
    next =
      then.kind === "damage"
        ? applyDamageToPlayer(next, then.ownerPlayerId, 1, { kind: "none", activePlayer: turnPlayerOf(next) })
        : { ...next, ...updatePlayer(next, then.playerId, performDeckDraws(next.players[then.playerId], 1, "top")) };
  }
  const pre = preBattleState(next, fx.line);
  if (fx.won) {
    const { attackerId, attackerInstanceId, defenderOwner, defenderCard, defenderBp, phasePlayerId } = fx.won;
    // RK-324【凄いのが来るぜ！】「撃破して捨札にしたとき」。
    next = rk16OnBattleDestroy(next, attackerId, attackerInstanceId, defenderOwner, defenderCard.instanceId, defenderBp);
    if (fx.won.attackWin) next = applyXg5AttackLostToDiscard(next, attackerId, attackerInstanceId, phasePlayerId, defenderCard.instanceId);
    next = queueMirageKnuckle(next, attackerId, attackerInstanceId, phasePlayerId);
  } else if (fx.defended) {
    const { winnerId, winnerCard, defeatedOwner, defeatedCard, defeatedBp } = fx.defended;
    next = rk16OnBattleDestroy(next, winnerId, winnerCard.instanceId, defeatedOwner, defeatedCard.instanceId, defeatedBp);
  } else if (fx.mutual) {
    const ctx = fx.mutual;
    const attacker = ctx.attackerPlayerId;
    const enemies = attacker !== ctx.defenderOwner;
    if (enemies && ctx.attackerDestroyedDefenderInBattle !== false && ctx.defenderBpAtBattle !== undefined) {
      const bp = ctx.defenderBpAtBattle;
      next = withMutualGhost(pre, next, attacker, ctx.attackerInstanceId, (s) =>
        openMirageKnuckleChoice(
          rk16OnBattleDestroy(s, attacker, ctx.attackerInstanceId, ctx.defenderOwner, ctx.defenderCard.instanceId, bp),
          attacker,
          ctx.attackerInstanceId,
          ctx.attackerIntent.phasePlayerId,
        ),
      );
    }
    if (enemies && ctx.defenderDestroyedAttackerInBattle !== false && ctx.attackerBpAtBattle !== undefined) {
      const bp = ctx.attackerBpAtBattle;
      next = withMutualGhost(pre, next, ctx.defenderOwner, ctx.defenderCard.instanceId, (s) =>
        rk16OnBattleDestroy(s, ctx.defenderOwner, ctx.defenderCard.instanceId, attacker, ctx.attackerInstanceId, bp),
      );
    }
    next = openLoyaltyToEmperor(next, ctx);
  }
  return drainDeferredDestroyTriggers(next);
}

/** 相打ちで離場するユニットが、離場元（バトル／ラッシュエリア）からいなくなったか。 */
function mutualLeaverHasLeft(state: GameState, intent: LeaveIntent): boolean {
  return !findInZone(state.players[intent.ownerPlayerId], intent.fromZone, intent.instanceId);
}

/**
 * 「その場に留める」効果を見送って離場をやり直し、相打ちの相手など同時に離れる続きのユニット（followUpAttackerLeave）も離す。
 * 先のユニットが離れたあとに、ほかのカードの選択（「撃破されて捨札になったとき」等）が開いていても、続きのユニットは離す（leaveMutually と同じ）。
 * 2026-12-30: XG7-012【荒ぶるダイノガッツ】等を見送ると、相打ちの相手が撃破されずに場に残っていた。
 */
export function leaveThenFollowUp(state: GameState, intent: LeaveIntent): GameState {
  const left = tryLeaveField(state, intent).state;
  const follow = intent.followUpAttackerLeave;
  if (!follow || left.winner || !mutualLeaverHasLeft(left, intent)) return left;
  return tryLeaveField(left, { ...follow }).state;
}

const GHOST_FIELD_ZONES = ["battle", "rush"] as const;
const GHOST_OTHER_ZONES = ["discard", "power", "command", "hand", "deck", "operation", "exile"] as const;

/**
 * 相打ちで場を離れたユニット（instanceId）を、バトルの時点（pre）の並びの位置に置いた形で run を行い、そのあと離場後の置き場に戻す。
 * 撃破した側が場にいることを前提にした「撃破したとき」の判定を、相打ちでもバトルの時点の状態で行うため（R-BTL-02）。
 * pre の並びにいない、または post で場にいる（離場が止まった）ときは、そのまま run する。
 */
function withMutualGhost(pre: GameState, post: GameState, ownerId: PlayerId, instanceId: string, run: (s: GameState) => GameState): GameState {
  const prePlayer = pre.players[ownerId];
  let fieldZone: (typeof GHOST_FIELD_ZONES)[number] | undefined;
  let fieldIndex = -1;
  for (const z of GHOST_FIELD_ZONES) {
    const i = prePlayer[z].findIndex((c) => c.instanceId === instanceId);
    if (i >= 0) {
      fieldZone = z;
      fieldIndex = i;
      break;
    }
  }
  const postPlayer = post.players[ownerId];
  if (!fieldZone || GHOST_FIELD_ZONES.some((z) => postPlayer[z].some((c) => c.instanceId === instanceId))) return run(post);
  const ghost = prePlayer[fieldZone][fieldIndex];
  if (!ghost) return run(post);
  let restZone: (typeof GHOST_OTHER_ZONES)[number] | undefined;
  let restIndex = -1;
  let restCard: CardInstance | undefined;
  for (const z of GHOST_OTHER_ZONES) {
    const cards = postPlayer[z] ?? [];
    const i = cards.findIndex((c) => c.instanceId === instanceId);
    if (i >= 0) {
      restZone = z;
      restIndex = i;
      restCard = cards[i];
      break;
    }
  }
  const field = [...postPlayer[fieldZone]];
  field.splice(Math.min(fieldIndex, field.length), 0, ghost);
  const withGhostPlayer = { ...postPlayer, [fieldZone]: field };
  if (restZone) withGhostPlayer[restZone] = (postPlayer[restZone] ?? []).filter((c) => c.instanceId !== instanceId);
  const ran = run({ ...post, players: { ...post.players, [ownerId]: withGhostPlayer } });
  const after = ran.players[ownerId];
  const ghostZone = GHOST_FIELD_ZONES.find((z) => after[z].some((c) => c.instanceId === instanceId));
  // run の中で場を離れた（効果で動かした）ときは、その置き場のまま。
  if (!ghostZone) return ran;
  const restored = { ...after, [ghostZone]: after[ghostZone].filter((c) => c.instanceId !== instanceId) };
  if (restZone && restCard) {
    const cards = [...(restored[restZone] ?? [])];
    cards.splice(Math.min(restIndex, cards.length), 0, restCard);
    restored[restZone] = cards;
  }
  return { ...ran, players: { ...ran.players, [ownerId]: restored } };
}

/**
 * 相打ちで、side のユニットが相手を撃破したことによる「これがバトルで撃破したとき」（R-BTL-02「互いに相手を撃破したことになる」・
 * faq-card-3 RS-178 Q1・Q2）。撃破した側をバトルの時点の並びに置いた形で、片方だけが撃破されたときと同じ処理を行う。
 * 攻撃側: RK-271・RK-324・XG4 系・XG3-045・SX-005 等・RS-211・RS-212・RS-226・RS-126・本文の「撃破したとき、相手に N 点」。
 * 守り側: 片方だけが撃破されたときに守り側で解決する効果（RK-324・XG4 系・XG3-045・本文の N 点）。
 * XG1-003・XG1-095 はバトルの解決の後の続き（xg1aAfterBattle）で両方の向きを解決している。
 */
function applyMutualBattleDestroyFx(pre: GameState, post: GameState, ctx: MutualDestructionContext, side: "attacker" | "defender", beforeLeave: boolean): GameState {
  if (post.winner) return post;
  if (ctx.attackerPlayerId === ctx.defenderOwner) return post;
  const attackerCard = [...pre.players[ctx.attackerPlayerId].battle, ...pre.players[ctx.attackerPlayerId].rush].find((c) => c.instanceId === ctx.attackerInstanceId);
  if (!attackerCard) return post;
  const phasePlayerId = ctx.attackerIntent.phasePlayerId ?? turnPlayerOf(pre);
  // 「勝っても撃破される」で自壊したユニットは、バトル相手に撃破されたことにならない（R-BTL-03・atwiki/page-1974）。
  if (side === "attacker" && ctx.attackerDestroyedDefenderInBattle === false) return post;
  if (side === "defender" && ctx.defenderDestroyedAttackerInBattle === false) return post;
  if (side === "attacker") {
    const winnerId = ctx.attackerPlayerId;
    const winnerInstanceId = ctx.attackerInstanceId;
    const defeatedOwner = ctx.defenderOwner;
    const defeated = ctx.defenderCard;
    const defeatedBp = ctx.defenderBpAtBattle;
    if (defeatedBp === undefined) return post;
    return withMutualGhost(pre, post, winnerId, winnerInstanceId, (s0) => {
      let s = s0;
      s = applyBattleDestroyHooks(s, winnerId, winnerInstanceId, defeatedOwner, defeated, defeatedBp, ctx.defenderSpAtBattle, ctx.defenderSpBlankAtBattle);
      // XG2-026【激流一刀】: 捨札になったときは離場の中で開く。場に残ったときはここで開く。
      if (findCardOwner(s, defeated.instanceId)) s = openGekiryuDraw(s, winnerId, winnerInstanceId, phasePlayerId);
      s = openInazumaTonfaChoice(s, winnerId, winnerInstanceId);
      // RS-212【爆烈ミラージュナックル】: 撃破したユニットは捨札に移ったあと（段階 4）なので、待ち行列に積まずに今開く。
      if (!beforeLeave) s = openMirageKnuckleChoice(s, winnerId, winnerInstanceId, phasePlayerId);
      s = openDeathStingerChoice(s, winnerId, winnerInstanceId, defeatedBp, phasePlayerId);
      s = openRaigekiZanChoice(s, winnerId, winnerInstanceId, defeated, phasePlayerId);
      if (turnPlayerOf(s) === winnerId) {
        const red = openRedBoot(s, winnerId, attackerCard);
        s = red.logs.length > 0 ? { ...red.state, log: [...red.state.log, ...red.logs] } : red.state;
        for (const run of [
          // RS-133【ブルバドス活人剣】・RS-171【マキシマムペネトレーション】（2026-12-24: 相打ちでは発動しなかった）。
          (x: GameState) => applyBlueBadosLifeSword(x, winnerId, attackerCard, defeatedOwner, defeated),
          (x: GameState) => applyMaximumPenetration(x, winnerId, attackerCard, ctx.attackerBpAtBattle ?? 0),
        ]) {
          const r = run(s);
          s = r.logs.length > 0 ? { ...r.state, log: [...r.state.log, ...r.logs] } : r.state;
        }
      }
      if (!ctx.effectBattle) {
        // 「これがアタックして敵軍ユニットを撃破したとき」— XG7-025【正義のツバサ】・XG7-037 ※・XG6-035【ビッカーチャージブレイク】
        //（2026-12-24: 相打ちでは発動しなかった）。「アタックしてバトルに勝ったとき」の効果は、相打ちでは勝っていないので呼ばない。
        s = xg7OnAttackWin(s, pre, winnerId, winnerInstanceId, defeatedOwner, defeated.instanceId, defeatedBp, true);
        s = xg6OnAttackWin(s, winnerId, winnerInstanceId);
      }
      const dd = resolveDestroyerDamageByText(s, winnerId, attackerCard.cardId, defeated);
      return { ...dd.state, log: [...dd.state.log, ...dd.logs] };
    });
  }
  const winnerId = ctx.defenderOwner;
  const winnerInstanceId = ctx.defenderCard.instanceId;
  const defeatedOwner = ctx.attackerPlayerId;
  const defeatedBp = ctx.attackerBpAtBattle;
  if (defeatedBp === undefined) return post;
  return withMutualGhost(pre, post, winnerId, winnerInstanceId, (s0) => {
    let s = s0;
    s = rk16OnBattleDestroy(s, winnerId, winnerInstanceId, defeatedOwner, ctx.attackerInstanceId, defeatedBp);
    s = xg4OnBattleDestroy(s, winnerId, winnerInstanceId, defeatedOwner, ctx.attackerInstanceId, defeatedBp, ctx.attackerSpAtBattle);
    s = applyXg3OnBattleDestroy(s, winnerId, winnerInstanceId, defeatedOwner, ctx.attackerInstanceId, ctx.attackerSpBlankAtBattle);
    s = openRaigekiZanChoice(s, winnerId, winnerInstanceId, attackerCard, phasePlayerId);
    const dd = resolveDestroyerDamageByText(s, winnerId, ctx.defenderCard.cardId, attackerCard);
    return { ...dd.state, log: [...dd.state.log, ...dd.logs] };
  });
}

/**
 * RS-580 ン・マ の※（ユニットでなくなるとき捨札をすべて山札に戻す）と相討ち: 2体は同時に撃破されるので、
 * ン・マのテキストを実行してから両方が捨札になる（faq-card-8 RS-580）。処理順でン・マを先に処理しても
 * 相手のユニットは山札に戻らず捨札に置かれる。
 */
function restoreHungerGodMutualPartner(
  state: GameState,
  first: LeaveIntent,
  second: LeaveIntent,
): GameState {
  if (first.leavingCardId !== "RS-580" && second.leavingCardId !== "RS-580") return state;
  let next = state;
  for (const intent of [first, second]) {
    if (intent.leavingCardId === "RS-580" || intent.toZone !== "discard") continue;
    const owner = next.players[intent.ownerPlayerId];
    const deckIndex = owner.deck.findIndex((c) => c.instanceId === intent.instanceId);
    if (deckIndex < 0) continue;
    const inDeck = { index: deckIndex, card: owner.deck[deckIndex]! };
    const [, deck] = removeAt(owner.deck, inDeck.index);
    next = {
      ...next,
      ...updatePlayer(next, intent.ownerPlayerId, {
        ...owner,
        deck,
        discard: [...owner.discard, inDeck.card],
      }),
    };
    // ログの「捨札N枚を山札に戻した」からこの1枚を引く（log/hungerShuffleLog.ts）。
    next = uncountHungerShuffle(next, intent.ownerPlayerId, 1);
  }
  return next;
}

/**
 * RS-178 シルバー【サガスナイパー】「自軍ターン中、これがユニットを撃破したとき」— 引き分けでお互いに撃破と
 * なっても、ユニットを撃破したことには違いないので発動する（faq-card-3 RS-178 Q1・Q2）。
 */
function applySagasSniperOnMutualDestruction(state: GameState, ctx: MutualDestructionContext): GameState {
  if (state.pendingEffectChoice || state.winner) return state;
  if (turnPlayerOf(state) !== ctx.attackerPlayerId) return state;
  if (getConditionalNamedEffect(ctx.attackerCardId)?.effectId !== "sagas_sniper") return state;
  // 撃破したユニットの、撃破されたときの必要パワーの数字（RS-460【忍法花爆弾】等。rules/fieldUnitPowerCost.ts）。
  const destroyedCost = fieldUnitPowerCost(state, ctx.defenderOwner, ctx.defenderCard, 99);
  const withChoice = startSagasSniperChoice(state, {
    playerId: ctx.attackerPlayerId,
    sourceCardId: ctx.attackerCardId,
    sourceInstanceId: ctx.attackerInstanceId,
    phasePlayerId: ctx.attackerPlayerId,
    maxPowerCost: destroyedCost,
  });
  if (withChoice?.pendingEffectChoice?.effectId !== "sagas_sniper") return state;
  return {
    ...withChoice,
    log: [
      ...withChoice.log,
      buildLogEntry(ctx.attackerPlayerId, "named_effect", ctx.attackerCardId, state.definitions, "sagas_sniper"),
    ],
  };
}

function zoneFingerprint(state: GameState): string {
  const zones = ["deck", "hand", "discard", "power", "command", "rush", "battle", "operation"] as const;
  const parts: string[] = [String(state.winner)];
  for (const playerId of Object.keys(state.players).sort() as PlayerId[]) {
    const player = state.players[playerId];
    parts.push(`${playerId}:dmg=${player.damage}`);
    for (const zone of zones) {
      const cards = (player[zone] ?? []) as CardInstance[];
      parts.push(`${playerId}.${zone}=${cards.map((c) => `${c.instanceId}${c.faceDown ? "~" : ""}`).sort().join(",")}`);
    }
  }
  return parts.join("|");
}

/**
 * 相打ちの処理順で結果（各カードの置き場・ダメージ・勝敗）が変わるか。
 * どちらかの順で離場の対応（反応窓・選択）が挟まる場合は、従来どおり守り側から処理する。
 */
function mutualDestructionOrderMatters(state: GameState, ctx: MutualDestructionContext): boolean {
  const defenderFirst = processMutualDestruction(state, ctx, ctx.defenderIntent.instanceId);
  const attackerFirst = processMutualDestruction(state, ctx, ctx.attackerInstanceId);
  if (defenderFirst.deferred || attackerFirst.deferred) return false;
  return zoneFingerprint(defenderFirst.state) !== zoneFingerprint(attackerFirst.state);
}

/** Event Listener から呼ばれるバトル解決の実装本体。 */
export function resolveBattlePendingCore(
  state: GameState,
  pending: PendingBattle,
): { state: GameState; log: string } {
  // 効果で行うバトル（アタックではない）で撃破したユニットは、その効果の結果に書く（log/effectScope.ts。アタックのバトルの
  // 撃破はルールの処理なので書かない）。
  return pending.effectBattle ? withEffectBattleScope(() => resolveBattlePendingCoreImpl(state, pending)) : resolveBattlePendingCoreImpl(state, pending);
}

function resolveBattlePendingCoreImpl(
  state: GameState,
  pending: PendingBattle,
): { state: GameState; log: string } {
  // RM-036 暴魂チューボ【剣の使い手】: バトルの解決の後で相手にダメージ（rules/rm/rm2Effects.ts rm2AfterBattle）。
  let rm2Post: ((s: GameState) => GameState) | undefined;
  // XG1-003【新飛羽返し】: バトルで撃破したとき（rules/xg1/xg1aEffects.ts xg1aAfterBattle）。
  let xg1Post: ((s: GameState) => GameState) | undefined;
  const finish = (nextState: GameState, log: string) => {
    let resolved = nextState;
    if (rm2Post) resolved = rm2Post(resolved);
    if (xg1Post) resolved = xg1Post(resolved);
    if (pending.mirageBeamDiscard) {
      const player = resolved.players[pending.attackerPlayerId];
      resolved = {
        ...resolved,
        ...updatePlayer(resolved, pending.attackerPlayerId, {
          ...player,
          discard: [...player.discard, pending.mirageBeamDiscard],
        }),
      };
    }
    if (pending.mirageBeamDefenderDiscard) {
      const player = resolved.players[pending.defenderPlayerId];
      resolved = {
        ...resolved,
        ...updatePlayer(resolved, pending.defenderPlayerId, {
          ...player,
          discard: [...player.discard, pending.mirageBeamDefenderDiscard],
        }),
      };
    }
    // RK-183【ZOキック】: バトルを終えるたび、このターン BP-1000（rules/rk/rk9UnitEffects.ts）。
    if (!pending.battleCancelled) resolved = rk9AfterBattle(resolved, pending);
    resolved = { ...resolved, pendingBattle: undefined };
    // バトルの後の「撃破したとき」（XG1-003・XG1-095 等）まで済んだら、場に置いたままの撃破されたユニットを離す。
    if (resolved.battleDestroyFx?.step && resolved.battleDestroyFx !== state.battleDestroyFx) resolved = settleDestroyerStep(resolved);
    const restored = restorePhaseActivePlayerUnlessBlocked(resolved, pending.phasePlayerId);
    return {
      // 効果でのバトル（effectBattle）はアタックではないので、バトル進入の手番（アタック／ストライク／パス）は終えない。
      state: pending.effectBattle ? restored : finishBattleEntryIf(restored, pending.attackerInstanceId),
      log,
    };
  };

  if (pending.battleCancelled) {
    const attacker = state.players[pending.attackerPlayerId];
    const nextAttacker = markUnitBattleActed(attacker, pending.attackerInstanceId);
    return finish(
      {
        ...state,
        ...updatePlayer(state, pending.attackerPlayerId, nextAttacker),
      },
      buildLogEntry(
        pending.attackerPlayerId,
        "battle",
        pending.attackerInstanceId,
        state.definitions,
        "cancelled",
      ),
    );
  }

  // RK-050【音撃斬・閻魔裁き】: 裁鬼のアタックなら、解決の直前に数字を選ぶ（選んだあとこのバトルを解決し直す）。
  const sabaki = tryOpenRk3BattleChoice(state, pending);
  if (sabaki) return { state: sabaki, log: buildLogEntry(pending.attackerPlayerId, "battle", pending.attackerInstanceId, state.definitions, "rk050_choose_number") };
  // XG2-010【龍星キック】ほか「アタックするとき、バトルの前に」（選んだあとこのバトルを解決し直す。rules/xg2/xg2Effects.ts）。
  const xg2Before = tryOpenXg2BattleChoice(state, pending);
  if (xg2Before) return { state: xg2Before, log: buildLogEntry(pending.attackerPlayerId, "battle", pending.attackerInstanceId, state.definitions, "xg2_before_battle") };
  // XG3-091【パルセイバー】・XG3-097【キャプテンルーレット】: バトルの前の処理（済ませたらこのバトルを解決し直す。rules/xg3/xg3eEffects.ts）。
  const xg3Before = openXg3BeforeBattle(state, pending);
  if (xg3Before) return { state: xg3Before, log: buildLogEntry(pending.attackerPlayerId, "battle", pending.attackerInstanceId, state.definitions, "xg3_before_battle") };

  const attackerId = pending.attackerPlayerId;
  const defenderId = pending.defenderPlayerId;
  let battleState = state;
  const attacker = battleState.players[attackerId];
  const defenderInstanceId = pending.substituteInstanceId ?? pending.defenderInstanceId;

  let defenderOwner = defenderId;
  let defenderZone: "rush" | "battle" = "battle";
  if (pending.substituteInstanceId) {
    const located = findCardOwner(battleState, pending.substituteInstanceId);
    if (located) {
      defenderOwner = located.playerId;
      defenderZone = located.zone;
    }
  } else if (
    findInZone(battleState.players[defenderId], "rush", pending.defenderInstanceId)
  ) {
    defenderZone = "rush";
  }

  const defenderPlayer = battleState.players[defenderOwner];
  const attackerFound =
    findInZone(attacker, "battle", pending.attackerInstanceId) ??
    findInZone(attacker, "rush", pending.attackerInstanceId);
  const defenderFound = findInZone(defenderPlayer, defenderZone, defenderInstanceId);

  // ルール: R-TIME-01 — 通常のアタックでは「アタックされたとき」の反応より前に解決済み（core/applyAction.ts）。
  if (attackerFound && !pending.onAttackResolved && !pending.effectBattle) {
    battleState = tryResolveDslTriggeredEffects({
      state: battleState,
      cardId: attackerFound.card.cardId,
      instanceId: pending.attackerInstanceId,
      playerId: attackerId,
      phasePlayerId: pending.phasePlayerId,
      triggerType: "on_attack",
    }).state;
  }

  const refreshedAttacker = battleState.players[attackerId];
  const refreshedAttackerFound = findUnitInRushOrBattle(
    refreshedAttacker,
    pending.attackerInstanceId,
  );
  const refreshedDefenderPlayer = battleState.players[defenderOwner];
  const refreshedDefenderFound = findInZone(
    refreshedDefenderPlayer,
    defenderZone,
    defenderInstanceId,
  );

  if (!refreshedAttackerFound || !refreshedDefenderFound) {
    const markAttackerActedOnFail = (base: GameState): GameState => {
      if (!refreshedAttackerFound || pending.effectBattle) return base;
      const currentAttacker = base.players[attackerId];
      return {
        ...base,
        ...updatePlayer(base, attackerId, markUnitBattleActed(
          currentAttacker,
          pending.attackerInstanceId,
        )),
      };
    };
    const logCardId = refreshedAttackerFound?.card.cardId ?? pending.attackerInstanceId;
    return finish(
      markAttackerActedOnFail({ ...battleState }),
      buildLogEntry(attackerId, "battle", logCardId, battleState.definitions, "failed"),
    );
  }

  // RK-050【音撃斬・閻魔裁き】: 選んだ数字（必要パワー・ナンバー）でバトルする（rules/rk/rk3UnitEffects.ts）。
  // XG3-097【キャプテンルーレット】で決めた数字（rules/xg3/xg3eEffects.ts）。
  const rk3Values = rk3BattleValues(battleState, pending) ?? pending.xg3Values ?? null;
  const attackerBp = rk3Values ? rk3Values.attacker : battleAttackerBpBonus(battleState, pending);
  const defenderBp = rk3Values ? rk3Values.defender : battleDefenderBp(battleState, pending);
  // 「撃破したユニットのSPが1以上だったなら」（XG4-046）: 場を離れる前、バトルの時点の SP（分数 SP・※タクス込み）。
  const attackerSpAtBattle = strikeDamageFor(battleState.definitions, refreshedAttackerFound.card, battleState, attackerId);
  const defenderSpAtBattle = strikeDamageFor(battleState.definitions, refreshedDefenderFound.card, battleState, defenderOwner);
  // 「SPが空欄ではないユニットを（バトルで）撃破したとき」（RK-005・XG3-045）: タクス等で SP を得ていれば空欄ではない（atwiki/page-104）。
  const attackerSpBlankAtBattle = fieldUnitSpBlank(battleState, attackerId, refreshedAttackerFound.card);
  const defenderSpBlankAtBattle = fieldUnitSpBlank(battleState, defenderOwner, refreshedDefenderFound.card);

  // RK-268 デスガロン【分析能力】: バトルの勝ち負けは本来の BP で決める（BP の変動そのものは無効にしない。atwiki/page-1349 Q2。rules/rk/rk13Fields.ts）。
  // XG5-088 カバドス【力まかせ】（これがバトルするとき。rules/xg5/xg5Fields.ts）。
  const printedBattle = !rk3Values && (rk13BattleUsesPrintedBp(battleState) || xg5BattleUsesPrintedBp(refreshedAttackerFound.card.cardId, refreshedDefenderFound.card.cardId));
  const compareAttackerBp = printedBattle ? rk13PrintedBp(battleState, refreshedAttackerFound.card.cardId) : attackerBp;
  const compareDefenderBp = printedBattle ? rk13PrintedBp(battleState, refreshedDefenderFound.card.cardId) : defenderBp;
  const destroyAttacker = compareAttackerBp <= compareDefenderBp;
  const destroyDefender = compareDefenderBp <= compareAttackerBp;

  // SX-003・XG6-052: ※「バトルに勝っても撃破される」が無効のユニット（rules/unnamedTextNegation.ts）。
  const winTextOff = (ownerId: PlayerId, card: CardInstance) => promoNegatesUnnamedText(battleState, ownerId, card.instanceId);
  const winButSelfDestruct =
    (!destroyAttacker &&
    destroyDefender &&
    battleState.activePlayer !== attackerId &&
    ((winButDestroyedVsSp1(refreshedAttackerFound.card.cardId) && !winTextOff(attackerId, refreshedAttackerFound.card)) ||
      rk1WinButDestroyed(battleState, attackerId, pending.attackerInstanceId) ||
      // RK-224 京介変身体【サポート】（rules/rk/rk11Fields.ts）。
      rk11KyosukeWinButDestroyed(battleState, attackerId, pending.attackerInstanceId)) &&
    winDestroyOpponentQualifies(
      battleState,
      refreshedAttackerFound.card.cardId,
      refreshedDefenderFound.card,
      defenderOwner,
    )) ||
    // XG6-049 ※: ウイングを持つユニットとバトルしたとき、バトルに勝っても撃破される（自軍ターンも含む。rules/xg6/xg6Fields.ts）。
    (!destroyAttacker && destroyDefender && !winTextOff(attackerId, refreshedAttackerFound.card) && xg6WinButDestroyed(battleState, refreshedAttackerFound.card, refreshedDefenderFound.card, defenderOwner));

  const winButDefenderSelfDestruct =
    (destroyAttacker &&
    !destroyDefender &&
    battleState.activePlayer !== defenderOwner &&
    ((winButDestroyedVsSp1(refreshedDefenderFound.card.cardId) && !winTextOff(defenderOwner, refreshedDefenderFound.card)) ||
      // RK-019 音撃で「…バトルに勝っても撃破される」と書かれているかのように扱うユニット（rules/rk/rk1NamedEffects.ts）。
      rk1WinButDestroyed(battleState, defenderOwner, defenderInstanceId) ||
      rk11KyosukeWinButDestroyed(battleState, defenderOwner, defenderInstanceId)) &&
    winDestroyOpponentQualifies(
      battleState,
      refreshedDefenderFound.card.cardId,
      refreshedAttackerFound.card,
      attackerId,
    )) ||
    (destroyAttacker && !destroyDefender && !winTextOff(defenderOwner, refreshedDefenderFound.card) && xg6WinButDestroyed(battleState, refreshedDefenderFound.card, refreshedAttackerFound.card, attackerId));

  // RS-220【反射バリア】: 自軍 S ユニットとバトルした敵軍 S ユニットは、バトルに勝っても撃破される。
  const reflectBarrierDefender =
    destroyAttacker &&
    !destroyDefender &&
    reflectBarrierDestroysWinner(
      battleState,
      defenderOwner,
      refreshedDefenderFound.card.cardId,
      refreshedAttackerFound.card.cardId,
    );
  const reflectBarrierAttacker =
    !destroyAttacker &&
    destroyDefender &&
    reflectBarrierDestroysWinner(
      battleState,
      attackerId,
      refreshedAttackerFound.card.cardId,
      refreshedDefenderFound.card.cardId,
    );

  // RK-040 ベノスネーカー【毒液】: 敵軍ターン中、これとバトルした「男」「女」のユニットはバトルに勝っても撃破される（rules/rk/rk2UnitEffects.ts）。
  // RK-181【ハイバイブネイル】「これとバトルしたSユニットは、バトルに勝っても撃破される」も同じ扱い（rules/rk/rk9UnitEffects.ts）。
  const venomDefender =
    !destroyDefender &&
    (rk2VenomDestroys(battleState, defenderOwner, refreshedDefenderFound.card, refreshedAttackerFound.card) ||
      rk9WinButDestroyed(battleState, defenderOwner, refreshedDefenderFound.card, refreshedAttackerFound.card) ||
      // RK-310 モモタロス（2nd）の※（「女」とバトルしたとき、バトルに勝っても撃破される。rules/rk/rk15UnitEffects.ts）。
      (!winTextOff(defenderOwner, refreshedDefenderFound.card) && rk15WinButDestroyed(battleState, defenderOwner, refreshedDefenderFound.card, refreshedAttackerFound.card)));
  const venomAttacker =
    !destroyAttacker &&
    (rk2VenomDestroys(battleState, attackerId, refreshedAttackerFound.card, refreshedDefenderFound.card) ||
      rk9WinButDestroyed(battleState, attackerId, refreshedAttackerFound.card, refreshedDefenderFound.card) ||
      rk15WinButDestroyed(battleState, attackerId, refreshedAttackerFound.card, refreshedDefenderFound.card));

  const finalDestroyDefender = destroyDefender || winButDefenderSelfDestruct || reflectBarrierDefender || venomDefender;

  // XG2-086: during enemy turn (attacker's turn), units that win are also destroyed
  // XG3-087: same but only for S-units
  const defenderCausesWinnerDestruction =
    !destroyAttacker &&
    destroyDefender &&
    battleState.activePlayer === attackerId &&
    (() => {
      const defCardId = refreshedDefenderFound.card.cardId;
      if (winTextOff(defenderOwner, refreshedDefenderFound.card)) return false;
      if (defCardId === "XG2-086") return true;
      if (defCardId === "XG3-087") return isSmallUnitOnField(battleState, refreshedAttackerFound.card);
      return false;
    })();

  const finalDestroyAttacker =
    destroyAttacker || winButSelfDestruct || defenderCausesWinnerDestruction || reflectBarrierAttacker || venomAttacker;
  rm2Post = rm2AfterBattle(battleState, pending, {
    attacker: refreshedAttackerFound.card,
    defender: refreshedDefenderFound.card,
    defenderOwner,
    attackerBp,
    defenderBp,
    attackerDestroyed: finalDestroyAttacker,
    defenderDestroyed: finalDestroyDefender,
  });
  xg1Post = xg1aAfterBattle(battleState, pending, {
    attacker: refreshedAttackerFound.card,
    defender: refreshedDefenderFound.card,
    defenderOwner,
    attackerBp,
    defenderBp,
    attackerDestroyed: finalDestroyAttacker,
    defenderDestroyed: finalDestroyDefender,
  });
  const detail = `${cardName(battleState.definitions, refreshedDefenderFound.card.cardId)}:${compareAttackerBp}vs${compareDefenderBp}`;
  const log = buildLogEntry(
    attackerId,
    "battle",
    refreshedAttackerFound.card.cardId,
    battleState.definitions,
    detail,
  );

  const markAttackerActed = (base: GameState): GameState => {
    if (pending.effectBattle) return base;
    const currentAttacker = base.players[attackerId];
    return {
      ...base,
      ...updatePlayer(base, attackerId, markUnitBattleActed(
        currentAttacker,
        pending.attackerInstanceId,
      )),
    };
  };

  const attackerZone = refreshedAttackerFound.zone;
  // RS-182 ジャイアントローラー: 捨札になったときにダメージにする（置き先は捨札のまま。置換・カウンターの窓を開く）。
  const defenderAsDamage = shouldBattleDestroyToPower(battleState, pending, defenderInstanceId);
  const attackerAsDamage = shouldBattleDestroyToPower(battleState, pending, pending.attackerInstanceId);
  const defenderLeaveZone = "discard" as const;
  const attackerLeaveZone = "discard" as const;
  const attackerLeaveIntent: LeaveIntent = {
    ownerPlayerId: attackerId,
    instanceId: pending.attackerInstanceId,
    fromZone: attackerZone,
    toZone: attackerLeaveZone,
    leavingCardId: refreshedAttackerFound.card.cardId,
    phasePlayerId: pending.phasePlayerId,
    discardAsDamage: attackerAsDamage || undefined,
    // ルール: R-KW-RESIST-03 — 「バトルに勝っても撃破される」効果での撃破はレジスト不可。
    registerEligible:
      finalDestroyAttacker &&
      !winButSelfDestruct &&
      !defenderCausesWinnerDestruction &&
      !reflectBarrierAttacker &&
      !venomAttacker &&
      // R-KW-RESIST-02: ラッシュエリアでバトルして撃破された場合もレジストできる。
      (attackerZone === "battle" || attackerZone === "rush") &&
      // RK-267【怪魔稲妻剣】: これとバトルして撃破された敵軍ユニットはレジストを発動できない（rules/rk/rk13Fields.ts）。
      !rk13BlocksResist(refreshedDefenderFound.card.cardId),
    battleOpponentInstanceId: defenderInstanceId,
  };

  let nextState = battleState;
  let extraLogs: string[] = [];
  // ルール: R-ERR-RS065 — 分数SPは並びにある間の値で判定する（撃破されて並びから外れる前に判定）。
  const focusedBreakthroughQualifies =
    refreshedAttackerFound.card.cardId === "RS-065" &&
    unitQualifiesForFocusedBreakthrough(battleState, defenderOwner, refreshedDefenderFound.card);

  const defenderLeaveIntent: LeaveIntent = {
    ownerPlayerId: defenderOwner,
    instanceId: defenderInstanceId,
    fromZone: defenderZone,
    toZone: defenderLeaveZone,
    leavingCardId: refreshedDefenderFound.card.cardId,
    phasePlayerId: pending.phasePlayerId,
    discardAsDamage: defenderAsDamage || undefined,
    // ルール: R-KW-RESIST-03 — 防御側も「勝っても撃破」で倒された場合はレジスト不可（BP で負けたときだけ可）。
    registerEligible:
      destroyDefender &&
      !winButDefenderSelfDestruct &&
      !reflectBarrierDefender &&
      !venomDefender &&
      (defenderZone === "battle" || defenderZone === "rush") &&
      // RK-267【怪魔稲妻剣】（rules/rk/rk13Fields.ts）。
      !rk13BlocksResist(refreshedAttackerFound.card.cardId) &&
      // XG7-032【ライダーダブルキック】（rules/xg7/xg7Fields.ts）。
      !xg7BlocksResist(battleState, pending),
    battleOpponentInstanceId: pending.attackerInstanceId,
  };

  if (finalDestroyDefender && finalDestroyAttacker) {
    // ルール: R-BTL-02, R-SIM-01 — 相打ちの 2 体は同時に撃破された扱い。その後の処理順は
    // ターンプレイヤーが決める。順番で結果が変わるときだけ選択を開く（例: プテラノドンと
    // レスキューファイター。faq-card-1 RS-018 Q12）。
    const ctx: MutualDestructionContext = {
      attackerPlayerId: attackerId,
      attackerInstanceId: pending.attackerInstanceId,
      attackerCardId: refreshedAttackerFound.card.cardId,
      defenderOwner,
      defenderCard: refreshedDefenderFound.card,
      defenderIntent: defenderLeaveIntent,
      attackerIntent: attackerLeaveIntent,
      focusedBreakthroughQualifies,
      defenderSpBlankAtBattle,
      ...(pending.effectBattle ? { effectBattle: true } : {}),
      attackerBpAtBattle: attackerBp,
      defenderBpAtBattle: defenderBp,
      // BP の比べ合いで相手を撃破したか（「勝っても撃破される」等の自壊・効果の撃破は含まない。R-BTL-03）。
      attackerDestroyedDefenderInBattle: destroyDefender,
      defenderDestroyedAttackerInBattle: destroyAttacker,
      attackerSpAtBattle,
      defenderSpAtBattle,
      attackerSpBlankAtBattle,
    };
    const chooser = pending.phasePlayerId;
    if (mutualDestructionOrderMatters(nextState, ctx)) {
      const withChoice: GameState = {
        ...nextState,
        pendingEffectChoice: {
          playerId: chooser,
          effectId: "simultaneous_order",
          sourceCardId: "engine",
          kind: "simultaneous_order",
          phasePlayerId: chooser,
          validInstanceIds: [defenderInstanceId, pending.attackerInstanceId],
          selectedInstanceIds: [],
          optional: false,
          mutualDestructionMeta: ctx,
        },
        activePlayer: chooser,
      };
      return finish(withChoice, log);
    }
    const processed = processMutualDestruction(nextState, ctx, defenderInstanceId);
    // RS-408【プロミネンス・シャワー】: 「バトルに勝っても撃破される」で撃破された敵軍ユニットの持ち主にダメージ。
    let processedState = processed.state;
    if (winButSelfDestruct) processedState = applyProminenceShower(processedState, attackerId);
    if (winButDefenderSelfDestruct) processedState = applyProminenceShower(processedState, defenderOwner);
    return finish(processedState, log);
  }

  if (finalDestroyDefender) {
    // ルール: R-TIME-01 — 撃破された側の誘発（段階 2「撃破されたとき」・段階 4「撃破されて捨札になったとき」）は、
    // 撃破した側の段階 1「撃破したとき」（自動処理・選択とも）を解決し終えるまで待たせる（rules/destroyTriggerQueue.ts）。
    const won: BattleWonContext = {
      attackerId,
      attackerInstanceId: pending.attackerInstanceId,
      defenderOwner,
      defenderCard: refreshedDefenderFound.card,
      defenderBp,
      defenderSpBlank: defenderSpBlankAtBattle,
      defenderSp: defenderSpAtBattle,
      focusedBreakthroughQualifies,
      destroyedByBpCompare: destroyDefender,
      attackWin: !pending.effectBattle,
      attackerSurvived: true,
      phasePlayerId: pending.phasePlayerId,
      battle: pending,
    };
    // レジスト・留まる効果などが挟まるなら、離す前に「撃破したとき」を解決する（R-KW-RESIST-05）。
    if (asksToLeaveAfterDestroy(nextState, [defenderLeaveIntent])) {
      return finish(startDestroyerStep(markAttackerActed(nextState), { won, line: battleLine(battleState) }, [defenderLeaveIntent]), log);
    }
    const leaveResult = tryLeaveField(beginDestroyTriggerHold(nextState), defenderLeaveIntent);
    if (leaveResult.deferred) {
      const released = endDestroyTriggerHold(leaveResult.state);
      let withAttacker = finalDestroyAttacker ? released : markAttackerActed(released);
      // 離場の応答（ダイノガッツ・超シールド進化等）やレジストの選択待ち: 場に残っても撃破した事実は残る（R-DESTROY-02・R-KW-RESIST-05）。
      // 撃破した側の「撃破したとき」「バトルに勝ったとき」は、選択が終わってから解決する（resolveBattleDestroyFxWhenSettled）。
      if (withAttacker.pendingLeave || withAttacker.pendingRegister) {
        return finish(waitDestroyFx(withAttacker, { won, line: battleLine(battleState) }), log);
      }
      // 撃破されたことで発動するほかのカードの選択（RK-303【擬態の解除】・XG6-001 火の山、吠える・RK-081 ゲゲル・XG2-029【災魔ツリー】等）が
      // 開くとき: 「撃破したとき」はそれより前（R-TIME-01）。離す前に戻って「撃破したとき」を解決してから離す。
      // 2026-12-30: ここで一部の効果しか開いておらず、RS-126【レッドビュート】・RS-178・RS-211・RS-422 等の選択が出なかった。
      // 開いたのがアタックした側自身の「撃破したとき」（XG2-026【激流一刀】のドロー）なら、戻らずにそのまま答える。
      if (withAttacker.pendingEffectChoice && withAttacker.pendingEffectChoice.sourceInstanceId !== pending.attackerInstanceId) {
        return finish(startDestroyerStep(markAttackerActed(nextState), { won, line: battleLine(battleState) }, [defenderLeaveIntent]), log);
      }
      if (!finalDestroyAttacker) withAttacker = applyBattleDestroyHooks(withAttacker, attackerId, pending.attackerInstanceId, defenderOwner, refreshedDefenderFound.card, defenderBp, defenderSpAtBattle, defenderSpBlankAtBattle);
      if (!withAttacker.pendingLeave && !withAttacker.pendingRegister) {
        // 撃破は済み、別の選択が開いている — RS-226（段階 1）を先に、RS-212（段階 4）は段階の順に処理する。
        withAttacker = queueMirageKnuckle(withAttacker, attackerId, pending.attackerInstanceId, pending.phasePlayerId);
        withAttacker = openDeathStingerChoice(
          withAttacker,
          attackerId,
          pending.attackerInstanceId,
          defenderBp,
          pending.phasePlayerId,
        );
        withAttacker = openRaigekiZanChoice(
          withAttacker,
          attackerId,
          pending.attackerInstanceId,
          refreshedDefenderFound.card,
          pending.phasePlayerId,
        );
        // RK-069【ミスティースラッシュ】（rules/rk/rk4UnitEffects.ts）。
        if (!finalDestroyAttacker && !pending.effectBattle) {
          withAttacker = rk4OnAttackWin(withAttacker, attackerId, pending.attackerInstanceId, refreshedDefenderFound.card, defenderOwner);
          // RK-183【ZOキック】（rules/rk/rk9UnitEffects.ts）。
          withAttacker = rk9OnAttackWin(withAttacker, attackerId, pending.attackerInstanceId);
          // RK-203【アクセルモード】（rules/rk/rk10UnitEffects.ts）。
          withAttacker = rk10OnAttackWin(withAttacker, attackerId, pending.attackerInstanceId, pending.phasePlayerId);
          // RK-269【シャドーセイバー】（rules/rk/rk13UnitEffects.ts）。
          withAttacker = rk13OnAttackWin(withAttacker, attackerId, pending.attackerInstanceId, pending.phasePlayerId);
          // XG5-029・XG5-034（rules/xg5/xg5bEffects.ts）。
          withAttacker = applyXg5AttackWin(withAttacker, attackerId, pending.attackerInstanceId, pending.phasePlayerId, refreshedDefenderFound.card.instanceId);
          withAttacker = applyXg5AttackLostToDiscard(withAttacker, attackerId, pending.attackerInstanceId, pending.phasePlayerId, refreshedDefenderFound.card.instanceId);
          // XG7-025【正義のツバサ】・XG7-037 ※（rules/xg7/xg7Effects.ts）。
          withAttacker = xg7OnAttackWin(withAttacker, battleState, attackerId, pending.attackerInstanceId, defenderOwner, defenderInstanceId, defenderBp);
          // XG6-035【ビッカーチャージブレイク】（rules/xg6/xg6bEffects.ts）。
          withAttacker = xg6OnAttackWin(withAttacker, attackerId, pending.attackerInstanceId);
        }
        withAttacker = drainDeferredDestroyTriggers(withAttacker);
      }
      return finish(withAttacker, log);
    }
    nextState = endDestroyTriggerHold(leaveResult.state);
    if (!finalDestroyAttacker) nextState = applyBattleDestroyHooks(nextState, attackerId, pending.attackerInstanceId, defenderOwner, refreshedDefenderFound.card, defenderBp, defenderSpAtBattle, defenderSpBlankAtBattle);

    if (refreshedAttackerFound.card.cardId === "RS-065" && fieldNamedTextLive(nextState, refreshedAttackerFound.card)) {
      const fb = resolveFocusedBreakthroughDamage(
        nextState,
        attackerId,
        pending.attackerInstanceId,
        defenderOwner,
        refreshedDefenderFound.card,
        focusedBreakthroughQualifies,
      );
      nextState = fb.state;
      extraLogs = fb.logs;
    }
    nextState = openInazumaTonfaChoice(nextState, attackerId, pending.attackerInstanceId);
    if (destroyDefender) {
      nextState = openMiracleKikoudanChoice(nextState, attackerId, refreshedAttackerFound.card.cardId);
    }
    // RS-212【爆烈ミラージュナックル】（「捨札にしたあとで選ぶ」— 段階 4）は段階の順に解決する待ち行列へ。
    // RS-226【爆竜必殺デススティンガー】（撃破したとき — 段階 1）は今開く。
    nextState = queueMirageKnuckle(nextState, attackerId, pending.attackerInstanceId, pending.phasePlayerId);
    nextState = openDeathStingerChoice(
      nextState,
      attackerId,
      pending.attackerInstanceId,
      defenderBp,
      pending.phasePlayerId,
    );
    nextState = openRaigekiZanChoice(
      nextState,
      attackerId,
      pending.attackerInstanceId,
      refreshedDefenderFound.card,
      pending.phasePlayerId,
    );
    {
      // 「これが（L）ユニットを撃破したとき、相手に N 点ダメージ」（本文の文言で判断。RS-346 等）。
      const dd = resolveDestroyerDamageByText(
        nextState,
        attackerId,
        refreshedAttackerFound.card.cardId,
        refreshedDefenderFound.card,
      );
      nextState = dd.state;
      extraLogs = [...extraLogs, ...dd.logs];
      // RK-005 超電子ダイナモの能力（SP が空欄ではないユニットを撃破したとき、相手に1点ダメージ。rules/rk/rk1NamedEffects.ts）。
      const dynamo = applyRk1DestroyerDamage(nextState, attackerId, pending.attackerInstanceId, refreshedDefenderFound.card.cardId, defenderSpBlankAtBattle);
      nextState = dynamo.state;
      extraLogs = [...extraLogs, ...dynamo.logs];
    }
    if (refreshedAttackerFound.card.cardId === "RS-685") {
      const bc = resolveBlackCondorDestroyDamage(
        nextState,
        attackerId,
        pending.attackerInstanceId,
        defenderOwner,
        refreshedDefenderFound.card,
        refreshedAttackerFound.card.cardId,
      );
      nextState = bc.state;
      extraLogs = [...extraLogs, ...bc.logs];
    }
  }

  if (finalDestroyAttacker) {
    const defended: BattleDefendedContext | undefined = finalDestroyDefender
      ? undefined
      : {
          winnerId: defenderOwner,
          winnerCard: refreshedDefenderFound.card,
          defeatedOwner: attackerId,
          defeatedCard: refreshedAttackerFound.card,
          defeatedBp: attackerBp,
          defeatedSp: attackerSpAtBattle,
          defeatedSpBlank: attackerSpBlankAtBattle,
          phasePlayerId: pending.phasePlayerId,
        };
    if (defended && asksToLeaveAfterDestroy(nextState, [attackerLeaveIntent])) {
      return finish(startDestroyerStep(nextState, { defended, line: battleLine(battleState) }, [attackerLeaveIntent]), log);
    }
    const leaveResult = tryLeaveField(nextState, attackerLeaveIntent);
    if (leaveResult.deferred) {
      return finish(defended ? waitDestroyFx(leaveResult.state, { defended, line: battleLine(battleState) }) : leaveResult.state, log);
    }
    nextState = leaveResult.state;
    if (defended) {
      nextState = resolveBattleDefendedFx(nextState, defended);
    }
  } else if (destroyDefender) {
    const winFx = resolveLegend3OnBattleWin(
      nextState,
      pending,
      refreshedDefenderFound.card,
      defenderOwner,
    );
    nextState = {
      ...winFx.state,
      log: [...nextState.log, ...winFx.logs, ...extraLogs],
    };
    extraLogs = [];
    if (!winFx.skipMarkAttackerActed) {
      nextState = markAttackerActed(nextState);
    }
    // RS-422【大頑頑拳】: アタックしてバトルに勝つたび、敵軍コマンドをホールドして追加でアタックできる。
    if (!pending.effectBattle) nextState = openDaiganganKen(nextState, attackerId, pending.attackerInstanceId);
    // RK-069【ミスティースラッシュ】: 「ミラーモンスター」にアタックしてバトルに勝つたび、追加でアタックできる（rules/rk/rk4UnitEffects.ts）。
    if (!pending.effectBattle) nextState = rk4OnAttackWin(nextState, attackerId, pending.attackerInstanceId, refreshedDefenderFound.card, defenderOwner);
    // RK-183【ZOキック】: アタックしてバトルに勝つたび、追加でアタックできる（rules/rk/rk9UnitEffects.ts）。
    if (!pending.effectBattle) nextState = rk9OnAttackWin(nextState, attackerId, pending.attackerInstanceId);
    // RK-203【アクセルモード】: 自軍ターン中、アタックしてバトルに勝ったとき（rules/rk/rk10UnitEffects.ts）。
    if (!pending.effectBattle) nextState = rk10OnAttackWin(nextState, attackerId, pending.attackerInstanceId, pending.phasePlayerId);
    // RK-269【シャドーセイバー】: 自軍ターン中、アタックしてバトルに勝ったとき（rules/rk/rk13UnitEffects.ts）。
    if (!pending.effectBattle) nextState = rk13OnAttackWin(nextState, attackerId, pending.attackerInstanceId, pending.phasePlayerId);
    // XG5-029【頑頑ナックル落とし】・XG5-034【二刀流烈火大斬刀】（rules/xg5/xg5bEffects.ts）。
    if (!pending.effectBattle) nextState = applyXg5AttackWin(nextState, attackerId, pending.attackerInstanceId, pending.phasePlayerId, refreshedDefenderFound.card.instanceId);
    // XG5-069【待ち伏せ】: 撃破されて捨札になったとき（rules/xg5/xg5dEffects.ts）。
    if (!pending.effectBattle) nextState = applyXg5AttackLostToDiscard(nextState, attackerId, pending.attackerInstanceId, pending.phasePlayerId, refreshedDefenderFound.card.instanceId);
    // XG7-025【正義のツバサ】・XG7-037 ※: アタックして敵軍ユニットを撃破したとき（rules/xg7/xg7Effects.ts）。
    if (!pending.effectBattle) nextState = xg7OnAttackWin(nextState, battleState, attackerId, pending.attackerInstanceId, defenderOwner, defenderInstanceId, defenderBp);
    // XG6-035【ビッカーチャージブレイク】: アタックして敵軍ユニットを撃破したとき（rules/xg6/xg6bEffects.ts）。
    if (!pending.effectBattle) nextState = xg6OnAttackWin(nextState, attackerId, pending.attackerInstanceId);
    // XG4-060【フォトンブレイカー】: BP の下三桁が500のユニットにアタックしてバトルに勝ったとき（rules/xg4/xg4Effects.ts）。
    if (!pending.effectBattle) nextState = xg4OnAttackWin(nextState, pending, defenderBp);
  } else {
    nextState = markAttackerActed(nextState);
  }

  // RS-408【プロミネンス・シャワー】: 「バトルに勝っても撃破される」で撃破された敵軍ユニットの持ち主にダメージ。
  if (winButSelfDestruct) nextState = applyProminenceShower(nextState, attackerId);
  if (winButDefenderSelfDestruct) nextState = applyProminenceShower(nextState, defenderOwner);

  // 撃破した側の段階 1（上の RS-226 等と、バトルに勝ったときの RS-126【レッドビュート】等）を処理し終えた:
  // 撃破された側の段階 2・4 と RS-212 を段階の順に解決する（R-TIME-01）。
  // 段階 1 の選択が開いていれば、その解決後（core/applyAction.ts の後処理）に続きを解決する。
  nextState = drainDeferredDestroyTriggers(nextState);
  let finishedState: GameState = {
    ...nextState,
    log: [...nextState.log, ...extraLogs],
  };
  return finish(finishedState, log);
}

registerBattlePendingResolver(resolveBattlePendingCore);

/** 「これがバトルで敵軍ユニットを撃破したとき」のうち、弾ごとの処理（アタックした側。相打ちと、アタックされた側は一部だけ）。 */
function applyBattleDestroyHooks(state: GameState, winnerId: PlayerId, winnerInstanceId: string, defeatedOwner: PlayerId, defeated: CardInstance, bp: number, sp: number | undefined, spBlank: boolean | undefined): GameState {
  // RK-271【ライジングマイティキック】（rules/rk/rk13UnitEffects.ts）。
  let next = rk13OnBattleDestroy(state, winnerId, winnerInstanceId, defeated.instanceId, bp);
  // RK-324【凄いのが来るぜ！】: ライドしているユニットが BP4000 以上の敵軍 S ユニットをバトルで撃破して捨札にしたとき（rules/rk/rk16UnitEffects.ts）。
  next = rk16OnBattleDestroy(next, winnerId, winnerInstanceId, defeatedOwner, defeated.instanceId, bp);
  // クロスギャザー ザ・ジェットアクセル XG4-010・XG4-017 等（rules/xg4/xg4Effects.ts）。
  next = xg4OnBattleDestroy(next, winnerId, winnerInstanceId, defeatedOwner, defeated.instanceId, bp, sp);
  // XG3-045【超電稲妻キック】等（rules/xg3/xg3Effects.ts）。
  next = applyXg3OnBattleDestroy(next, winnerId, winnerInstanceId, defeatedOwner, defeated.instanceId, spBlank);
  // PM-001【真っ向両断】等（rules/promo）。
  return promoOnBattleDestroy(next, winnerId, winnerInstanceId, defeatedOwner, defeated.instanceId, defeated.cardId);
}

/** アタックされた側だけが、アタックしてきたユニットを撃破したとき。 */
function resolveBattleDefendedFx(state: GameState, ctx: BattleDefendedContext): GameState {
  const id = ctx.winnerCard.instanceId;
  // RK-324【凄いのが来るぜ！】（アタックしてきたユニットを、ライドしているユニットがバトルで撃破したとき）。
  let next = rk16OnBattleDestroy(state, ctx.winnerId, id, ctx.defeatedOwner, ctx.defeatedCard.instanceId, ctx.defeatedBp);
  next = xg4OnBattleDestroy(next, ctx.winnerId, id, ctx.defeatedOwner, ctx.defeatedCard.instanceId, ctx.defeatedBp, ctx.defeatedSp);
  next = applyXg3OnBattleDestroy(next, ctx.winnerId, id, ctx.defeatedOwner, ctx.defeatedCard.instanceId, ctx.defeatedSpBlank);
  next = openRaigekiZanChoice(next, ctx.winnerId, id, ctx.defeatedCard, ctx.phasePlayerId);
  // アタックしてきたユニットをバトルで撃破した側の「撃破したとき、相手に N 点ダメージ」（RS-346 等）。
  const dd = resolveDestroyerDamageByText(next, ctx.winnerId, ctx.winnerCard.cardId, ctx.defeatedCard);
  return { ...dd.state, log: [...dd.state.log, ...dd.logs] };
}

/**
 * 撃破されたユニットの離場に挟まった選択の後で、アタックした側の「撃破したとき」「アタックしてバトルに勝ったとき」を処理する。
 * before はバトルの時点の並び。バトルの解決（resolveBattlePendingCore）で撃破がすぐ済んだときと同じ効果を、同じ順に処理する。
 */
function resolveBattleWonFx(state: GameState, before: GameState, ctx: BattleWonContext, beforeLeave = false): GameState {
  let next = state;
  let logs: string[] = [];
  const attackerCard =
    next.players[ctx.attackerId].battle.find((c) => c.instanceId === ctx.attackerInstanceId) ??
    next.players[ctx.attackerId].rush.find((c) => c.instanceId === ctx.attackerInstanceId);
  if (attackerCard && ctx.attackerSurvived) {
    next = applyBattleDestroyHooks(next, ctx.attackerId, ctx.attackerInstanceId, ctx.defenderOwner, ctx.defenderCard, ctx.defenderBp, ctx.defenderSp, ctx.defenderSpBlank);
    // XG2-026【激流一刀】: 捨札になったときは離場の中で開く。場に残ったときはここで開く。
    if (findCardOwner(next, ctx.defenderCard.instanceId)) next = openGekiryuDraw(next, ctx.attackerId, ctx.attackerInstanceId, ctx.phasePlayerId);
  }
  if (attackerCard?.cardId === "RS-065" && fieldNamedTextLive(next, attackerCard)) {
    const fb = resolveFocusedBreakthroughDamage(next, ctx.attackerId, ctx.attackerInstanceId, ctx.defenderOwner, ctx.defenderCard, ctx.focusedBreakthroughQualifies);
    next = fb.state;
    logs = [...logs, ...fb.logs];
  }
  if (attackerCard) {
    next = openInazumaTonfaChoice(next, ctx.attackerId, ctx.attackerInstanceId);
    if (ctx.destroyedByBpCompare) next = openMiracleKikoudanChoice(next, ctx.attackerId, attackerCard.cardId);
  }
  // 「捨札にしたあとで選ぶ」— 離す前の解決（beforeLeave）では、離れてから積む（afterDestroyedLeft）。
  if (!beforeLeave) next = queueMirageKnuckle(next, ctx.attackerId, ctx.attackerInstanceId, ctx.phasePlayerId);
  next = openDeathStingerChoice(next, ctx.attackerId, ctx.attackerInstanceId, ctx.defenderBp, ctx.phasePlayerId);
  next = openRaigekiZanChoice(next, ctx.attackerId, ctx.attackerInstanceId, ctx.defenderCard, ctx.phasePlayerId);
  if (attackerCard) {
    const dd = resolveDestroyerDamageByText(next, ctx.attackerId, attackerCard.cardId, ctx.defenderCard);
    next = dd.state;
    logs = [...logs, ...dd.logs];
    const dynamo = applyRk1DestroyerDamage(next, ctx.attackerId, ctx.attackerInstanceId, ctx.defenderCard.cardId, ctx.defenderSpBlank);
    next = dynamo.state;
    logs = [...logs, ...dynamo.logs];
    if (attackerCard.cardId === "RS-685") {
      const bc = resolveBlackCondorDestroyDamage(next, ctx.attackerId, ctx.attackerInstanceId, ctx.defenderOwner, ctx.defenderCard, attackerCard.cardId);
      next = bc.state;
      logs = [...logs, ...bc.logs];
    }
  }
  if (attackerCard && ctx.attackerSurvived && ctx.destroyedByBpCompare) {
    // RS-126【レッドビュート】・RS-178【サガスナイパー】・RS-171・RS-133・【バキバキパンチ】（rules/legend3/destroyEffects.ts）。
    const fx = resolveLegend3OnBattleWin(next, ctx.battle, ctx.defenderCard, ctx.defenderOwner);
    next = fx.logs.length > 0 ? { ...fx.state, log: [...fx.state.log, ...fx.logs] } : fx.state;
  }
  if (ctx.attackWin && attackerCard) {
    next = openDaiganganKen(next, ctx.attackerId, ctx.attackerInstanceId);
    next = rk4OnAttackWin(next, ctx.attackerId, ctx.attackerInstanceId, ctx.defenderCard, ctx.defenderOwner);
    next = rk9OnAttackWin(next, ctx.attackerId, ctx.attackerInstanceId);
    next = rk10OnAttackWin(next, ctx.attackerId, ctx.attackerInstanceId, ctx.phasePlayerId);
    next = rk13OnAttackWin(next, ctx.attackerId, ctx.attackerInstanceId, ctx.phasePlayerId);
    next = applyXg5AttackWin(next, ctx.attackerId, ctx.attackerInstanceId, ctx.phasePlayerId, ctx.defenderCard.instanceId);
    if (!beforeLeave) next = applyXg5AttackLostToDiscard(next, ctx.attackerId, ctx.attackerInstanceId, ctx.phasePlayerId, ctx.defenderCard.instanceId);
    next = xg7OnAttackWin(next, before, ctx.attackerId, ctx.attackerInstanceId, ctx.defenderOwner, ctx.defenderCard.instanceId, ctx.defenderBp, true);
    next = xg6OnAttackWin(next, ctx.attackerId, ctx.attackerInstanceId);
    next = xg4OnAttackWin(next, { attackerPlayerId: ctx.attackerId, attackerInstanceId: ctx.attackerInstanceId }, ctx.defenderBp);
  }
  if (!beforeLeave) next = drainDeferredDestroyTriggers(next);
  return logs.length > 0 ? { ...next, log: [...next.log, ...logs] } : next;
}

/** `BattleDeclared` イベント経由でバトルを解決する（後方互換 API）。 */
export function resolveBattlePending(
  state: GameState,
  pending: PendingBattle,
): { state: GameState; log: string } {
  return emitBattleDeclaredAndResolve(state, pending);
}

export function finalizeBattlePending(
  state: GameState,
  pending: PendingBattle,
): GameState {
  return resolveBattlePending(state, pending).state;
}

export function finalizeRushPending(state: GameState, pending: PendingRush): GameState {
  return {
    ...state,
    pendingRush: undefined,
    activePlayer: pending.phasePlayerId,
  };
}

/**
 * この離場が撃破によるものか。
 * ルール: R-DESTROY-01 — 離場パイプラインで捨札へ送るのは撃破。バトルの BP 比較による撃破
 * （registerEligible）は置き先がパワーゾーンでも撃破。効果でパワー／コマンドゾーンに置くのは撃破ではない。
 */
export function isDestructionLeave(
  pending: Pick<PendingLeave, "toZone" | "registerEligible" | "notDestruction" | "replacedDestruction">,
): boolean {
  if (pending.notDestruction) return false;
  return pending.toZone === "discard" || pending.registerEligible === true || pending.replacedDestruction === true;
}

export function finalizeLeavePending(
  state: GameState,
  pending: PendingLeave,
  prevented: boolean,
): GameState {
  if (prevented) {
    const base: GameState = {
      ...state,
      pendingLeave: undefined,
      activePlayer: pending.phasePlayerId,
    };
    // ルール: R-DESTROY-02 — 置換・カウンターで場に留まっても「撃破された」事実は残り、
    // 「撃破されたとき」の効果は発動する（「撃破されて捨札になったとき」は発動しない）。
    if (!isDestructionLeave(pending)) return base;
    const fact = resolveDestroyedFactEffects(base, pending.ownerPlayerId, pending.leavingCardId);
    return fact.logs.length > 0 ? { ...fact.state, log: [...fact.state.log, ...fact.logs] } : fact.state;
  }

  // 「…捨札にしてもよい。そうしたとき」等: 離れるかを確かめているだけなら、まだ動かさない（rules/leaveHoldState.ts）。
  const held = passHeldLeave(state, pending);
  if (held) return held;

  if (canOfferRegister(state, pending)) {
    // RS-052【超シールド進化】を見送ったあと、レジストより先に「撃破したとき」を解決する（R-KW-RESIST-05）。
    const waiting = state.battleDestroyFx;
    if (waiting && !waiting.step) {
      const { followUpAttackerLeave: follow, superShieldInstanceId: _s, ...rest } = pending;
      const leave: LeaveIntent = { ...rest, superShieldDeclined: true };
      const { outer, ...fx } = waiting;
      return startDestroyerStep({ ...state, pendingLeave: undefined, battleDestroyFx: outer }, fx, follow ? [leave, follow] : [leave], true);
    }
    return {
      ...state,
      pendingRegister: toPendingRegister(pending),
      activePlayer: pending.ownerPlayerId,
    };
  }

  const owner = state.players[pending.ownerPlayerId];
  const found = findInZone(owner, pending.fromZone, pending.instanceId);
  if (!found) {
    return {
      ...state,
      pendingLeave: undefined,
      activePlayer: pending.phasePlayerId,
    };
  }

  if (pending.toZone === "battle") {
    // ルール: R-MOVE-01 — ラッシュエリア→バトルエリアの移動（ピットインダイブ等）。撃破ではない。
    const [, rest] = removeAt(owner[pending.fromZone], found.index);
    const moved = {
      ...owner,
      [pending.fromZone]: rest,
      battle: [...(pending.fromZone === "battle" ? rest : owner.battle), found.card],
    };
    // 効果の結果のログ: 動かしたその場で記録する（log/effectScope.ts）。
    recordCardMove(
      {
        instanceId: pending.instanceId,
        from: { owner: pending.ownerPlayerId, zone: pending.fromZone },
        to: { owner: pending.ownerPlayerId, zone: "battle" },
        faceDown: false,
        destroyed: false,
      },
      { epoch: currentShuffleEpoch(), leave: true },
    );
    // 効果で出たユニットの「※これはバトルエリアに出たとき撃破される」（rules/destroyOnEnterBattle.ts）。
    return destroyOnEnterAfterEffectPlacement(
      {
        ...state,
        pendingLeave: undefined,
        activePlayer: pending.phasePlayerId,
        ...updatePlayer(state, pending.ownerPlayerId, moved),
      },
      pending.ownerPlayerId,
      [pending.instanceId],
      pending.phasePlayerId,
    );
  }

  const [, fromCards] = removeAt(owner[pending.fromZone], found.index);
  const leavingCard = sanitizeUnitLeavingField(
    found.card,
    pending.fromZone,
    pending.toZone === "deck_top" || pending.toZone === "deck_bottom" ? "deck" : pending.toZone,
  );
  let nextOwner: typeof owner;
  let medicalRescueToPower = false;
  let triConcordId: string | null = null;
  let discardAsDamage = false;
  let xg7Exiled = false;
  let toDeckInstead = false;

  if (pending.toZone === "deck_top") {
    // ルール: R-MOVE-01 — 山札に戻すのも「場を離れる」移動（ウラ向きで山札の上へ）。下に重ねていたカードは捨札になる（山札の下と同じ。
    // 2026-12-11: 山札の上に戻したユニットの下のカードがどこにも残らず消えていた）。
    const stacked = (found.card.stackedCards ?? []).map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }));
    nextOwner = {
      ...owner,
      [pending.fromZone]: fromCards,
      deck: [{ instanceId: leavingCard.instanceId, cardId: leavingCard.cardId }, ...owner.deck],
      discard: [...owner.discard, ...stacked],
    };
  } else if (pending.toZone === "deck_bottom") {
    // ルール: R-MOVE-01 — 山札の下に戻すのも「場を離れる」移動（ウラ向きで山札の下へ）。下に重ねていたカードは捨札になり、
    // これに乗っていたユニットはライドしていない状態になる。
    const unmount = (cards: typeof fromCards) =>
      cards.map((c) => {
        if (c.mountedOnInstanceId !== leavingCard.instanceId) return c;
        const { mountedOnInstanceId: _m, ...rest } = c;
        return rest as typeof c;
      });
    const stacked = (found.card.stackedCards ?? []).map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }));
    nextOwner = {
      ...owner,
      rush: unmount(pending.fromZone === "rush" ? fromCards : owner.rush),
      battle: unmount(pending.fromZone === "battle" ? fromCards : owner.battle),
      deck: pending.shuffleDeck ? shuffleCards([...owner.deck, { instanceId: leavingCard.instanceId, cardId: leavingCard.cardId }]) : [...owner.deck, { instanceId: leavingCard.instanceId, cardId: leavingCard.cardId }],
      discard: [...owner.discard, ...stacked],
    };
  } else if (pending.toZone === "hand") {
    // 持ち主の手札に戻す（rules/bounce.ts。「ユニットでなくなるとき」その場に留まる効果を見送ったとき等）。手札に戻すのも「場を離れる」移動
    // （R-MOVE-01）。下に重ねていたカードは捨札になり、これに乗っていたユニットはライドしていない状態になる（deck_bottom と同じ）。
    const unmount = (cards: typeof fromCards) =>
      cards.map((c) => {
        if (c.mountedOnInstanceId !== leavingCard.instanceId) return c;
        const { mountedOnInstanceId: _m, ...rest } = c;
        return rest as typeof c;
      });
    const stacked = (found.card.stackedCards ?? []).map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }));
    nextOwner = {
      ...owner,
      rush: unmount(pending.fromZone === "rush" ? fromCards : owner.rush),
      battle: unmount(pending.fromZone === "battle" ? fromCards : owner.battle),
      hand: [...owner.hand, { instanceId: leavingCard.instanceId, cardId: leavingCard.cardId }],
      discard: [...owner.discard, ...stacked],
    };
  } else if (pending.toZone === "exile") {
    // ゲームから除外する（rules/fieldLeaveQueue.ts exileFieldUnit。「ユニットでなくなるとき」その場に留まる効果を見送ったとき）。
    // 下に重ねていたカードは捨札になり、これに乗っていたユニットはライドしていない状態になる（手札に戻すときと同じ）。
    const unmount = (cards: typeof fromCards) =>
      cards.map((c) => {
        if (c.mountedOnInstanceId !== leavingCard.instanceId) return c;
        const { mountedOnInstanceId: _m, ...rest } = c;
        return rest as typeof c;
      });
    const stacked = (found.card.stackedCards ?? []).map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }));
    nextOwner = {
      ...owner,
      rush: unmount(pending.fromZone === "rush" ? fromCards : owner.rush),
      battle: unmount(pending.fromZone === "battle" ? fromCards : owner.battle),
      exile: [...(owner.exile ?? []), { instanceId: leavingCard.instanceId, cardId: leavingCard.cardId }],
      discard: [...owner.discard, ...stacked],
    };
  } else if (pending.toZone === "power" && pending.powerDamage) {
    // 効果でパワーゾーンにダメージとして送る（rules/rm/rm1Effects.ts moveFieldUnit の power_damage。留まる効果を見送ったとき）。
    nextOwner = {
      ...owner,
      [pending.fromZone]: fromCards,
      power: [...owner.power, { ...leavingCard, faceDown: true }],
      damage: owner.damage + 1,
    };
  } else if (pending.toZone === "command") {
    // 持ち主のコマンドゾーンにホールド状態（commandReleased ならリリース状態）で置く（置けなければ捨札。R-ZONE-08）。場の状態は持ち込まない。下に重ねていたカードは
    // 捨札になり、これにライドしていたユニットはライドしていない状態になる（rules/fieldLeaveQueue.ts。R-KW-CHASE-01）。
    const unmount = (cards: typeof fromCards) =>
      cards.map((c) => {
        if (c.mountedOnInstanceId !== leavingCard.instanceId) return c;
        const { mountedOnInstanceId: _m, ...rest } = c;
        return rest as typeof c;
      });
    const plain = { instanceId: leavingCard.instanceId, cardId: leavingCard.cardId };
    const stacked = (found.card.stackedCards ?? []).map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }));
    const toCommand = owner.command.length < COMMAND_ZONE_MAX;
    nextOwner = {
      ...owner,
      rush: unmount(pending.fromZone === "rush" ? fromCards : owner.rush),
      battle: unmount(pending.fromZone === "battle" ? fromCards : owner.battle),
      command: toCommand ? [...owner.command, { ...plain, commandHeld: !pending.commandReleased }] : owner.command,
      discard: [...owner.discard, ...(toCommand ? [] : [plain]), ...stacked],
    };
  } else if (
    pending.toZone === "discard" &&
    !pending.notDestruction &&
    (medicalRescueToPower = shouldMedicalRescueToPower(state, pending.ownerPlayerId, found.card))
  ) {
    nextOwner = {
      ...owner,
      [pending.fromZone]: fromCards,
      power: [...owner.power, { ...leavingCard, faceDown: false }],
    };
  } else if (
    pending.toZone === "discard" &&
    !pending.notDestruction &&
    shouldOfferToPowerOnDestroy(pending)
  ) {
    return startToPowerOnDestroyChoice(state, pending, leavingCard, fromCards);
  } else if (
    pending.toZone === "discard" &&
    !pending.notDestruction &&
    (triConcordId = triConcordVanishSource(state, pending))
  ) {
    // RS-567 トライコンドル【カラクリ忍法・消身の術】（rules/legend1/set8NamedEffectsC.ts）。
    return startToPowerOnDestroyChoice(state, pending, leavingCard, fromCards, { cardId: "RS-567", instanceId: triConcordId });
  } else if (pending.toZone === "discard" && pending.xg7Exile) {
    // XG7-008【アースの戦士】: 捨札にするかわりにゲームから除外する（rules/xg7/xg7Fields.ts）。
    xg7Exiled = true;
    nextOwner = {
      ...owner,
      [pending.fromZone]: fromCards,
      exile: [...(owner.exile ?? []), leavingCard],
    };
  } else if (
    pending.toZone === "discard" &&
    !pending.notDestruction &&
    (toDeckInstead = xg4DestroyedToDeckInstead(found.card.cardId, pending.ownerPlayerId, pending.phasePlayerId))
  ) {
    // XG4-070【不死身のドーパント】: 敵軍ターン中に撃破されて捨札になるとき、かわりに持ち主の山札に戻してシャッフルする（rules/xg4/xg4dEffects.ts）。
    nextOwner = {
      ...owner,
      [pending.fromZone]: fromCards,
      deck: xg4ShuffleInto(owner.deck, leavingCard),
    };
  } else if (pending.toZone === "discard" && pending.discardAsDamage && !pending.notDestruction) {
    // RS-182 ジャイアントローラー: 撃破されて捨札になったとき、持ち主のパワーゾーンにダメージにして置く。
    discardAsDamage = true;
    nextOwner = {
      ...owner,
      [pending.fromZone]: fromCards,
      power: [...owner.power, { ...leavingCard, faceDown: true }],
      damage: owner.damage + 1,
    };
  } else if (pending.toZone === "discard") {
    nextOwner = {
      ...owner,
      [pending.fromZone]: fromCards,
      discard: [...owner.discard, leavingCard],
    };
  } else {
    nextOwner = {
      ...owner,
      [pending.fromZone]: fromCards,
      power: [...owner.power, { ...leavingCard, faceDown: false }],
    };
  }

  if (pending.fromZone === "rush" || pending.fromZone === "battle") {
    nextOwner = restoreMountedVehicleIfMistakenlyDiscarded(
      nextOwner,
      found.card,
      pending.fromZone,
    );
  }

  let nextStateBase = {
    ...state,
    pendingLeave: undefined,
    activePlayer: pending.phasePlayerId,
    ...updatePlayer(state, pending.ownerPlayerId, nextOwner),
  };

  const effectiveToZone = xg7Exiled
    ? "exile"
    : toDeckInstead
    ? "deck"
    : medicalRescueToPower || discardAsDamage
    ? "power" // ルール: R-REPL-02 — 捨札を経由しないので「撃破されて捨札になったとき」は発動しない
    : pending.toZone === "command" && owner.command.length >= COMMAND_ZONE_MAX
      ? "discard"
      : pending.toZone === "deck_top" || pending.toZone === "deck_bottom"
        ? "deck"
        : pending.toZone;

  // 効果の結果のログ: 場を離れたユニットを、動かしたその場で記録する（log/effectScope.ts。差分では作らない）。
  // 「撃破されたとき」などこの離場で発動する効果は、このあとのイベントの処理の区切りで、それぞれの効果の結果になる。
  recordCardMove(
    {
      instanceId: pending.instanceId,
      from: { owner: pending.ownerPlayerId, zone: pending.fromZone },
      to: {
        owner: pending.ownerPlayerId,
        zone: effectiveToZone,
        ...(effectiveToZone === "deck" && !toDeckInstead ? { spot: pending.toZone === "deck_bottom" ? "bottom" : "top" } : {}),
      },
      faceDown: discardAsDamage,
      destroyed: isDestructionLeave(pending),
    },
    { epoch: currentShuffleEpoch(), leave: true },
  );

  const leaveFx = emitUnitLeftZoneAndResolve(nextStateBase, {
    ownerPlayerId: pending.ownerPlayerId,
    instanceId: pending.instanceId,
    cardId: found.card.cardId,
    fromZone: pending.fromZone,
    toZone: effectiveToZone,
    phasePlayerId: pending.phasePlayerId,
    // ルール: R-DESTROY-01/02 — 撃破による離場か（置き先が捨札でなくても撃破の事実は残る）
    destroyed: isDestructionLeave(pending),
    battleOpponentInstanceId: pending.battleOpponentInstanceId,
  });

  let resolvedState = leaveFx.state;
  // RS-538【頼れる指揮官】: ホールド状態の自軍ユニットが撃破されて捨札になったとき（rules/legend1/set8NamedEffectsB.ts）。
  resolvedState = applySet8BAfterUnitLeft(resolvedState, {
    ownerPlayerId: pending.ownerPlayerId,
    card: found.card,
    toZone: effectiveToZone,
    destroyed: isDestructionLeave(pending),
  });
  // RK-123 クレインオルフェノク【制裁する光の翼】（「オルフェノク」かは場にあったときの特徴で見る。rules/rk/rk6UnitEffects.ts）。
  resolvedState = applyRk6AfterUnitLeft(resolvedState, {
    ownerPlayerId: pending.ownerPlayerId,
    card: found.card,
    toZone: effectiveToZone,
    destroyed: isDestructionLeave(pending),
    phasePlayerId: pending.phasePlayerId,
    wasNonCraneOrphnoch: rk6IsNonCraneOrphnoch(state, pending.ownerPlayerId, found.card),
  });
  // XG7-043【地獄の兄弟】（rules/xg7/xg7Effects.ts）。
  resolvedState = openXg7AfterUnitLeft(resolvedState, state, pending, found.card, effectiveToZone, isDestructionLeave(pending));
  // XG4-071 ナスカ・ドーパントの※（ほかの「怪人」の自軍ユニットが撃破されたとき手札に戻る。rules/xg4/xg4dEffects.ts）。
  resolvedState = applyXg4AfterUnitLeft(state, resolvedState, {
    ownerPlayerId: pending.ownerPlayerId,
    card: found.card,
    destroyed: isDestructionLeave(pending),
  });
  // XG2-028・XG2-029: ユニットでなくなるとき、下に重ねたウラ向きのカード（rules/xg2/xg2bEffects.ts）。
  resolvedState = applyXg2AfterUnitLeft(resolvedState, { ownerPlayerId: pending.ownerPlayerId, card: found.card, phasePlayerId: pending.phasePlayerId });
  if (
    pending.fusionReturnOnDiscard === "battle" &&
    effectiveToZone === "discard" &&
    nextOwner.discard.some((c) => c.instanceId === pending.instanceId)
  ) {
    resolvedState = returnFusionPartnersFromDiscard(
      resolvedState,
      pending.ownerPlayerId,
      found.card.cardId,
      "battle",
    );
  }

  return {
    ...resolvedState,
    log: [...resolvedState.log, ...leaveFx.logs],
  };
}

export function getCounterEffectId(state: GameState, playerId: PlayerId, instanceId: string): string | undefined {
  const found = findInZone(state.players[playerId], "hand", instanceId);
  if (!found) return undefined;
  return getCardEffect(found.card.cardId)?.effectId;
}

export type LeaveIntent = PendingLeave;

export function finalizeLeaveReaction(
  state: GameState,
  pending: PendingLeave,
  prevented: boolean,
): GameState {
  let nextState = finalizeLeavePending(state, pending, prevented);

  if (prevented) {
    if (pending.resumePendingStrike && state.pendingStrike) {
      return {
        ...nextState,
        activePlayer: pending.phasePlayerId,
        pendingStrike: state.pendingStrike,
      };
    }
    // 場に留まったのはこのユニットだけ: 同時に場を離れる続きのユニット（相打ちの攻撃側、RS-489 の2体目等）は続けて処理する。
    if (pending.followUpAttackerLeave) {
      return tryLeaveField(nextState, { ...pending.followUpAttackerLeave }).state;
    }
    return nextState;
  }

  if (pending.followUpAttackerLeave) {
    const followUp = tryLeaveField(nextState, {
      ...pending.followUpAttackerLeave,
      phasePlayerId: pending.followUpAttackerLeave.phasePlayerId,
    });
    if (followUp.deferred) return followUp.state;
    nextState = followUp.state;
  }

  return nextState;
}

/**
 * 手札に戻す（rules/bounce.ts）ときの「ユニットでなくなるとき」その場に留まる効果。手札に戻すのもユニットでなくなる移動（R-MOVE-01）なので、
 * 撃破・山札に戻すときと同じ留まる効果を通す（2026-12-11: RK-250 サバイブ・RK-277 ン・ダグバ・ゼバ等が手札に戻るときに留まらなかった）。
 * 留まる効果があれば選択を開いた state（解決すると finalizeLeavePending の hand で手札に戻すか、留まる）、なければ null。
 */
export function openUnitStayOnHandReturn(state: GameState, intent: LeaveIntent): GameState | null {
  return (
    openXg6StayOnLeave(state, intent) ??
    openKuugaStayOnLeave(state, intent) ??
    openRk12SurviveStay(state, intent) ??
    openXg7LeaveStay(state, intent) ??
    promoStayOnLeave(state, intent) ??
    openLiveCommentaryStay(state, intent) ??
    openXg2LeaveStay(state, intent) ??
    null
  );
}

export function tryLeaveField(
  state: GameState,
  intent: LeaveIntent,
): { state: GameState; deferred: boolean } {
  // 効果の結果のログ: この操作で場を離れ始めたユニット。バトルによる撃破はルールの処理（log/effectScope.ts）。
  noteLeaveStarted(intent.instanceId, intent.registerEligible === true || intent.battleOpponentInstanceId !== undefined);
  // XG7-008【アースの戦士】（撃破したユニットを捨札にするかわりに除外する。rules/xg7/xg7Fields.ts）。
  intent = xg7AdjustLeaveIntent(state, intent);
  // 場を離れるときに割り込む効果（XG2-042 ディケイドCF の※・SK-004 クウガUF【凄まじき戦士】等の留まる効果、RS-016 ダイノ伝記等の
  // カウンター、チェイス、かわりに捨札にする効果）は、別の効果の選択が
  // 開いている間は選択を開けない。そのまま移すと留まれないので、開いている選択が済むまで離場を待たせる（rules/fieldLeaveQueue.ts）。
  // 2026-12-17: 効果で撃破・手札に戻す選択の解決中（選択がまだ開いている）や、まとめて離すときの2体目以降で留まる効果が出なかった。
  if (state.pendingEffectChoice && intent.toZone !== "battle" && interceptLeave({ ...state, pendingEffectChoice: undefined }, intent)) {
    return { state: { ...state, queuedFieldLeaves: [...(state.queuedFieldLeaves ?? []), { ...intent, waitForIdle: true }] }, deferred: true };
  }
  // ほかのユニットのチェイス・「場を離れるとき」の応答を待っている間に、応答を聞くユニットがもう1体離れるときも、先の応答が済むまで待たせる。
  // 2026-12-24: まとめて離す効果（RS-302・RS-396・XG5-065 等）・効果のバトルの相打ち（RS-221）で、先に聞いた1体の応答が消えて場に残った。
  const waitingFor = state.pendingChase?.leaveIntent?.instanceId ?? state.pendingLeave?.instanceId;
  if (waitingFor && waitingFor !== intent.instanceId && interceptLeave({ ...state, pendingEffectChoice: undefined, pendingChase: undefined, pendingLeave: undefined }, intent)) {
    return { state: { ...state, queuedFieldLeaves: [...(state.queuedFieldLeaves ?? []), { ...intent, waitForIdle: true }] }, deferred: true };
  }
  const intercepted = interceptLeave(state, intent);
  if (intercepted) return intercepted;
  const next = finalizeLeavePending(state, intent, false);
  if (next.pendingRegister) {
    return { state: next, deferred: true };
  }
  if (next.pendingEffectChoice) {
    return { state: next, deferred: true };
  }
  return { state: next, deferred: false };
}

/**
 * 場を離れるときに割り込む効果（留まる・かわりに捨札にする・カウンター・チェイス）。割り込むなら、その選択を開いて離場を待たせた state。
 * なければ null（そのまま離れる）。rules/missedLeaveNet.ts もこれで、場に戻して並べ直すかを決める。
 */
export function interceptLeave(state: GameState, leaveIntent: LeaveIntent): { state: GameState; deferred: true } | null {
  // 「そうしたとき」の前に割り込みを聞き終えたユニット（rules/leaveHoldState.ts）。
  if (leaveAlreadyCleared(state, leaveIntent.instanceId)) return null;
  // SX-003・XG6-052: ※が無効のユニットは、※の「その場に留まる」「かわりに捨札にする」・※チェイスを使えない。
  const intent: LeaveIntent = promoNegatesUnnamedText(state, leaveIntent.ownerPlayerId, leaveIntent.instanceId) ? { ...leaveIntent, unnamedTextOff: true } : leaveIntent;
  // RS-303【シティガーディアンズ隊長】: 撃破されたとき、「戦闘員」2体をかわりに捨札にしてもよい。
  const cityGuardians = openCityGuardiansSubstitute(state, intent);
  if (cityGuardians) return { state: cityGuardians, deferred: true };
  // XG6-031 ジョーカーアンデッド ※: ユニットでなくなるとき、自軍捨札を3枚除外すればその場に留まる（rules/xg6/xg6bEffects.ts）。
  const xg6Stay = intent.unnamedTextOff ? null : openXg6StayOnLeave(state, intent);
  if (xg6Stay) return { state: xg6Stay, deferred: true };
  // RK-128 仮面ライダーレンゲル ※: 撃破されて捨札になるとき、かわりに DA の自軍 S ユニットを捨札にするか（rules/rk/rk7UnitEffects.ts）。
  const rengel = intent.unnamedTextOff ? null : openRk7RengelSubstitute(state, intent);
  if (rengel) return { state: rengel, deferred: true };
  // RS-502【忘我の中に修行あり】: ブルーの S ユニットが撃破されて捨札になるとき、かわりに手札のユニットカードを捨札にするか
  // （rules/legend1/set7NamedEffectsD.ts）。
  const batLee = openBatLeeChoice(state, intent);
  if (batLee) return { state: batLee, deferred: true };
  // RS-317【超シールド進化】: DA の自軍ユニットが撃破されるとき、かわりに恐竜2体を捨札にするかの選択（rules/legend1/set5NamedEffects.ts）。
  const kasumo = openKasumoShieldChoice(state, intent);
  if (kasumo) return { state: kasumo, deferred: true };
  // SK-004 仮面ライダークウガUF【凄まじき戦士】: 重ねたウラ向きのカードを1枚捨札にして留める（強制。rules/legend1/otherLinesNamedEffects.ts）。
  const kuugaStay = openKuugaStayOnLeave(state, intent);
  if (kuugaStay) return { state: kuugaStay, deferred: true };
  // XG3-060【助ける仲間】で出したディスクアニマル: 本来の特徴「猛士」の自軍ユニットのかわりに捨札になる（強制。rules/xg3/xg3cEffects.ts）。
  const xg3Stay = openXg3StayOnLeave(state, intent);
  if (xg3Stay) return { state: xg3Stay, deferred: true };
  // RK-250 サバイブ: 重ねたユニットがユニットでなくなるとき、サバイブを捨札にしてその場に留める（rules/rk/rk12UnitEffects.ts）。
  const survive = openRk12SurviveStay(state, intent);
  if (survive) return { state: survive, deferred: true };
  // XG7-005【モバイレーツ】・XG7-012【荒ぶるダイノガッツ】等（rules/xg7/xg7Effects.ts）。
  const xg7Stay = openXg7LeaveStay(state, intent);
  if (xg7Stay) return { state: xg7Stay, deferred: true };
  // XP-027 ダイノミッション: 重ねたユニットがユニットでなくなるとき、このカードを捨札にしてその場に留める（rules/promo/xp2Effects.ts）。
  const promoStay = promoStayOnLeave(state, intent);
  if (promoStay) return { state: promoStay, deferred: true };
  // RS-437 白熱する実況: 下に重ねたウラ向きのカードを1枚捨札にすれば、その場に留まる（rules/legend1/set7NamedEffectsA.ts）。
  const liveCommentary = openLiveCommentaryStay(state, intent);
  if (liveCommentary) return { state: liveCommentary, deferred: true };
  // XG2-042 仮面ライダーディケイドCF の※ ほか（その場に留まる。rules/xg2/xg2cEffects.ts）。
  const xg2Stay = intent.unnamedTextOff ? null : openXg2LeaveStay(state, intent);
  if (xg2Stay) return { state: xg2Stay, deferred: true };
  const superShieldInstanceId = findSuperShieldSubstitute(state, intent);
  const dinoChronicle = hasDinoChronicleLeaveReaction(
    state,
    intent.ownerPlayerId,
    intent.leavingCardId,
  );
  const dinoGuts = hasDinoGutsLeaveReaction(
    state,
    intent.ownerPlayerId,
    intent.leavingCardId,
  );
  const sageAel = hasSageAelLeaveReaction(state, intent);
  const magLoad = hasMagLoadLeaveReaction(state, intent);

  const magiMotherInstanceIds = magiMotherSubstitutes(state, intent);
  // RK-015 人類の進化（「男」「女」の自軍ユニットが撃破されて捨札になったとき。rules/rk/rk1NamedEffects.ts）。
  const humanEvolution =
    !counterLockedFor(state, intent.ownerPlayerId) &&
    rk1LeaveCounterConditionMet(state, intent.ownerPlayerId, intent) &&
    state.players[intent.ownerPlayerId].hand.some(
      (c) => isRk1LeaveCounterCard(c.cardId) && canPlayHandCounter(state, intent.ownerPlayerId, c.instanceId),
    );

  // RM-006 怒る！（RK-015 と同じ発動の条件。rules/rm/rm1Effects.ts）。
  const ikaru =
    !counterLockedFor(state, intent.ownerPlayerId) &&
    rm1LeaveCounterConditionMet(state, intent.ownerPlayerId, intent) &&
    state.players[intent.ownerPlayerId].hand.some(
      (c) => isRm1LeaveCounterCard(c.cardId) && canPlayHandCounter(state, intent.ownerPlayerId, c.instanceId),
    );

  if (!dinoChronicle && !dinoGuts && !humanEvolution && !ikaru && !superShieldInstanceId && !sageAel && !magLoad && magiMotherInstanceIds.length === 0) {
    const owner = state.players[intent.ownerPlayerId];
    const found = findInZone(owner, intent.fromZone, intent.instanceId);

    const vehicleChase = buildPendingChaseOnVehicleDestroyed(state, intent);
    if (vehicleChase) {
      return {
        state: {
          ...state,
          pendingChase: vehicleChase,
          activePlayer: intent.ownerPlayerId,
        },
        deferred: true,
      };
    }

    if (found && !intent.unnamedTextOff && canInitiateChase(state, intent.ownerPlayerId, found.card)) {
      const pendingChase = buildPendingChaseFromIntent(state, intent);
      if (pendingChase) {
        return {
          state: {
            ...state,
            pendingChase,
            activePlayer: intent.ownerPlayerId,
          },
          deferred: true,
        };
      }
    }

    return null;
  }

  return {
    state: {
      ...state,
      pendingLeave: {
        ...intent,
        superShieldInstanceId,
        ...(magiMotherInstanceIds.length > 0 ? { magiMotherInstanceIds } : {}),
      },
      activePlayer: intent.ownerPlayerId,
    },
    deferred: true,
  };
}

export function tryDestroyStrikerForStrike(
  state: GameState,
  pending: PendingStrike,
  damageCancelled: boolean,
): { state: GameState; deferred: boolean } {
  const strikerPlayerId = pending.strikerPlayerId;
  const strikerPlayer = state.players[strikerPlayerId];
  const found = findInZone(strikerPlayer, "battle", pending.strikerInstanceId);
  if (!found) return { state, deferred: false };

  const leaveResult = tryLeaveField(state, {
    ownerPlayerId: strikerPlayerId,
    instanceId: pending.strikerInstanceId,
    fromZone: "battle",
    toZone: "discard",
    leavingCardId: found.card.cardId,
    // ターンプレイヤーはストライクした側（RS-067 プラズマエネルギーで RS-303 の「かわりに捨札」等を選ぶと、ターンが相手に移っていた。2026-12-24）。
    phasePlayerId: pending.battlePhasePlayer,
    resumePendingStrike: { damageCancelled },
  });
  if (leaveResult.deferred) {
    return {
      state: { ...leaveResult.state, pendingStrike: pending },
      deferred: true,
    };
  }
  return { state: leaveResult.state, deferred: false };
}
