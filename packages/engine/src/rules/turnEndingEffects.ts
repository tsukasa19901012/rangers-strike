import { unitFeatures } from "./addedFeatures";
import { collectXg1TurnEndQueue, openXg1TurnEndEntry } from "./xg1/xg1cEffects";
import { collectXg6TurnEndQueue, openXg6TurnEndEntry } from "./xg6/xg6Hooks";
import { clearRk8SeizedFor, collectRk8TurnEndQueue, openRk8TurnEndEntry } from "./rk/rk8UnitEffects";
import { applyXg2TurnEnd, moveXg2OwnFirstUnits, openXg2TurnEndOrder } from "./xg2/xg2Effects";
import { isXg3RaijingoUnit } from "./xg3/xg3Fields";
import { collectRk10TurnEndQueue, openRk10TurnEndEntry } from "./rk/rk10UnitEffects";
import { collectRk11TurnEndQueue, openRk11TurnEndEntry } from "./rk/rk11UnitEffects";
import { collectRk13TurnEndQueue, openRk13TurnEndEntry } from "./rk/rk13UnitEffects";
import { collectRk16TurnEndQueue, openRk16TurnEndEntry } from "./rk/rk16UnitEffects";
import { collectXg7TurnEndQueue, openXg7TurnEndEntry } from "./xg7/xg7Effects";
import { collectXg3TurnEndQueue, openXg3TurnEndEntry } from "./xg3/xg3Effects";
import { collectOtherLinesTurnEndQueue, openOtherLinesTurnEndEntry } from "./legend1/otherLinesNamedEffects";
import { applyRk5TurnEndDestroy, collectRk5TurnEndQueue, openRk5TurnEndEntry } from "./rk/rk5UnitEffects";
import { shuffleCards as shuffleDeckCards } from "../core/deckShuffle";
import type { CardInstance, GameState, PlayerId, TurnEndProgress } from "../types/game";
import { applySet6TurnEnd } from "./legend1/set6AuditFixes";
import { collectSet6BTurnEndQueue, openSet6BTurnEndEntry } from "./legend1/set6NamedEffectsB";
import { collectSet7CTurnEndQueue, openSet7CTurnEndEntry } from "./legend1/set7NamedEffectsC";
import { collectSet8DTurnEndQueue, openSet8DTurnEndEntry } from "./legend1/set8NamedEffectsD";
import { collectSet8CTurnEndQueue, openSet8CTurnEndEntry } from "./legend1/set8NamedEffectsC";
import { applyDarkLawTurnEnd } from "./legend1/set5NamedEffectsA";
import { applyChangePowerTurnEnd, hedrianBeautyCount, openHedrianBeautyChoice } from "./legend1/set6NamedEffects348";
import { activeNamedEffect } from "./ncGatedEffects";
import { effectiveBp, getDefinition } from "../core/catalog";
import { findInZone, opponent, removeAt, updatePlayer } from "../core/helpers";
import { bounceToHand, isBounced } from "./bounce";
import { applyOnTurnEndBattleEffects } from "./legend2/destroyEffects";
import { hasEndPhaseBlockingPending } from "./legend3/endTurnEffects";
import { collectTurnEndResidentQueue, resolveTurnEndResident } from "./residentOperation";
import { applyKeywordTurnEndEffects, clearEnemyTurnDamageFlag } from "./keywordGapRuntime";
import { applyGegeruTurnEnd } from "./residentOps";
import { applyTempDiscardAtTurnEnd } from "./riderKickEffects";
import { collectXg4TurnEndQueue, openXg4TurnEndEntry } from "./xg4/xg4Effects";
import { collectRocketReturns, openRocketReturn } from "./xg4/xg4bEffects";
import {
  applyDragonHarleyTurnEnd,
  applyElectroBeamTurnEnd,
  applyOrochiTurnEnd,
} from "./errataCardEffects";
import { applyUnitLeave } from "./pendingChoices";
import { collectPromoTurnEndQueue, openPromoTurnEndEntry } from "./promo/promoRegistry";
import { wingPentactUnitsToDestroy } from "./namedUnitEffects";

function shuffleDeck(deck: CardInstance[]): CardInstance[] {
  return shuffleDeckCards(deck);
}

