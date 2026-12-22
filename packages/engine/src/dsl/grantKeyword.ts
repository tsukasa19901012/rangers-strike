import { isSmallUnitOnField, isUnitNow } from "../rules/unitNow";
import { releasedCommandUnitIds, startEffectRush } from "../rules/effectRush";
import { registerDeckRevealStep, revealWithSwaps } from "../rules/promo/promoRegistry";
import { FEATURE_KEYWORDS } from "./featureKeywords";
import {
  INAZUMA_HOLD_EFFECT_ID,
  KIRIGAKURE_EFFECT_ID,
  openHolography,
  openInazumaEnjouha,
  openKirigakure,
  openTenmaKick,
  openTimeReturn,
  TENMA_EFFECT_ID,
} from "../rules/rs4NcEffects";
import { openSuperElectronEar, SUPER_ELECTRON_EAR_EFFECT_ID } from "../rules/powerFlipEffects";
import { startHououTornado } from "../rules/hououTornado";
import type { Category } from "@rangers-strike/cards";
import type { GameState, PendingBattle, PlayerId } from "../types/game";
import {
  cardName,
  getDefinition,
  isUnit,
  parsePowerCost,
  unitSizeOf,
} from "../core/catalog";
import { findInZone, opponent, takeFromDeckTop, updatePlayer } from "../core/helpers";
import { recordReveal } from "../rules/revealNotice";
import { findOwnUnit } from "../core/modifiers";
import { tryLeaveField } from "../rules/operationCounters";
import { startKurokoMemory } from "../rules/kurokoMemory";
import {
  grantSp1ToBattleUnit,
  markBattleNcEffect,
} from "../rules/namedUnitEffects";
import { setAuraPowerInstanceId } from "../rules/turnModifierBridge";
import {
  startPitInDiveOrderChoice,
  startRadialHammerChoice,
  startSelectCommandChoice,
  collectCommandIds,
  startEnterHoldEnemyPowerLeDamageChoice,
  startRaidapanchiDiscardChoice,
  startHangaEvolutionChoice,
  startEnterRushFromDiscardFeatureChoice,
  startSphinxPowerQuizChoice,
  startSuperDrillRushChoice,
  startSiteTransportChoice,
  startOnRushDeckResidentChoice,
  startGaoriJawDestroyChoice,
  startTimeJetProtectChoice,
  startTimeJetCategoryProtectChoice,
  startPhoenixMereDestroyChoice,
  startBeatHammerChoice,
  drawToDiscardFromDeck,
} from "../rules/pendingChoices";
import { applyFalconSummonerOperation } from "../rules/falconSummoner";
import {
  applyHandNamedToRush,
  applyDeckNamedRushShuffle,
  applyTurnVehicleBattleWithoutRide,
  applyDrawThenHandToDeckTop,
  applyTurnSUnitSpHalf,
  applyReleaseOwnSUnit,
  applyHandOriginalFeatureMaouToRush,
  applyTurnMirrorRiderPowerMinus,
  applyTurnAccelerateRushWaive,
  applyPickEffectBranch,
  applyHandOrResidentFeatureToRush,
  applyDeckOrResidentFeatureToRush,
} from "../rules/bkOperationEffects";
import {
  applyPinkRaiderVehicleReturn,
  releaseHeldSUnitCommands,
} from "../rules/batch03RushEffects";
import {
  applyGaroaGrudgeEnterBattle,
  applyHungerGodOnRush,
  applySilverBlazerEnterBattle,
} from "../rules/batch04FieldEffects";
import { getDslEffectById } from "./effectLookup";
import { applyEmpireDominionEnterBattle } from "../rules/empireDominion";
import { applyRexLaserOnRush } from "../rules/rexLaser";
import {
  applyBeastRodOperation,
  applyClimberBallEnterBattle,
  applyFireGeneralEnterBattle,
  applyAkaRedSoulEnterBattle,
} from "../rules/batch05FieldEffects";
import {
  applyBenGEnterBattle,
  applyBoukenSilverEnterBattle,
  applyHikarimaruOperation,
  applyRedLadderOnRush,
  applySuperGekiFantasticOnRush,
  applyZorobAntGeneOnRush,
  applyFuasutokurasunaOnRush,
} from "../rules/batch06FieldEffects";
import { beginCastoffOnRush } from "../rules/castoff";
import { tryReportedRiderEffect } from "../rules/riderKickEffects";
import { tryErrataCardEffect } from "../rules/errataCardEffects";
import { trySet4CardEffect } from "../rules/legend1/set4NamedEffects";
import { trySet5ACardEffect } from "../rules/legend1/set5NamedEffectsA";
import { applySet5GrantSideEffects, trySet5CardEffect } from "../rules/legend1/set5NamedEffects";
import { trySet5AuditCardEffect } from "../rules/legend1/set5AuditFixes";
import { trySet6BCardEffect } from "../rules/legend1/set6NamedEffectsB";
import { trySet7ACardEffect } from "../rules/legend1/set7NamedEffectsA";
import { trySet7CCardEffect } from "../rules/legend1/set7NamedEffectsC";
import { trySet8CCardEffect } from "../rules/legend1/set8NamedEffectsC";
import { trySet9CCardEffect } from "../rules/legend1/set9NamedEffectsC";
import { trySet7DCardEffect } from "../rules/legend1/set7NamedEffectsD";
import { trySet8ACardEffect } from "../rules/legend1/set8NamedEffectsA";
import { trySet8DCardEffect } from "../rules/legend1/set8NamedEffectsD";
import { trySet9DCardEffect } from "../rules/legend1/set9NamedEffectsD";
import { tryRk1CardEffect } from "../rules/rk/rk1NamedEffects";
import { tryRk2CardEffect } from "../rules/rk/rk2UnitEffects";
import { tryRk3CardEffect } from "../rules/rk/rk3UnitEffects";
import { tryRk4CardEffect } from "../rules/rk/rk4UnitEffects";
import { rk6CommandHoldBlocked } from "../rules/rk/rk6Fields";
import { tryRk5CardEffect } from "../rules/rk/rk5UnitEffects";
import { tryRk6CardEffect } from "../rules/rk/rk6UnitEffects";
import { tryRk7CardEffect } from "../rules/rk/rk7UnitEffects";
import { tryRk8CardEffect } from "../rules/rk/rk8UnitEffects";
import { tryRk9CardEffect } from "../rules/rk/rk9UnitEffects";
import { tryRk10CardEffect } from "../rules/rk/rk10UnitEffects";
import { tryRk11CardEffect } from "../rules/rk/rk11UnitEffects";
import { tryRk12CardEffect } from "../rules/rk/rk12UnitEffects";
import { tryRk13CardEffect } from "../rules/rk/rk13UnitEffects";
import { tryRk14CardEffect } from "../rules/rk/rk14UnitEffects";
import { tryRk15CardEffect } from "../rules/rk/rk15UnitEffects";
import { tryRk16CardEffect } from "../rules/rk/rk16UnitEffects";
import { tryRm1CardEffect } from "../rules/rm/rm1Effects";
import { tryXg6CardEffect } from "../rules/xg6/xg6Hooks";
import { tryXg4CardEffect } from "../rules/xg4/xg4Effects";
import { tryPromoCardEffect } from "../rules/promo";
import { tryRm2CardEffect } from "../rules/rm/rm2Effects";
import { tryRm3CardEffect } from "../rules/rm/rm3Effects";
import { tryXg5CardEffect } from "../rules/xg5/xg5Effects";
import { tryXg7CardEffect } from "../rules/xg7/xg7Effects";
import { tryXg3CardEffect } from "../rules/xg3/xg3Effects";
import { tryBk1CardEffect } from "../rules/bk/bk1Effects";
import { tryXg1CardEffect } from "../rules/xg1/xg1Effects";
import { tryXg2CardEffect } from "../rules/xg2/xg2Effects";
import { tryOtherLinesCardEffect } from "../rules/legend1/otherLinesNamedEffects";
import { trySet9BCardEffect } from "../rules/legend1/set9NamedEffectsB";
import { trySet8BCardEffect } from "../rules/legend1/set8NamedEffectsB";
import { trySet9ACardEffect } from "../rules/legend1/set9NamedEffectsA";
import { trySet6LowCardEffect } from "../rules/legend1/set6NamedEffects348";
import { trySet6AuditCardEffect } from "../rules/legend1/set6AuditFixes";
import { tryGenericTextFallback } from "./genericTextFallback";
import {
  beginDeclareNumberDeckReveal,
  beginDestroyVehicleAndRider,
  beginEnemyResidentPick,
  beginFlipEnemyPowerDamage,
  beginHoldEntryDestroy,
  beginStackVehicleUnderSelf,
} from "../rules/keywordChoiceRuntime";
import {
  beginAssaultVectorDestroy,
  beginDinoSlasherDiscard,
  beginOpponentHoldByCategoryCount,
} from "../rules/zoneCategoryEffects";
import { beginKamenRideMorphChoice } from "../keywords/activeMorph";
import { isValidOwnSmallUnitTarget } from "./targetSelectors";
import {
  applyRuntimeGrantKeyword,
  isRuntimeGrantKeyword,
  runtimeEffectIdFromKeyword,
} from "./runtimeEffectDispatch";
import { effectDelegateSlot } from "./effectDelegateSlot";
import { isEngineNativeGrantKeyword } from "./promotedKeywordBridge";
import { isCatchallGrantKeyword } from "./hashGrantKeywordStub";
import { isStableCardDelegateKeyword } from "./effectCardGrantKeywordBridge";
import { startSwanWingChoice } from "../rules/swanWing";
import { setGenericSComboFinisher, setBattleDestroyToPower, addComboNumberDelta } from "../rules/turnModifierBridge";
import { matchRkGrantKeyword } from "../rules/rkEffects";
import { matchSrGrantKeyword } from "../rules/srEffects";
import { tryRkBkGrantKeywordFromEffect } from "../rules/rk/rkBkCatchallRuntime";
import { fieldUnitPowerCost } from "../rules/fieldUnitPowerCost";

