import { buildLogEntry } from "../log/formatLog";
import { hasDeckLookText } from "../rules/deckLook";
import type { EffectDefinition, EffectPrimitive, PlayerRef } from "@rangers-strike/cards/dsl/types";
import type { CardInstance, DslChoiceResume, GameState, PlayerId } from "../types/game";
import { cardName, getDefinition, isSmallUnit } from "../core/catalog";
import { COMMAND_ZONE_MAX } from "../types/game";
import { rk6CommandHoldBlocked } from "../rules/rk/rk6Fields";
import { findInZone, isInstancePlacedAnywhere, opponent, removeAt, updatePlayer } from "../core/helpers";
import { findOwnUnit } from "../core/modifiers";
import { applyDamageToPlayer } from "../rules/damagePayment";
import { requestDrawFromDeck } from "../rules/drawFromDeck";
import { applyUnitLeave, openEffectChoice } from "../rules/pendingChoices";
import { getDslEffectById } from "./effectLookup";
import { findCardInField } from "../rules/fieldLookup";
import { tryLeaveField } from "../rules/operationCounters";
import { canMoveCardToRushFromZone } from "../rules/rushFromHandOnly";
import { applyGrantKeyword } from "./grantKeyword";
import {
  applyRuntimeGrantKeyword,
} from "./runtimeEffectDispatch";
import {
  dslOperationOpensChoose,
  evaluateDslCondition,
  getDslOperationEffect,
  isDslInterpretableEffect,
  shouldUseDslOperation,
} from "./dslCatalog";
import {
  augmentChooseValidSelector,
  collectTargetInstanceIds,
  isValidOwnSmallUnitTarget,
  resolveTargetInstanceId,
} from "./targetSelectors";
import { tryInterpretEffectDefinition } from "./interpretEffectRuntime";

export type DslCardContext = {
  effectId: string;
  sourceCardId: string;
  playerId: PlayerId;
  phasePlayerId: PlayerId;
  operationInstanceId?: string;
  operationCard?: CardInstance;
  triggerSourceInstanceId?: string;
  /** 効果を発動した場のカード。choose の後は triggerSourceInstanceId が選んだカードに替わるので別に持つ。 */
  sourceInstanceId?: string;
  /** cyber_s_rider 等の追加手札 instanceId。 */
  extraInstanceIds?: string[];
  leavingCardId?: string;
  discardOperation: boolean;
  optional?: boolean;
};

export type DslOperationOutcome = {
  state: GameState;
  detail?: string;
  discardOperation?: boolean;
  useLegacy?: boolean;
  /** 自軍山札から選ぶ choose で選べるカードがなかった（「自軍山札を見て…」なら呼ぶ側が山札を見る窓を開く。rules/deckLook.ts）。 */
  deckLook?: boolean;
};

type ZoneKey = "hand" | "discard" | "power" | "command" | "rush" | "battle";

function findCardInPlayerZones(
  player: GameState["players"][PlayerId],
  instanceId: string,
): { zone: ZoneKey; index: number; card: CardInstance } | null {
  for (const zone of ["hand", "discard", "power", "command", "rush", "battle"] as const) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index >= 0) return { zone, index, card: player[zone][index]! };
  }
  return null;
}