function findUnitInField(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): { zone: "rush" | "battle"; index: number; card: CardInstance } | null {
  const player = state.players[playerId];
  const inRush = findInZone(player, "rush", instanceId);
  if (inRush) return { zone: "rush", index: inRush.index, card: inRush.card };
  const inBattle = findInZone(player, "battle", instanceId);
  if (inBattle) return { zone: "battle", index: inBattle.index, card: inBattle.card };
  return null;
}

function returnUnitToDeckShuffle(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): GameState {
  const found = findUnitInField(state, playerId, instanceId);
  if (!found) return state;
  const player = state.players[playerId];
  const [, zoneAfter] = removeAt(player[found.zone], found.index);
  const newDeck = shuffleDeck([...player.deck, found.card]);
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      [found.zone]: zoneAfter,
      deck: newDeck,
    }),
  };
}

function destroyUnitToDiscard(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): GameState {
  const found = findUnitInField(state, playerId, instanceId);
  if (!found) return state;
  const player = state.players[playerId];
  const [, zoneAfter] = removeAt(player[found.zone], found.index);
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      [found.zone]: zoneAfter,
      discard: [...player.discard, found.card],
    }),
  };
}

/**
 * RS-216 の「特徴「車両」を持つ自軍ユニット」か。ライドされていないビークルはユニットではないので数えない。XG3-103【噛みつき】で
 * S ユニットとして扱っているライジンゴーは、ターンを終えるときの判定の時点ではまだ S ユニットなので数える（atwiki/page-385 Q2）。
 */
function isOwnVehicleFeatureUnit(state: GameState, playerId: PlayerId, card: CardInstance): boolean {
  if (!unitFeatures(state, playerId, card).includes("車両")) return false;
  if (getDefinition(state.definitions, card.cardId)?.type !== "vehicle") return true;
  if (isXg3RaijingoUnit(state, card)) return true;
  const p = state.players[playerId];
  return [...p.rush, ...p.battle].some((c) => c.mountedOnInstanceId === card.instanceId);
}

/** RS-216 エグゾスの※: 自分がターンを終えるとき、特徴「車両」を持つ自軍ユニットがなければ山札に戻してシャッフルする。 */
function applyExodusTurnEnd(state: GameState, endingPlayerId: PlayerId): GameState {
  let nextState = state;
  const units = () => [...nextState.players[endingPlayerId].rush, ...nextState.players[endingPlayerId].battle];
  for (const card of units()) {
    if (card.cardId !== "RS-216") continue;
    if (!findUnitInField(nextState, endingPlayerId, card.instanceId)) continue;
    const hasVehicleUnit = units().some(
      (c) => isOwnVehicleFeatureUnit(nextState, endingPlayerId, c),
    );
    if (!hasVehicleUnit) {
      nextState = returnUnitToDeckShuffle(nextState, endingPlayerId, card.instanceId);
    }
  }
  return nextState;
}

/** RS-310【カラクリ忍法・角変化】でこのターン終了時に撃破されるユニットか。 */
function kakuhengeWillDestroy(state: GameState, playerId: PlayerId, card: CardInstance): boolean {
  return !!activeNamedEffect(card, "karakuri_ninpo_tsuno") && effectiveBp(state, playerId, card) >= 8000;
}

export const TURN_END_EXODUS_ORDER_EFFECT_ID = "turn_end_exodus_order";

/**
 * ルール: R-SIM-01 / faq-card-5 RS-310 — エグゾスの※とゴウライビートルの撃破は同時に発動するので、処理順はターンプレイヤーが選ぶ。
 * 順番で結果が変わる（撃破される車両しか残っていない）ときだけ選択を開く。
 */
function exodusOrderChoice(state: GameState, endingPlayerId: PlayerId): GameState | null {
  const player = state.players[endingPlayerId];
  const units = [...player.rush, ...player.battle];
  const exodus = units.find((c) => c.cardId === "RS-216");
  if (!exodus) return null;
  const vehicles = units.filter((c) => isOwnVehicleFeatureUnit(state, endingPlayerId, c));
  if (vehicles.length === 0) return null;
  const surviving = vehicles.filter((c) => !kakuhengeWillDestroy(state, endingPlayerId, c));
  if (surviving.length > 0) return null;
  const beetle = vehicles[0]!;
  return {
    ...state,
    pendingEffectChoice: {
      playerId: endingPlayerId,
      effectId: TURN_END_EXODUS_ORDER_EFFECT_ID,
      sourceCardId: "engine",
      kind: "select_unit",
      phasePlayerId: endingPlayerId,
      validInstanceIds: [exodus.instanceId, beetle.instanceId],
      selectedInstanceIds: [],
      optional: false,
    },
    activePlayer: endingPlayerId,
  };
}

