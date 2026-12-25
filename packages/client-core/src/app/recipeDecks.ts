// CPU 戦の CPU のデッキ「ランダム」: another deck each match, drawn from the collected recipes (blogs, tournaments,
// atwiki, players' decks… — packages/engine/arena-decks), from the starters, or from the player's own decks. The shell
// hands the recipes over (AssetLoader.loadRecipes); a shell without them (Vita) does not offer ランダム.
import type { DeckApi, DeckEntry } from "../engineApi";

export type RecipeDeck = { id: string; name: string; entries: DeckEntry[] };

/** `Settings.cpuDeck` for a deck drawn anew each match, and what the title calls it. */
export const RANDOM_RECIPE_DECK = "random:recipe";
export const RANDOM_STARTER_DECK = "random:starter";
export const RANDOM_CUSTOM_DECK = "random:custom";
export const RANDOM_DECK_LABELS: Readonly<Record<string, string>> = {
  [RANDOM_RECIPE_DECK]: "ランダム（デッキレシピ）",
  [RANDOM_STARTER_DECK]: "ランダム（スターター）",
  [RANDOM_CUSTOM_DECK]: "ランダム（自作デッキ）",
};

/**
 * Deck ids of recipes in the match records: `recipe:<arena-decks id>`. Not `custom:`, so the daily deck intake
 * (packages/engine/scripts/import-record-decks.ts) does not take a recipe the CPU played for a player's new deck.
 */
export const RECIPE_DECK_PREFIX = "recipe:";

/** Reads the packed list (packages/engine/scripts/cpuRecipes.mjs packCpuRecipes); anything malformed is dropped. */
export function parseRecipes(value: unknown): RecipeDeck[] {
  if (!Array.isArray(value)) return [];
  const decks: RecipeDeck[] = [];
  for (const row of value as unknown[]) {
    if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "string" || typeof row[2] !== "string") continue;
    const entries = row[2].split(",").map((part) => {
      const [cardId, count] = part.split("*");
      return { cardId: cardId!, count: count === undefined ? 1 : Number(count) };
    });
    if (entries.every((e) => e.cardId && Number.isInteger(e.count) && e.count > 0)) decks.push({ id: row[0], name: row[1], entries });
  }
  return decks;
}

/** The recipes this engine can play: the deck rules hold and every card is known (the list can be newer than a page left open). */
export function playableRecipes(decks: readonly RecipeDeck[], deckApi: DeckApi): RecipeDeck[] {
  return decks.filter((d) => deckApi.validate(d.entries).ok);
}

/** One deck at random, not the one just played unless it is the only one (`random` in [0, 1)). */
export function drawDeck<T extends { id: string }>(decks: readonly T[], random: number, lastId?: string | null): T | null {
  const others = decks.length > 1 ? decks.filter((d) => d.id !== lastId) : decks;
  return others[Math.min(others.length - 1, Math.floor(random * others.length))] ?? null;
}