function moveCardToZone(
  state: GameState,
  instanceId: string,
  toZone: ZoneKey | "deck",
  cardPatch?: Partial<CardInstance>,
  position?: "left" | "right",
): GameState | null {
  const located = findCardInField(state, instanceId);
  if (!located) return null;
  const owner = state.players[located.playerId];
  const found = {
    zone: located.zone as ZoneKey,
    index: located.index,
    card: located.card,
  };

  const [, fromCards] = removeAt(owner[found.zone], found.index);
  const card = { ...found.card, ...cardPatch };
  if (toZone === "rush" && !canMoveCardToRushFromZone(card.cardId, found.zone)) {
    return null;
  }
  let nextOwner = { ...owner, [found.zone]: fromCards };

  if (toZone === "power") {
    nextOwner = {
      ...nextOwner,
      power: [...nextOwner.power, { ...card, faceDown: cardPatch?.faceDown ?? false }],
    };
  } else if (toZone === "hand") {
    nextOwner = { ...nextOwner, hand: [...nextOwner.hand, card] };
  } else if (toZone === "discard") {
    nextOwner = { ...nextOwner, discard: [...nextOwner.discard, card] };
  } else if (toZone === "command" && nextOwner.command.length >= COMMAND_ZONE_MAX) {
    // R-ZONE-08: 効果で5枚を超えて置かれるカードは捨札になる（例: RS-252「置けなければ捨札にする」）。
    nextOwner = { ...nextOwner, discard: [...nextOwner.discard, { instanceId: card.instanceId, cardId: card.cardId }] };
  } else if (toZone === "command") {
    nextOwner = {
      ...nextOwner,
      command: [...nextOwner.command, { ...card, commandHeld: cardPatch?.commandHeld ?? true }],
    };
  } else if (toZone === "deck") {
    const deck = nextOwner.deck;
    nextOwner = {
      ...nextOwner,
      deck: position === "left" ? [card, ...deck] : [...deck, card],
    };
  } else {
    nextOwner = { ...nextOwner, [toZone]: [...nextOwner[toZone], card] };
  }

  return { ...state, ...updatePlayer(state, located.playerId, nextOwner) };
}

function applyModifyBp(
  state: GameState,
  ownerId: PlayerId,
  instanceId: string,
  amount: number,
): GameState | null {
  const owner = state.players[ownerId];
  const found = findOwnUnit(owner, instanceId);
  if (!found) return null;
  const updated = { ...found.card, bpModifier: (found.card.bpModifier ?? 0) + amount };
  const zoneCards = [...owner[found.zone]];
  zoneCards[found.index] = updated;
  return {
    ...state,
    ...updatePlayer(state, ownerId, { ...owner, [found.zone]: zoneCards }),
  };
}

/**
 * DSL の PlayerRef を実プレイヤーに解決する。
 * controller = 効果の使用者（ctx.playerId）、opponent = その相手、phase_player = ターンプレイヤー。
 */
export function resolvePlayerRef(
  ctx: Pick<DslCardContext, "playerId" | "phasePlayerId">,
  ref: PlayerRef,
): PlayerId {
  switch (ref) {
    case "controller":
      return ctx.playerId;
    case "opponent":
      return opponent(ctx.playerId);
    case "phase_player":
      return ctx.phasePlayerId;
    case "player1":
    case "player2":
      return ref;
  }
}

