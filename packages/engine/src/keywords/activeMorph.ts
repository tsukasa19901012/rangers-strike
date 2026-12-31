import { canEnterBattleInPlaceOf, payEntryInPlaceOf } from "../rules/battleEntryInPlace";
import { unitFeatures } from "../rules/addedFeatures";
import { breakerBlocksSameNameRush } from "./battleKeywords";
import { retargetBattleEntry } from "../rules/battleEntryRetarget";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { getDefinition } from "../core/catalog";
import { findInZone, removeAt, updatePlayer } from "../core/helpers";
import { buildMorphSwapLog } from "../log/morphSwapLog";
import { openEffectChoice } from "../rules/pendingChoices";
import { resolveRidingComboOnRideOff } from "../rules/ridingComboEffects";
import {
  listMorphReplacementCandidates,
  type MorphReplacementCandidate,
} from "./morph";

type FieldZone = "rush" | "battle";

function findFieldUnit(
  player: PlayerState,
  instanceId: string,
): { zone: FieldZone; index: number; card: CardInstance } | null {
  for (const zone of ["rush", "battle"] as const) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index >= 0) return { zone, index, card: player[zone][index]! };
  }
  return null;
}

function findReplacement(
  player: PlayerState,
  instanceId: string,
): { zone: MorphReplacementCandidate["zone"]; index: number; card: CardInstance } | null {
  for (const zone of ["hand", "rush", "power", "command"] as const) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index >= 0) return { zone, index, card: player[zone][index]! };
  }
  return null;
}

function stripFieldState(card: CardInstance): CardInstance {
  const next: CardInstance = {
    instanceId: card.instanceId,
    cardId: card.cardId,
  };
  if (card.faceDown) next.faceDown = true;
  return next;
}

function inheritFieldState(from: CardInstance, to: CardInstance): CardInstance {
  return {
    ...to,
    commandHeld: from.commandHeld,
    mothershipHold: from.mothershipHold,
    registerHeld: from.registerHeld,
    mountedOnInstanceId: from.mountedOnInstanceId,
    ...(from.ridePausedOnInstanceId ? { ridePausedOnInstanceId: from.ridePausedOnInstanceId } : {}),
    bpModifier: from.bpModifier,
    spModifier: from.spModifier,
    spOverride: from.spOverride,
    battleActed: from.battleActed,
  };
}

function isFaceUpUnit(
  definitions: Record<string, CardDefinition>,
  card: CardInstance,
): boolean {
  if (card.faceDown) return false;
  return getDefinition(definitions, card.cardId)?.type === "unit";
}

function cardHasNamedEffect(
  definitions: Record<string, CardDefinition>,
  cardId: string,
  effectName: string,
): boolean {
  const def = getDefinition(definitions, cardId);
  return def?.text?.includes(`【${effectName}】`) ?? false;
}

/** 能動モーフ（カメンライド等）: 効果名付きユニット候補。 */
export function listActiveMorphCandidatesByEffectName(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  effectName: string,
  excludeInstanceId?: string,
): MorphReplacementCandidate[] {
  // ルール: R-KW-BREAKER-01/02 — 置き換えで場を離れるユニットを除いて、同名の自軍ユニット・ビークルがいるブレイカーは出せない（2026-12-20 全ラッシュ手段の網羅）。
  const remaining = {
    rush: player.rush.filter((c) => c.instanceId !== excludeInstanceId),
    battle: player.battle.filter((c) => c.instanceId !== excludeInstanceId),
  };
  const results: MorphReplacementCandidate[] = [];
  for (const zone of ["hand", "rush", "power", "command"] as const) {
    for (const card of player[zone]) {
      if (!isFaceUpUnit(definitions, card)) continue;
      if (excludeInstanceId && card.instanceId === excludeInstanceId) continue;
      if (!cardHasNamedEffect(definitions, card.cardId, effectName)) continue;
      if (zone !== "rush" && breakerBlocksSameNameRush(remaining, definitions, card.cardId)) continue;
      results.push({ zone, instanceId: card.instanceId, card });
    }
  }
  return results;
}

/** カメンライドの候補のうち、置き換えて出られるもの（バトルエリアに出られないカードとは置き換えられない。rules/battleEntryInPlace.ts）。 */
function kamenRideCandidates(state: GameState, playerId: PlayerId, fieldUnitInstanceId: string): MorphReplacementCandidate[] {
  return listActiveMorphCandidatesByEffectName(state.players[playerId], state.definitions, "アタックライド", fieldUnitInstanceId).filter((c) =>
    canEnterBattleInPlaceOf(state, playerId, fieldUnitInstanceId, c.card),
  );
}

