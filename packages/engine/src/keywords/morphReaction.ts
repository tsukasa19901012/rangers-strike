import { xg1cOnMorphSwap } from "../rules/xg1/xg1cEffects";
import { filthyAirActive } from "../rules/legend1/otherLinesNamedEffects";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PendingMorph, PlayerId, PlayerState } from "../types/game";
import { effectiveBp, getDefinition } from "../core/catalog";
import { updatePlayer } from "../core/helpers";
import { buildMorphSwapLog } from "../log/morphSwapLog";
import { hasPendingPromptBlockingEffectRush, holdQueuedRushTriggers, markFieldEntryHandled } from "../events/emitUnitRushed";
import { drainEffectEnteredBattle, queueUnresolvedBattleEntries } from "../rules/effectEnteredBattle";
import { openEffectChoice } from "../rules/pendingChoices";
import { openRushCounterWindow } from "../rules/rushEffects";
import { openSpecialExtinguisherFor } from "../rules/legend1/set6NamedEffects348";
import { listUsableRushCounters } from "../rules/operationCounters";
import { cardHasKeyword } from "./cardKeywords";
import { rushedCardIsVehicle } from "../rules/unitNow";
import {
  listPlaceableMorphReplacementCandidates,
  MORPH_REPLACEMENT_ZONES,
} from "./morph";
import {
  morphOrderChooserPlayerId,
  morphReplacementChooserPlayerId,
  rushMethodBlocksMorphReaction,
  shouldMorphOrderChooserAct,
  type MorphReplacementZone,
  type RushMethod,
} from "../rules/morphProcedure";
import { applyOnRushUnitEffects, applyPassiveRushTriggers } from "../rules/onRushUnitEffects";
import { markRushedThisTurn } from "../rules/turnModifiers";
import { payEntryInPlaceOf } from "../rules/battleEntryInPlace";
import { rk16HoldForDiscardMorph } from "../rules/rk/rk16Fields";
import { xg2MorphSwapFromStack } from "../rules/xg2/xg2Effects";
import { discardStackOf, entersHeldInPlaceOf } from "../rules/replacement";

type FieldZone = "rush" | "battle";

function findMorphUnit(
  player: PlayerState,
  instanceId: string,
): { zone: FieldZone; index: number; card: CardInstance } | null {
  for (const zone of ["rush", "battle"] as const) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index >= 0) return { zone, index, card: player[zone][index]! };
  }
  return null;
}

/** 置き換え先はコマンドゾーンとパワーゾーンだけ。ルール: R-KW-MORPH-02 */
function findReplacement(
  player: PlayerState,
  instanceId: string,
): { zone: MorphReplacementZone | "discard"; index: number; card: CardInstance } | null {
  // RK-317【ポッドバッティング】のときは自軍捨札からも選べる（候補は keywords/morph.ts で絞り込み済み）。
  for (const zone of [...MORPH_REPLACEMENT_ZONES, "discard"] as const) {
    const index = player[zone].findIndex((c) => c.instanceId === instanceId);
    if (index >= 0) return { zone, index, card: player[zone][index]! };
  }
  return null;
}

/**
 * 敵軍ユニットのラッシュに反応できるモーフ持ちユニット。
 * ルール: R-KW-MORPH-01 — 「モーフ以外で」ラッシュされたときに誘発する（ラッシュの手段で判定）。
 * ラッシュされたカード自身がモーフを持っていても反応できる。
 */
export function listMorphReactors(
  state: GameState,
  defenderId: PlayerId,
  rushMethod: RushMethod = "normal",
): Array<{ instanceId: string; cardId: string; candidateCount: number }> {
  if (rushMethodBlocksMorphReaction(rushMethod)) return [];
  // XG1-034【汚い大気】: モーフはパワーゾーンからカードが離れる処理を含むため、バトルフェイズ中は発動できない（atwiki/page-1582 Q2）。
  if (filthyAirActive(state)) return [];

  const defender = state.players[defenderId];
  const results: Array<{ instanceId: string; cardId: string; candidateCount: number }> = [];

  for (const zone of ["rush", "battle"] as const) {
    for (const unit of defender[zone]) {
      if (!cardHasKeyword(state.definitions, unit.cardId, "morph", { state, playerId: defenderId })) continue;
      const candidates = listPlaceableMorphReplacementCandidates(state, defenderId, unit);
      if (candidates.length > 0) {
        results.push({
          instanceId: unit.instanceId,
          cardId: unit.cardId,
          candidateCount: candidates.length,
        });
      }
    }
  }
  return results;
}

