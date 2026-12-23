// 盤面を作るツール（デバッグ用）の盤面データ: a GameState without definitions that is edited card by card, then played
// or shared like a board from the 共有 button (app/share.ts). Pure functions, no UI: every edit returns a new state, so
// undo is a list of states. Cards in a list are counted as the screen shows them, from the top (上から何枚目).
import type { CardDefinition, CardInstance, CpuLevel, EngineApi, GameState, PlayerId } from "../engineApi";
import { CPU, HUMAN } from "../engineApi";
import { SHARE_VERSION, type SharePayload } from "./share";
import { swapPlayers } from "../session/remoteView";

export type DraftState = SharePayload["state"];
export type DraftZone = "deck" | "hand" | "discard" | "power" | "command" | "rush" | "battle" | "operation" | "exile";
export type DraftPhase = GameState["phase"];

/** A list of cards: a player's zone, or the cards stacked under one card (`hostId`). */
export type ListRef = { player: PlayerId; zone: DraftZone } | { hostId: string };

export const DRAFT_ZONES: readonly DraftZone[] = ["battle", "rush", "command", "hand", "power", "discard", "operation", "exile", "deck"];
export const ZONE_NAMES: Record<DraftZone, string> = {
  deck: "山札",
  hand: "手札",
  discard: "捨札",
  power: "パワー",
  command: "コマンド",
  rush: "ラッシュ",
  battle: "バトル",
  operation: "常駐",
  exile: "除外",
};
/** Cards a command zone holds by the rules (engine COMMAND_ZONE_MAX). */
const COMMAND_MAX = 5;

/** How a card lies when it is put down: held (コマンド・ユニット・常駐) or face down (パワー = ダメージ, 重ね). */
export type Lie = { held?: boolean; faceDown?: boolean };

const isStack = (ref: ListRef): ref is { hostId: string } => "hostId" in ref;
const isField = (ref: ListRef): boolean => !isStack(ref) && (ref.zone === "battle" || ref.zone === "rush");
export const sameList = (a: ListRef, b: ListRef): boolean =>
  isStack(a) ? isStack(b) && a.hostId === b.hostId : !isStack(b) && a.player === b.player && a.zone === b.zone;

/** Lists whose newest card is the last of the array: shown from the top, so in reverse. */
const topIsLast = (ref: ListRef): boolean => isStack(ref) || ref.zone === "discard" || ref.zone === "exile";

/** A list with a top and a bottom (「一番上へ」); the others have a first and a last card. */
export const hasTop = (ref: ListRef): boolean => topIsLast(ref) || (!isStack(ref) && ref.zone === "deck");
/** Cards here can lie sideways (ホールド). */
export const canHold = (ref: ListRef): boolean => !isStack(ref) && ["battle", "rush", "command", "operation"].includes(ref.zone);
/** Cards here can be face down (a damage in the power zone, a hidden card under a unit). */
export const canFaceDown = (ref: ListRef): boolean => isStack(ref) || ref.zone === "power";
/** Cards here can have cards stacked under them. */
export const canStack = (ref: ListRef): boolean => isField(ref) || (!isStack(ref) && ref.zone === "operation");

function rawList(state: DraftState, ref: ListRef): CardInstance[] {
  if (isStack(ref)) return findCard(state, ref.hostId)?.card.stackedCards ?? [];
  return state.players[ref.player][ref.zone] ?? [];
}

/** The cards of a list as the screen shows them: from the top of a pile, from the left of a row. */
export function shownCards(state: DraftState, ref: ListRef): CardInstance[] {
  const cards = rawList(state, ref);
  return topIsLast(ref) ? [...cards].reverse() : cards;
}

