// Browser implementations of the client-core platform seams.
import { MemoryKeyValueStore, heapOrEstimateProbe, parseRecipes, type KeyValueStore, type Platform, type RecipeDeck } from "@rangers-strike/client-core";
import { engine } from "./engine";
import { sendGameRecord } from "./share";

type BrowserGlobals = {
  performance?: { now?: () => number; memory?: { usedJSHeapSize?: number } };
  console?: { log?: (...args: unknown[]) => void };
  navigator?: { vibrate?: (ms: number) => boolean };
  localStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; key(i: number): string | null; length: number };
};
const g = globalThis as unknown as BrowserGlobals;

/** Saves (settings, custom decks, records) live in localStorage; private windows fall back to memory. */
function createStorage(): KeyValueStore {
  const ls = g.localStorage;
  if (ls) {
    try {
      ls.setItem("rs.probe", "1");
      ls.removeItem("rs.probe");
      return {
        persistent: true,
        get: (k) => ls.getItem(k),
        set: (k, v) => {
          try {
            ls.setItem(k, v);
          } catch {
            g.console?.log?.(`[rs-web] save failed: ${k}`);
          }
        },
        remove: (k) => ls.removeItem(k),
        keys: () => Array.from({ length: ls.length }, (_, i) => ls.key(i) ?? "").filter(Boolean),
      };
    } catch {
      // storage blocked
    }
  }
  return new MemoryKeyValueStore();
}

/** The collected recipes for the CPU's ランダム: a file of its own, so a visit that never uses them does not load it. */
async function loadRecipes(): Promise<RecipeDeck[]> {
  const res = await fetch("/recipes.json", { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`recipes.json: ${res.status}`);
  return parseRecipes(await res.json());
}

const now = g.performance?.now ? () => g.performance!.now!() : () => Date.now();

export const webPlatform: Platform = {
  name: "web",
  clock: now,
  log: (line) => g.console?.log?.(`[rs-web] ${line}`),
  memory: heapOrEstimateProbe(() => g.performance?.memory?.usedJSHeapSize ?? null),
  storage: createStorage(),
  assets: {
    loadMatchData: () => engine,
    loadRecipes,
    chunks: () => [{ id: "full-playable", cardIds: engine.deckApi.cards.map((c) => c.id) }],
    cardImage: (cardId) => `cards/${cardId}.jpg`,
    fontStrategy: "baked-atlas",
  },
  sendGameRecord: (record) => void (globalThis === (record as unknown) && sendGameRecord(record)), // never sends
};

/** A short buzz where the browser can (Android Chrome); a no-op elsewhere (iPhone Safari has no vibrate). */
export function vibrate(ms: number): void {
  try {
    g.navigator?.vibrate?.(ms);
  } catch {
    // blocked (no user activation yet) or unsupported
  }
}