/**
 * 自軍ゾーンへ移るユニット: 置き換えたカードのいたゾーンの状態（コマンドのホールド／リリース）を引き継ぐ。
 * ルール: R-KW-MORPH-02, R-REPL-04
 */
function inheritZoneState(replaced: CardInstance, leaving: CardInstance): CardInstance {
  const next: CardInstance = {
    instanceId: leaving.instanceId,
    cardId: leaving.cardId,
  };
  if (replaced.commandHeld) next.commandHeld = true;
  if (replaced.mothershipHold) next.mothershipHold = true;
  return next;
}

function inheritFieldState(state: GameState, from: CardInstance, to: CardInstance): CardInstance {
  return {
    ...to,
    commandHeld: entersHeldInPlaceOf(state, from, to) || undefined,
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

export function applyMorphSwap(
  state: GameState,
  defenderId: PlayerId,
  morphUnitInstanceId: string,
  replacementInstanceId: string,
): { state: GameState; log: string } | { error: string } {
  let player = state.players[defenderId];
  const morphFound = findMorphUnit(player, morphUnitInstanceId);
  let replacementFound = findReplacement(player, replacementInstanceId);
  // XG2-070 ライドブッカー・ブックモードに重ねたカードと置き換える（rules/xg2/xg2dEffects.ts）。
  if (morphFound && !replacementFound) return xg2MorphSwapFromStack(state, defenderId, morphUnitInstanceId, replacementInstanceId) ?? { error: "invalid_target" };
  if (!morphFound || !replacementFound) return { error: "invalid_target" };

  const morphDef = getDefinition(state.definitions, morphFound.card.cardId);
  const replacementDef = getDefinition(state.definitions, replacementFound.card.cardId);
  if (!morphDef || !replacementDef || replacementDef.type !== "unit") {
    return { error: "invalid_target" };
  }

  // 特徴の完全一致（効果で追加された特徴も数える。R-KW-MORPH-03）は候補の一覧が見る。
  const candidates = listPlaceableMorphReplacementCandidates(state, defenderId, morphFound.card);
  if (!candidates.some((c) => c.instanceId === replacementInstanceId)) {
    return { error: "invalid_target" };
  }

  // RK-317【ポッドバッティング】: 捨札から選んだら DA のコマンドをホールドする（rules/rk/rk16Fields.ts）。バトルエリアに出るユニットの
  // 「自軍コマンドをNつホールドしなければバトルエリアに出られない」もホールドする（rules/battleEntryInPlace.ts）。
  const chosen = replacementFound.zone === "discard" ? rk16HoldForDiscardMorph(state, defenderId) : state;
  const paid = payEntryInPlaceOf(chosen, defenderId, morphUnitInstanceId, replacementFound.card, { viaMorph: true });
  player = paid?.players[defenderId] ?? player;
  replacementFound = findReplacement(player, replacementInstanceId);
  if (!paid || !replacementFound) return { error: "invalid_target" };

  // 置き換えは位置と状態を入れ替える（バトルエリアの並び順も変えない）。ルール: R-KW-MORPH-02, R-REPL-04
  const entering = inheritFieldState(state, morphFound.card, replacementFound.card);
  const leaving = inheritZoneState(replacementFound.card, morphFound.card);

  const fieldCards = [...player[morphFound.zone]];
  fieldCards[morphFound.index] = entering;
  const zoneCards = [...player[replacementFound.zone]];
  zoneCards[replacementFound.index] = leaving;
  // モーフ持ちユニットに重ねていたカードは、一緒にエリアを離れて捨札になる（以前はどのゾーンにも置かれずに消えていた。2027-01-02）。
  const nextPlayer: PlayerState = discardStackOf({
    ...player,
    [morphFound.zone]: fieldCards,
    [replacementFound.zone]: zoneCards,
  }, morphFound.card);
  // 出たばかりのモーフ持ちユニットの進入の行動（アタック・ストライク）は、置き換えたユニットが引き継ぐ（atwiki/page-1365 Q1）。
  const swapEntry = <T extends { instanceId: string } | undefined>(entry: T): T =>
    entry && entry.instanceId === morphUnitInstanceId ? ({ ...entry, instanceId: replacementInstanceId } as T) : entry;
  state = { ...state, pendingBattleEntry: swapEntry(state.pendingBattleEntry), deferredBattleEntry: swapEntry(state.deferredBattleEntry) };

  const log = buildMorphSwapLog(
    defenderId,
    "morph_swap",
    morphFound.card.cardId,
    replacementFound.card.cardId,
    morphFound.zone,
    replacementFound.zone,
    state.definitions,
  );

  return {
    state: markFieldEntryHandled(
      { ...state, ...updatePlayer(state, defenderId, nextPlayer) },
      [replacementFound.card.instanceId],
    ),
    log,
  };
}

function openMorphReplacementChoice(
  state: GameState,
  pending: PendingMorph,
  morphUnitInstanceId: string,
): GameState {
  const defender = state.players[pending.defenderPlayerId];
  const morphUnit = findMorphUnit(defender, morphUnitInstanceId);
  if (!morphUnit) return finalizeMorphAndContinue(state, pending);

  const candidates = listPlaceableMorphReplacementCandidates(
    state,
    pending.defenderPlayerId,
    morphUnit.card,
  );

  return openEffectChoice(state, {
    playerId: pending.defenderPlayerId,
    effectId: "morph_replacement",
    sourceCardId: morphUnit.card.cardId,
    sourceInstanceId: morphUnitInstanceId,
    kind: "select_unit",
    phasePlayerId: pending.phasePlayerId,
    optional: true,
    validInstanceIds: candidates.map((c) => c.instanceId),
    morphMeta: {
      ...pending,
      activeMorphUnitInstanceId: morphUnitInstanceId,
    },
  });
}

export function openMorphReactionWindow(
  state: GameState,
  rusherPlayerId: PlayerId,
  rushedInstanceId: string,
  phasePlayerId: PlayerId,
  rushMethod: RushMethod = "normal",
): GameState {
  const defenderId = rusherPlayerId === "player1" ? "player2" : "player1";
  // 効果で直接バトルエリアに出たユニット（RK-061【一本釣り】等）もラッシュされたユニット（R-RUSH-22。atwiki/page-166 カード評価
  // 「バトルフェイズ中に敵軍ユニットをラッシュできるので、自軍ターン中にモーフを発動する鍵にもなる」）。
  // モーフはラッシュされたユニットを対象にしない。同時に誘発した自軍の「ラッシュされたとき」（XG2-063【鬼幻術・鬼火】・RK-160・XG1-055 等）で
  // ラッシュされたユニットが先に場を離れても、ラッシュされた事実は残るのでモーフは発動できる（R-KW-MORPH-03・atwiki/page-1294 A6。
  // カウンターも同じ扱い: rules/operationCounters.ts findRushedUnit、atwiki/page-424 Q12）。

  // モーフは「敵軍ユニットがラッシュされたとき」。ビークル（ビークルとして扱うユニットを含む）がラッシュされた・効果で出たときは
  // 発動しない（R-CARD-04。2026-12-18 報告 ?s=7dNdHvh3: XG4-051 マックジャバーの置き換えで出た RK-264 アクロバッターに
  // 敵軍のオーズたちがモーフした）。通常のラッシュは openRushReactionWindows で弾いていたが、効果で出た経路は素通りだった。
  if (rushedCardIsVehicle(state, rushedInstanceId)) return state;

  const reactors = listMorphReactors(state, defenderId, rushMethod);
  if (reactors.length === 0) return state;

  const pending: PendingMorph = {
    defenderPlayerId: defenderId,
    rusherPlayerId,
    rushedInstanceId,
    phasePlayerId,
    morphUnitInstanceIds: reactors.map((r) => r.instanceId),
    // ルール: R-TIME-03 — モーフの解決に入った後は、この時点で発動できたカウンターしか使えない（atwiki/page-1828）。
    counterInstanceIdsAtOpen: listUsableRushCounters(
          { ...state, activePlayer: phasePlayerId },
          defenderId,
          rushedInstanceId,
          rusherPlayerId,
        ),
    ...(state.rushedBpSnapshot?.instanceId === rushedInstanceId ? { rushedBpAtOpen: state.rushedBpSnapshot } : {}),
  };

  if (reactors.length === 1) {
    return openMorphReplacementChoice(
      { ...state, pendingMorph: pending },
      pending,
      reactors[0]!.instanceId,
    );
  }

  return {
    ...state,
    pendingMorph: pending,
    activePlayer: pending.phasePlayerId,
  };
}

export function beginMorphUnitSelection(
  state: GameState,
  actingPlayerId: PlayerId,
  morphUnitInstanceId: string,
): GameState | null {
  const pending = state.pendingMorph;
  if (!pending) return null;
  if (!pending.morphUnitInstanceIds.includes(morphUnitInstanceId)) return null;

  const orderChooser = morphOrderChooserPlayerId(pending);
  if (orderChooser) {
    if (actingPlayerId !== orderChooser) return null;
  } else if (actingPlayerId !== pending.defenderPlayerId) {
    return null;
  }

  return openMorphReplacementChoice(state, pending, morphUnitInstanceId);
}

export function finalizeMorphAndContinue(
  state: GameState,
  pending: PendingMorph,
): GameState {
  // ルール: R-KW-MORPH-01 — モーフは相手のラッシュへの応答。解決後はラッシュしたプレイヤーの手番に戻る。
  const withoutMorph: GameState = {
    ...state,
    pendingMorph: undefined,
    activePlayer: state.pendingEffectChoice ? state.activePlayer : pending.phasePlayerId,
    ...(pending.rushedBpAtOpen ? { rushedBpSnapshot: pending.rushedBpAtOpen } : {}),
  };
  return openRushCounterWindow(
    withoutMorph,
    pending.rusherPlayerId,
    pending.rushedInstanceId,
    pending.phasePlayerId,
    pending.morphResolved ? (pending.counterInstanceIdsAtOpen ?? []) : undefined,
  );
}

export function passMorphReaction(state: GameState, defenderId: PlayerId): GameState | null {
  const pending = state.pendingMorph;
  if (!pending || pending.defenderPlayerId !== defenderId) return null;
  return finalizeMorphAndContinue(
    { ...state, pendingEffectChoice: undefined },
    pending,
  );
}

export function continueMorphAfterReplacement(
  state: GameState,
  pending: PendingMorph,
  usedMorphUnitInstanceId: string,
): GameState {
  const remaining = pending.morphUnitInstanceIds.filter(
    (id) => id !== usedMorphUnitInstanceId,
  );
  // ルール: R-KW-MORPH-03 — 同時に発動した残りのモーフは、ラッシュされた敵軍ユニットがその後エリアを離れても順に実行する
  // （atwiki/page-1294 A6「同時に発動したＢとＣのモーフをそれぞれ順番に実行する」。モーフはラッシュされたユニットを対象にしない）。
  // 2026-12-11 報告: 1体目のモーフで出た XG6-057【トラクロー】がラッシュされた敵を除外すると、2体目のモーフを選ぶ前に終わっていた。

  const stillValid = remaining.filter((id) => {
    const defender = state.players[pending.defenderPlayerId];
    const morphUnit = findMorphUnit(defender, id);
    if (!morphUnit) return false;
    return (
      listPlaceableMorphReplacementCandidates(state, pending.defenderPlayerId, morphUnit.card)
        .length > 0
    );
  });

  if (stillValid.length === 0) {
    return finalizeMorphAndContinue({ ...state, pendingMorph: undefined }, pending);
  }

  const nextPending: PendingMorph = {
    ...pending,
    morphUnitInstanceIds: stillValid,
    activeMorphUnitInstanceId: undefined,
  };

  if (stillValid.length === 1) {
    return openMorphReplacementChoice(
      { ...state, pendingMorph: nextPending },
      nextPending,
      stillValid[0]!,
    );
  }

  return {
    ...state,
    pendingMorph: nextPending,
    activePlayer: shouldMorphOrderChooserAct(nextPending)
      ? pending.phasePlayerId
      : pending.defenderPlayerId,
  };
}

export function resolveMorphReplacementChoice(
  state: GameState,
  defenderId: PlayerId,
  replacementInstanceId: string,
): { state: GameState; log?: string; extraLogs?: string[] } | { error: string } {
  const pending = state.pendingEffectChoice;
  const morphPending = pending?.morphMeta ?? state.pendingMorph;
  if (
    !pending ||
    pending.effectId !== "morph_replacement" ||
    pending.playerId !== defenderId ||
    !morphPending?.activeMorphUnitInstanceId
  ) {
    return { error: "no_pending_morph" };
  }

  const morphUnitInstanceId = morphPending.activeMorphUnitInstanceId;
  const swap = applyMorphSwap(holdQueuedRushTriggers(state), defenderId, morphUnitInstanceId, replacementInstanceId);
  if ("error" in swap) return swap;
  const resolvedPending: PendingMorph = { ...morphPending, morphResolved: true };

  const swapped: GameState = { ...swap.state, pendingEffectChoice: undefined, pendingMorph: undefined };
  const continuation: MorphContinuation = {
    pending: resolvedPending,
    usedMorphUnitInstanceId: morphUnitInstanceId,
    enteredInstanceId: replacementInstanceId,
    passiveDone: !findMorphUnit(swapped.players[defenderId], replacementInstanceId),
    ...(state.deferredMorphContinuation ? { outer: state.deferredMorphContinuation } : {}),
  };
  // RS-385【特殊消化弾】: コマンドゾーンにホールド状態で置くのを「かわりに」リリース状態にするかは、置くときに決める。出たユニットの
  // 効果（ホールドするコマンドを選ぶ RK-239 ウエイクアップ！×RK-170 の太字部分等）はその後（2027-01-02 報告 ?s=9LdbWAQ4）。
  const asked = openSpecialExtinguisherFor({ ...swapped, activePlayer: resolvedPending.phasePlayerId }, defenderId, morphUnitInstanceId);
  if (asked) return { state: { ...asked, deferredMorphContinuation: { ...continuation, entryWaiting: true } }, log: swap.log };

  const entered = runMorphEntry(swapped, continuation);
  const next = hasPendingPromptBlockingEffectRush(entered.state) ? entered.state : resumeMorphAfterEntry(entered.state, continuation);
  return { state: next, log: swap.log, extraLogs: entered.logs.length > 0 ? entered.logs : undefined };
}

type MorphContinuation = NonNullable<GameState["deferredMorphContinuation"]>;

/**
 * モーフで置き換えて出たユニットの「ラッシュしたとき」と「バトルエリアに出たとき」を始める。この間もモーフの途中なので、
 * deferredMorphContinuation を付けておく（効果でその場でラッシュされたユニットの処理が、先に積まれたユニットの処理まで進めない）。
 */
function runMorphEntry(state: GameState, continuation: MorphContinuation): { state: GameState; logs: string[] } {
  const { phasePlayerId, defenderPlayerId: ownerId } = continuation.pending;
  const enteredId = continuation.enteredInstanceId;
  // ルール: R-REPL-04 — 置き換えでエリアに出る方はラッシュに含まれる（atwiki/page-1413「置き換えでエリアに出ることはラッシュに含まれる。
  // ラッシュしたときに発動する効果は当然発生する」、atwiki/page-1294 A2「コマンドゾーンからラッシュされるカード」）。
  // 出たユニットは置き換えたモーフ持ちユニットのいた場所（ラッシュエリアかバトルエリア）にいる。
  // 「ラッシュしたとき」→ 他のカードの「ラッシュされたとき」（RK-160 シザーズジャガー等。faq-rider-2 RK-160 Q2）→ 残りのモーフ・カウンター窓の順。
  const entered = findMorphUnit(state.players[ownerId], enteredId);
  if (!entered) return { state: { ...state, deferredMorphContinuation: continuation }, logs: [] };
  // 置き換えを選んだ側が手番になっているので、ターンの持ち主に戻してから発動させる。戻さないと「自軍ラッシュフェイズ中」「敵軍ラッシュフェイズ中」
  // 「自軍バトルフェイズ中」の条件が逆になる（2026-12-29 報告の横展開: XG2-063【鬼幻術・鬼火】が反応せず、RK-236・RS-433 が逆の番で発動した）。
  // 「※これはラッシュしたターンにバトルエリアに出られない」等のため、ラッシュした記録も付ける（R-RUSH-01）。
  let next: GameState = {
    ...state,
    ...updatePlayer(state, ownerId, markRushedThisTurn(state.players[ownerId], enteredId)),
    activePlayer: phasePlayerId,
    deferredMorphContinuation: continuation,
  };
  // カウンターの条件は「ラッシュされた時点」の BP で見る（出たユニットの「ラッシュしたとき」の BP 修正より前。atwiki/page-198 Q6）。
  next = { ...next, rushedBpSnapshot: { instanceId: enteredId, bp: effectiveBp(next, ownerId, entered.card) } };
  // モーフで出るのはコマンドゾーン・パワーゾーンのカードで、手札からのラッシュでも、コマンドをホールドしたラッシュでもない。
  // 「手札からラッシュしたとき」（XG7-049【分身体】等）や「自軍コマンドをホールドして…ラッシュしたとき」（RS-296【編隊出撃】）は発動しない。
  const rushEffects = applyOnRushUnitEffects(next, ownerId, enteredId, phasePlayerId, entered.zone, { viaEffect: true });
  next = rushEffects.state;
  // XG1-046【Vジェット】: ライドしているユニットがモーフで置き換えられたとき（rules/xg1/xg1cEffects.ts）。
  next = xg1cOnMorphSwap(next, ownerId, enteredId, phasePlayerId);
  // R-REPL-04・R-TIME-08: バトルエリアで置き換わったら「バトルエリアに出たとき」も、残りのモーフ・カウンターの窓より先に発動する。
  if (entered.zone === "battle") next = resolveBattleEntriesBeforeWindows(queueUnresolvedBattleEntries(withoutInBattle(state, ownerId, enteredId), next), phasePlayerId);
  return { state: next, logs: rushEffects.logs };
}

/** 出たユニットがまだバトルエリアにいなかったときの状態（「出た」ユニットを前後の比較で数えるため）。 */
function withoutInBattle(state: GameState, ownerId: PlayerId, instanceId: string): GameState {
  const owner = state.players[ownerId];
  return { ...state, ...updatePlayer(state, ownerId, { ...owner, battle: owner.battle.filter((c) => c.instanceId !== instanceId) }) };
}

/** 待っている「バトルエリアに出たとき」を、次の「ラッシュされたとき」の窓を開く前に発動させる。 */
function resolveBattleEntriesBeforeWindows(state: GameState, turnPlayerId: PlayerId): GameState {
  if (!state.effectEnteredBattleQueue || hasPendingPromptBlockingEffectRush(state)) return state;
  // 置き換えを選んだ側（守る側）が手番になっているので、ターンの持ち主（ラッシュした側）に戻してから発動させる。
  return drainEffectEnteredBattle({ ...state, activePlayer: turnPlayerId }, hasPendingPromptBlockingEffectRush);
}

/**
 * モーフで出たユニットの「ラッシュしたとき」を終えたあとの続き: 他のカードの「ラッシュされたとき」の誘発 → 出たユニットへのカウンターの窓
 * → 残りのモーフ → 元のラッシュへのカウンターの窓。
 * 選択待ちになったら deferredMorphContinuation に残し、操作待ちがなくなった時点で core/applyAction.ts の後処理から再び呼ばれる。
 */
export function resumeMorphAfterEntry(
  state: GameState,
  given: MorphContinuation,
): GameState {
  let continuation = given;
  if (continuation.entryWaiting) {
    const { entryWaiting: _done, ...rest } = continuation;
    continuation = rest;
    const started = runMorphEntry(state, continuation);
    state = started.logs.length > 0 ? { ...started.state, log: [...started.state.log, ...started.logs] } : started.state;
  }
  const entered = resolveBattleEntriesBeforeWindows(state, continuation.pending.phasePlayerId);
  if (hasPendingPromptBlockingEffectRush(entered)) return { ...entered, deferredMorphContinuation: continuation };
  const { pending } = continuation;
  let next: GameState = { ...entered, deferredMorphContinuation: continuation, activePlayer: pending.phasePlayerId };
  if (!continuation.passiveDone) {
    const passive = applyPassiveRushTriggers(next, pending.defenderPlayerId, continuation.enteredInstanceId, pending.phasePlayerId);
    next = passive.logs.length > 0 ? { ...passive.state, log: [...passive.state.log, ...passive.logs] } : passive.state;
    if (hasPendingPromptBlockingEffectRush(next)) {
      return { ...next, deferredMorphContinuation: { ...continuation, passiveDone: true } };
    }
  }
  // ルール: R-TIME-04・R-REPL-04 — モーフで出たユニットも新しくラッシュされたユニットなので、そのユニットに対する「ラッシュされたとき」の
  // タイミングが入れ子で発生する（atwiki/page-1828「このタイミング中に別のBP4000以上のSユニットのラッシュが起きれば、新たにタイミングが
  // 発生するため、それに対しオルゴール時計を発動できる」）。R-TIME-03 の制限（counterInstanceIdsAtOpen）は元のラッシュへの窓だけにかかる。
  // 2026-12-29 報告（?s=PpAAhnZk）: 敵軍ターン中に XG3-048 を BP4000 の S ユニットとモーフしても RK-012 が使えなかった。
  if (!continuation.counterDone) {
    const opened = openRushCounterWindow(
      next,
      pending.defenderPlayerId,
      continuation.enteredInstanceId,
      pending.phasePlayerId,
    );
    if (opened.pendingRush) {
      return { ...opened, deferredMorphContinuation: { ...continuation, passiveDone: true, counterDone: true } };
    }
  }
  return continueMorphAfterReplacement({ ...next, deferredMorphContinuation: continuation.outer }, pending, continuation.usedMorphUnitInstanceId);
}