function withList(state: DraftState, ref: ListRef, shown: readonly CardInstance[]): DraftState {
  const cards = topIsLast(ref) ? [...shown].reverse() : [...shown];
  if (isStack(ref)) {
    const host = findCard(state, ref.hostId);
    if (!host) return state;
    const { stackedCards: _old, ...rest } = host.card;
    return replaceCard(state, ref.hostId, cards.length ? { ...rest, stackedCards: cards } : rest);
  }
  const player = state.players[ref.player];
  let next = { ...player, [ref.zone]: cards };
  if (ref.zone === "power") {
    // 裏向きのパワーは受けたダメージ: the count follows the cards (a loaded board's difference, if any, stays).
    const down = (list: readonly CardInstance[]) => list.filter((c) => c.faceDown).length;
    next = { ...next, damage: Math.max(0, player.damage + down(cards) - down(player.power)) };
  }
  return { ...state, players: { ...state.players, [ref.player]: next } };
}

/** Where a card is: its list and its place in it as shown. */
export type CardPlace = { ref: ListRef; index: number; card: CardInstance };

export function findCard(state: DraftState, instanceId: string): CardPlace | null {
  for (const player of [HUMAN, CPU]) {
    for (const zone of DRAFT_ZONES) {
      const ref = { player, zone };
      const cards = shownCards(state, ref);
      for (let index = 0; index < cards.length; index++) {
        const card = cards[index]!;
        if (card.instanceId === instanceId) return { ref, index, card };
        const under = [...(card.stackedCards ?? [])].reverse();
        const at = under.findIndex((c) => c.instanceId === instanceId);
        if (at >= 0) return { ref: { hostId: card.instanceId }, index: at, card: under[at]! };
      }
    }
  }
  return null;
}

/** The player whose area a list is in. */
export function listPlayer(state: DraftState, ref: ListRef): PlayerId | null {
  if (!isStack(ref)) return ref.player;
  const host = findCard(state, ref.hostId);
  return host ? listPlayer(state, host.ref) : null;
}

function replaceCard(state: DraftState, instanceId: string, card: CardInstance): DraftState {
  const place = findCard(state, instanceId);
  if (!place) return state;
  const cards = [...shownCards(state, place.ref)];
  cards[place.index] = card;
  return withList(state, place.ref, cards);
}

/** Changes one card's own values (ホールド, 裏向き, BP…); undefined removes the value. */
export function updateCard(state: DraftState, instanceId: string, patch: Partial<CardInstance>): DraftState {
  const place = findCard(state, instanceId);
  if (!place) return state;
  const next: Record<string, unknown> = { ...place.card, ...patch };
  for (const key of Object.keys(patch)) if (next[key] === undefined) delete next[key];
  return replaceCard(state, instanceId, next as CardInstance);
}

/** A rider stands right after its vehicle; one whose vehicle is not in its area any more rides nothing. */
function settleRiders(state: DraftState): DraftState {
  let next = state;
  for (const player of [HUMAN, CPU]) {
    for (const zone of ["battle", "rush"] as const) {
      const cards = next.players[player][zone];
      if (!cards.some((c) => c.mountedOnInstanceId)) continue;
      const ids = new Set(cards.map((c) => c.instanceId));
      const riders = new Map<string, CardInstance>();
      const rest: CardInstance[] = [];
      for (const card of cards) {
        const on = card.mountedOnInstanceId;
        if (on && ids.has(on) && !riders.has(on)) riders.set(on, card);
        else if (on) {
          const { mountedOnInstanceId: _gone, ...walk } = card;
          rest.push(walk);
        } else rest.push(card);
      }
      const settled = rest.flatMap((card) => (riders.has(card.instanceId) ? [card, riders.get(card.instanceId)!] : [card]));
      if (settled.length !== cards.length || settled.some((c, i) => c !== cards[i])) next = withList(next, { player, zone }, settled);
    }
  }
  return next;
}

