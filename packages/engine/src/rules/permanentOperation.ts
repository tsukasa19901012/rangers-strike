import { activateRm1Resident, canActivateRm1Resident, isRm1ActivatableResident } from "./rm/rm1Effects";
import { activateXg7Resident, canActivateXg7Resident, isXg7ActivatableResident } from "./xg7/xg7Effects";
import { activateXg2Resident, canActivateXg2Resident, isXg2ActivatableResident } from "./xg2/xg2Effects";
import { getCardEffect, type CardDefinition } from "@rangers-strike/cards";
import { activateSet8AResident, canActivateSet8AResident, isSet8AResident } from "./legend1/set8NamedEffectsA";
import type { EffectDefinition } from "@rangers-strike/cards/dsl/types";
import { rematchExtractedEffect } from "@rangers-strike/cards/pipeline/extractEffects";
import {
  getDefinition,
  isPermanentOperation,
  hasOperationEffect,
} from "../core/catalog";
import { updatePlayer } from "../core/helpers";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { getCardDslDocument } from "../dsl/effectLookup";
import {
  type DslCardContext,
  interpretEffectPrimitives,
} from "../dsl/cardInterpreter";
import { evaluateDslCondition } from "../dsl/dslCatalog";
import { canInitiateShironLight } from "./shironLight";
import { isHidoraEggUsed } from "./turnModifiers";
import { operationCardsToDiscardWithStack } from "./operationProcedure";
import { activateRk1Resident, canActivateRk1Resident, isRk1ActivatableResident, rk1ResidentLeaving } from "./rk/rk1NamedEffects";
import { afterResidentOperationsLeft } from "./legend1/set7NamedEffectsA";
import { beginRiderPass, canActivateRiderPass } from "./errataCardEffects";
import { swapResidentFeature } from "./rk/rk4UnitEffects";
import { ADVENT_CARD_ID, beginAdvent, canActivateAdvent } from "./rk/rk249Advent";

const RUSH_ACTIVATION_TEXT =
  /(?:自軍|自分(?:の|自身の)?)ラッシュフェイズ(?:ごとに)?1度|自分のラッシュフェイズごとに1度/;

function isTagPermanentCard(
  definitions: Record<string, CardDefinition>,
  cardId: string,
): boolean {
  const def = getDefinition(definitions, cardId);
  if (def?.tags?.includes("タッグ")) return true;
  if (def?.text?.includes("※タッグ")) return true;

  const doc = getCardDslDocument(cardId);
  if (!doc?.effects) return false;
  return doc.effects.some((effect) =>
    effect.effects.some(
      (primitive) =>
        primitive.type === "grant_keyword" && primitive.keyword === "tag",
    ),
  );
}

/**
 * 新しい常駐（incomingCardId）と一緒に置いておける、いまの常駐。
 *
 * ルール: R-ZONE-12, R-KW-TAG-01 — 常駐は1枚まで。タッグは「他の自軍常駐と合わせて2枚まで」なので、2枚置けるのは、
 * どちらか1枚がタッグのときだけ（atwiki/page-149「どちらかがタッグを持つ場合」）。
 */
function residentsThatCanStay(
  definitions: Record<string, CardDefinition>,
  player: PlayerState,
  incomingCardId: string,
): CardInstance[] {
  if (isTagPermanentCard(definitions, incomingCardId)) return player.operation;
  return player.operation.filter((card) => isTagPermanentCard(definitions, card.cardId));
}

/**
 * 新しい常駐を置くために捨札にする1枚を、プレイヤーが選ぶときの候補。どちらを残してもよい常駐が2枚あるときだけで、
 * 捨札にするカードが決まっているとき（空きがある・タッグでない常駐しか捨てられない）は空。
 */
export function residentDiscardCandidates(
  state: GameState,
  playerId: PlayerId,
  incomingCardId: string,
): string[] {
  const stay = residentsThatCanStay(state.definitions, state.players[playerId], incomingCardId);
  return stay.length >= 2 ? stay.map((card) => card.instanceId) : [];
}

function isResidentMarkerEffect(effect: EffectDefinition): boolean {
  return (
    effect.effects.length > 0 &&
    effect.effects.every(
      (primitive) =>
        primitive.type === "grant_keyword" &&
        (primitive.keyword === "resident" || primitive.keyword === "tag"),
    )
  );
}

export function isResidentActivationEffect(effect: EffectDefinition): boolean {
  if (isResidentMarkerEffect(effect)) return false;
  return RUSH_ACTIVATION_TEXT.test(effect.text ?? "");
}

export function listResidentActivationEffects(cardId: string): EffectDefinition[] {
  const doc = getCardDslDocument(cardId);
  if (!doc?.effects) return [];
  return doc.effects.filter(isResidentActivationEffect);
}