/** 処理順の選択を確定する（先に処理するユニットを選ぶ）。 */
export function resolveTurnEndExodusOrder(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): GameState | null {
  const pending = state.pendingEffectChoice;
  const progress = state.turnEndProgress;
  if (!pending || pending.effectId !== TURN_END_EXODUS_ORDER_EFFECT_ID || !progress) return null;
  if (pending.playerId !== playerId || !pending.validInstanceIds.includes(instanceId)) return null;
  const chosen = findUnitInField(state, playerId, instanceId);
  return {
    ...state,
    pendingEffectChoice: undefined,
    turnEndProgress: { ...progress, exodusFirst: chosen?.card.cardId === "RS-216" },
  };
}

/** note_other_* nc ターン終了時効果を適用する。 */
function applyNoteOtherNcTurnEndEffects(
  state: GameState,
  endingPlayerId: PlayerId,
  skipExodus = false,
): GameState {
  let nextState = state;
  const player = () => nextState.players[endingPlayerId];
  const enemyId = opponent(endingPlayerId);

  const allUnits = () => [...player().rush, ...player().battle];

  for (const card of [...allUnits()]) {
    // Check card still in field each iteration (previous effects may have moved cards)
    if (!findUnitInField(nextState, endingPlayerId, card.instanceId)) continue;

    // RS-216: if no own 車両-featured unit, return to deck and shuffle
    if (card.cardId === "RS-216" && !skipExodus) {
      nextState = applyExodusTurnEnd(nextState, endingPlayerId);
    }

    // RS-281: if no own 女-featured unit, return to hand
    if (card.cardId === "RS-281") {
      const hasFemalUnit = allUnits().some((c) => {
        if (c.instanceId === card.instanceId) return false;
        return unitFeatures(nextState, endingPlayerId, c).includes("女");
      });
      if (!hasFemalUnit) {
        const bounced = bounceToHand(nextState, {
          playerId: endingPlayerId,
          instanceId: card.instanceId,
          fromZone: findUnitInField(nextState, endingPlayerId, card.instanceId)?.zone ?? "rush",
        });
        if (isBounced(bounced)) nextState = bounced.state;
      }
    }

    // XG2-101: if released → hold; if held → return to deck and shuffle
    if (card.cardId === "XG2-101") {
      if (card.commandHeld) {
        nextState = returnUnitToDeckShuffle(nextState, endingPlayerId, card.instanceId);
      } else {
        const loc = findUnitInField(nextState, endingPlayerId, card.instanceId);
        if (loc) {
          const p = nextState.players[endingPlayerId];
          const zone = [...p[loc.zone]];
          zone[loc.index] = { ...zone[loc.index]!, commandHeld: true };
          nextState = {
            ...nextState,
            ...updatePlayer(nextState, endingPlayerId, { ...p, [loc.zone]: zone }),
          };
        }
      }
    }

    // XG4-007: if own discard ≥ 5, destroy this
    if (card.cardId === "XG4-007") {
      const p = nextState.players[endingPlayerId];
      if (p.discard.length >= 5) {
        nextState = destroyUnitToDiscard(nextState, endingPlayerId, card.instanceId);
      }
    }
  }

  return nextState;
}

/**
 * RS-310 ゴウライビートル【カラクリ忍法・角変化】: 自分か相手がターンを終えるとき BP8000 以上なら撃破。
 * ルール: R-END-01 — 「ターンを終えるとき」はまだターン中なので「このターン」の修正込みで判定する（faq-card-5 RS-310 Q1）。
 */
function applyKakuhengeTurnEndDestroy(state: GameState): GameState {
  let nextState = state;
  for (const pid of ["player1", "player2"] as const) {
    const units = [...nextState.players[pid].rush, ...nextState.players[pid].battle];
    for (const card of units) {
      if (!activeNamedEffect(card, "karakuri_ninpo_tsuno")) continue;
      if (effectiveBp(nextState, pid, card) < 8000) continue;
      nextState = destroyUnitToDiscard(nextState, pid, card.instanceId);
    }
  }
  return nextState;
}

