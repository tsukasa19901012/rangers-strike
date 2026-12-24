import type { BounceSourceZone, CardDefinition } from "@rangers-strike/cards";
import { BOUNCE_SOURCE_ZONES } from "@rangers-strike/cards";
import type { CardInstance, GameState, PendingLeave, PlayerId } from "../types/game";
import { getDefinition } from "../core/catalog";
import { findInZone, removeAt, turnPlayerOf, updatePlayer } from "../core/helpers";
import { interceptLeave } from "./operationCounters";
import { emitUnitLeftZoneAndResolve } from "../events/emitUnitLeftZone";
import { applyXg2AfterUnitLeft } from "./xg2/xg2Core";
import { isStackedUnderUnitOperation } from "./rk/rk1Features";
import { DRAGON_ARMOR_CARD_ID } from "./xg4/xg4Fields";

export type BounceRequest = {
  /** 手札に戻す持ち主。 */
  playerId: PlayerId;
  instanceId: string;
  fromZone: BounceSourceZone;
  /** パワーゾーン: オモテ向きのみ（バルカッター等）。 */
  faceUpPowerOnly?: boolean;
};

export type BounceOutcome = {
  state: GameState;
  bounced: CardInstance | null;
  /** 「ユニットでなくなるとき」その場に留まる効果の選択を開いた（解決で留まるか手札に戻る）。bounced は null。 */
  deferred?: boolean;
};

/**
 * 戻した、または留まるか・チェイスするかを聞いてから戻すことになった。bounced だけを見て state を捨てると、戻す処理ごと消える
 * （2026-12-24: RS-371 マスキーリボン等。RK-028 バトルホッパーでは選んだ手が通らず止まった）。
 */
export const isBounced = (out: BounceOutcome): boolean => out.bounced !== null || out.deferred === true;

/**
 * 場（ラッシュ・バトルエリア）から手札に戻すユニットの下に重ねたカード: 手札には持ち込まず捨札にする（ユニットでなくなるので重ねたカードは残らない。
 * 山札に戻すときと同じ。rules/operationCounters.ts finalizeLeavePending）。2026-12-11: 手札に戻したユニットの下に XP-027 ダイノミッションや
 * RK-277 のウラ向きのカードが残ったままになり、どこにも見えなくなっていた。
 * 重ねたユニットがユニットでなくなったときの行き先をカードが決めているもの（J パワー等は捨札、XG4-006 ドラゴンアーマーは手札）は、
 * これまでどおり後処理（rules/rk/rk1NamedEffects.ts・rules/xg4/xg4aEffects.ts）に任せる。
 */
function splitStackedOnHandReturn(card: CardInstance): { card: CardInstance; toDiscard: CardInstance[] } {
  const stacked = card.stackedCards ?? [];
  if (stacked.length === 0) return { card, toDiscard: [] };
  const keep = stacked.filter((c) => isStackedUnderUnitOperation(c.cardId) || c.cardId === DRAGON_ARMOR_CARD_ID);
  const toDiscard = stacked
    .filter((c) => !keep.includes(c))
    .map((c) => ({ instanceId: c.instanceId, cardId: c.cardId, ...(c.faceDown ? { faceDown: true } : {}) }));
  if (keep.length > 0) return { card: { ...card, stackedCards: keep }, toDiscard };
  const { stackedCards: _s, ...without } = card;
  return { card: without as CardInstance, toDiscard };
}

function sanitizeBouncedCard(
  card: CardInstance,
  fromZone: BounceSourceZone,
): CardInstance {
  const next: CardInstance = { ...card };
  if (fromZone === "command") {
    next.commandHeld = false;
    next.mothershipHold = false;
  }
  if (fromZone === "rush" || fromZone === "battle") {
    delete next.registerHeld;
    delete next.battleActed;
    delete next.mountedOnInstanceId;
    delete next.ridePausedOnInstanceId;
    delete next.activatedNcEffects;
    delete next.jointComboGrants;
    delete next.jointComboGrantsKept;
    delete next.spUntilLeave;
  }
  if (fromZone === "power") {
    next.faceDown = false;
  }
  return next;
}

export function findBounceableCard(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  allowedZones: BounceSourceZone[] = BOUNCE_SOURCE_ZONES,
): { zone: BounceSourceZone; card: CardInstance } | null {
  const player = state.players[playerId];
  for (const zone of allowedZones) {
    const found = findInZone(player, zone, instanceId);
    if (found) return { zone, card: found.card };
  }
  return null;
}

export function canBounceToHand(
  state: GameState,
  request: BounceRequest,
): boolean {
  const player = state.players[request.playerId];
  const found = findInZone(player, request.fromZone, request.instanceId);
  if (!found) return false;
  if (
    request.fromZone === "power" &&
    request.faceUpPowerOnly &&
    found.card.faceDown
  ) {
    return false;
  }
  return true;
}