export function requiresHandForResidentActivation(cardId: string): boolean {
  const wired = getCardEffect(cardId)?.effectId;
  if (wired === "shiron_light") return true;
  const text = listResidentActivationEffects(cardId)
    .map((effect) => effect.text)
    .join(" ");
  return /手札/.test(text);
}

export function isResidentActivatedThisRush(card: CardInstance): boolean {
  return !!(card.residentActivatedThisRush || card.shironLightUsedThisRush);
}

export function markResidentActivatedThisRush(
  player: PlayerState,
  operationInstanceId: string,
): PlayerState {
  return {
    ...player,
    operation: player.operation.map((card) =>
      card.instanceId === operationInstanceId
        ? { ...card, residentActivatedThisRush: true }
        : card,
    ),
  };
}

export function canActivateResidentOperation(
  state: GameState,
  playerId: PlayerId,
  operationInstanceId: string,
): boolean {
  // 第8弾 RS-519・RS-522・RS-524・RS-525 の太字部分（RS-524 は自軍バトルフェイズ。rules/legend1/set8NamedEffectsA.ts）。
  const set8a = canActivateSet8AResident(state, playerId, operationInstanceId);
  if (set8a !== null) return set8a;
  // XG2-019 知恵の樹モーク（自軍バトルフェイズ。rules/xg2/xg2Effects.ts）。
  const xg2Op = state.players[playerId].operation.find((card) => card.instanceId === operationInstanceId);
  const xg2 = xg2Op ? canActivateXg2Resident(state, playerId, xg2Op) : null;
  if (xg2 !== null) return xg2;
  if (state.phase !== "rush") return false;
  if (state.pendingEffectChoice || state.pendingCommandPayment || state.pendingZordSetup) {
    return false;
  }

  const player = state.players[playerId];
  const op = player.operation.find((card) => card.instanceId === operationInstanceId);
  if (!op) return false;
  // RK-016 ミラーワールド: 自軍ラッシュフェイズに何度でも重ねられる（rules/rk/rk1NamedEffects.ts）。
  const rk1 = canActivateRk1Resident(state, playerId, op);
  if (rk1 !== null) return rk1;
  // RM-012 JPカード（自軍ラッシュフェイズごとに1度だけ。rules/rm/rm1Effects.ts）。
  const rm1 = canActivateRm1Resident(state, playerId, op);
  if (rm1 !== null) return rm1;
  // XG7-039 GOD SPEED LOVE（rules/xg7/xg7Effects.ts）。
  const xg7 = canActivateXg7Resident(state, playerId, op);
  if (xg7 !== null) return xg7;
  if (isResidentActivatedThisRush(op)) return false;

  const wired = getCardEffect(op.cardId);
  if (wired?.effectId === "shiron_light") {
    return canInitiateShironLight(state, playerId, operationInstanceId);
  }
  if (wired?.effectId === "hidora_egg") {
    return (
      hasOperationEffect(player, "hidora_egg", state.definitions, { state, playerId }) &&
      !isHidoraEggUsed(player) &&
      player.deck.length > 0
    );
  }

  // RK-022 ライダーパス: 重ねたカードと「DEN-O」の自軍ユニットの置き換え（何度でも。atwiki/page-128 Q6）。
  // RK-080 超変身・RK-082 オルタフォースも同じ置き換え（rules/rk/rk4UnitEffects.ts swapResidentFeature）。
  if (swapResidentFeature(op.cardId)) return canActivateRiderPass(state, playerId, op);
  // RK-249 アドベント: ミラーライダーのユニットに、このターン ※コールWB を与える（rules/rk/rk249Advent.ts）。
  if (op.cardId === ADVENT_CARD_ID) return canActivateAdvent(state, playerId, op);

  const activationEffects = listResidentActivationEffects(op.cardId);
  if (activationEffects.length === 0) return false;
  if (requiresHandForResidentActivation(op.cardId) && player.hand.length === 0) {
    return false;
  }

  return activationEffects.some((effect) =>
    evaluateDslCondition(
      state,
      playerId,
      effect.condition,
      operationInstanceId,
      effect.effects,
    ),
  );
}

export function hasActivatableResidentOperation(
  state: GameState,
  playerId: PlayerId,
): boolean {
  const player = state.players[playerId];
  return player.operation.some((card) =>
    canActivateResidentOperation(state, playerId, card.instanceId),
  );
}