function applyPrimitive(
  state: GameState,
  ctx: DslCardContext,
  primitive: EffectPrimitive,
): { state: GameState; detail?: string; pending?: boolean; deckLook?: boolean } {
  switch (primitive.type) {
    case "draw": {
      // 「相手は1枚ドローしてもよい」等は player: "opponent"。省略時は効果の使用者（自分）。
      const drawerId = resolvePlayerRef(ctx, primitive.player ?? "controller");
      const result = requestDrawFromDeck(state, drawerId, ctx.phasePlayerId, {
        count: primitive.amount,
        sourceCardId: ctx.sourceCardId,
      });
      return { state: result.state, detail: "draw" };
    }
    case "deal_damage": {
      // 「相手にN点ダメージを与える」= opponent（効果の使用者の相手）、「自分はN点ダメージを受ける」= controller。
      const targetId = resolvePlayerRef(ctx, primitive.target);
      const next = applyDamageToPlayer(state, targetId, primitive.amount, {
        kind: "none",
        activePlayer: ctx.phasePlayerId,
      });
      return { state: next, detail: `damage:${primitive.amount}` };
    }
    case "move": {
      const instanceId = resolveTargetInstanceId(
        state,
        ctx.playerId,
        primitive.target,
        ctx.operationInstanceId,
        ctx.triggerSourceInstanceId,
      );
      const patch =
        primitive.to === "power"
          ? { faceDown: false as const }
          : primitive.to === "command"
            ? { commandHeld: true as const }
            : undefined;
      if (
        primitive.target.type === "self" &&
        ctx.operationCard &&
        instanceId === ctx.operationInstanceId
      ) {
        const owner = state.players[ctx.playerId];
        const card = { ...ctx.operationCard, ...patch };
        const nextOwner =
          primitive.to === "power"
            ? { ...owner, power: [...owner.power, card] }
            : primitive.to === "hand"
              ? { ...owner, hand: [...owner.hand, card] }
              : primitive.to === "discard"
                ? { ...owner, discard: [...owner.discard, card] }
                : { ...owner, [primitive.to as ZoneKey]: [...owner[primitive.to as ZoneKey], card] };
        return {
          state: { ...state, ...updatePlayer(state, ctx.playerId, nextOwner) },
          detail: primitive.to === "power" ? "place_in_power" : `move:${ctx.sourceCardId}`,
        };
      }
      if (!instanceId) return { state };
      const toZone = primitive.to as ZoneKey | "deck";
      // ルール: R-KW-CHASE-01, R-MOVE-01 — エリアのユニットをパワーゾーン・捨札へ送るのは「場を離れる」移動。
      // チェイス・ダイノガッツ等の離場反応の機会を与えるため、離場処理を通す。
      const deckTop = toZone === "deck" && primitive.position === "left";
      if (toZone === "power" || toZone === "discard" || deckTop) {
        const located = findCardInField(state, instanceId);
        if (located && (located.zone === "rush" || located.zone === "battle")) {
          const leave = tryLeaveField(state, {
            ownerPlayerId: located.playerId,
            instanceId,
            fromZone: located.zone,
            toZone: deckTop ? "deck_top" : (toZone as "power" | "discard"),
            leavingCardId: located.card.cardId,
            phasePlayerId: ctx.phasePlayerId,
          });
          return { state: leave.state, detail: primitive.to === "power" ? "place_in_power" : "move" };
        }
      }
      const next = moveCardToZone(state, instanceId, toZone, patch, primitive.position);
      if (!next) return { state };
      return { state: next, detail: primitive.to === "power" ? "place_in_power" : "move" };
    }
    case "modify_bp": {
      const instanceId = resolveTargetInstanceId(
        state,
        ctx.playerId,
        primitive.target,
        ctx.operationInstanceId,
        ctx.triggerSourceInstanceId,
      );
      if (!instanceId) return { state };
      const next = applyModifyBp(state, ctx.playerId, instanceId, primitive.amount);
      if (!next) return { state };
      const found = findOwnUnit(state.players[ctx.playerId], instanceId);
      const name = found ? cardName(state.definitions, found.card.cardId) : instanceId;
      return { state: next, detail: `bp+${primitive.amount}:${name}` };
    }
    case "modify_sp": {
      const instanceId = resolveTargetInstanceId(
        state,
        ctx.playerId,
        primitive.target,
        ctx.operationInstanceId,
        ctx.triggerSourceInstanceId,
      );
      if (!instanceId) return { state };
      const owner = state.players[ctx.playerId];
      const found = findOwnUnit(owner, instanceId);
      if (!found) return { state };
      const updated = { ...found.card, spModifier: (found.card.spModifier ?? 0) + primitive.amount };
      const zoneCards = [...owner[found.zone]];
      zoneCards[found.index] = updated;
      return {
        state: {
          ...state,
          ...updatePlayer(state, ctx.playerId, { ...owner, [found.zone]: zoneCards }),
        },
        detail: `sp+${primitive.amount}`,
      };
    }
    case "discard": {
      const instanceId = resolveTargetInstanceId(
        state,
        ctx.playerId,
        primitive.target,
        ctx.operationInstanceId,
        ctx.triggerSourceInstanceId,
      );
      if (!instanceId) return { state };
      // 「選んで撃破する」の場合は撃破（離場パイプライン）として捨札にする。単に捨札へ移すと
      // 「撃破されたとき」（RS-054 アバレッドの1点等）が発生しない。ルール: R-DESTROY-01
      // 例: RS-050 アバレンオー【爆竜電撃ドリルスピン】（atwiki/page-77）
      const located = findCardInField(state, instanceId);
      if (
        located &&
        (located.zone === "rush" || located.zone === "battle") &&
        /撃破(する|し)/.test(getDslEffectById(ctx.sourceCardId, ctx.effectId)?.text ?? "")
      ) {
        const leave = applyUnitLeave(state, instanceId, "discard", ctx.phasePlayerId);
        if (!("error" in leave)) return { state: leave.state, detail: "destroy" };
      }
      const next = moveCardToZone(state, instanceId, "discard");
      return next ? { state: next, detail: "discard" } : { state };
    }
    case "hold_command": {
      const instanceId = resolveTargetInstanceId(
        state,
        ctx.playerId,
        primitive.target,
        ctx.operationInstanceId,
        ctx.triggerSourceInstanceId,
      );
      if (!instanceId) return { state };
      // RK-116 マグナギガ【そびえる巨体】: 敵軍ユニットの効果では、そのコマンドをホールドしない（rules/rk/rk6Fields.ts）。
      const commandOwner = (["player1", "player2"] as const).find((pid) => state.players[pid].command.some((c) => c.instanceId === instanceId));
      if (commandOwner && commandOwner !== ctx.playerId && rk6CommandHoldBlocked(state, commandOwner, ctx.sourceCardId)) {
        return { state, detail: "rk116:blocked" };
      }
      const next = moveCardToZone(state, instanceId, "command", {
        commandHeld: true,
      });
      return next ? { state: next, detail: "hold_command" } : { state };
    }
    case "cancel_damage":
      return { state, detail: "cancel_damage" };
    case "grant_keyword": {
      const result = applyGrantKeyword(state, {
        playerId: ctx.playerId,
        phasePlayerId: ctx.phasePlayerId,
        sourceCardId: ctx.sourceCardId,
        effectId: ctx.effectId,
        triggerSourceInstanceId: ctx.triggerSourceInstanceId ?? ctx.operationInstanceId,
        sourceInstanceId: ctx.sourceInstanceId,
        operationInstanceId: ctx.operationInstanceId,
        extraInstanceIds: ctx.extraInstanceIds,
        leavingCardId: ctx.leavingCardId,
        optional: ctx.optional,
      }, primitive.keyword);
      return { state: result.state, detail: result.detail };
    }
    case "interpret_effect": {
      const runtimeCtx = {
        playerId: ctx.playerId,
        phasePlayerId: ctx.phasePlayerId,
        sourceCardId: ctx.sourceCardId,
        effectId: ctx.effectId,
        triggerSourceInstanceId: ctx.triggerSourceInstanceId ?? ctx.operationInstanceId,
        operationInstanceId: ctx.operationInstanceId,
        extraInstanceIds: ctx.extraInstanceIds,
        leavingCardId: ctx.leavingCardId,
      };
      const runtimeResult = applyRuntimeGrantKeyword(state, runtimeCtx, ctx.effectId);
      if (runtimeResult.detail && !runtimeResult.detail.startsWith("runtime:")) {
        return { state: runtimeResult.state, detail: runtimeResult.detail };
      }
      const outcome = tryInterpretEffectDefinition(state, ctx, interpretEffectPrimitives);
      if (!outcome) return { state };
      if (outcome.detail === "interpret_effect_unresolved") {
        return { state: runtimeResult.state, detail: runtimeResult.detail };
      }
      return { state: outcome.state, detail: outcome.detail };
    }
    case "enqueue_trigger": {
      const result = applyRuntimeGrantKeyword(state, {
        playerId: ctx.playerId,
        phasePlayerId: ctx.phasePlayerId,
        sourceCardId: ctx.sourceCardId,
        effectId: primitive.effectId,
        triggerSourceInstanceId: ctx.triggerSourceInstanceId ?? ctx.operationInstanceId,
        operationInstanceId: ctx.operationInstanceId,
        extraInstanceIds: ctx.extraInstanceIds,
        leavingCardId: ctx.leavingCardId,
      }, primitive.effectId);
      return { state: result.state, detail: result.detail ?? primitive.effectId };
    }
    case "choose": {
      const validSelector = augmentChooseValidSelector(primitive.valid, primitive.kind);
      let validInstanceIds = collectTargetInstanceIds(
        state,
        ctx.playerId,
        validSelector,
        ctx.operationInstanceId,
        ctx.sourceCardId,
      );
      let viewedInstanceIds: string[] | undefined;
      if (
        primitive.kind === "scry_keep_one" &&
        primitive.valid.type === "zone" &&
        primitive.valid.zone === "deck"
      ) {
        const player = state.players[ctx.playerId];
        const count = Math.min(primitive.count, player.deck.length);
        viewedInstanceIds = player.deck.slice(0, count).map((c) => c.instanceId);
        validInstanceIds = viewedInstanceIds;
      }
      if (validInstanceIds.length === 0 && primitive.kind !== "scry_keep_one") {
        const ownDeck = primitive.valid.type === "zone" && primitive.valid.zone === "deck" && (primitive.valid.owner ?? "self") === "self";
        return { state, deckLook: ownDeck && hasDeckLookText(state, ctx.sourceCardId) };
      }
      let unitDestination: "deck_top" | undefined;
      if (primitive.kind === "select_unit") {
        const moveToDeckTop = primitive.then.some(
          (step) => step.type === "move" && step.to === "deck" && step.position === "left",
        );
        if (moveToDeckTop) unitDestination = "deck_top";
      }
      const resume: DslChoiceResume = {
        remaining: primitive.then,
        context: {
          effectId: ctx.effectId,
          sourceCardId: ctx.sourceCardId,
          playerId: ctx.playerId,
          phasePlayerId: ctx.phasePlayerId,
          operationInstanceId: ctx.operationInstanceId,
          sourceInstanceId: ctx.sourceInstanceId,
          discardOperation: ctx.discardOperation,
        },
      };
      return {
        state: openEffectChoice(state, {
          playerId: ctx.playerId,
          effectId: ctx.effectId,
          sourceCardId: ctx.sourceCardId,
          sourceInstanceId: ctx.triggerSourceInstanceId ?? ctx.operationInstanceId,
          kind: primitive.kind,
          phasePlayerId: ctx.phasePlayerId,
          validInstanceIds,
          viewedInstanceIds,
          selectCount: primitive.count,
          unitDestination,
          optional: ctx.optional,
          dslResume: resume,
        }),
        pending: true,
      };
    }
    default:
      return { state };
  }
}