/** 1枚を持ち主の手札へバウンス（撃破トリガーなし）。 */
export function bounceToHand(
  state: GameState,
  request: BounceRequest,
): BounceOutcome {
  if (!canBounceToHand(state, request)) {
    return { state, bounced: null };
  }

  const player = state.players[request.playerId];
  const found = findInZone(player, request.fromZone, request.instanceId)!;
  const fromField = request.fromZone === "rush" || request.fromZone === "battle";
  if (fromField && getDefinition(state.definitions, found.card.cardId)?.type === "unit") {
    // 手札に戻すのもユニットでなくなる移動: 「ユニットでなくなるとき」その場に留まる効果（RK-250 サバイブ等）や「場を離れるとき」の
    // カウンター（RS-016 ダイノ伝記・RS-027 ダイノガッツ）・チェイス・XG3-060 天鬼・XG3-101 イナズマン等が割り込むなら、離場の処理
    // （rules/operationCounters.ts tryLeaveField、toZone: hand）を通す。今の選択の解決が終わってから続ける（rules/fieldLeaveQueue.ts）。
    const intent: PendingLeave = {
      ownerPlayerId: request.playerId,
      instanceId: request.instanceId,
      fromZone: request.fromZone as "rush" | "battle",
      toZone: "hand",
      leavingCardId: found.card.cardId,
      phasePlayerId: turnPlayerOf(state),
      notDestruction: true,
      skipRegister: true,
    };
    if (interceptLeave({ ...state, pendingEffectChoice: undefined }, intent)) {
      return { state: { ...state, queuedFieldLeaves: [...(state.queuedFieldLeaves ?? []), { ...intent, waitForIdle: true }] }, bounced: null, deferred: true };
    }
  }
  const [, rest] = removeAt(player[request.fromZone], found.index);
  const split = fromField ? splitStackedOnHandReturn(found.card) : { card: found.card, toDiscard: [] };
  const card = sanitizeBouncedCard(split.card, request.fromZone);
  const moved: GameState = {
    ...state,
    ...updatePlayer(state, request.playerId, {
      ...player,
      [request.fromZone]: rest,
      hand: [...player.hand, card],
      ...(split.toDiscard.length > 0 ? { discard: [...player.discard, ...split.toDiscard] } : {}),
    }),
  };
  if (!fromField || getDefinition(state.definitions, found.card.cardId)?.type !== "unit") return { state: moved, bounced: card };
  // 手札に戻すのもユニットでなくなる移動: 「ユニットでなくなるとき」の効果（RS-580 の捨札を山札に戻す・XG2-029 の下のカードを手札に
  // 加える等）を通す（2026-12-16: 手札に戻したときだけ発動しなかった。撃破ではない）。
  const phasePlayerId = turnPlayerOf(state);
  const left = emitUnitLeftZoneAndResolve(moved, {
    ownerPlayerId: request.playerId,
    instanceId: request.instanceId,
    cardId: found.card.cardId,
    fromZone: request.fromZone as "rush" | "battle",
    toZone: "hand",
    phasePlayerId,
    destroyed: false,
  });
  const after = applyXg2AfterUnitLeft(left.state, { ownerPlayerId: request.playerId, card: found.card, phasePlayerId });
  return { state: { ...after, log: [...after.log, ...left.logs] }, bounced: card };
}

/** ゾーン内の条件一致カードをすべて手札へバウンス。 */
export function bounceAllFromZone(
  state: GameState,
  playerId: PlayerId,
  fromZone: BounceSourceZone,
  predicate: (
    card: CardInstance,
    definition: CardDefinition | undefined,
  ) => boolean,
  options?: { faceUpPowerOnly?: boolean },
): BounceOutcome {
  const player = state.players[playerId];
  const toBounce = player[fromZone].filter((card) => {
    if (
      fromZone === "power" &&
      options?.faceUpPowerOnly &&
      card.faceDown
    ) {
      return false;
    }
    return predicate(card, getDefinition(state.definitions, card.cardId));
  });

  if (toBounce.length === 0) {
    return { state, bounced: null };
  }

  if (fromZone === "rush" || fromZone === "battle") {
    // 場からは1枚ずつ戻す。ユニットには「ユニットでなくなるとき」の効果（留まる・RS-580 等）を通す（bounceToHand。2026-12-16）。
    let next = state;
    let first: CardInstance | null = null;
    for (const c of toBounce) {
      const out = bounceToHand(next, { playerId, fromZone, instanceId: c.instanceId });
      next = out.state;
      first ??= out.bounced;
    }
    return { state: next, bounced: first ?? (next !== state ? toBounce[0]! : null) };
  }

  const bounceIds = new Set(toBounce.map((c) => c.instanceId));
  const remaining = player[fromZone].filter((c) => !bounceIds.has(c.instanceId));
  const splits = toBounce.map((c) => ({ card: c, toDiscard: [] as CardInstance[] }));
  const bouncedCards = splits.map((x) => sanitizeBouncedCard(x.card, fromZone));
  const stackedToDiscard = splits.flatMap((x) => x.toDiscard);

  return {
    state: {
      ...state,
      ...updatePlayer(state, playerId, {
        ...player,
        [fromZone]: remaining,
        hand: [...player.hand, ...bouncedCards],
        ...(stackedToDiscard.length > 0 ? { discard: [...player.discard, ...stackedToDiscard] } : {}),
      }),
    },
    bounced: bouncedCards[0] ?? null,
  };
}

/** 所有者・ゾーンを自動検出して手札へバウンス。 */
export function bounceToHandAuto(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  allowedZones?: BounceSourceZone[],
): BounceOutcome {
  const located = findBounceableCard(state, playerId, instanceId, allowedZones);
  if (!located) return { state, bounced: null };
  return bounceToHand(state, {
    playerId,
    instanceId,
    fromZone: located.zone,
  });
}