/** The card as it lies in `to`: only what still means something there stays with it. */
function landed(card: CardInstance, from: ListRef | null, to: ListRef, lie: Lie): CardInstance {
  const keep = from !== null && isField(from) && isField(to);
  const base: CardInstance = keep ? { ...card } : { instanceId: card.instanceId, cardId: card.cardId, ...(canStack(to) && card.stackedCards ? { stackedCards: card.stackedCards } : {}) };
  const held = lie.held ?? (from !== null && canHold(from) ? !!card.commandHeld : false);
  const down = lie.faceDown ?? (from !== null && canFaceDown(from) ? !!card.faceDown : false);
  delete base.commandHeld;
  delete base.faceDown;
  if (canHold(to) && held) base.commandHeld = true;
  if (canFaceDown(to) && down) base.faceDown = true;
  return base;
}

function insert(state: DraftState, ref: ListRef, index: number, card: CardInstance): DraftState {
  const cards = [...shownCards(state, ref)];
  cards.splice(Math.max(0, Math.min(cards.length, index)), 0, card);
  return withList(state, ref, cards);
}

/** A new card's instance id: the engine's own form (`RS-001-12`), a number no card on the board has. */
function newInstance(state: DraftState, cardId: string): CardInstance {
  let max = 0;
  const visit = (cards: readonly CardInstance[] | undefined) =>
    cards?.forEach((c) => {
      const n = Number(/(\d+)$/.exec(c.instanceId)?.[1] ?? 0);
      if (n > max) max = n;
      visit(c.stackedCards);
    });
  for (const player of [HUMAN, CPU]) for (const zone of DRAFT_ZONES) visit(state.players[player][zone]);
  return { instanceId: `${cardId}-${max + 1}`, cardId };
}

/** Why a card cannot be put into a list, or null: an area holds only units and vehicles (the engine fights with them). */
export function placeError(def: CardDefinition | undefined, ref: ListRef): string | null {
  if (!def) return "このカードは使えません";
  if (isField(ref) && def.type !== "unit" && def.type !== "vehicle") return "エリアにはユニットとビークルしか置けません";
  return null;
}

/** Puts a new copy of a card into a list, `index` cards from its top (or left end). */
export function addCard(state: DraftState, cardId: string, ref: ListRef, index: number, lie: Lie = {}): DraftState {
  return settleRiders(insert(state, ref, index, landed(newInstance(state, cardId), null, ref, lie)));
}

/**
 * Moves a card to `index` of a list (its place before the card itself is taken out, as the screen shows it). A vehicle
 * going to an area takes its rider along. Cards stacked under it stay with it in an area or 常駐 and go to the
 * discard pile anywhere else, as the rules have it when a unit leaves.
 */
export function moveCard(state: DraftState, instanceId: string, ref: ListRef, index: number, lie: Lie = {}): DraftState {
  const place = findCard(state, instanceId);
  if (!place) return state;
  // Under itself, or under a card that lies under it: nothing to do.
  if (isStack(ref) && (ref.hostId === instanceId || !findCard(state, ref.hostId))) return state;
  const rider = isField(place.ref) && isField(ref) ? shownCards(state, place.ref).find((c) => c.mountedOnInstanceId === instanceId) : undefined;
  const same = sameList(place.ref, ref);
  let at = index;
  if (same && place.index < index) at--;
  const owner = listPlayer(state, place.ref);
  let next = withList(state, place.ref, shownCards(state, place.ref).filter((c) => c.instanceId !== instanceId && (same || c.instanceId !== rider?.instanceId)));
  let card = landed(place.card, place.ref, ref, lie);
  if (card.mountedOnInstanceId && !same) {
    const { mountedOnInstanceId: _off, ...walk } = card;
    card = walk;
  }
  next = insert(next, ref, at, card);
  if (rider && !same) next = insert(next, ref, at + 1, landed(rider, place.ref, ref, {}));
  if (place.card.stackedCards?.length && !card.stackedCards && owner) {
    for (const under of place.card.stackedCards) next = insert(next, { player: owner, zone: "discard" }, 0, { instanceId: under.instanceId, cardId: under.cardId });
  }
  return settleRiders(next);
}

