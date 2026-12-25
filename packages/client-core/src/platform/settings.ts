// Typed settings and match records on top of any KeyValueStore.
import type { KeyValueStore } from "./interfaces";

export type Settings = {
  humanDeck: string;
  cpuDeck: string;
  cpuLevel: number;
  /** Who goes first in a CPU match: the player, the CPU, or a coin toss each match (default "random"). */
  firstPlayer?: FirstPlayerSetting;
  /** The match makes moves with only one answer for the player (app/assist.ts). Default on. */
  autoAssist?: boolean;
  /** The start phase (release, return, draw) runs on its own (app/assist.ts autoStart). Default on. */
  autoStart?: boolean;
  /** Order of the automatic start-phase steps (action types; app/assist.ts START_ORDERS). */
  startOrder?: string[];
};

export type FirstPlayerSetting = "human" | "cpu" | "random";
export const FIRST_PLAYER_SETTINGS: readonly FirstPlayerSetting[] = ["human", "cpu", "random"];

export type MatchRecord = {
  humanDeck: string;
  cpuDeck: string;
  /** The recipe's name when the CPU played one drawn at random (app/recipeDecks.ts): the engine does not know those decks. */
  cpuDeckName?: string;
  winner: string | null;
  turns: number;
  cpuMoves: number;
  avgThinkMs: number;
  maxThinkMs?: number;
  cpuLevel?: number;
  /** Set when the human side was played by the CPU (autoplay) at this level. */
  autoLevel?: number;
};

/**
 * Autoplay request (`rs.autoplay.v1`), written from outside the app (for example over FTP to
 * ux0:data/rangers-strike/rs.autoplay.v1.json on the Vita). The app plays `games` CPU-vs-CPU
 * matches from the title screen and records each one; `games` counts down as they finish.
 */
export type AutoplayRequest = {
  games: number;
  /** Level of the CPU on the human side (default 2). */
  humanLevel?: number;
  /** Level of the CPU opponent (default: the saved setting). */
  cpuLevel?: number;
};

/** A deck made in the deck builder. Deck ids for settings are `custom:<id>`. */
export type CustomDeck = {
  id: string;
  name: string;
  entries: { cardId: string; count: number }[];
  updatedAt: number;
};

export const CUSTOM_DECK_PREFIX = "custom:";

const SETTINGS_KEY = "rs.settings.v1";
const DECKS_KEY = "rs.decks.v1";
const RECORDS_KEY = "rs.records.v1";
const AUTOPLAY_KEY = "rs.autoplay.v1";
const PLAYER_KEY = "rs.player.v1";
const BOARD_KEY = "rs.board.v1";

/** An anonymous player id: 12 random base-36 characters, nothing about the person. */
export const PLAYER_ID_PATTERN = /^[0-9a-z]{12}$/;

function randomPlayerId(): string {
  const bytes = new Uint8Array(12);
  const c = (globalThis as { crypto?: { getRandomValues?(a: Uint8Array): Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

export class SettingsStore {
  constructor(private readonly store: KeyValueStore) {}

  get persistent(): boolean {
    return this.store.persistent;
  }

  /**
   * This device's anonymous player id, made on first use and kept with the settings. Game records carry it
   * so the developers can count players; it is random and says nothing about the person. Clearing the
   * browser's data (or a private window) gives a new one.
   */
  playerId(): string {
    const saved = this.store.get(PLAYER_KEY);
    if (saved && PLAYER_ID_PATTERN.test(saved)) return saved;
    const id = randomPlayerId();
    this.store.set(PLAYER_KEY, id);
    return id;
  }

  load(defaults: Settings): Settings {
    const raw = this.store.get(SETTINGS_KEY);
    if (!raw) return { ...defaults };
    try {
      const parsed = JSON.parse(raw) as Partial<Settings>;
      return {
        humanDeck: typeof parsed.humanDeck === "string" ? parsed.humanDeck : defaults.humanDeck,
        cpuDeck: typeof parsed.cpuDeck === "string" ? parsed.cpuDeck : defaults.cpuDeck,
        cpuLevel: typeof parsed.cpuLevel === "number" ? parsed.cpuLevel : defaults.cpuLevel,
        ...(FIRST_PLAYER_SETTINGS.includes(parsed.firstPlayer as FirstPlayerSetting)
          ? { firstPlayer: parsed.firstPlayer }
          : defaults.firstPlayer
            ? { firstPlayer: defaults.firstPlayer }
            : {}),
        ...(typeof parsed.autoAssist === "boolean" ? { autoAssist: parsed.autoAssist } : defaults.autoAssist !== undefined ? { autoAssist: defaults.autoAssist } : {}),
        ...(typeof parsed.autoStart === "boolean" ? { autoStart: parsed.autoStart } : defaults.autoStart !== undefined ? { autoStart: defaults.autoStart } : {}),
        ...(Array.isArray(parsed.startOrder) ? { startOrder: parsed.startOrder.map(String) } : defaults.startOrder ? { startOrder: defaults.startOrder } : {}),
      };
    } catch {
      return { ...defaults };
    }
  }

  save(settings: Settings): void {
    this.store.set(SETTINGS_KEY, JSON.stringify(settings));
  }

  records(): MatchRecord[] {
    try {
      const parsed = JSON.parse(this.store.get(RECORDS_KEY) ?? "[]");
      return Array.isArray(parsed) ? (parsed as MatchRecord[]) : [];
    } catch {
      return [];
    }
  }

  autoplay(): AutoplayRequest | null {
    try {
      const parsed = JSON.parse(this.store.get(AUTOPLAY_KEY) ?? "null") as AutoplayRequest | null;
      return parsed && typeof parsed.games === "number" && parsed.games > 0 ? parsed : null;
    } catch {
      return null;
    }
  }

  saveAutoplay(request: AutoplayRequest): void {
    this.store.set(AUTOPLAY_KEY, JSON.stringify(request));
  }

  addRecord(record: MatchRecord, keep = 20): void {
    const next = [record, ...this.records()].slice(0, keep);
    this.store.set(RECORDS_KEY, JSON.stringify(next));
  }

  /** Saved custom decks, newest first. */
  customDecks(): CustomDeck[] {
    try {
      const parsed = JSON.parse(this.store.get(DECKS_KEY) ?? "[]");
      return Array.isArray(parsed) ? (parsed as CustomDeck[]).sort((a, b) => b.updatedAt - a.updatedAt) : [];
    } catch {
      return [];
    }
  }

  saveCustomDeck(deck: CustomDeck): void {
    const next = [deck, ...this.customDecks().filter((d) => d.id !== deck.id)];
    this.store.set(DECKS_KEY, JSON.stringify(next));
  }

  /** The board editor's last board (app/boardEditor.ts EditorSave, checked there), or null. */
  boardDraft(): unknown {
    try {
      return JSON.parse(this.store.get(BOARD_KEY) ?? "null");
    } catch {
      return null;
    }
  }

  saveBoardDraft(draft: unknown): void {
    this.store.set(BOARD_KEY, JSON.stringify(draft));
  }

  deleteCustomDeck(id: string): void {
    this.store.set(DECKS_KEY, JSON.stringify(this.customDecks().filter((d) => d.id !== id)));
  }
}