export function applyActivateResidentOperation(
  state: GameState,
  playerId: PlayerId,
  operationInstanceId: string,
  targetInstanceId?: string,
): { state: GameState; ok: true } | { ok: false; error: string } {
  if (!canActivateResidentOperation(state, playerId, operationInstanceId)) {
    return { ok: false, error: "cannot_activate_resident" };
  }

  const player = state.players[playerId];
  const op = player.operation.find((card) => card.instanceId === operationInstanceId);
  if (!op) return { ok: false, error: "operation_not_found" };

  const wired = getCardEffect(op.cardId);
  if (wired?.effectId === "shiron_light" || wired?.effectId === "hidora_egg") {
    return { ok: false, error: "use_dedicated_action" };
  }

  if (swapResidentFeature(op.cardId)) {
    const opened = beginRiderPass(state, playerId, op, targetInstanceId);
    return opened ? { ok: true, state: opened } : { ok: false, error: "invalid_target" };
  }
  if (isRk1ActivatableResident(op.cardId)) {
    return { ok: true, state: activateRk1Resident(state, playerId, op) };
  }
  if (isRm1ActivatableResident(op.cardId)) {
    return { ok: true, state: activateRm1Resident(state, playerId, op) };
  }
  if (isXg7ActivatableResident(op.cardId)) {
    return { ok: true, state: activateXg7Resident(state, playerId, op) };
  }
  if (isXg2ActivatableResident(op.cardId)) {
    return { ok: true, state: activateXg2Resident(state, playerId, op) };
  }
  if (op.cardId === ADVENT_CARD_ID) {
    const opened = beginAdvent(state, playerId, op);
    return { ok: true, state: { ...opened, ...updatePlayer(opened, playerId, markResidentActivatedThisRush(opened.players[playerId], operationInstanceId)) } };
  }
  if (isSet8AResident(op.cardId)) {
    return { ok: true, state: activateSet8AResident(state, playerId, operationInstanceId) };
  }

  const activationEffects = listResidentActivationEffects(op.cardId);
  let nextState = state;
  for (const effect of activationEffects) {
    if (
      !evaluateDslCondition(
        nextState,
        playerId,
        effect.condition,
        operationInstanceId,
        effect.effects,
      )
    ) {
      continue;
    }

    let primitives = effect.effects;
    if (primitives.every((p) => p.type === "interpret_effect" || p.type === "fallback_handler")) {
      const rematched = rematchExtractedEffect(effect.text ?? "", {
        trigger: { type: "operation", timing: "rush" },
        cardId: op.cardId,
      });
      if (rematched?.effects?.length) {
        primitives = rematched.effects;
      }
    }

    const ctx: DslCardContext = {
      effectId: effect.id,
      sourceCardId: op.cardId,
      playerId,
      phasePlayerId: playerId,
      operationInstanceId,
      triggerSourceInstanceId: operationInstanceId,
      discardOperation: false,
      optional: effect.optional,
    };

    const outcome = interpretEffectPrimitives(nextState, ctx, primitives);
    nextState = outcome.state;
    if (nextState.pendingEffectChoice) break;
  }

  const updatedPlayer = markResidentActivatedThisRush(
    nextState.players[playerId],
    operationInstanceId,
  );
  return {
    ok: true,
    state: {
      ...nextState,
      ...updatePlayer(nextState, playerId, updatedPlayer),
    },
  };
}

/**
 * 常駐置き場へ配置する。一緒に置いておけない常駐は、先に捨札にする（R-KW-PERM-01）。
 * どちらを残してもよいときは discardInstanceId（プレイヤーが選んだ1枚。residentDiscardCandidates）を捨札にする。
 * 指定がなければ古い方を捨札にする。
 */
export function placePermanentOperation(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  discardInstanceId?: string,
): GameState {
  const player = state.players[playerId];
  const stay = residentsThatCanStay(state.definitions, player, card.cardId);
  const kept = stay.filter((op) => op.instanceId !== discardInstanceId).at(-1);
  const operation = kept ? [kept] : [];
  let discard = [...player.discard];
  const left = player.operation.filter((op) => op !== kept);

  let hand = [...player.hand];
  for (const removed of left) {
    // RK-016 ミラーワールド「これが常駐置き場を離れるとき、重ねたカードはすべて手札に加える。」（rules/rk/rk1NamedEffects.ts）。
    const mirror = rk1ResidentLeaving(removed);
    if (mirror) {
      discard = [...discard, ...mirror.toDiscard];
      hand = [...hand, ...mirror.toHand];
      continue;
    }
    discard = [...discard, ...operationCardsToDiscardWithStack(removed)];
  }

  operation.push(card);

  const placed: GameState = {
    ...state,
    ...updatePlayer(state, playerId, { ...player, operation, discard, hand }),
  };
  // 「これが常駐置き場を離れるとき」（RS-435 アレ・RS-437 白熱する実況。rules/legend1/set7NamedEffectsA.ts）。
  return left.length > 0 ? afterResidentOperationsLeft(placed, playerId, left) : placed;
}

export function isPermanentOperationCard(
  definitions: Record<string, CardDefinition>,
  cardId: string,
): boolean {
  return isPermanentOperation(getDefinition(definitions, cardId));
}
