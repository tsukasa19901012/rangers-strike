import { shuffleCards as shuffleDeckCards } from "../core/deckShuffle";
import { noteLeftZone } from "./zoneTransits";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { registerChoiceRefresher, registerWaitingChoiceRefresher, type ChoiceRefresher } from "./choiceRefreshers";
import { COMMAND_ZONE_MAX } from "../types/game";
import { cardName, getDefinition } from "../core/catalog";
import { sameCardName } from "../core/cardNames";
import { findInZone, leaveCommandZone, opponent, removeAt, updatePlayer } from "../core/helpers";
import { getCardDslDocument } from "../dsl/effectLookup";
import {
  startGaroaGrudgeChoice,
  startMereChameleonChoice,
  startSilverBlazerChoice,
} from "./pendingChoices";

function shuffleDeck(deck: CardInstance[]): CardInstance[] {
  return shuffleDeckCards(deck);
}

function cardHasKeyword(cardId: string, keyword: string): boolean {
  const doc = getCardDslDocument(cardId);
  return (
    doc?.effects?.some((effect) =>
      effect.effects.some((p) => p.type === "grant_keyword" && p.keyword === keyword),
    ) ?? false
  );
}

function playerHasMereChameleonOnField(state: GameState, playerId: PlayerId): string | null {
  const player = state.players[playerId];
  for (const card of [...player.rush, ...player.battle]) {
    if (card.cardId === "RS-504") return card.cardId;
    if (cardHasKeyword(card.cardId, "while_in_field_ally_enter_mere_chameleon")) {
      return card.cardId;
    }
  }
  return null;
}

/** RS-504: 臨獣カメレオン拳 — 味方バトル進入時。 */
export function tryMereChameleonOnAllyEnterBattle(
  state: GameState,
  playerId: PlayerId,
  entering: CardInstance,
  phasePlayerId: PlayerId,
): GameState {
  if (entering.cardId === "RS-504") return state;
  const name = cardName(state.definitions, entering.cardId);
  // ルール: R-ERR-RS504 — 「メレ」は「獣人メレ」の読み替え。除外は「獣人メレ」（同名カード）だけ。
  if (sameCardName(name, "獣人メレ")) return state;

  const sourceCardId = playerHasMereChameleonOnField(state, playerId);
  if (!sourceCardId) return state;

  // ルール: R-CONT-01 — 獣人メレが2体以上あれば、それぞれの【臨獣カメレオン拳】が発動する。2体目からは、前の効果を
  // 解決したあとで（コマンドゾーンの状態に合わせて）選択を作り直す（refreshOnOpen）。
  const params = {
    playerId,
    effectId: "kamereon_ken",
    sourceCardId,
    sourceInstanceId: entering.instanceId,
    phasePlayerId,
  };
  const sources = countMereChameleonSources(state, playerId);
  const withChoice = startMereChameleonChoice(state, params);
  if (!withChoice?.pendingEffectChoice || sources < 2) return withChoice ?? state;
  let resume: PendingEffectChoice | undefined;
  for (let i = 1; i < sources; i += 1) {
    resume = {
      ...params,
      kind: "select_command",
      validInstanceIds: [],
      optional: true,
      refreshOnOpen: { key: MERE_CHAMELEON_REFRESH_KEY },
      resumeChoice: resume,
    };
  }
  return { ...withChoice, pendingEffectChoice: { ...withChoice.pendingEffectChoice, resumeChoice: resume } };
}

const MERE_CHAMELEON_REFRESH_KEY = "mere_chameleon_again";

function countMereChameleonSources(state: GameState, playerId: PlayerId): number {
  const player = state.players[playerId];
  return [...player.rush, ...player.battle].filter((card) =>
    cardHasKeyword(card.cardId, "while_in_field_ally_enter_mere_chameleon"),
  ).length;
}

const refreshMereChameleon: ChoiceRefresher = (state, choice) => {
  const opened = startMereChameleonChoice(state, {
    playerId: choice.playerId,
    effectId: "kamereon_ken",
    sourceCardId: choice.sourceCardId,
    sourceInstanceId: choice.sourceInstanceId,
    phasePlayerId: choice.phasePlayerId,
  });
  if (!opened?.pendingEffectChoice) return null;
  return { ...opened.pendingEffectChoice, resumeChoice: choice.resumeChoice };
};
registerChoiceRefresher(MERE_CHAMELEON_REFRESH_KEY, refreshMereChameleon);
// RM-017 オメデトロフィーで置いたコマンドも手札に戻せる（同時に誘発した効果の後で開くときの盤面から選ぶ。R-SIM-01）。
registerWaitingChoiceRefresher("kamereon_ken", refreshMereChameleon);

/**
 * RS-633: ※自軍スタートフェイズを終えるとき、このユニットがリリース状態ならホールドし、ホールド状態なら捨札にする。
 * ルール: R-ERR-RS633 — 対象は場（ラッシュ／バトルエリア）のこのユニット。終える時点の状態で1回だけ判定する
 * （ホールドした同じスタートフェイズ中に捨札にはならない: atwiki/page-1529 Q1）。
 */