/** Takes a card (with everything stacked under it) off the board for good. */
export function removeCard(state: DraftState, instanceId: string): DraftState {
  const place = findCard(state, instanceId);
  if (!place) return state;
  return settleRiders(withList(state, place.ref, shownCards(state, place.ref).filter((c) => c.instanceId !== instanceId)));
}

/** One more of a card, right after it, lying the same way. */
export function copyCard(state: DraftState, instanceId: string): DraftState {
  const place = findCard(state, instanceId);
  if (!place) return state;
  return addCard(state, place.card.cardId, place.ref, place.index + 1, { held: !!place.card.commandHeld, faceDown: !!place.card.faceDown });
}

/** Swaps a card with its neighbour; a vehicle and its rider move as one. */
export function shiftCard(state: DraftState, instanceId: string, direction: -1 | 1): DraftState {
  const place = findCard(state, instanceId);
  if (!place) return state;
  const blocks: CardInstance[][] = [];
  for (const card of shownCards(state, place.ref)) {
    const last = blocks[blocks.length - 1];
    if (last && card.mountedOnInstanceId === last[0]!.instanceId) last.push(card);
    else blocks.push([card]);
  }
  const from = blocks.findIndex((b) => b.some((c) => c.instanceId === instanceId));
  const to = from + direction;
  if (to < 0 || to >= blocks.length) return state;
  [blocks[from], blocks[to]] = [blocks[to]!, blocks[from]!];
  return withList(state, place.ref, blocks.flat());
}

/** The vehicles in a unit's area that nobody rides. */
export function freeVehicles(state: DraftState, instanceId: string, defs: GameState["definitions"]): CardInstance[] {
  const place = findCard(state, instanceId);
  if (!place || !isField(place.ref) || defs[place.card.cardId]?.type !== "unit") return [];
  const cards = shownCards(state, place.ref);
  const ridden = new Set(cards.map((c) => c.mountedOnInstanceId));
  return cards.filter((c) => c.instanceId !== instanceId && defs[c.cardId]?.type === "vehicle" && !ridden.has(c.instanceId));
}

/** Puts a unit on a vehicle of its area, or takes it off (null). */
export function mount(state: DraftState, instanceId: string, vehicleId: string | null): DraftState {
  return settleRiders(updateCard(state, instanceId, { mountedOnInstanceId: vehicleId ?? undefined }));
}

/** The order of a list, shuffled with `random` (0 to 1). */
export function shuffleList(state: DraftState, ref: ListRef, random: () => number): DraftState {
  const cards = [...shownCards(state, ref)];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return withList(state, ref, cards);
}

/** Replaces a player's deck with every card of another deck; the cards already placed stay. */
export function setDeck(state: DraftState, player: PlayerId, cardIds: readonly string[]): DraftState {
  let next = withList(state, { player, zone: "deck" }, []);
  const deck: CardInstance[] = [];
  let n = Number(/(\d+)$/.exec(newInstance(next, "x").instanceId)![1]);
  for (const cardId of cardIds) deck.push({ instanceId: `${cardId}-${n++}`, cardId });
  next = withList(next, { player, zone: "deck" }, deck);
  return next;
}

// ---------------------------------------------------------------- turn and phase

export type Timing = { turn: number; activePlayer: PlayerId; phase: DraftPhase };

export const timingOf = (state: DraftState): Timing => ({ turn: state.turn, activePlayer: state.activePlayer, phase: state.phase });

/** What a card did this turn: gone once the board is set to another moment. */
const TURN_MARKS = [
  "mothershipHold", "paymentHeld", "activatedNcEffects", "battleCommandReleaseCost", "jointComboGrants", "jointComboGrantsKept", "battleActed",
  "icyPhantomDeckIndex", "shironLightUsedThisRush", "residentActivatedThisRush", "gegeruDiscardAtEnd", "tempDiscardAtTurnEnd", "electroBeamTurn", "xg7Turn", "hybridRevealed",
] as const satisfies readonly (keyof CardInstance)[];