function turnEndBlocked(state: GameState): boolean {
  return !!state.winner || hasEndPhaseBlockingPending(state);
}

/** 選ぶことのない「ターンを終えるとき」の効果（RS-281 の手札に戻る・XG4-007 の撃破等）。 */
function applyAutomaticTurnEnd(
  state: GameState,
  endingPlayerId: PlayerId,
  exodusFirst: boolean,
  openDragonHarley: (s: GameState) => GameState,
): { state: GameState; logs: string[] } {
  let nextState = state;
  if (exodusFirst) nextState = applyExodusTurnEnd(nextState, endingPlayerId);
  nextState = applyOnTurnEndBattleEffects(nextState, endingPlayerId);
  nextState = applyKakuhengeTurnEndDestroy(nextState);
  // RS-372 X1マスク【チェンジパワー】: 自分がターンを終えるとき BP8000 以上なら撃破される。
  nextState = applyChangePowerTurnEnd(nextState, endingPlayerId);
  nextState = applyNoteOtherNcTurnEndEffects(nextState, endingPlayerId, exodusFirst);
  nextState = applyGegeruTurnEnd(nextState, endingPlayerId);
  // RK-094 ショッカー戦闘員バイク部隊の※（ビークルにライドしていなければ撃破される。rules/rk/rk5UnitEffects.ts）。
  nextState = applyRk5TurnEndDestroy(nextState, endingPlayerId);
  // RS-256 闇の戒律: 重ねたカードが3枚あれば自軍ユニットをすべて撃破し、これを捨札にする。
  nextState = applyDarkLawTurnEnd(nextState, endingPlayerId);
  nextState = applyTempDiscardAtTurnEnd(nextState, endingPlayerId);
  nextState = applyElectroBeamTurnEnd(nextState, endingPlayerId);
  nextState = applyOrochiTurnEnd(nextState, endingPlayerId);
  // RS-234【ウイングペンタクト】: アバレキラーからコンビネーションした「WB」の M ユニットは撃破される。
  for (const id of wingPentactUnitsToDestroy(nextState, endingPlayerId)) {
    const leave = applyUnitLeave(nextState, id, "discard", endingPlayerId);
    if (!("error" in leave)) nextState = leave.state;
  }
  const keywordEnd = applyKeywordTurnEndEffects(nextState, endingPlayerId);
  nextState = clearEnemyTurnDamageFlag(keywordEnd.state, endingPlayerId);
  // RS-288【ドラゴンハーレー】は、選ぶことのない効果でユニットが離れたあとの盤面で候補を決める。先に開くと、このあと捨札になる
  // XG2-087 ゴールドプラチナムだけが候補に残り、選べるカードが無くなって対戦が止まっていた（2026-12-26 の自己対戦）。
  nextState = openDragonHarley(nextState);
  // RS-371【マスキーリボン】の後半（相手が手札のユニットカードをラッシュエリアに出す。rules/legend1/set6AuditFixes.ts）。
  nextState = applySet6TurnEnd(nextState, endingPlayerId);
  return { state: nextState, logs: keywordEnd.logs };
}

/** このユニットが、選ぶことのない「ターンを終えるとき」の効果で動く先。場に残るなら null（XG2-055 変身一発 Q3 の処理順。rules/xg2/xg2cEffects.ts）。 */
function automaticTurnEndZone(state: GameState, endingPlayerId: PlayerId, instanceId: string): string | null {
  if (collectXg7TurnEndQueue(state, endingPlayerId).includes(`exile:${instanceId}`)) return "removed";
  if (collectXg4TurnEndQueue(state, endingPlayerId).some((entry) => entry.endsWith(`apollo:${instanceId}`))) return "discard";
  const after = applyAutomaticTurnEnd(state, endingPlayerId, false, (s) => s).state.players[endingPlayerId];
  if ([...after.rush, ...after.battle].some((c) => c.instanceId === instanceId)) return null;
  for (const zone of ["command", "discard", "hand", "power", "deck"] as const) if (after[zone].some((c) => c.instanceId === instanceId)) return zone;
  return "removed";
}

/**
 * TurnEnding リスナー本体: 「ターンを終えるとき」の常駐・バトル効果。
 * ルール: R-END-01 — まだ終えるプレイヤーのターン中に処理する。選択が開いたら進捗を
 * `turnEndProgress` に残して止まり、選択の解決後に同じ関数で再開する。
 */