export const PASSIVE_GRANT_KEYWORDS = new Set([
  "over_technology_m_bp_plus_on_attacked",
  "block_m_battle_entry_bp5000_plus",
  "category_substitute_via_hold",
  "auto_battle_entry_from_rush",
  "auto_battle_entry_each_turn",
  "auto_battle_entry_if_enemy_battle",
  "no_ride_while_held",
  "not_selectable",
  "cannot_attack_enemy_battle",
  "cannot_attack",
  "counter_redirect_attack",
  "m_battle_entry_requires_hold",
  "fusion_material_alias",
  "battle_entry_hold_1",
  "require_command_hold_entry",
  "last_battle_protect_other_s",
  "substitute_on_wb_destroy",
  "win_but_destroyed_vs_sp1",
  "destroy_on_win_vs_sp1",
  "no_battle_entry_turn_rushed",
  "morph",
  "resident",
  "wing",
  "chase",
  "register",
  "commander",
  "mothership",
  "while_in_field_formation_deploy",
  "v_commander_hold_entry",
  "battle_entry_discard_sensho_7",
  "while_in_field_da_rush_discard_sensho_power",
  "while_in_field_ally_enter_mere_chameleon",
  "start_end_command_toggle_hold_discard",
  "on_cease_shuffle_all_discard_to_deck",
  "deck_unlimited",
  "note_bp_per_own_command_feature_red",
  "becomes_l_if_l_present",
  "while_in_battle_enemy_s_must_attack_self",
  "while_in_battle_opponent_da_s_rush_power_plus_1",
  "while_in_rush_mecha_l_rush_destroy_enemy_s",
  "while_in_rush_opponent_magic_dino_rush_discard_held_command",
  "on_ally_rush_named_return_self_to_hand",
  "require_power_discard_2_to_battle",
  "ride_bp_boost_500",
  "ride_bp_boost_1000",
  "cross1",
  "blast",
  "breaker",
  "scrum",
  "not_selectable_except_attack",
  "no_strike_after_rideoff",
  "all_enemy_s_auto_battle_entry",
  "combo_l_category_sp1",
  "combo_l_category_attack_rush",
  "opponent_destroy_lower_bp_on_battle_win",
  "while_command_leave_hold_from_discard",
  "while_opponent_operation_discard_power",
  "while_da_s_cannot_battle_entry",
  "bp_debuff_per_non_ot_command",
  "category_wb_while_in_battle",
  "while_command_hold_immune",
  "on_deck_reveal_swap_effect_target",
  "combo_l_repeat_attack_strike_after_combo",
  FEATURE_KEYWORDS.bpPerDiscardDinosaur,
  "while_riding_stagger_tank_block_return_held_mecha",
]);

export const SUPPORTED_GRANT_KEYWORDS = new Set([
  "bp_plus_per_own_damage",
  "reveal_top_destroy_if_same_size",
  "SP1",
  "SP2",
  "SP3",
  "use_printed_bp_in_battle",
  "prevent_counter",
  "attack_rush_zone",
  "pay_power_discard_5_for_sp3",
  "pay_power_discard_2_for_sp1",
  "discard_named_from_hand_for_sp1",
  "substitute_on_wb_destroy",
  "destroy_self_damage_1",
  "bp_plus_per_released_command_on_attack",
  "s_bp_plus_per_released_command_on_opponent_turn",
  "release_command_on_s_battle_entry",
  "prevent_leave_with_power_cost",
  "force_enemy_s_rush_to_battle",
  "radial_hammer_scry",
  "force_opponent_hold_command",
  "hold_all_enemy_commands",
  "destroy_striker_on_strike_self_discard",
  "strike_intercept_with_s_unit",
  "castoff_on_rush",
  "flip_enemy_power_damage",
  "enemy_resident_pick_to_power",
  "enemy_resident_pick_hold",
  "declare_number_deck_reveal_destroy",
  "destroy_vehicle_and_rider",
  FEATURE_KEYWORDS.holdEntryDestroyMale,
  "stack_da_less_l_on_rush",
  "stack_vehicle_on_rush",
  "battle_original_bp_combo_pinku",
  "cannot_counter_combo_iero",
  "opponent_hold_commands_by_category",
  "dino_slasher_category_balance",
  "assault_vector_destroy",
  "blood_vessel_on_strike",
  "attack_ride_replace",
  "battle_destroy_to_power",
  "combo_number_delta_minus_1",
  "megasuringu",
  "on_rush_scry_exclude_named_feature_m_to_rush",
  "raidapanchi_discard_enemy_power_faceup",
  "pick_effect_branch",
  "hand_named_to_rush",
  "deck_named_rush_shuffle",
  "turn_s_vehicle_battle_without_ride",
  "draw_then_hand_to_deck_top",
  "turn_s_unit_sp_half",
  "release_own_s_unit",
  "turn_mirror_rider_power_minus_per_monster",
  "turn_accelerate_s_rush_waive_addcond",
  "hand_original_feature_maou_to_rush",
  "enemy_battle_held_s_to_power",
  "hold_self_enemy_battle_s_to_power",
  "mirror_rider_destroy_enemy_s_by_power",
  "enemy_rush_s_count_power_match_to_power",
  "force_enemy_s_rush_to_battle_reorder",
  "destroy_enemy_cannot_enter_battle_text",
  "hold_on_enter_enemy_s_no_resist",
  "enter_battle_destroy_enemy_unridden_s_vehicle",
  "on_rush_enemy_s_ride_off",
  "ride_release_on_mount",
  "counter_mirror_rider_cancel_battle",
  "destroy_power_match_on_rush",
  ...PASSIVE_GRANT_KEYWORDS,
]);

export type GrantKeywordContext = {
  playerId: PlayerId;
  phasePlayerId: PlayerId;
  sourceCardId: string;
  effectId: string;
  triggerSourceInstanceId?: string;
  /** 効果を発動した場のカード（DSL の trigger から。choose の後も変わらない）。 */
  sourceInstanceId?: string;
  operationInstanceId?: string;
  extraInstanceIds?: string[];
  leavingCardId?: string;
  optional?: boolean;
};

