import { rushedUnitView } from "./rushedUnitView";
import { unitFeatures } from "./addedFeatures";
import { fieldNamedTextLive } from "./namedTextLive";
import { isSmallUnitOnField } from "./unitNow";
import { rk15RequiredDefender } from "./rk/rk15UnitEffects";
import type { GameState, PendingBattleEntry, PlayerId } from "../types/game";
import { openZubazubanKick } from "./legend1/set6NamedEffectsB";
import {
  fieldCategories,
  cardCategories,
  cardName,
  effectiveBp,
  getDefinition,
  unitOnlySize,
  unitSizeOf,
} from "../core/catalog";
import { listZordFusionPartnerIds, resolveRushAdditionalCondition } from "@rangers-strike/cards";
import { findInZone, opponent, removeAt, updatePlayer } from "../core/helpers";
import { getCardDslDocument } from "../dsl/effectLookup";
import { tryResolveDslTriggeredEffects } from "../dsl/triggerResolver";
import { registerXg7GameStartResume } from "./xg7/xg7GameStartResume";
import {
  canAttackDefender,
} from "./legend3/restrictions";
import { canAttackRushWithYellowThunder } from "./namedUnitEffects";
import {
  startBenGHandChoice,
  startBoukenSilverEnterChoice,
  startHikarimaruWingChoice,
  startRedLadderDiscardChoice,
  startSuperGekiFantasticChoice,
  startFuasutokurasunaChoice,
  startZorobAntGeneChoice,
} from "./pendingChoices";
import { cardHasWing } from "./wingNow";

export function collectOwnWingCommands(state: GameState, playerId: PlayerId): string[] {
  const player = state.players[playerId];
  return player.command
    .filter((c) => {
      const def = getDefinition(state.definitions, c.cardId);
      return def?.type === "unit" && cardHasWing(state, c.cardId);
    })
    .map((c) => c.instanceId);
}

export function collectEnemyBattleAtMostBp(
  state: GameState,
  enemyId: PlayerId,
  maxBp: number,
): string[] {
  const enemy = state.players[enemyId];
  const ids: string[] = [];
  for (const card of enemy.battle) {
    if (effectiveBp(state, enemyId, card) <= maxBp) ids.push(card.instanceId);
  }
  return ids;
}

export function collectDiscardSmallUnits(state: GameState, playerId: PlayerId): string[] {
  return state.players[playerId].discard
    .filter((c) => isSmallUnitOnField(state, c))
    .map((c) => c.instanceId);
}

export function collectHandMediumWithAdditional(state: GameState, playerId: PlayerId): string[] {
  const player = state.players[playerId];
  return player.hand
    .filter((c) => {
      const def = getDefinition(state.definitions, c.cardId);
      if (def?.type !== "unit" || unitSizeOf(state.definitions, c) !== "M") return false;
      const doc = getCardDslDocument(c.cardId);
      return !!doc?.rushAdditionalCondition;
    })
    .map((c) => c.instanceId);
}

export function collectRushWbMWithOnRush(state: GameState, playerId: PlayerId): string[] {
  const player = state.players[playerId];
  return player.rush
    .filter((c) => {
      const def = getDefinition(state.definitions, c.cardId);
      if (def?.type !== "unit" || unitSizeOf(state.definitions, c) !== "M") return false;
      if (!fieldCategories(state, playerId, c).includes("WB")) return false;
      const doc = getCardDslDocument(c.cardId);
      return doc?.effects?.some((e) => e.trigger?.type === "on_rush") ?? false;
    })
    .map((c) => c.instanceId);
}

export function playerHasRs420OnRush(state: GameState, playerId: PlayerId): boolean {
  return state.players[playerId].rush.some((c) => c.cardId === "RS-420");
}

export function playerHasRs374OnRush(state: GameState, playerId: PlayerId): boolean {
  return state.players[playerId].rush.some((c) => c.cardId === "RS-374");
}

export function playerHasRs304OnBattle(
  state: Pick<GameState, "players">,
  playerId: PlayerId,
): boolean {
  return state.players[playerId].battle.some((c) => c.cardId === "RS-304" && fieldNamedTextLive(state, c));
}

function cardHasDslKeyword(cardId: string, keyword: string): boolean {
  const doc = getCardDslDocument(cardId);
  return (
    doc?.effects?.some((e) =>
      e.effects.some((p) => p.type === "grant_keyword" && p.keyword === keyword),
    ) ?? false
  );
}