/** A player with only the cards and the damage: nothing drawn, charged or used yet this turn. */
function plainPlayer(player: DraftState["players"][PlayerId]): DraftState["players"][PlayerId] {
  const clean = (cards: readonly CardInstance[] | undefined): CardInstance[] =>
    (cards ?? []).map((card) => {
      const next = { ...card };
      for (const key of TURN_MARKS) delete next[key];
      return next;
    });
  return {
    id: player.id,
    deck: clean(player.deck),
    hand: clean(player.hand),
    discard: clean(player.discard),
    power: clean(player.power),
    command: clean(player.command),
    rush: clean(player.rush),
    battle: clean(player.battle),
    operation: clean(player.operation),
    exile: clean(player.exile),
    commander: player.commander ?? [],
    damage: player.damage,
  };
}

/** Sets whose turn it is, its number and its phase. The turn starts afresh there: what was used this turn is forgotten. */
export function setTiming(state: DraftState, patch: Partial<Timing>): DraftState {
  const turn = Math.max(1, Math.min(99, Math.round(patch.turn ?? state.turn)));
  const activePlayer = patch.activePlayer ?? state.activePlayer;
  const other = activePlayer === HUMAN ? CPU : HUMAN;
  return {
    turn,
    activePlayer,
    // Turns alternate, so an odd turn is the first player's.
    firstPlayer: turn % 2 === 1 ? activePlayer : other,
    phase: patch.phase ?? state.phase,
    players: { player1: plainPlayer(state.players[HUMAN]), player2: plainPlayer(state.players[CPU]) },
    log: [],
    winner: null,
    ...(state.rngState !== undefined ? { rngState: state.rngState } : {}),
  };
}

/** True while the board's turn has been set here (not loaded part-way through a turn): its log is empty then. */
const timedHere = (state: DraftState): boolean => state.log.length === 0;

/** What the turn's player has already done when a turn is entered at `phase`. */
function turnFlags(state: DraftState, player: DraftState["players"][PlayerId]): Partial<DraftState["players"][PlayerId]> {
  const down = player.power.filter((c) => c.faceDown).length;
  const damage = { faceDownPowerAtTurnStart: down };
  if (player.id !== state.activePlayer) return { ...damage, ...(state.phase === "battle" ? { damageAtBattlePhaseStart: Math.max(player.damage, down) } : {}) };
  if (state.phase === "start") {
    // As the engine opens a start phase (rules/startPhase.ts initializeStartPhasePlayer).
    return {
      ...damage,
      hasDrawnThisStart: false,
      hasBonusDrawnThisStart: false,
      hasPaidEarthForceUpkeep: false,
      hasReleasedCommandsThisStart: !player.command.some((c) => c.commandHeld),
      hasReturnedBattleThisStart: player.battle.length === 0,
    };
  }
  return {
    ...damage,
    hasDrawnThisStart: true,
    hasReleasedCommandsThisStart: true,
    hasReturnedBattleThisStart: true,
    hasChargedThisTurn: state.phase !== "charge",
    ...(state.phase === "battle" ? { damageAtBattlePhaseStart: Math.max(player.damage, down) } : {}),
  };
}

/**
 * The same moment of the match from the other side: every zone, the damage, what lasts and whose turn it is change
 * places (the turn's number and phase stay). Twice gives the board back.
 */
export function swapSides(state: DraftState): DraftState {
  return swapPlayers(state);
}

// ---------------------------------------------------------------- making and loading boards