export type GrantKeywordResult = {
  state: GameState;
  detail?: string;
};

const JUDGMENT_REVEAL_KEY = "judgment_reveal_top";
const judgmentReveal = (state: GameState, ctx: GrantKeywordContext): GameState => resolveJudgmentKeyword(state, ctx).state;
registerDeckRevealStep(JUDGMENT_REVEAL_KEY, judgmentReveal);

function resolveJudgmentKeyword(
  state: GameState,
  ctx: GrantKeywordContext,
): GrantKeywordResult {
  const targetInstanceId = ctx.triggerSourceInstanceId;
  if (!targetInstanceId) return { state };

  const enemyId = opponent(ctx.playerId);
  const enemy = state.players[enemyId];
  let targetFound = findInZone(enemy, "battle", targetInstanceId);
  let fromZone: "rush" | "battle" = "battle";
  if (!targetFound) {
    targetFound = findInZone(enemy, "rush", targetInstanceId);
    fromZone = "rush";
  }
  if (!targetFound || !isUnit(getDefinition(state.definitions, targetFound.card.cardId))) {
    return { state };
  }

  const targetDef = getDefinition(state.definitions, targetFound.card.cardId);
  const targetSize = targetDef?.size;
  if (!targetSize) return { state };

  const player = state.players[ctx.playerId];
  if (player.deck.length === 0) return { state };

  const revealed = player.deck[0]!;
  const restDeck = player.deck.slice(1);
  const revealedDef = getDefinition(state.definitions, revealed.cardId);
  const matches = revealedDef?.type === "unit" && unitSizeOf(state.definitions, revealed) === targetSize;

  const targetName = cardName(state.definitions, targetFound.card.cardId);
  const revealedName = cardName(state.definitions, revealed.cardId);

  let nextState: GameState = {
    ...state,
    ...updatePlayer(state, ctx.playerId, {
      ...player,
      deck: [...restDeck, revealed],
    }),
  };
  // オモテにしたカードは公開情報。同じサイズなら撃破し、どちらでもその後、山札の下に戻す。
  nextState = recordReveal(nextState, {
    playerId: ctx.playerId,
    ownerId: ctx.playerId,
    sourceCardId: ctx.sourceCardId,
    effectLabel: cardName(state.definitions, ctx.sourceCardId),
    from: "deck_top",
    matched: matches,
    cards: [{ instanceId: revealed.instanceId, cardId: revealed.cardId, destination: "deck_bottom" }],
  });

  if (matches) {
    const leaveResult = tryLeaveField(nextState, {
      ownerPlayerId: enemyId,
      instanceId: targetInstanceId,
      fromZone,
      toZone: "discard",
      leavingCardId: targetFound.card.cardId,
      phasePlayerId: ctx.phasePlayerId,
    });
    if (leaveResult.deferred) {
      return { state: leaveResult.state, detail: `judgment_pending:${targetName}:${revealedName}` };
    }
    nextState = leaveResult.state;
    return { state: nextState, detail: `judgment:hit:${targetName}:${revealedName}` };
  }

  return { state: nextState, detail: `judgment:miss:${targetName}:${revealedName}` };
}

function grantSpLevel(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  level: 1 | 2 | 3,
): GameState {
  let next = state;
  for (let i = 0; i < level; i += 1) {
    next = grantSp1ToBattleUnit(next, playerId, instanceId);
  }
  return next;
}

function parseFeatureFromEffectText(text: string): string {
  return text.match(/特徴「([^」]+)」/)?.[1] ?? "メカ";
}

function markActivatedNc(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  effectId: string,
): GameState {
  const player = state.players[playerId];
  const mark = (cards: typeof player.battle) =>
    cards.map((c) =>
      c.instanceId === instanceId
        ? { ...c, activatedNcEffects: [...(c.activatedNcEffects ?? []), effectId] }
        : c,
    );
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      battle: mark(player.battle),
      rush: mark(player.rush),
    }),
  };
}