function applyZoneMorphSwap(
  before: GameState,
  playerId: PlayerId,
  fieldUnitInstanceId: string,
  replacementInstanceId: string,
  logAction: string,
): { state: GameState; log: string } | { error: string } {
  const incoming = findReplacement(before.players[playerId], replacementInstanceId);
  const state = incoming ? payEntryInPlaceOf(before, playerId, fieldUnitInstanceId, incoming.card) : null;
  if (!state) return { error: "invalid_target" };
  const player = state.players[playerId];
  const fieldFound = findFieldUnit(player, fieldUnitInstanceId);
  const replacementFound = findReplacement(player, replacementInstanceId);
  if (!fieldFound || !replacementFound) return { error: "invalid_target" };

  const replacementDef = getDefinition(state.definitions, replacementFound.card.cardId);
  if (!replacementDef || replacementDef.type !== "unit") {
    return { error: "invalid_target" };
  }

  let nextPlayer = { ...player };
  const [, fieldZoneCards] = removeAt(nextPlayer[fieldFound.zone], fieldFound.index);
  nextPlayer = { ...nextPlayer, [fieldFound.zone]: fieldZoneCards };

  const replacementIndex = nextPlayer[replacementFound.zone].findIndex(
    (c) => c.instanceId === replacementInstanceId,
  );
  if (replacementIndex < 0) return { error: "invalid_target" };
  const [, replacementZoneCards] = removeAt(nextPlayer[replacementFound.zone], replacementIndex);
  nextPlayer = { ...nextPlayer, [replacementFound.zone]: replacementZoneCards };

  const entering = inheritFieldState(fieldFound.card, replacementFound.card);
  const leaving = stripFieldState(fieldFound.card);

  nextPlayer = {
    ...nextPlayer,
    [fieldFound.zone]: [...nextPlayer[fieldFound.zone], entering],
    [replacementFound.zone]: [...nextPlayer[replacementFound.zone], leaving],
  };

  const log = buildMorphSwapLog(
    playerId,
    logAction,
    fieldFound.card.cardId,
    replacementFound.card.cardId,
    fieldFound.zone,
    replacementFound.zone,
    state.definitions,
  );

  return {
    // 出たユニットはラッシュされたユニット（R-REPL-04）。「ラッシュされたとき」の窓は、行動の後処理（core/applyAction.ts settleEffectRushes）が開く。
    state: { ...state, ...updatePlayer(state, playerId, nextPlayer) },
    log,
  };
}

/** 特徴完全一致での能動置換（モーフ反応と同条件）。 */
export function applyActiveFeatureMorphSwap(
  state: GameState,
  playerId: PlayerId,
  fieldUnitInstanceId: string,
  replacementInstanceId: string,
): { state: GameState; log: string } | { error: string } {
  const player = state.players[playerId];
  const fieldFound = findFieldUnit(player, fieldUnitInstanceId);
  if (!fieldFound) return { error: "invalid_target" };

  const fieldDef = getDefinition(state.definitions, fieldFound.card.cardId);
  const replacementFound = findReplacement(player, replacementInstanceId);
  const replacementDef = replacementFound
    ? getDefinition(state.definitions, replacementFound.card.cardId)
    : undefined;
  if (!fieldDef || !replacementDef || replacementDef.type !== "unit") {
    return { error: "invalid_target" };
  }

  // 能動的な置き換え効果（キーワードのモーフではない）は従来どおり手札・ラッシュも候補にする。
  const candidates = listMorphReplacementCandidates(
    player,
    state.definitions,
    fieldFound.card.cardId,
    ["hand", "rush", "power", "command"],
    unitFeatures(state, playerId, fieldFound.card),
  );
  if (!candidates.some((c) => c.instanceId === replacementInstanceId)) {
    return { error: "invalid_target" };
  }

  return applyZoneMorphSwap(
    state,
    playerId,
    fieldUnitInstanceId,
    replacementInstanceId,
    "active_morph_swap",
  );
}