export function interpretEffectPrimitives(
  state: GameState,
  ctx: DslCardContext,
  primitives: EffectPrimitive[],
): DslOperationOutcome {
  let current = state;
  let detail: string | undefined;
  let deckLook = false;
  for (const primitive of primitives) {
    const result = applyPrimitive(current, ctx, primitive);
    current = result.state;
    if (result.detail) detail = result.detail;
    if (result.deckLook) deckLook = true;
    if (result.pending || current.pendingEffectChoice) {
      return { state: current, detail, discardOperation: false, deckLook };
    }
  }
  return {
    state: { ...current, activePlayer: ctx.phasePlayerId },
    detail: detail ?? ctx.effectId,
    discardOperation: ctx.discardOperation,
    deckLook,
  };
}

export function tryResolveDslOperation(args: {
  state: GameState;
  playerId: PlayerId;
  operationCard: CardInstance;
  targetInstanceId?: string;
  extraInstanceId?: string;
}): DslOperationOutcome | null {
  const effect = getDslOperationEffect(args.operationCard.cardId, "rush");
  if (!effect || !isDslInterpretableEffect(effect)) return null;

  const extraInstanceIds = [
    ...(args.targetInstanceId ? [args.targetInstanceId] : []),
    ...(args.extraInstanceId ? [args.extraInstanceId] : []),
  ];

  const ctx: DslCardContext = {
    effectId: effect.id,
    sourceCardId: args.operationCard.cardId,
    playerId: args.playerId,
    phasePlayerId: args.playerId,
    operationInstanceId: args.operationCard.instanceId,
    operationCard: args.operationCard,
    triggerSourceInstanceId: args.targetInstanceId,
    extraInstanceIds: extraInstanceIds.length > 0 ? extraInstanceIds : undefined,
    discardOperation: true,
  };

  if (!evaluateDslCondition(args.state, args.playerId, effect.condition, ctx.operationInstanceId, effect.effects, ctx.sourceCardId)) {
    return {
      state: args.state,
      detail: "no_valid_target",
      discardOperation: true,
    };
  }

  const moveToPowerOnly =
    effect.effects.length === 1 &&
    effect.effects[0]?.type === "move" &&
    effect.effects[0].to === "power";
  if (moveToPowerOnly) {
    ctx.discardOperation = false;
  }

  const first = effect.effects[0];
  if (
    args.targetInstanceId &&
    first?.type === "choose" &&
    collectTargetInstanceIds(
      args.state,
      args.playerId,
      first.valid,
      ctx.operationInstanceId,
      ctx.sourceCardId,
    ).includes(args.targetInstanceId)
  ) {
    return interpretEffectPrimitives(args.state, ctx, first.then);
  }

  return interpretEffectPrimitives(args.state, ctx, effect.effects);
}