export function applyGrantKeyword(
  state: GameState,
  ctx: GrantKeywordContext,
  keyword: string,
): GrantKeywordResult {
  // ライダーEXP vol.1 RK-001〜RK-021 のカード固有の効果（`rk1::` キーワード。rules/rk/rk1NamedEffects.ts）。
  const rk1 = tryRk1CardEffect(state, ctx, keyword);
  if (rk1) return rk1;
  // ライダーEXP vol.1 RK-022〜RK-042 のカード固有の効果（`rk2::` キーワード。rules/rk/rk2UnitEffects.ts）。
  const rk2 = tryRk2CardEffect(state, ctx, keyword);
  if (rk2) return rk2;
  // ライダーEXP vol.1 RK-043〜RK-063 のカード固有の効果（`rk3::` キーワード。rules/rk/rk3UnitEffects.ts）。
  const rk3 = tryRk3CardEffect(state, ctx, keyword);
  if (rk3) return rk3;
  // ライダーEXP vol.1・vol.2 RK-064〜RK-084 のカード固有の効果（`rk4::` キーワード。rules/rk/rk4UnitEffects.ts）。
  const rk4 = tryRk4CardEffect(state, ctx, keyword);
  if (rk4) return rk4;
  // ライダーEXP vol.2 RK-085〜RK-105 のカード固有の効果（`rk5::` キーワード。rules/rk/rk5UnitEffects.ts）。
  const rk5 = tryRk5CardEffect(state, ctx, keyword);
  if (rk5) return rk5;
  // ライダーEXP vol.2 RK-106〜RK-126 のカード固有の効果（`rk6::` キーワード。rules/rk/rk6UnitEffects.ts）。
  const rk6 = tryRk6CardEffect(state, ctx, keyword);
  if (rk6) return rk6;
  // ライダーEXP vol.2 RK-127〜RK-147 のカード固有の効果（`rk7::` キーワード。rules/rk/rk7UnitEffects.ts）。
  const rk7 = tryRk7CardEffect(state, ctx, keyword);
  if (rk7) return rk7;
  // ライダーEXP vol.2 RK-148〜RK-168 のカード固有の効果（`rk8::` キーワード。rules/rk/rk8UnitEffects.ts）。
  const rk8 = tryRk8CardEffect(state, ctx, keyword);
  if (rk8) return rk8;
  // ザ・マスクドライダーEXP vol.2〜3 RK-169〜RK-189 のカード固有の効果（`rk9::` キーワード。rules/rk/rk9UnitEffects.ts）。
  const rk9 = tryRk9CardEffect(state, ctx, keyword);
  if (rk9) return rk9;
  // ザ・マスクドライダーEXP vol.3 RK-190〜RK-210 のカード固有の効果（`rk10::` キーワード。rules/rk/rk10UnitEffects.ts）。
  const rk10 = tryRk10CardEffect(state, ctx, keyword);
  if (rk10) return rk10;
  // ザ・マスクドライダーEXP vol.3 RK-211〜RK-231 のカード固有の効果（`rk11::` キーワード。rules/rk/rk11UnitEffects.ts）。
  const rk11 = tryRk11CardEffect(state, ctx, keyword);
  if (rk11) return rk11;
  // ザ・マスクドライダーEXP vol.3〜4 RK-232〜RK-252 のカード固有の効果（`rk12::` キーワード。rules/rk/rk12UnitEffects.ts）。
  const rk12 = tryRk12CardEffect(state, ctx, keyword);
  if (rk12) return rk12;
  // ザ・マスクドライダーEXP vol.4 RK-253〜RK-273 のカード固有の効果（`rk13::` キーワード。rules/rk/rk13UnitEffects.ts）。
  const rk13 = tryRk13CardEffect(state, ctx, keyword);
  if (rk13) return rk13;
  // ザ・マスクドライダーEXP vol.4 RK-274〜RK-294 のカード固有の効果（`rk14::` キーワード。rules/rk/rk14UnitEffects.ts）。
  const rk14 = tryRk14CardEffect(state, ctx, keyword);
  if (rk14) return rk14;
  // ザ・マスクドライダーEXP vol.4 RK-295〜RK-315 のカード固有の効果（`rk15::` キーワード。rules/rk/rk15UnitEffects.ts）。
  const rk15 = tryRk15CardEffect(state, ctx, keyword);
  if (rk15) return rk15;
  const rk16 = tryRk16CardEffect(state, ctx, keyword);
  if (rk16) return rk16;
  // スペシャルメタルエディション RM-001〜RM-021 のカード固有の効果（`rm1::` キーワード。rules/rm/rm1Effects.ts）。
  const rm1 = tryRm1CardEffect(state, ctx, keyword);
  if (rm1) return rm1;
  // クロスギャザー ザ・ギガンティックタイタン XG6 のカード固有の効果（`xg6::` キーワード。rules/xg6/xg6Hooks.ts）。
  const xg6 = tryXg6CardEffect(state, ctx, keyword);
  if (xg6) return xg6;
  // クロスギャザー ザ・ジェットアクセル XG4-001〜XG4-102 のカード固有の効果（`xg4::` キーワード。rules/xg4/xg4Effects.ts）。
  const xg4 = tryXg4CardEffect(state, ctx, keyword);
  if (xg4) return xg4;
  // プロモーションカードのカード固有の効果（`promo::` キーワード。rules/promo）。
  const promo = tryPromoCardEffect(state, ctx, keyword);
  if (promo) return promo;
  // スペシャルメタルエディション RM-022〜RM-042 のカード固有の効果（`rm2::` キーワード。rules/rm/rm2Effects.ts）。
  const rm2 = tryRm2CardEffect(state, ctx, keyword);
  if (rm2) return rm2;
  // スペシャルメタルエディション RM-043〜RM-062 のカード固有の効果（`rm3::` キーワード。rules/rm/rm3Effects.ts）。
  const rm3 = tryRm3CardEffect(state, ctx, keyword);
  if (rm3) return rm3;
  // クロスギャザー XG5-001〜XG5-096 のカード固有の効果（`xg5::` キーワード。rules/xg5/xg5Effects.ts）。
  const xg5 = tryXg5CardEffect(state, ctx, keyword);
  if (xg5) return xg5;
  // クロスギャザー ザ・ベストパートナー XG7-001〜XG7-068 のカード固有の効果（`xg7::` キーワード。rules/xg7/xg7Effects.ts）。
  const xg7 = tryXg7CardEffect(state, ctx, keyword);
  if (xg7) return xg7;
  // クロスギャザー ザ・Wインパクト XG3-002〜XG3-103 のカード固有の効果（`xg3::` キーワード。rules/xg3/xg3Effects.ts）。
  const xg3 = tryXg3CardEffect(state, ctx, keyword);
  if (xg3) return xg3;
  // ベルトコレクション BK-001〜BK-019 のカード固有の効果（`bk1::` キーワード。rules/bk/bk1Effects.ts）。
  const bk1 = tryBk1CardEffect(state, ctx, keyword);
  if (bk1) return bk1;
  // クロスギャザー XG1-001〜XG1-100 のカード固有の効果（`xg1::` キーワード。rules/xg1/xg1Effects.ts）。
  const xg1 = tryXg1CardEffect(state, ctx, keyword);
  if (xg1) return xg1;
  // クロスギャザー XG2 のカード固有の効果（`xg2::` キーワード。rules/xg2/xg2Effects.ts）。
  const xg2 = tryXg2CardEffect(state, ctx, keyword);
  if (xg2) return xg2;
  // 第8弾 RS-560〜RS-581 のカード固有の名前付き効果（`set8c::` と一部の既存キーワード。rules/legend1/set8NamedEffectsC.ts）。
  const set8c = trySet8CCardEffect(state, ctx, keyword);
  if (set8c) return set8c;
  // 第9弾 RS-648〜RS-669 のカード固有の名前付き効果（`set9c::` と一部の既存キーワード。rules/legend1/set9NamedEffectsC.ts）。
  const set9c = trySet9CCardEffect(state, ctx, keyword);
  if (set9c) return set9c;
  // 第9弾 RS-605〜RS-626 のカード固有の名前付き効果（`set9a::`。rules/legend1/set9NamedEffectsA.ts）。
  const set9a = trySet9ACardEffect(state, ctx, keyword);
  if (set9a) return set9a;
  // 第7弾 RS-495〜RS-515 のカード固有の名前付き効果（`set7d::` と一部の effect_card キーワード。rules/legend1/set7NamedEffectsD.ts）。
  const set7d = trySet7DCardEffect(state, ctx, keyword);
  if (set7d) return set7d;
  // 第8弾 RS-516〜RS-537 のカード固有の効果（rules/legend1/set8NamedEffectsA.ts）。
  const set8a = trySet8ACardEffect(state, ctx, keyword);
  if (set8a) return set8a;
  // 第8弾 RS-582〜RS-604 のカード固有の名前付き効果（`set8d::` キーワード。rules/legend1/set8NamedEffectsD.ts）。
  const set8d = trySet8DCardEffect(state, ctx, keyword);
  if (set8d) return set8d;
  // 第9弾 RS-670〜RS-690 のカード固有の名前付き効果（`set9d::` キーワード。rules/legend1/set9NamedEffectsD.ts）。
  const set9d = trySet9DCardEffect(state, ctx, keyword);
  if (set9d) return set9d;
  // RS 以外のライン（XG・XP・RM・SK …）のカード固有の名前付き効果（`other::` キーワード。rules/legend1/otherLinesNamedEffects.ts）。
  const other = tryOtherLinesCardEffect(state, ctx, keyword);
  if (other) return other;
  // 第9弾 RS-627〜RS-647 のカード固有の名前付き効果（`set9b::` キーワード。rules/legend1/set9NamedEffectsB.ts）。
  const set9b = trySet9BCardEffect(state, ctx, keyword);
  if (set9b) return set9b;
  // 第8弾 RS-538〜RS-559 のカード固有の名前付き効果（`set8b::` と一部の effect_card キーワード。rules/legend1/set8NamedEffectsB.ts）。
  const set8b = trySet8BCardEffect(state, ctx, keyword);
  if (set8b) return set8b;
  // 第6弾監査のカード固有の修正（rules/legend1/set6AuditFixes.ts）。
  const set6Audit = trySet6AuditCardEffect(state, ctx, keyword);
  if (set6Audit) return set6Audit;
  // 「選択を伴う能動効果」で従来はパターン照合で受動扱い（不発）だったカードを
  // cardId::effectId で正確に解決する。effect_card 委譲より前に置く。
  const reported = tryReportedRiderEffect(state, ctx, keyword);
  if (reported) return reported;
  // エラッタ・公式回答に合わせたカード固有効果（docs/rules/08-errata.md）。
  // 第6弾 RS-390〜RS-431 のカード固有の名前付き効果（`set6b::` キーワード。rules/legend1/set6NamedEffectsB.ts）。
  const set6b = trySet6BCardEffect(state, ctx, keyword);
  if (set6b) return set6b;
  // 第7弾 RS-432〜RS-452 のカード固有の効果（`set7a::` キーワード。rules/legend1/set7NamedEffectsA.ts）。
  const set7a = trySet7ACardEffect(state, ctx, keyword);
  if (set7a) return set7a;
  // 第7弾 RS-474〜RS-494 のカード固有の名前付き効果（`set7c::` キーワード。rules/legend1/set7NamedEffectsC.ts）。
  const set7c = trySet7CCardEffect(state, ctx, keyword);
  if (set7c) return set7c;
  const errata = tryErrataCardEffect(state, ctx, keyword);
  if (errata) return errata;
  // RS-340/343【ゲキヌンチャク】の BP+2000 の記録など、通常処理に付随する第5弾の処理。
  state = applySet5GrantSideEffects(state, ctx);
  // 第4弾（legend1）のカード固有の名前付き効果（rules/legend1/set4NamedEffects.ts）。
  const set4 = trySet4CardEffect(state, ctx, keyword);
  if (set4) return set4;
  // 第5弾 RS-243〜RS-305 のカード固有の名前付き効果（rules/legend1/set5NamedEffectsA.ts）。
  const set5a = trySet5ACardEffect(state, ctx, keyword);
  if (set5a) return set5a;
  // 第5弾（legend1）のカード固有の名前付き効果（rules/legend1/set5NamedEffects.ts）。
  const set5 = trySet5CardEffect(state, ctx, keyword);
  if (set5) return set5;
  // 第5弾監査のカード固有の修正（rules/legend1/set5AuditFixes.ts）。
  const set5Audit = trySet5AuditCardEffect(state, ctx, keyword);
  if (set5Audit) return set5Audit;
  // 第6弾 RS-348〜RS-389 のカード固有の名前付き効果（rules/legend1/set6NamedEffects348.ts）。
  const set6Low = trySet6LowCardEffect(state, ctx, keyword);
  if (set6Low) return set6Low;

  if (keyword.startsWith("hand_named_to_rush::")) {
    const withChoice = applyHandNamedToRush(state, ctx, keyword);
    if (!withChoice) return { state, detail: "hand_named_to_rush:no_targets" };
    return { state: withChoice, detail: "hand_named_to_rush" };
  }
  if (keyword.startsWith("deck_named_rush_shuffle::")) {
    const withChoice = applyDeckNamedRushShuffle(state, ctx, keyword);
    if (!withChoice) return { state, detail: "deck_named_rush_shuffle:no_targets" };
    return { state: withChoice, detail: "deck_named_rush_shuffle" };
  }

  if (keyword.startsWith("hand_resident_rush_")) {
    const withChoice = applyHandOrResidentFeatureToRush(state, ctx, keyword);
    if (!withChoice) return { state, detail: `${keyword}:no_targets` };
    return { state: withChoice, detail: keyword };
  }
  if (keyword.startsWith("recruit_") && keyword.endsWith("_deck_resident")) {
    const withChoice = applyDeckOrResidentFeatureToRush(state, ctx, keyword);
    if (!withChoice) return { state, detail: `${keyword}:no_targets` };
    return { state: withChoice, detail: keyword };
  }

  const rk = matchRkGrantKeyword(state, ctx, keyword);
  if (rk) return rk;

  const sr = matchSrGrantKeyword(state, ctx, keyword);
  if (sr) return sr;

  if (keyword === "deck_search_operation_to_power" && ctx.sourceCardId === "RS-201") {
    // RS-201【超電子ホログラフィー】（rules/rs4NcEffects.ts）。
    return {
      state: openHolography(state, ctx.playerId, ctx.phasePlayerId, ctx.triggerSourceInstanceId),
      detail: keyword,
    };
  }
  if (keyword === "return_all_bp2000_hand" && ctx.sourceCardId === "RS-208") {
    // RS-208【天時星・時間返し】（任意）。
    return {
      state: openTimeReturn(state, ctx.playerId, ctx.phasePlayerId, ctx.triggerSourceInstanceId),
      detail: keyword,
    };
  }

  if (keyword === "effect_card::RS-284::suwanuingu") {
    // RS-284 ホワイトスワン【スワンウィング】（NC）。rules/swanWing.ts
    const withChoice = startSwanWingChoice(state, {
      playerId: ctx.playerId,
      phasePlayerId: ctx.phasePlayerId,
      sourceCardId: ctx.sourceCardId,
      sourceInstanceId: ctx.triggerSourceInstanceId,
    });
    return { state: withChoice ?? state, detail: withChoice ? keyword : `${keyword}:no_targets` };
  }

  if (keyword === "effect_card::RS-209::houou_tornado") {
    // RS-209 ホウオウレンジャー【天風星・一文字竜巻】（NC）。rules/hououTornado.ts
    const withChoice = startHououTornado(
      state,
      ctx.playerId,
      ctx.sourceCardId,
      ctx.triggerSourceInstanceId,
      ctx.phasePlayerId,
    );
    return { state: withChoice ?? state, detail: withChoice ? keyword : `${keyword}:no_targets` };
  }

  if (isStableCardDelegateKeyword(keyword)) {
    const resolved = effectDelegateSlot.resolver?.(state, ctx, keyword);
    if (resolved) return resolved;
    return { state, detail: keyword };
  }

  switch (keyword) {
    case "bp_plus_per_own_damage": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId || !isValidOwnSmallUnitTarget(state, ctx.playerId, instanceId)) {
        return { state };
      }
      const player = state.players[ctx.playerId];
      const nextPlayer = setAuraPowerInstanceId(player, instanceId, ctx.sourceCardId);
      const name = cardName(
        state.definitions,
        findOwnUnit(player, instanceId)?.card.cardId ?? ctx.sourceCardId,
      );
      return { state: { ...state, ...updatePlayer(state, ctx.playerId, nextPlayer) }, detail: `aura_power:${name}` };
    }
    case "reveal_top_destroy_if_same_size": {
      // オモテにしたカードを使う前に SR-006【超忍法・分身魔球】で手札のカードと入れ替えられる（rules/promo/promo2Effects.ts）。
      const target = ctx.triggerSourceInstanceId;
      const enemy = state.players[opponent(ctx.playerId)];
      if (!target || ![...enemy.battle, ...enemy.rush].some((c) => c.instanceId === target)) return resolveJudgmentKeyword(state, ctx);
      return { state: revealWithSwaps(state, ctx.playerId, ctx, 1, JUDGMENT_REVEAL_KEY, judgmentReveal) };
    }
    case "combo_number_delta_minus_1": {
      const player = state.players[ctx.playerId];
      return {
        state: {
          ...state,
          ...updatePlayer(state, ctx.playerId, addComboNumberDelta(player, -1)),
        },
        detail: "combo_number_delta_minus_1",
      };
    }
    case "nc_sp1_if_no_enemy_units": {
      const instanceId = ctx.triggerSourceInstanceId ?? ctx.operationInstanceId;
      if (!instanceId) return { state, detail: keyword };
      const enemy = state.players[opponent(ctx.playerId)];
      const enemyUnitCount =
        enemy.battle.length + enemy.rush.length + enemy.command.length;
      if (enemyUnitCount > 0) return { state, detail: keyword };
      return {
        state: grantSp1ToBattleUnit(state, ctx.playerId, instanceId),
        detail: keyword,
      };
    }
    case "sp1_if_enemy_battle_all_s": {
      const instanceId = ctx.triggerSourceInstanceId ?? ctx.operationInstanceId;
      if (!instanceId) return { state, detail: keyword };
      const enemy = state.players[opponent(ctx.playerId)];
      // ビークルとして扱っているユニットのカード（ホールド状態の RK-280 等）は「敵軍バトルエリアのユニット」に数えない。
      const enemyBattle = enemy.battle.filter((c) => isUnitNow(state, opponent(ctx.playerId), c));
      const allEnemyBattleAreS =
        enemyBattle.length > 0 &&
        enemyBattle.every((c) => isSmallUnitOnField(state, c));
      if (!allEnemyBattleAreS) return { state, detail: `${keyword}:unmet` };
      return {
        state: grantSp1ToBattleUnit(state, ctx.playerId, instanceId),
        detail: keyword,
      };
    }
    case "battle_destroy_to_power": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      const player = state.players[ctx.playerId];
      return {
        state: {
          ...state,
          ...updatePlayer(
            state,
            ctx.playerId,
            setBattleDestroyToPower(player, instanceId, ctx.sourceCardId),
          ),
        },
        detail: "battle_destroy_to_power",
      };
    }
    case "SP1": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      let granted = grantSpLevel(state, ctx.playerId, instanceId, 1);
      if (ctx.sourceCardId === "RS-200" && ctx.effectId === SUPER_ELECTRON_EAR_EFFECT_ID) {
        // RS-200【超電子イヤー】: 「SP1」に続けてダメージの入れ替え（任意）。
        granted = openSuperElectronEar(granted, ctx.playerId, instanceId, ctx.phasePlayerId);
      } else if (ctx.sourceCardId === "RS-205" && ctx.effectId === INAZUMA_HOLD_EFFECT_ID) {
        // RS-205【天火星・稲妻炎上破】（rules/rs4NcEffects.ts）。
        granted = openInazumaEnjouha(granted, ctx.playerId, ctx.phasePlayerId, instanceId);
      } else if (ctx.sourceCardId === "RS-206" && ctx.effectId === KIRIGAKURE_EFFECT_ID) {
        // RS-206【天幻星・霧隠れ】。
        granted = openKirigakure(granted, ctx.playerId, ctx.phasePlayerId, instanceId);
      } else if (ctx.sourceCardId === "RS-207" && ctx.effectId === TENMA_EFFECT_ID) {
        // RS-207【天重星・天馬回転蹴り】。
        granted = openTenmaKick(granted, ctx.playerId, ctx.phasePlayerId, instanceId);
      }
      return {
        state: granted,
        detail: "sp1",
      };
    }
    case "SP2": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: grantSpLevel(state, ctx.playerId, instanceId, 2),
        detail: "sp2",
      };
    }
    case "SP3": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: grantSpLevel(state, ctx.playerId, instanceId, 3),
        detail: "sp3",
      };
    }
    case "use_printed_bp_in_battle": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: markBattleNcEffect(state, ctx.playerId, instanceId, ctx.effectId),
        detail: ctx.effectId,
      };
    }
    case "prevent_counter": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: markBattleNcEffect(state, ctx.playerId, instanceId, ctx.effectId),
        detail: ctx.effectId,
      };
    }
    case "attack_rush_zone": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: markBattleNcEffect(state, ctx.playerId, instanceId, ctx.effectId),
        detail: ctx.effectId,
      };
    }
    case "force_enemy_s_rush_to_battle": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      const withChoice = startPitInDiveOrderChoice(
        state,
        ctx.playerId,
        ctx.sourceCardId,
        instanceId,
      );
      if (!withChoice) return { state };
      return { state: withChoice, detail: "pit_in_dive" };
    }
    case "radial_hammer_scry": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      const withChoice = startRadialHammerChoice(
        state,
        ctx.playerId,
        ctx.sourceCardId,
        instanceId,
      );
      if (!withChoice) return { state };
      return { state: withChoice, detail: "radial_hammer" };
    }
    case "enter_hold_enemy_power_le_opponent_damage": {
      const withChoice = startEnterHoldEnemyPowerLeDamageChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "enter_scry_top_wb_m_rush": {
      const withChoice = startHangaEvolutionChoice(state, {
        playerId: ctx.playerId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: "hanga" };
    }
    case "enter_rush_discard_feature_m_silent": {
      const effect = getDslEffectById(ctx.sourceCardId, ctx.effectId);
      const feature =
        effect?.text?.match(/特徴「([^」]+)」/)?.[1] ?? "車両";
      const withChoice = startEnterRushFromDiscardFeatureChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
        feature,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "sphinx_power_quiz": {
      const withChoice = startSphinxPowerQuizChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "enter_battle_discard_rush_feature_sp1": {
      const effect = getDslEffectById(ctx.sourceCardId, ctx.effectId);
      const feature =
        effect?.text?.match(/特徴「([^」]+)」/)?.[1] ?? "恐竜";
      const withChoice = startSuperDrillRushChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
        feature,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "on_rush_command_discard_deck_feature_m_hold": {
      const effect = getDslEffectById(ctx.sourceCardId, ctx.effectId);
      const feature = parseFeatureFromEffectText(effect?.text ?? "");
      const withChoice = startSiteTransportChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
        feature,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "on_rush_deck_resident_operation": {
      const withChoice = startOnRushDeckResidentChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "on_rush_send_printed_bp3000_to_power": {
      return {
        state: applyRexLaserOnRush(state, ctx.phasePlayerId),
        detail: ctx.effectId,
      };
    }
    case "on_rush_destroy_enemy_multicat_bp9000": {
      const withChoice = startGaoriJawDestroyChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "on_rush_send_enemy_battle_feature_m_to_power": {
      const withChoice = startTimeJetProtectChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "on_rush_return_unridden_s_vehicles_deck_bottom": {
      return {
        state: applyPinkRaiderVehicleReturn(state, ctx.phasePlayerId),
        detail: ctx.effectId,
      };
    }
    case "on_rush_release_held_s_units": {
      return {
        state: releaseHeldSUnitCommands(state, ctx.playerId),
        detail: ctx.effectId,
      };
    }
    case "operation_enemy_damage_reveal_beast_rush": {
      return {
        state: applyFalconSummonerOperation(state, ctx.playerId),
        detail: ctx.effectId,
      };
    }
    case "enter_battle_hand_match_destroy_sp": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyEmpireDominionEnterBattle(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "enter_battle_enemy_red_feature_to_rush": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyGaroaGrudgeEnterBattle(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "enter_battle_command_return_hand_bp2000_sp1": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applySilverBlazerEnterBattle(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "on_rush_deck_split_hunger_god": {
      return {
        state: applyHungerGodOnRush(state, ctx.playerId),
        detail: ctx.effectId,
      };
    }
    case "operation_enemy_s_command_hold_or_destroy": {
      const operationInstanceId = ctx.operationInstanceId;
      if (!operationInstanceId) return { state };
      return {
        state: applyBeastRodOperation(
          state,
          ctx.playerId,
          operationInstanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "on_rush_send_enemy_battle_category_m_to_power": {
      const effect = getDslEffectById(ctx.sourceCardId, ctx.effectId);
      const category = (effect?.text?.match(/から([A-Z]{2,})のMユニット/)?.[1] ?? "MA") as Category;
      const withChoice = startTimeJetCategoryProtectChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
        category,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "enter_battle_hold_red_nc_command_soul": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyAkaRedSoulEnterBattle(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "enter_battle_discard_rush_name_bp4000": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyClimberBallEnterBattle(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "on_destroy_reanimate_named_from_discard": {
      const effect = getDslEffectById(ctx.sourceCardId, ctx.effectId);
      const partnerName =
        effect?.text?.match(/[「｢]([^」｣]+)[」｣]/)?.[1] ?? "獣人メレ";
      const withChoice = startPhoenixMereDestroyChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        phasePlayerId: ctx.phasePlayerId,
        partnerName,
        optional: ctx.optional === true,
      });
      if (!withChoice) return { state, detail: `${ctx.effectId}:no_targets` };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "enter_battle_enemy_command_match_own_count_power_discard": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyFireGeneralEnterBattle(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "operation_release_wing_then_enemy_battle_bp_le_to_power": {
      const operationInstanceId = ctx.operationInstanceId;
      if (!operationInstanceId) return { state };
      return {
        state: applyHikarimaruOperation(
          state,
          ctx.playerId,
          operationInstanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "on_rush_discard_s_to_hand_up_to_2": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyRedLadderOnRush(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "enter_battle_scry_deck_top3_sp1_if_unit_has_sp": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyBoukenSilverEnterBattle(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "enter_battle_discard_hand_m_opponent_pays_additional": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyBenGEnterBattle(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "on_rush_trigger_wb_m_rush_effect_from_rush": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applySuperGekiFantasticOnRush(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "on_rush_scry_top_if_s_count_le5_named_to_rush_else_discard": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyZorobAntGeneOnRush(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
        ),
        detail: ctx.effectId,
      };
    }
    case "on_rush_scry_exclude_named_feature_m_to_rush": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      return {
        state: applyFuasutokurasunaOnRush(
          state,
          ctx.playerId,
          instanceId,
          ctx.phasePlayerId,
          ctx.effectId,
          ctx.sourceCardId,
        ),
        detail: ctx.effectId,
      };
    }
    case "pick_effect_branch": {
      const withChoice = applyPickEffectBranch(state, ctx);
      if (!withChoice) return { state, detail: "pick_effect_branch:no_targets" };
      return { state: withChoice, detail: "pick_effect_branch" };
    }
    case "turn_s_vehicle_battle_without_ride": {
      const withChoice = applyTurnVehicleBattleWithoutRide(state, ctx);
      if (!withChoice) return { state, detail: "turn_s_vehicle_battle_without_ride:no_targets" };
      return { state: withChoice, detail: "turn_s_vehicle_battle_without_ride" };
    }
    case "draw_then_hand_to_deck_top": {
      const withChoice = applyDrawThenHandToDeckTop(state, ctx);
      if (!withChoice) return { state, detail: "draw_then_hand_to_deck_top:no_targets" };
      return { state: withChoice, detail: "draw_then_hand_to_deck_top" };
    }
    case "turn_s_unit_sp_half": {
      const withChoice = applyTurnSUnitSpHalf(state, ctx);
      if (!withChoice) return { state, detail: "turn_s_unit_sp_half:no_targets" };
      return { state: withChoice, detail: "turn_s_unit_sp_half" };
    }
    case "release_own_s_unit": {
      const withChoice = applyReleaseOwnSUnit(state, ctx);
      if (!withChoice) return { state, detail: "release_own_s_unit:no_targets" };
      return { state: withChoice, detail: "release_own_s_unit" };
    }
    case "hand_original_feature_maou_to_rush": {
      const withChoice = applyHandOriginalFeatureMaouToRush(state, ctx);
      if (!withChoice) return { state, detail: "hand_original_feature_maou_to_rush:no_targets" };
      return { state: withChoice, detail: "hand_original_feature_maou_to_rush" };
    }
    case "turn_mirror_rider_power_minus_per_monster": {
      return {
        state: applyTurnMirrorRiderPowerMinus(state, ctx),
        detail: "turn_mirror_rider_power_minus_per_monster",
      };
    }
    case "turn_accelerate_s_rush_waive_addcond": {
      return {
        state: applyTurnAccelerateRushWaive(state, ctx),
        detail: "turn_accelerate_s_rush_waive_addcond",
      };
    }
    case "megasuringu": {
      const targets = collectCommandIds(state, ctx.playerId, "released");
      const withChoice = startSelectCommandChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
        commandFilter: "released",
        commandAction: "return_deck_top",
        validInstanceIds: targets,
        optional: ctx.optional ?? true,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "raidapanchi_discard_enemy_power_faceup": {
      const withChoice = startRaidapanchiDiscardChoice(state, {
        playerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state, detail: `${keyword}:no_targets` };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "while_in_field_formation_deploy":
    case "while_in_field_da_rush_discard_sensho_power":
    case "v_commander_hold_entry":
    case "battle_entry_discard_sensho_7":
    case "mothership": {
      return { state, detail: keyword };
    }
    case "force_opponent_hold_command": {
      const enemyId = opponent(ctx.playerId);
      const withChoice = startSelectCommandChoice(state, {
        playerId: enemyId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        phasePlayerId: ctx.phasePlayerId,
        commandFilter: "released",
        commandAction: "hold",
        optional: true,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "hold_all_enemy_commands": {
      const enemyId = opponent(ctx.playerId);
      // RK-116 マグナギガ【そびえる巨体】（rules/rk/rk6Fields.ts）。
      if (rk6CommandHoldBlocked(state, enemyId, ctx.sourceCardId)) return { state, detail: "rk116:blocked" };
      const enemy = state.players[enemyId];
      const command = enemy.command.map((c) => ({ ...c, commandHeld: true }));
      return {
        state: { ...state, ...updatePlayer(state, enemyId, { ...enemy, command }) },
        detail: "sky_magic_slash",
      };
    }
    case "castoff_on_rush": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      const withChoice = beginCastoffOnRush(state, {
        playerId: ctx.playerId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: instanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: "castoff_on_rush" };
    }
    case "flip_enemy_power_damage": {
      const withChoice = beginFlipEnemyPowerDamage(state, ctx);
      if (!withChoice) return { state, detail: `${keyword}:no_targets` };
      return { state: withChoice, detail: keyword };
    }
    case "enemy_resident_pick_to_power":
    case "enemy_resident_pick_hold": {
      const withChoice = beginEnemyResidentPick(
        state,
        ctx,
        keyword === "enemy_resident_pick_to_power" ? "power" : "command_hold",
      );
      if (!withChoice) return { state, detail: `${keyword}:no_targets` };
      return { state: withChoice, detail: keyword };
    }
    case "declare_number_deck_reveal_destroy": {
      const withChoice = beginDeclareNumberDeckReveal(state, ctx);
      if (!withChoice) return { state, detail: `${keyword}:no_targets` };
      return { state: withChoice, detail: keyword };
    }
    case "destroy_vehicle_and_rider": {
      const withChoice = beginDestroyVehicleAndRider(state, ctx);
      if (!withChoice) return { state, detail: `${keyword}:no_targets` };
      return { state: withChoice, detail: keyword };
    }
    case FEATURE_KEYWORDS.holdEntryDestroyMale: {
      const withChoice = beginHoldEntryDestroy(state, ctx);
      if (!withChoice) return { state, detail: `${keyword}:no_targets` };
      return { state: withChoice, detail: keyword };
    }
    case "stack_da_less_l_on_rush":
      // 「自軍ラッシュフェイズ中、DAを持たない自軍Lユニットを1体選び、このユニットに重ねてもよい」は起動効果
      // （自軍ラッシュフェイズ中ならいつでも。rules/stackOntoLargeUnit.ts・rules/fieldActivatedAbilities.ts）。
      // 「ラッシュしたとき」等の誘発としては何もしない。
      return { state, detail: `${keyword}:activated_ability` };
    case "stack_vehicle_on_rush": {
      const withChoice = beginStackVehicleUnderSelf(state, ctx);
      if (!withChoice) return { state, detail: `${keyword}:no_targets` };
      return { state: withChoice, detail: keyword };
    }
    case "battle_original_bp_combo_pinku": {
      // RS-189: このバトル中、敵ユニットの BP を本来の値として扱う
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state, detail: keyword };
      return {
        state: markActivatedNc(state, ctx.playerId, instanceId, "use_printed_bp_in_battle"),
        detail: keyword,
      };
    }
    case "cannot_counter_combo_iero": {
      // RS-190: このアタック中、相手はカウンターを発動できない
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state, detail: keyword };
      return {
        state: markActivatedNc(state, ctx.playerId, instanceId, "cannot_counter_on_attack"),
        detail: keyword,
      };
    }
    case "opponent_hold_commands_by_category": {
      const withChoice = beginOpponentHoldByCategoryCount(state, {
        effectOwnerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: ctx.effectId };
    }
    case "dino_slasher_category_balance": {
      const withChoice = beginDinoSlasherDiscard(state, {
        effectOwnerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        sourceInstanceId: ctx.triggerSourceInstanceId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: "dino_slasher" };
    }
    case "assault_vector_destroy": {
      const withChoice = beginAssaultVectorDestroy(state, {
        effectOwnerId: ctx.playerId,
        effectId: ctx.effectId,
        sourceCardId: ctx.sourceCardId,
        phasePlayerId: ctx.phasePlayerId,
      });
      if (!withChoice) return { state };
      return { state: withChoice, detail: "assault_vector" };
    }
    case "blood_vessel_on_strike": {
      return { state, detail: "blood_vessel_on_strike" };
    }
    case "attack_ride_replace": {
      const instanceId = ctx.triggerSourceInstanceId;
      if (!instanceId) return { state };
      const withChoice = beginKamenRideMorphChoice(
        state,
        ctx.playerId,
        instanceId,
        ctx.sourceCardId,
        ctx.effectId,
        ctx.phasePlayerId,
        ctx.optional ?? true,
      );
      if (!withChoice) return { state, detail: "attack_ride_no_candidates" };
      return { state: withChoice, detail: "kamen_ride_morph" };
    }
    case "prevent_leave_with_power_cost": {
      if (!ctx.leavingCardId) return { state };
      const drawCost = fieldUnitPowerCost(state, ctx.playerId, { cardId: ctx.leavingCardId }, 0);
      // ルール: R-START-05, R-WIN-03 — ひくべきときにひけなければ敗北（RS-027 Q4）。
      // RS-122【海底探査】があれば下からひくことを選べる（faq-card-2 RS-122 Q1）。
      return {
        state: drawToDiscardFromDeck(state, ctx.playerId, ctx.phasePlayerId, drawCost),
        detail: `dino_guts:${drawCost}`,
      };
    }
    default: {
      const sCombo = keyword.match(/^s_combo_finisher_(\d+)_sp(\d+)_bp(\d+)$/);
      if (sCombo) {
        const player = state.players[ctx.playerId];
        const nextPlayer = setGenericSComboFinisher(
          player,
          {
            position: Number(sCombo[1]),
            sp: Number(sCombo[2]),
            bp: Number(sCombo[3]),
          },
          ctx.sourceCardId,
        );
        return {
          state: { ...state, ...updatePlayer(state, ctx.playerId, nextPlayer) },
          detail: keyword,
        };
      }

      const optionalBattle = keyword.match(
        /^optional_enemy_battle_min_bp_(\d+)(_no_attack)?$/,
      );
      if (optionalBattle) {
        const defenderInstanceId = ctx.triggerSourceInstanceId;
        if (!defenderInstanceId) return { state };
        const player = state.players[ctx.playerId];
        // 同じカードが2体いても、発動したユニットでバトルする（2026-12-11 までは1体目を使っていた）。
        const attacker =
          player.battle.find((c) => c.instanceId === ctx.sourceInstanceId && c.cardId === ctx.sourceCardId) ??
          (ctx.sourceInstanceId ? undefined : player.battle.find((c) => c.cardId === ctx.sourceCardId));
        if (!attacker) return { state };
        const enemyId = opponent(ctx.playerId);
        let nextState = state;
        if (optionalBattle[2]) {
          nextState = markBattleNcEffect(
            nextState,
            ctx.playerId,
            attacker.instanceId,
            "optional_battle_no_attack",
          );
        }
        // ルール: R-BTL-01 — 効果による「バトルしてもよい」はアタックではないので、「アタックするとき」の
        // 超力（RS-019）等は発動しない。
        const pending: PendingBattle = {
          attackerPlayerId: ctx.playerId,
          attackerInstanceId: attacker.instanceId,
          defenderPlayerId: enemyId,
          defenderInstanceId,
          phasePlayerId: ctx.phasePlayerId,
        };
        return {
          state: { ...nextState, pendingBattle: pending },
          detail: "optional_enemy_battle",
        };
      }

      if (keyword.startsWith("bp_plus_on_battle_own_turn_")) {
        return { state, detail: keyword };
      }

      if (keyword.startsWith("battle_destroy_to_power_self")) {
        const instanceId = ctx.operationInstanceId ?? ctx.triggerSourceInstanceId;
        if (!instanceId) return { state };
        const player = state.players[ctx.playerId];
        return {
          state: {
            ...state,
            ...updatePlayer(
              state,
              ctx.playerId,
              setBattleDestroyToPower(player, instanceId, ctx.sourceCardId),
            ),
          },
          detail: keyword,
        };
      }

      if (keyword === "release_m_command_to_rush") {
        // RS-197 ダイナギャリー【パーツキャリアー】。
        // ルール: R-RUSH-21 — 必要パワーと追加条件を満たして出す（コマンドのホールドは不要）。
        // ルール: R-RUSH-22 — 出したユニットの「ラッシュしたとき」も発動する（RS-197 Q1・Q3）。
        const started = startEffectRush(state, {
          playerId: ctx.playerId,
          phasePlayerId: ctx.phasePlayerId,
          effectId: "parts_carrier",
          sourceCardId: ctx.sourceCardId,
          sourceInstanceId: ctx.triggerSourceInstanceId,
          fromZone: "command",
          candidates: releasedCommandUnitIds(state, ctx.playerId, "M"),
          maxCount: 1,
          requireConditions: true,
          alwaysAsk: true,
        });
        return { state: started, detail: keyword };
      }

      if (keyword === "alternating_draw_3_mill") {
        // RS-183 黒子ロボの記憶操作。ルール: R-WIN-04
        return {
          state: startKurokoMemory(state, ctx.playerId, ctx.phasePlayerId, ctx.sourceCardId),
          detail: keyword,
        };
      }

      if (keyword === "deploy_enemy_command_silent") {
        // RS-194 ダイナロボ【ビートハンマー】（自軍ターン中、これがバトルエリアに出たとき）。
        if (ctx.phasePlayerId !== ctx.playerId) return { state, detail: keyword };
        const withChoice = startBeatHammerChoice(
          state,
          ctx.playerId,
          ctx.phasePlayerId,
          ctx.sourceCardId,
          ctx.triggerSourceInstanceId,
        );
        return { state: withChoice ?? state, detail: keyword };
      }

      if (keyword === "combo_wb_m_bp3000_sp1_destroy_end") {
        // RS-234【ウイングペンタクト】: NC 成立を記録し、続いてコンビネーションする「WB」の M ユニットに
        // rules/combo.ts（applyWingPentactOnCombo）で BP+3000／SP1 を与える。
        const instanceId = ctx.triggerSourceInstanceId;
        if (!instanceId) return { state, detail: keyword };
        return {
          state: markBattleNcEffect(state, ctx.playerId, instanceId, "uingupentakuto"),
          detail: keyword,
        };
      }

      if (
        keyword.startsWith("power_zone_min_") ||
        (keyword.startsWith("all_") && keyword.endsWith("_auto_battle_entry")) ||
        keyword.startsWith("end_turn_return_if_no_") ||
        keyword.startsWith("rush_trim_power_") ||
        keyword.startsWith("rush_skip_command_hold_") ||
        keyword.startsWith("end_turn_return_hand_if_no_") ||
        keyword.startsWith("attack_bp_plus_vs_") ||
        keyword === "ignore_rule_hold_command_entry" ||
        keyword === "deck_search_minus_power_rush" ||
        keyword === "opponent_rush_s_to_hand" ||
        keyword === "opponent_rush_s_to_battle" ||
        keyword === "combo_number_delta_minus_1" ||
        keyword === "nc_sp1_if_no_enemy_units" ||
        keyword.startsWith("hold_all_enemy_bp") ||
        keyword === "opponent_hand_counter_to_power" ||
        keyword === "deck_search_operation_to_power" ||
        keyword === "draw_deck_to_command_or_hand" ||
        (keyword.startsWith("return_") && keyword.endsWith("_battle_to_deck_bottom"))
      ) {
        return { state, detail: keyword };
      }

      if (isCatchallGrantKeyword(keyword)) {
        const resolved = effectDelegateSlot.resolver?.(state, ctx, keyword);
        if (resolved && resolved.detail !== keyword) return resolved;
        return { state, detail: keyword };
      }

      if (isRuntimeGrantKeyword(keyword)) {
        return applyRuntimeGrantKeyword(
          state,
          ctx,
          runtimeEffectIdFromKeyword(keyword),
        );
      }
      if (keyword.startsWith("effect_")) {
        const resolved = effectDelegateSlot.resolver?.(state, ctx, keyword);
        if (resolved) return resolved;
        return { state, detail: keyword };
      }
      if (PASSIVE_GRANT_KEYWORDS.has(keyword) || isEngineNativeGrantKeyword(keyword)) {
        return { state, detail: keyword };
      }
      const rkBkResolved = tryRkBkGrantKeywordFromEffect(state, ctx, keyword);
      if (rkBkResolved) return rkBkResolved;
      // 最終フォールバック: 付与元効果のテキストを構造化解釈して解決を試みる
      // （grant_keyword 原文の再実行はしないため再帰しない）
      const genericResolved = tryGenericTextFallback(state, ctx, keyword);
      if (genericResolved) return genericResolved;
      return { state };
    }
  }
}