/** カメンライド: 【アタックライド】名持ちユニットへの置換。 */
export function applyKamenRideMorphSwap(
  state: GameState,
  playerId: PlayerId,
  fieldUnitInstanceId: string,
  replacementInstanceId: string,
): { state: GameState; log: string } | { error: string } {
  const candidates = kamenRideCandidates(state, playerId, fieldUnitInstanceId);
  if (!candidates.some((c) => c.instanceId === replacementInstanceId)) {
    return { error: "invalid_target" };
  }

  return applyZoneMorphSwap(
    state,
    playerId,
    fieldUnitInstanceId,
    replacementInstanceId,
    "kamen_ride_morph",
  );
}

/** カメンライド NC: 【アタックライド】持ちユニットへの置換選択を開く。 */
export function beginKamenRideMorphChoice(
  state: GameState,
  playerId: PlayerId,
  fieldUnitInstanceId: string,
  sourceCardId: string,
  effectId: string,
  phasePlayerId: PlayerId,
  optional = true,
): GameState | null {
  const player = state.players[playerId];
  const fieldFound =
    findInZone(player, "battle", fieldUnitInstanceId) ??
    findInZone(player, "rush", fieldUnitInstanceId);
  if (!fieldFound) return null;

  const candidates = kamenRideCandidates(state, playerId, fieldUnitInstanceId);
  if (candidates.length === 0) return null;

  return openEffectChoice(state, {
    playerId,
    effectId: "kamen_ride_morph",
    sourceCardId,
    sourceInstanceId: fieldUnitInstanceId,
    kind: "select_unit",
    phasePlayerId,
    optional,
    validInstanceIds: candidates.map((c) => c.instanceId),
  });
}

function findFieldUnitAfterSwap(
  player: PlayerState,
  instanceId: string,
): CardInstance | null {
  return (
    findInZone(player, "battle", instanceId)?.card ??
    findInZone(player, "rush", instanceId)?.card ??
    null
  );
}

/** カメンライド置換を確定し、RC（ライドオフ相当）を続行する。 */
export function resolveKamenRideMorphChoice(
  state: GameState,
  playerId: PlayerId,
  replacementInstanceId: string,
): { state: GameState; log?: string; extraLogs?: string[] } | { error: string } {
  const pending = state.pendingEffectChoice;
  if (
    !pending ||
    pending.effectId !== "kamen_ride_morph" ||
    pending.playerId !== playerId
  ) {
    return { error: "no_pending_kamen_ride" };
  }
  const fieldUnitInstanceId = pending.sourceInstanceId;
  if (!fieldUnitInstanceId) return { error: "invalid_target" };

  const swap = applyKamenRideMorphSwap(
    state,
    playerId,
    fieldUnitInstanceId,
    replacementInstanceId,
  );
  if ("error" in swap) return swap;

  // 進入中のこれと置き換えたなら、出したユニットがその場でアタックかストライクを選ぶ（rules/battleEntryRetarget.ts）。
  swap.state = retargetBattleEntry(swap.state, fieldUnitInstanceId, replacementInstanceId);
  const player = swap.state.players[playerId];
  const entering = findFieldUnitAfterSwap(player, replacementInstanceId);
  if (!entering) {
    return {
      state: { ...swap.state, pendingEffectChoice: undefined },
      log: swap.log,
    };
  }

  // 出したユニットの RC の効果が開いた選択は残す（XG2-077・XP-004 atwiki/page-1748「RCの効果を持っていれば、その効果を発動する」）。
  const rc = resolveRidingComboOnRideOff({ ...swap.state, pendingEffectChoice: undefined }, playerId, entering);
  // 置き換えでバトルエリアに出たので「バトルエリアに出たとき」の効果も発動する（atwiki/page-1748 Q2）。並び順が合えば NC も（同 Q1）。
  // どちらも、RC の選択を終えてからアクションの後処理（rules/effectEnteredBattle.ts queueUnresolvedBattleEntries）が発動させる。
  return {
    state: rc.state,
    log: swap.log,
    extraLogs: [...rc.logs],
  };
}

/** 能動モーフ置換候補がまだ有効か（effect choice 用）。 */
export function isKamenRideMorphTargetValid(
  state: GameState,
  playerId: PlayerId,
  fieldUnitInstanceId: string,
  replacementInstanceId: string,
): boolean {
  const candidates = kamenRideCandidates(state, playerId, fieldUnitInstanceId);
  return candidates.some((c) => c.instanceId === replacementInstanceId);
}