export function tryResolveDslLeaveCounter(args: {
  state: GameState;
  playerId: PlayerId;
  counterInstanceId: string;
  leavingCardId: string;
  sourceCardId: string;
  /** 離場が起きているフェイズのプレイヤー（効果の選択を閉じたあとに手番を戻す先）。 */
  phasePlayerId?: PlayerId;
}): { state: GameState; detail: string; prevented: boolean } | null {
  const effect = getDslOperationEffect(args.sourceCardId, "counter");
  if (!effect || !isDslInterpretableEffect(effect)) return null;

  const player = args.state.players[args.playerId];
  const found = findInZone(player, "hand", args.counterInstanceId);
  if (!found) return null;

  const [, hand] = removeAt(player.hand, found.index);
  let current: GameState = {
    ...args.state,
    ...updatePlayer(args.state, args.playerId, {
      ...player,
      hand,
      discard: [...player.discard, found.card],
    }),
  };

  const ctx: DslCardContext = {
    effectId: effect.id,
    sourceCardId: args.sourceCardId,
    playerId: args.playerId,
    phasePlayerId: args.phasePlayerId ?? args.playerId,
    operationInstanceId: args.counterInstanceId,
    leavingCardId: args.leavingCardId,
    discardOperation: true,
  };

  const outcome = interpretEffectPrimitives(current, ctx, effect.effects);
  const prevented = effect.effects.some((p) => p.type === "cancel_damage");
  return {
    state: outcome.state,
    detail: outcome.detail ?? effect.id,
    prevented,
  };
}

