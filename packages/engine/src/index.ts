export * from "./types/game";
export * from "./types/actions";
export * from "./events";
export * from "./core/createGame";
export * from "./verticalSlice";
export * from "./core/catalog";
export * from "./core/helpers";
export * from "./core/power";
export * from "./core/legalActions";
export * from "./core/applyAction";
export * from "./ai/index";
export * from "./effects/resolveOperation";
export * from "./log/formatLog";
export * from "./log/formatError";
export * from "./rules/startPhase";
export * from "./rules/strikeReactions";
export * from "./rules/restrictions";
export * from "./keywords";
export * from "./rules/turnModifierBridge";
export * from "./rules/staticRestrictions";
export * from "./rules/battleEntry";
export { strikeDamageFor } from "./rules/combo";
// 盤面に出す「今の SP」。ストライクの判定・点数（canStrike・strikeDamageFor）と同じ値。
export { legend3EffectiveSp as effectiveSp } from "./rules/legend3/fieldEffects";
export {
  alignedFractionSp,
  battlePrintedSpBase,
  printedSpBase,
} from "./rules/fractionalSp";
export * from "./rules/commandPayment";
export * from "./rules/zordSetup";
export * from "./rules/damagePayment";
export * from "./rules/effectStack";
export * from "./rules/resist";
export * from "./rules/exile";
export * from "./rules/reanimate";
export * from "./rules/commander";
export * from "./rules/postDamageEffects";
export * from "./rules/bounce";
export * from "./rules/revealNotice";
export * from "./view/viewFor";
export * from "./match/match";
export {
  isDenjiRevealAudience,
  canActOnDenjiChoice,
} from "./rules/denjiMachine";
export {
  canInitiateShironLight,
  hasUnusedShironLightOperation,
  isShironLightRushTarget,
  isShironRevealAudience,
  canActOnShironChoice,
} from "./rules/shironLight";
export {
  canActivateResidentOperation,
  applyActivateResidentOperation,
  hasActivatableResidentOperation,
  listResidentActivationEffects,
  requiresHandForResidentActivation,
  permanentOperationSlotLimit,
  isPermanentOperationCard,
} from "./rules/permanentOperation";
export {
  canInitiateOperationCategoryPayment,
  canPayOperationPowerCost,
  canPlayOperationFromHand,
  canSatisfyOperationCommandHold,
  explainOperationPlayBlock,
  isCounterPlayPhase,
  isInstantOperationCard,
  isOperationPlayPhase,
  operationCardsToDiscardWithStack,
  shouldDiscardOperationAfterResolve,
  stackCardOnPermanentOperation,
} from "./rules/operationProcedure";
export {
  applyOnRushUnitEffects,
} from "./rules/onRushUnitEffects";
export {
  ATTACK_HOLD_BONUS_EFFECT_ID,
  ATTACK_HOLD_BP_PER_COMMAND,
  previewAttackHoldBp,
} from "./rules/attackHoldBonus";
export {
  getMorphReactionActorId,
  morphOrderChooserPlayerId,
  morphReplacementChooserPlayerId,
  morphUnitCanReact,
  MORPH_FIELD_ZONES,
  MORPH_REPLACEMENT_ZONES,
  rushMethodBlocksMorphReaction,
  shouldMorphOrderChooserAct,
} from "./rules/morphProcedure";
export type { RushMethod } from "./rules/morphProcedure";
export {
  findJointComboTriggersOnEnter,
  isJointComboNumber,
  isJointLSizeAnchor,
  jointPartnerCategoriesMatch,
  resolveJointCombosOnEnter,
} from "./rules/jointComboProcedure";