export function applyMegaSilverStartEndToggle(
  state: GameState,
  playerId: PlayerId,
): GameState {
  const player = state.players[playerId];
  const isTarget = (card: CardInstance) =>
    card.cardId === "RS-633" || cardHasKeyword(card.cardId, "start_end_command_toggle_hold_discard");
  const discarded: CardInstance[] = [];
  let changed = false;
  const toggle = (zone: CardInstance[]): CardInstance[] =>
    zone.flatMap((card) => {
      if (!isTarget(card)) return [card];
      changed = true;
      if (!card.commandHeld) return [{ ...card, commandHeld: true, mothershipHold: false }];
      const { commandHeld: _h, mothershipHold: _m, mountedOnInstanceId: _r, ...rest } = card;
      discarded.push(rest as CardInstance);
      return [];
    });
  const rush = toggle(player.rush);
  const battle = toggle(player.battle);
  if (!changed) return state;
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      rush,
      battle,
      discard: [...player.discard, ...discarded],
    }),
  };
}

function splitDeckForPlayer(state: GameState, playerId: PlayerId): GameState {
  const player = state.players[playerId];
  if (player.deck.length < 2) return state;

  const pileA: CardInstance[] = [];
  const pileB: CardInstance[] = [];
  for (let i = 0; i < player.deck.length; i += 1) {
    const card = player.deck[i]!;
    if (i % 2 === 0) pileA.push(card);
    else pileB.push(card);
  }
  const chosen = pileA.length >= pileB.length ? pileA : pileB;
  const rejected = pileA.length >= pileB.length ? pileB : pileA;

  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      deck: shuffleDeck(chosen),
      discard: [...player.discard, ...rejected],
    }),
  };
}

/** RS-580: 全てを飲み込む飢餓 — ラッシュ時に双方の山札を2分割。 */
export function applyHungerGodOnRush(
  state: GameState,
  rusherPlayerId: PlayerId,
): GameState {
  const enemyId = opponent(rusherPlayerId);
  let next = splitDeckForPlayer(state, rusherPlayerId);
  next = splitDeckForPlayer(next, enemyId);
  return next;
}

/**
 * RS-580: ユニットでなくなるとき、各プレイヤー捨札を山札に戻してシャッフル。
 * ※はユニットでなくなる「とき」に実行するので、捨札になる途中のン・マ自身（keepInstanceIds）は山札に戻さず
 * 捨札に残る（faq-card-8 RS-580: テキストを実行してから捨札になる）。
 */
export function applyHungerGodCeaseShuffle(
  state: GameState,
  keepInstanceIds: readonly string[] = [],
): GameState {
  let next = state;
  for (const playerId of ["player1", "player2"] as const) {
    const player = next.players[playerId];
    const kept = player.discard.filter((c) => keepInstanceIds.includes(c.instanceId));
    const returned = player.discard.filter((c) => !keepInstanceIds.includes(c.instanceId));
    if (returned.length === 0) continue;
    next = {
      ...next,
      ...updatePlayer(next, playerId, {
        ...player,
        deck: shuffleDeck([...player.deck, ...returned]),
        discard: kept,
      }),
    };
    // 同じ処理で捨札に置かれたばかりのカード（使ったカウンター等）も「捨札に置かれた」と数える。
    next = noteLeftZone(next, playerId, "discard", returned);
  }
  return next;
}

export function applyGaroaGrudgeEnterBattle(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  if (state.activePlayer !== playerId) return state;
  const withChoice = startGaroaGrudgeChoice(state, {
    playerId,
    effectId: "no_e58fa4",
    sourceCardId: "RS-277",
    sourceInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}

export function applySilverBlazerEnterBattle(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  if (state.activePlayer !== playerId) return state;
  const withChoice = startSilverBlazerChoice(state, {
    playerId,
    effectId: "shirubabureiza",
    sourceCardId: "RS-633",
    sourceInstanceId,
    phasePlayerId,
  });
  return withChoice ?? state;
}

/** 捨札からコマンドゾーンへ（RS-504 枝）。 */
export function applyMereChameleonDiscardToCommand(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): GameState | null {
  const player = state.players[playerId];
  if (player.command.length >= COMMAND_ZONE_MAX) return null;
  const found = findInZone(player, "discard", instanceId);
  if (!found) return null;
  const [, discard] = removeAt(player.discard, found.index);
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      discard,
      command: [...player.command, { ...found.card, commandHeld: false }],
    }),
  };
}

/** 敵コマンド/パワー(表)のレッドユニットを敵ラッシュへ（RS-277）。 */
export function applyGaroaRedToEnemyRush(
  state: GameState,
  enemyId: PlayerId,
  instanceId: string,
): GameState | null {
  const enemy = state.players[enemyId];
  const cmdFound = findInZone(enemy, "command", instanceId);
  if (cmdFound) {
    const [, command] = removeAt(enemy.command, cmdFound.index);
    return {
      ...state,
      ...updatePlayer(state, enemyId, {
        ...enemy,
        command,
        rush: [...enemy.rush, leaveCommandZone(cmdFound.card)],
      }),
    };
  }
  const pwrFound = findInZone(enemy, "power", instanceId);
  if (pwrFound && !pwrFound.card.faceDown) {
    const [, power] = removeAt(enemy.power, pwrFound.index);
    return {
      ...state,
      ...updatePlayer(state, enemyId, {
        ...enemy,
        power,
        rush: [...enemy.rush, pwrFound.card],
      }),
    };
  }
  return null;
}