export function continueDslAfterChoice(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
): { state: GameState; log?: string; error?: string } {
  const resume = pending.dslResume;
  if (!resume) return { state, error: "no_dsl_resume" };
  if (pending.playerId !== playerId) return { state, error: "wrong_player" };
  if (!pending.validInstanceIds.includes(instanceId)) return { state, error: "invalid_target" };

  if (pending.effectId === "aura_power" && !isValidOwnSmallUnitTarget(state, playerId, instanceId)) {
    return { state, error: "invalid_target" };
  }

  const ctx: DslCardContext = {
    ...resume.context,
    // 相手のターンに出たユニットの選択では、開いたあとにターンプレイヤーへそろえてある（core/helpers.ts keepTurnPlayer。RS-050 等）。
    phasePlayerId: pending.phasePlayerId,
    triggerSourceInstanceId: instanceId,
  };

  const withoutPending: GameState = {
    ...state,
    pendingEffectChoice: undefined,
  };

  const outcome = interpretEffectPrimitives(withoutPending, ctx, resume.remaining);
  let nextState = outcome.state;

  if (
    resume.operationCard &&
    outcome.discardOperation !== false &&
    !nextState.pendingEffectChoice &&
    !isInstancePlacedAnywhere(nextState, resume.operationCard.instanceId)
  ) {
    const player = nextState.players[playerId];
    nextState = {
      ...nextState,
      ...updatePlayer(nextState, playerId, {
        ...player,
        discard: [...player.discard, resume.operationCard],
      }),
    };
  }

  const detail = outcome.detail ?? pending.effectId;
  return {
    state: nextState,
    log: buildLogEntry(playerId, "resolve_effect_choice", pending.sourceCardId, nextState.definitions, `${pending.effectId}:${detail}`),
  };
}

export function attachOperationCardToDslResume(
  state: GameState,
  operationCard: CardInstance,
): GameState {
  const pending = state.pendingEffectChoice;
  if (!pending?.dslResume) return state;
  return {
    ...state,
    pendingEffectChoice: {
      ...pending,
      dslResume: { ...pending.dslResume, operationCard },
    },
  };
}

export { dslOperationOpensChoose, getDslOperationEffect, isDslInterpretableEffect, shouldUseDslOperation };

import { wireEffectDelegateResolver } from "./effectDelegateRuntime";

wireEffectDelegateResolver(interpretEffectPrimitives);