/** An empty board with both decks as they are drawn from: shuffled, nothing in hand (rush phase of turn 5, the human's). */
export function newBoard(engine: EngineApi, decks: Record<PlayerId, { starter?: string; cards?: CardDefinition[] }>, seed: number): DraftState {
  const { definitions: _defs, ...game } = engine.createStarterGame({
    player1Starter: decks.player1.starter,
    player2Starter: decks.player2.starter,
    player1Deck: decks.player1.cards,
    player2Deck: decks.player2.cards,
    seed,
    firstPlayer: HUMAN,
  });
  const undealt = (player: DraftState["players"][PlayerId]) => ({ ...player, deck: [...player.hand, ...player.deck], hand: [] });
  const players = { player1: undealt(game.players[HUMAN]), player2: undealt(game.players[CPU]) };
  return setTiming({ ...game, players }, { turn: 5, activePlayer: HUMAN, phase: "rush" });
}

/** Records of effects that last (they stay on a loaded board while its turn is not changed here). */
const LASTING = ["xg2", "xg3", "xg5", "xg6", "xg7", "set8cMeta", "set9cMeta", "set9aState", "rk8Seized", "extraTurns"] as const satisfies readonly (keyof DraftState)[];

/**
 * A board from a match or a shared URL as one to edit. An open choice, payment or reaction is closed (its answer would
 * name cards the edit may take away); an operation being resolved goes to the discard pile.
 */
export function loadBoard(state: DraftState): DraftState {
  let players = state.players;
  for (const { playerId, card } of state.resolvingOperations ?? []) {
    const player = players[playerId];
    players = { ...players, [playerId]: { ...player, discard: [...player.discard, { instanceId: card.instanceId, cardId: card.cardId }] } };
  }
  const next: DraftState = {
    turn: state.turn,
    activePlayer: state.activePlayer,
    firstPlayer: state.firstPlayer,
    phase: state.phase,
    players,
    log: state.log ?? [],
    winner: null,
    ...(state.rngState !== undefined ? { rngState: state.rngState } : {}),
  };
  const lasting = Object.fromEntries(LASTING.flatMap((key) => (state[key] === undefined ? [] : [[key, state[key]]])));
  return settleRiders({ ...next, ...lasting });
}

/** The board ready to play or share. 巻き戻し on it comes back to the board as made. */
export function draftPayload(state: DraftState, cpuLevel: CpuLevel): SharePayload {
  let ready = state;
  if (timedHere(state)) {
    const flagged = (player: PlayerId) => ({ ...state.players[player], ...turnFlags(state, state.players[player]) });
    ready = { ...state, players: { player1: flagged(HUMAN), player2: flagged(CPU) } };
  }
  const { log, ...start } = ready;
  return { v: SHARE_VERSION, cpuLevel, state: ready, turnStart: { ...start, logLength: log.length } };
}

/** What is unusual about the board (it can still be played). */
export function boardWarnings(state: DraftState, winDamage: number): string[] {
  const out: string[] = [];
  for (const [player, who] of [[HUMAN, "自分"], [CPU, "CPU"]] as const) {
    const p = state.players[player];
    if (p.damage >= winDamage) out.push(`${who}のダメージが${p.damage}点（${winDamage}点で負け）`);
    if (p.command.length > COMMAND_MAX) out.push(`${who}のコマンドが${p.command.length}枚（ルールでは${COMMAND_MAX}枚まで）`);
    if (p.deck.length === 0) out.push(`${who}の山札が0枚（次に引くと負け）`);
  }
  return out;
}

/** Checks a stored or pasted draft state enough to open it. */
export function isDraftState(value: unknown): value is DraftState {
  const s = value as Partial<DraftState> | null;
  if (!s || typeof s !== "object" || !s.players || typeof s.turn !== "number" || !Array.isArray(s.log)) return false;
  return [HUMAN, CPU].every((id) => {
    const p = s.players![id];
    return !!p && DRAFT_ZONES.every((zone) => (p[zone] === undefined && zone === "exile") || (Array.isArray(p[zone]) && p[zone]!.every((c) => typeof c?.instanceId === "string" && typeof c?.cardId === "string")));
  });
}
