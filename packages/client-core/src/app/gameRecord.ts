// The record of a finished match (web: sent to api/share.js when the match ends, read back by
// apps/web-pocket/scripts/list-game-records.mjs). Seed, decks and every applied action replay the
// whole match with the engine, so the CPU's losses to people can be looked at move by move.
import type { CpuLevel, GameAction, PlayerId } from "../engineApi";
import type { GameSession } from "../session/session";

export const GAME_RECORD_VERSION = 1;

/** Longest deck name kept in a record (the deck builder's names are short; this only bounds odd input). */
export const RECORD_DECK_NAME_MAX = 40;

function deckName(name: string | undefined): string | undefined {
  const trimmed = name && Array.from(name.trim()).slice(0, RECORD_DECK_NAME_MAX).join("");
  return trimmed ? trimmed : undefined;
}

export type GameRecord = {
  v: typeof GAME_RECORD_VERSION;
  /** When the match ended (ms since epoch). */
  at: number;
  seed: number;
  cpuLevel: CpuLevel;
  /** Starter ids, the custom deck's id (custom:...), or for the CPU a recipe drawn at random (recipe:..., app/recipeDecks.ts). */
  humanDeck: string;
  cpuDeck: string;
  /** Card ids of a custom deck in the order the session built it (the shuffle depends on the order). */
  humanCards?: string[];
  cpuCards?: string[];
  /**
   * The name the player gave a custom deck, so the developers can tally decks by name
   * (list-game-records.mjs). Only in the private record store: the daily deck intake into the public
   * repository (import-record-decks.ts) never copies it.
   */
  humanDeckName?: string;
  cpuDeckName?: string;
  /** The player's anonymous id (platform/settings.ts playerId), to count players. Not in the public repository either. */
  player?: string;
  /** Who took the first turn (records before 2026-12 have none: player1, the human, went first). */
  firstPlayer?: PlayerId;
  /**
   * The person picked 合体 materials when an effect brought out a fusion unit (engine GameState.fusionPickPlayers,
   * from 2026-12-16). A replay sets the same before the first action; records without it decided them automatically.
   */
  fusionPick?: true;
  winner: PlayerId | null;
  turns: number;
  actions: GameAction[];
};

/**
 * The record of the session's match, or null when it cannot be replayed (a shared board, autoplay, not over)
 * or 巻き戻し was used (2026-12-16: such matches are not recorded).
 */
export function buildGameRecord(session: GameSession, at: number, player?: string): GameRecord | null {
  const o = session.options;
  if (!session.actions || o.humanLevel || !session.winner || session.rewound) return null;
  const ids = (cards: typeof o.humanCards) => cards?.map((c) => c.id);
  return {
    v: GAME_RECORD_VERSION,
    at,
    seed: o.seed,
    cpuLevel: o.cpuLevel,
    humanDeck: o.humanDeck,
    cpuDeck: o.cpuDeck,
    ...(o.humanCards ? { humanCards: ids(o.humanCards) } : {}),
    ...(o.cpuCards ? { cpuCards: ids(o.cpuCards) } : {}),
    ...(o.humanCards && deckName(o.humanDeckName) ? { humanDeckName: deckName(o.humanDeckName) } : {}),
    ...(o.cpuCards && deckName(o.cpuDeckName) ? { cpuDeckName: deckName(o.cpuDeckName) } : {}),
    ...(player ? { player } : {}),
    firstPlayer: session.state.firstPlayer,
    ...(session.state.fusionPickPlayers?.length ? { fusionPick: true as const } : {}),
    winner: session.winner,
    turns: session.state.turn,
    actions: session.actions,
  };
}

/** Checks a decoded record (it comes from the network). */
export function parseGameRecord(value: unknown): GameRecord | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Partial<GameRecord>;
  if (r.v !== GAME_RECORD_VERSION || typeof r.seed !== "number" || !Array.isArray(r.actions)) return null;
  if (typeof r.humanDeck !== "string" || typeof r.cpuDeck !== "string") return null;
  return r as GameRecord;
}