export function resolveTurnEndingEffectsImpl(
  state: GameState,
  endingPlayerId: PlayerId,
): { state: GameState; logs: string[] } {
  let progress: TurnEndProgress =
    state.turnEndProgress?.endingPlayerId === endingPlayerId
      ? state.turnEndProgress
      : {
          endingPlayerId,
          residentQueue: collectTurnEndResidentQueue(state, endingPlayerId),
          restDone: false,
        };
  let nextState = state;
  const save = (s: GameState, logs: string[] = []) => ({
    state: { ...s, turnEndProgress: progress },
    logs,
  });
  const openDragonHarley = (s: GameState): GameState => {
    const opened = applyDragonHarleyTurnEnd(s, endingPlayerId, progress.dragonHarleyDone ?? []);
    const pending = opened.pendingEffectChoice;
    if (pending && pending !== s.pendingEffectChoice && pending.sourceCardId === "RS-288" && pending.sourceInstanceId) {
      progress = { ...progress, dragonHarleyDone: [...(progress.dragonHarleyDone ?? []), pending.sourceInstanceId] };
    }
    return opened;
  };

  const moveXg2LateOnce = (s: GameState): GameState => {
    if (progress.xg2LateDone) return s;
    progress = { ...progress, xg2LateDone: true };
    return moveXg2OwnFirstUnits(s, endingPlayerId);
  };

  while (progress.residentQueue.length > 0) {
    if (turnEndBlocked(nextState)) return save(nextState);
    const [entry, ...rest] = progress.residentQueue;
    progress = { ...progress, residentQueue: rest };
    nextState = resolveTurnEndResident(nextState, entry!, endingPlayerId);
  }
  if (turnEndBlocked(nextState)) return save(nextState);
  // RS-288【ドラゴンハーレー】が2枚以上あれば、1枚目の選択を解決したあと残りのコピーも1枚ずつ発動する。
  if (progress.restDone) {
    nextState = openDragonHarley(nextState);
    // RS-371【マスキーリボン】の後半は、選ぶことのない効果の中で RS-288【ドラゴンハーレー】・RK-231 等の選択が開いていると、まだ聞いていない
    // （2026-12-30: 聞かないままターンが終わっていた。一度聞いたら印を消すので、2回は聞かない）。
    if (!turnEndBlocked(nextState)) nextState = applySet6TurnEnd(nextState, endingPlayerId);
    return save(turnEndBlocked(nextState) ? nextState : moveXg2LateOnce(nextState));
  }
  // XG2-042・XG2-055 で出したユニットが自分の効果でも離れるなら、どちらを先に処理するかをターンプレイヤーが選ぶ（XG2-055 Q3・R-SIM-01）。
  if (!progress.xg2OrderDone) {
    const ask = openXg2TurnEndOrder(nextState, endingPlayerId, (id) => automaticTurnEndZone(nextState, endingPlayerId, id));
    if (ask) return save(ask);
    progress = { ...progress, xg2OrderDone: true };
  }
  // XG4-031 ロケットブースターで得た「手札に戻してもよい」（rules/xg4/xg4bEffects.ts）。同じときにそのユニットを場から離す効果
  // （XG7-041 の除外・XG4-007 の撃破等）と同時なので、順番はターンプレイヤーが決める（R-SIM-01）。先に聞けば、戻すなら先に手札に戻り、
  // 戻さないならほかの効果を受ける。
  if (!progress.rocketQueue) progress = { ...progress, rocketQueue: collectRocketReturns(nextState, endingPlayerId) };
  while ((progress.rocketQueue ?? []).length > 0) {
    const [entry, ...rest] = progress.rocketQueue!;
    progress = { ...progress, rocketQueue: rest };
    nextState = openRocketReturn(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RS-398【時間漂流者の送還】・RS-413【もの言わぬ石と化せ】（rules/legend1/set6NamedEffectsB.ts）。
  if (!progress.set6bQueue) progress = { ...progress, set6bQueue: collectSet6BTurnEndQueue(nextState, endingPlayerId) };
  while ((progress.set6bQueue ?? []).length > 0) {
    const [entry, ...rest] = progress.set6bQueue!;
    progress = { ...progress, set6bQueue: rest };
    nextState = openSet6BTurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RS-484【ハリーアップ！】（rules/legend1/set7NamedEffectsC.ts）。
  if (!progress.set7cQueue) progress = { ...progress, set7cQueue: collectSet7CTurnEndQueue(nextState, endingPlayerId) };
  while ((progress.set7cQueue ?? []).length > 0) {
    const [entry, ...rest] = progress.set7cQueue!;
    progress = { ...progress, set7cQueue: rest };
    nextState = openSet7CTurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RS-594【ガンパードガン】の後半（次の相手ターン、ターンを終えるとき。rules/legend1/set8NamedEffectsD.ts）。
  if (!progress.set8dQueue) progress = { ...progress, set8dQueue: collectSet8DTurnEndQueue(nextState, endingPlayerId) };
  while ((progress.set8dQueue ?? []).length > 0) {
    const [entry, ...rest] = progress.set8dQueue!;
    progress = { ...progress, set8dQueue: rest };
    nextState = openSet8DTurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RS-567【カラクリ忍法・消身の術】: 相手がそのターンを終えたとき（rules/legend1/set8NamedEffectsC.ts）。
  if (!progress.set8cQueue) progress = { ...progress, set8cQueue: collectSet8CTurnEndQueue(nextState, endingPlayerId) };
  while ((progress.set8cQueue ?? []).length > 0) {
    const [entry, ...rest] = progress.set8cQueue!;
    progress = { ...progress, set8cQueue: rest };
    nextState = openSet8CTurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // XP-026 仮面ライダーアクセルの※（加速のコマンドをホールドしてラッシュエリアに戻す。rules/legend1/otherLinesNamedEffects.ts）。
  if (!progress.otherLinesQueue) progress = { ...progress, otherLinesQueue: collectOtherLinesTurnEndQueue(nextState, endingPlayerId) };
  while ((progress.otherLinesQueue ?? []).length > 0) {
    const [entry, ...rest] = progress.otherLinesQueue!;
    progress = { ...progress, otherLinesQueue: rest };
    nextState = openOtherLinesTurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RK-095【ハリケーンダッシュ】・RK-103 の※（超変身に重ねる）（rules/rk/rk5UnitEffects.ts）。
  if (!progress.rk5Queue) progress = { ...progress, rk5Queue: collectRk5TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.rk5Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.rk5Queue!;
    progress = { ...progress, rk5Queue: rest };
    nextState = openRk5TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RK-153 仮面ライダーガオウ【車両強奪】（rules/rk/rk8UnitEffects.ts）。このターンのプレイヤーが戻せなかったユニットの記録はここで消す。
  if (!progress.rk8Queue) {
    nextState = clearRk8SeizedFor(nextState, endingPlayerId);
    progress = { ...progress, rk8Queue: collectRk8TurnEndQueue(nextState, endingPlayerId) };
  }
  while ((progress.rk8Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.rk8Queue!;
    progress = { ...progress, rk8Queue: rest };
    nextState = openRk8TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RK-205 仮面ライダーサイガの※（ラッシュエリアにあれば手札に戻してもよい。rules/rk/rk10UnitEffects.ts）。
  if (!progress.rk10Queue) progress = { ...progress, rk10Queue: collectRk10TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.rk10Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.rk10Queue!;
    progress = { ...progress, rk10Queue: rest };
    nextState = openRk10TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RK-216【ハート4―フロート】・RK-218【下級アンデッドを操る者】・RK-221／RK-222 の「ターンを終えるとき」（rules/rk/rk11UnitEffects.ts）。
  if (!progress.rk11Queue) progress = { ...progress, rk11Queue: collectRk11TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.rk11Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.rk11Queue!;
    progress = { ...progress, rk11Queue: rest };
    nextState = openRk11TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RK-258【猛毒腐食液】・RK-260【体内マグマ】の「自分がターンを終えるとき」（rules/rk/rk13UnitEffects.ts）。
  if (!progress.rk13Queue) progress = { ...progress, rk13Queue: collectRk13TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.rk13Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.rk13Queue!;
    progress = { ...progress, rk13Queue: rest };
    nextState = openRk13TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // RK-323【シャドウベール】の「自分がターンを終えるとき」（rules/rk/rk16UnitEffects.ts）。
  if (!progress.rk16Queue) progress = { ...progress, rk16Queue: collectRk16TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.rk16Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.rk16Queue!;
    progress = { ...progress, rk16Queue: rest };
    nextState = openRk16TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // XG7-041 ※（除外）・XG7-042【ライダー大戦の世界】の「自分がターンを終えるとき」（rules/xg7/xg7Effects.ts）。
  if (!progress.xg7Queue) progress = { ...progress, xg7Queue: collectXg7TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.xg7Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.xg7Queue!;
    progress = { ...progress, xg7Queue: rest };
    nextState = openXg7TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // XG1-052【ファイヤーストームアタック】（相手がターンを終えるとき）・XG1-053（自分がターンを終えるとき BP6000 以上なら撃破）（rules/xg1/xg1cEffects.ts）。
  if (!progress.xg1Queue) progress = { ...progress, xg1Queue: collectXg1TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.xg1Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.xg1Queue!;
    progress = { ...progress, xg1Queue: rest };
    nextState = openXg1TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // クロスギャザー ザ・ギガンティックタイタン XG6-005・XG6-011 の「ターン終了時」「ターンを終えるとき」（rules/xg6/xg6Hooks.ts）。
  if (!progress.xg6Queue) progress = { ...progress, xg6Queue: collectXg6TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.xg6Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.xg6Queue!;
    progress = { ...progress, xg6Queue: rest };
    nextState = openXg6TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // クロスギャザー ザ・ジェットアクセル XG4-031・XG4-039 の「自分がターンを終えるとき」（rules/xg4/xg4Effects.ts）。
  if (!progress.xg4Queue) progress = { ...progress, xg4Queue: collectXg4TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.xg4Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.xg4Queue!;
    progress = { ...progress, xg4Queue: rest };
    nextState = openXg4TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // XG2-042【ファイナルアタックライド】・XG2-055 変身一発で出したユニット（rules/xg2/xg2cEffects.ts）。
  // 処理順の選択（XG2-055 Q3）で止まったときは、解決後にもう一度呼ぶ（移動を済ませた後の呼び出しは何もしない）。
  if (!progress.xg2Done) {
    nextState = applyXg2TurnEnd(nextState, endingPlayerId);
    if (turnEndBlocked(nextState)) return save(nextState);
    progress = { ...progress, xg2Done: true };
  }
  // クロスギャザー ザ・Wインパクト XG3 の「自分がターンを終えるとき」（XG3-003・XG3-045・XG3-095 の置き換え等。rules/xg3/xg3Effects.ts）。
  if (!progress.xg3Queue) progress = { ...progress, xg3Queue: collectXg3TurnEndQueue(nextState, endingPlayerId) };
  while ((progress.xg3Queue ?? []).length > 0) {
    const [entry, ...rest] = progress.xg3Queue!;
    progress = { ...progress, xg3Queue: rest };
    nextState = openXg3TurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  // プロモーションカードの「ターンを終えるとき」（XP-029【まだよ…】。rules/promo/promoRegistry.ts）。
  if (!progress.promoQueue) progress = { ...progress, promoQueue: collectPromoTurnEndQueue(nextState, endingPlayerId) };
  while ((progress.promoQueue ?? []).length > 0) {
    const [entry, ...rest] = progress.promoQueue!;
    progress = { ...progress, promoQueue: rest };
    nextState = openPromoTurnEndEntry(nextState, endingPlayerId, entry!);
    if (turnEndBlocked(nextState)) return save(nextState);
  }
  if (!progress.exodusOrderAsked) {
    progress = { ...progress, exodusOrderAsked: true };
    const ask = exodusOrderChoice(nextState, endingPlayerId);
    if (ask) return save(ask);
  }
  // RS-360 ヘドリアン女王【宇宙で一番美しいのは誰？】: 敵軍ラッシュエリアの女王1体につき「女」の自軍ユニットを1体選び撃破する。
  if (progress.hedrianLeft === undefined) progress = { ...progress, hedrianLeft: hedrianBeautyCount(nextState, endingPlayerId) };
  while ((progress.hedrianLeft ?? 0) > 0) {
    progress = { ...progress, hedrianLeft: (progress.hedrianLeft ?? 0) - 1 };
    const ask = openHedrianBeautyChoice(nextState, endingPlayerId);
    if (ask) return save(ask);
  }
  progress = { ...progress, restDone: true };

  const automatic = applyAutomaticTurnEnd(nextState, endingPlayerId, progress.exodusFirst === true, openDragonHarley);
  nextState = automatic.state;
  if (!turnEndBlocked(nextState)) nextState = moveXg2LateOnce(nextState);
  return save(nextState, automatic.logs);
}
