// A board shared from one match to another (web: the 共有 button). The payload is
// the whole GameState without card definitions (every client has the full
// catalog), plus what the receiving side needs to keep playing it.
import type { CpuLevel, GameState } from "../engineApi";
import type { GameSession } from "../session/session";

export const SHARE_VERSION = 1;

export type SharePayload = {
  v: typeof SHARE_VERSION;
  cpuLevel: CpuLevel;
  state: Omit<GameState, "definitions">;
  /**
   * The board at the start of the shared turn, so 巻き戻し on the shared board goes back to that start phase
   * (shares from 2026-12-16; older ones go back to the shared board itself). Its log is the first `logLength`
   * entries of the state's log, which the URL does not repeat.
   */
  turnStart?: Omit<GameState, "definitions" | "log"> & { logLength: number };
};

export function buildSharePayload(session: GameSession): SharePayload {
  const { definitions: _definitions, ...state } = session.state;
  const start = session.currentTurnStart()?.state;
  const sameLog = start && start.log.length <= state.log.length && start.log.every((entry: string, i: number) => entry === state.log[i]);
  if (!start || start === session.state || !sameLog) return { v: SHARE_VERSION, cpuLevel: session.options.cpuLevel, state };
  const { definitions: _d, log, ...rest } = start;
  return { v: SHARE_VERSION, cpuLevel: session.options.cpuLevel, state, turnStart: { ...rest, logLength: log.length } };
}

/** The shared turn's start as a board (null when the share has none or it does not fit the shared board). */
export function sharedTurnStart(payload: SharePayload): Omit<GameState, "definitions"> | null {
  const t = payload.turnStart;
  if (!t || typeof t !== "object") return null;
  const { logLength, ...rest } = t;
  const log = payload.state.log;
  if (!Array.isArray(log) || !Number.isInteger(logLength) || logLength < 0 || logLength > log.length) return null;
  const players = (rest as Partial<GameState>).players;
  if (!players || typeof players !== "object" || !players.player1 || !players.player2) return null;
  if (rest.turn !== payload.state.turn || rest.activePlayer !== payload.state.activePlayer) return null;
  return { ...rest, log: log.slice(0, logLength) };
}

/** Checks a decoded payload (it comes from a URL anyone can write). */
export function parseSharePayload(value: unknown): SharePayload | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Partial<SharePayload>;
  if (p.v !== SHARE_VERSION || !p.state || typeof p.state !== "object") return null;
  const players = (p.state as Partial<GameState>).players;
  if (!players || typeof players !== "object" || !players.player1 || !players.player2) return null;
  const level = Number(p.cpuLevel);
  const cpuLevel = (Number.isInteger(level) && level >= 1 && level <= 7 ? level : 2) as CpuLevel;
  return { v: SHARE_VERSION, cpuLevel, state: p.state, ...(p.turnStart && typeof p.turnStart === "object" ? { turnStart: p.turnStart } : {}) };
}