export function countOwnFieldSmallUnits(state: GameState, playerId: PlayerId): number {
  const player = state.players[playerId];
  return [...player.rush, ...player.battle].filter((c) =>
    isSmallUnitOnField(state, c),
  ).length;
}

export function applyHikarimaruOperation(
  state: GameState,
  playerId: PlayerId,
  operationInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  const withChoice = startHikarimaruWingChoice(state, {
    playerId,
    effectId: "kami_ken_hikarimaru",
    sourceCardId: "RS-606",
    sourceInstanceId: operationInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}

export function applyRedLadderOnRush(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  const withChoice = startRedLadderDiscardChoice(state, {
    playerId,
    effectId: "fx_unknown_e69591",
    sourceCardId: "RS-383",
    sourceInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}

export function applyBoukenSilverEnterBattle(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  if (state.activePlayer !== playerId) return state;
  const withChoice = startBoukenSilverEnterChoice(state, {
    playerId,
    effectId: "sagasupia",
    sourceCardId: "RS-585",
    sourceInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}

export function applyBenGEnterBattle(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  if (state.activePlayer !== playerId) return state;
  const withChoice = startBenGHandChoice(state, {
    playerId,
    effectId: "fx_unknown_2",
    sourceCardId: "RS-322",
    sourceInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}

export function applySuperGekiFantasticOnRush(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  const withChoice = startSuperGekiFantasticChoice(state, {
    playerId,
    effectId: "fuantasuteikutekuniku",
    sourceCardId: "RS-428",
    sourceInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}

export function applyZorobAntGeneOnRush(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  if (countOwnFieldSmallUnits(state, playerId) > 5) return state;
  const withChoice = startZorobAntGeneChoice(state, {
    playerId,
    effectId: "arino",
    sourceCardId: "RS-367",
    sourceInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}

export function releaseWingCommand(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): { state: GameState; releasedBp: number } | null {
  const player = state.players[playerId];
  const found = findInZone(player, "command", instanceId);
  if (!found) return null;
  const command = [...player.command];
  command[found.index] = {
    ...found.card,
    commandHeld: false,
    mothershipHold: false,
  };
  const releasedBp = effectiveBp(state, playerId, found.card);
  return {
    state: {
      ...state,
      ...updatePlayer(state, playerId, { ...player, command }),
    },
    releasedBp,
  };
}

function unitHasSp(def: ReturnType<typeof getDefinition>): boolean {
  if (!def || def.type !== "unit") return false;
  return def.sp != null;
}

export function scryTop3ForSagasSpear(
  state: GameState,
  deckOwnerId: PlayerId,
): { hasSpUnit: boolean; top3: string[] } {
  const player = state.players[deckOwnerId];
  const top3 = player.deck.slice(0, 3);
  const hasSpUnit = top3.some((c) => unitHasSp(getDefinition(state.definitions, c.cardId)));
  return { hasSpUnit, top3: top3.map((c) => c.instanceId) };
}

export function applySagasSpearScryReturn(
  state: GameState,
  deckOwnerId: PlayerId,
  viewedIds: string[],
  orderedIds: string[],
): GameState {
  const player = state.players[deckOwnerId];
  const viewed = viewedIds
    .map((id) => player.deck.find((c) => c.instanceId === id))
    .filter((c): c is NonNullable<typeof c> => !!c);
  const rest = player.deck.filter((c) => !viewedIds.includes(c.instanceId));
  const ordered = orderedIds
    .map((id) => viewed.find((c) => c.instanceId === id))
    .filter((c): c is NonNullable<typeof c> => !!c);
  const tail = viewed.filter((c) => !orderedIds.includes(c.instanceId));
  return {
    ...state,
    ...updatePlayer(state, deckOwnerId, {
      ...player,
      deck: [...ordered, ...tail, ...rest],
    }),
  };
}

export function applyZorobTopDeckReveal(
  state: GameState,
  playerId: PlayerId,
  topInstanceId: string,
): GameState {
  const player = state.players[playerId];
  const top = player.deck[0];
  if (!top || top.instanceId !== topInstanceId) return state;
  const [, deck] = removeAt(player.deck, 0);
  const name = cardName(state.definitions, top.cardId);
  if (name === "ゾロー兵") {
    return {
      ...state,
      ...updatePlayer(state, playerId, {
        ...player,
        deck,
        rush: [...player.rush, top],
      }),
    };
  }
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      deck,
      discard: [...player.discard, top],
    }),
  };
}

export function tryZubazubanOnAllyRush(
  state: GameState,
  rusherPlayerId: PlayerId,
  rushedInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  if (!playerHasRs420OnRush(state, rusherPlayerId)) return state;
  const rusher = state.players[rusherPlayerId];
  // ラッシュしたユニットが先に場を離れていても発動する（rules/rushedUnitView.ts）。
  const found = rushedUnitView(state, rusherPlayerId, rushedInstanceId);
  if (!found) return state;
  const def = getDefinition(state.definitions, found.card.cardId);
  if (unitOnlySize(state.definitions, found.card) !== "L" || !unitFeatures(found.view, rusherPlayerId, found.card).includes("メカ")) return state;
  // 「その追加条件を満たすために捨札にした合体ユニット」— 追加条件が「自軍合体ユニットを捨札にする」のユニットだけ
  // （faq-card-6 RS-420 Q1: トラベリオンエクスプレスを捨札にしたトラベリオンでは発動しない）。
  if (resolveRushAdditionalCondition(found.card.cardId, def)?.conditionId !== "discard_fusion_unit") return state;
  // 「捨札にした合体ユニット1体につき」1体ずつ選んで撃破する（rules/legend1/set6NamedEffectsB.ts）。
  // 自軍ラッシュエリアにズバーンが2体いれば、それぞれ発動する（docs/rules/06-effects-timing.md R-TIME-05。2026-12-11 までは1回分だった）。
  const copies = rusher.rush.filter((c) => c.cardId === "RS-420").length;
  const count = Math.max(1, listZordFusionPartnerIds(found.card.cardId).length) * copies;
  return openZubazubanKick(state, rusherPlayerId, rushedInstanceId, phasePlayerId, count);
}

/**
 * RS-374 魔女バンドーラ【ドーラ魔法】: 相手がコマンドをホールドして「魔法」「恐竜」のユニットをラッシュしたとき、
 * そのホールドしたコマンドを捨札にする。
 * ルール: R-KW-CALL-01 — コールでホールドしたユニットも「ホールドしたコマンド」として捨札になる（page-1293 Q2）。
 * 捨札にするのはこのラッシュのためにホールドしたものだけ。
 */
export function applyBandoraHeldCommandDiscard(
  state: GameState,
  rusherPlayerId: PlayerId,
  cardId: string,
  rushedInstanceId?: string,
): GameState {
  const rushed = rushedInstanceId ? findInZone(state.players[rusherPlayerId], "rush", rushedInstanceId) ?? findInZone(state.players[rusherPlayerId], "battle", rushedInstanceId) : undefined;
  const features = rushed ? unitFeatures(state, rusherPlayerId, rushed.card) : getDefinition(state.definitions, cardId)?.features ?? [];
  if (!features.includes("魔法") && !features.includes("恐竜")) return state;
  const ownerId = opponent(rusherPlayerId);
  if (!playerHasRs374OnRush(state, ownerId)) return state;
  const player = state.players[rusherPlayerId];
  const payment =
    rushedInstanceId && player.lastRushPayment?.rushedInstanceId === rushedInstanceId
      ? player.lastRushPayment
      : undefined;
  if (!payment || payment.holdInstanceIds.length === 0) return state;
  const heldIds = new Set(payment.holdInstanceIds);
  const discarded: typeof player.command = [];
  const take = (cards: typeof player.command) =>
    cards.filter((c) => {
      if (!heldIds.has(c.instanceId)) return true;
      discarded.push({ instanceId: c.instanceId, cardId: c.cardId });
      return false;
    });
  const command = take(player.command);
  const rush = take(player.rush);
  const battle = take(player.battle);
  if (discarded.length === 0) return state;
  return {
    ...state,
    ...updatePlayer(state, rusherPlayerId, {
      ...player,
      command,
      rush,
      battle,
      discard: [...player.discard, ...discarded],
      lastRushPayment: undefined,
    }),
  };
}

export function cityGuardRushPowerSurcharge(
  state: Pick<GameState, "players" | "definitions">,
  rusherPlayerId: PlayerId,
  cardId: string,
): number {
  const def = getDefinition(state.definitions, cardId);
  if (!def || def.type !== "unit" || def.size !== "S") return 0;
  if (!cardCategories(def).includes("DA")) return 0;
  const ownerId = opponent(rusherPlayerId);
  // 1体につき1増える（atwiki/page-35 カード評価「居れば居るほど相手はラッシュしづらくなる」。2026-12-11 までは何体いても1だった）。
  return state.players[ownerId].battle.filter((c) => c.cardId === "RS-304" && fieldNamedTextLive(state, c)).length;
}

export function triggerCopiedOnRushFromRush(
  state: GameState,
  playerId: PlayerId,
  copiedInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  const player = state.players[playerId];
  const found = findInZone(player, "rush", copiedInstanceId);
  if (!found) return state;
  const result = tryResolveDslTriggeredEffects({
    state,
    cardId: found.card.cardId,
    instanceId: copiedInstanceId,
    playerId,
    phasePlayerId,
    triggerType: "on_rush",
    logAction: "named_effect",
  });
  return result.state;
}

/** RS-428 で発動した「ラッシュしたとき」に相手が XG7-059【ゲームスタート……】を使わなかったときの続きの名前。 */
export const FANTASTIC_FIRE = "rs428_fantastic";
registerXg7GameStartResume(FANTASTIC_FIRE, triggerCopiedOnRushFromRush);

export function findShinobiBallOnBattle(state: GameState, playerId: PlayerId): string | null {
  const player = state.players[playerId];
  const card = player.battle.find(
    (c) =>
      c.cardId === "RS-451" ||
      cardHasDslKeyword(c.cardId, "while_in_battle_enemy_s_must_attack_self"),
  );
  return card?.instanceId ?? null;
}

/** RS-451: 敵ターン中、敵Sのバトル進入後は可能ならシノビドグラーへアタック。 */
export function applyShinobiBallRequiredDefender(
  state: GameState,
  enteringPlayerId: PlayerId,
  entry: PendingBattleEntry,
): PendingBattleEntry {
  if (state.activePlayer !== enteringPlayerId) return entry;
  const shinobiOwnerId = opponent(enteringPlayerId);
  const shinobiId = findShinobiBallOnBattle(state, shinobiOwnerId);
  if (!shinobiId) {
    // RK-311 キンタロス（2nd）【俺の強さにお前が泣いた】（次の相手ターン。rules/rk/rk15UnitEffects.ts）。
    return rk15RequiredDefender(state, enteringPlayerId, entry, (defenderId) =>
      canAttackDefender(state, enteringPlayerId, entry.instanceId, shinobiOwnerId, defenderId, canAttackRushWithYellowThunder),
    );
  }
  const unit = state.players[enteringPlayerId].battle.find(
    (c) => c.instanceId === entry.instanceId,
  );
  if (!unit) return entry;
  const def = getDefinition(state.definitions, unit.cardId);
  if (unitOnlySize(state.definitions, unit) !== "S") return entry;
  if (
    !canAttackDefender(
      state,
      enteringPlayerId,
      entry.instanceId,
      shinobiOwnerId,
      shinobiId,
      canAttackRushWithYellowThunder,
    )
  ) {
    return entry;
  }
  return { ...entry, requiredDefenderInstanceId: shinobiId };
}

/** RS-629 メガスリング: 敵ラッシュSのBP-1500（0以下は撃破）。 */
export function applyMegasuringuEnemyRushSBpDebuff(
  state: GameState,
  actorPlayerId: PlayerId,
): GameState {
  const enemyId = opponent(actorPlayerId);
  const enemy = state.players[enemyId];
  const kept: typeof enemy.rush = [];
  const destroyed: typeof enemy.rush = [];
  let changed = false;

  for (const unit of enemy.rush) {
    if (!isSmallUnitOnField(state, unit)) {
      kept.push(unit);
      continue;
    }
    changed = true;
    const debuffed = { ...unit, bpModifier: (unit.bpModifier ?? 0) - 1500 };
    if (effectiveBp(state, enemyId, debuffed) <= 0) {
      destroyed.push(unit);
    } else {
      kept.push(debuffed);
    }
  }

  if (!changed) return state;

  return {
    ...state,
    ...updatePlayer(state, enemyId, {
      ...enemy,
      rush: kept,
      discard: [...enemy.discard, ...destroyed],
    }),
  };
}

/** RS-667 ファーストクラスな教官: 山札サーチ→ラッシュ。 */
export function applyFuasutokurasunaOnRush(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
  effectId: string,
  sourceCardId: string,
): GameState {
  const withChoice = startFuasutokurasunaChoice(state, {
    playerId,
    effectId,
    sourceCardId,
    sourceInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}
