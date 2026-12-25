// CPU 戦の CPU のデッキ「ランダム」: another deck each match, drawn from the collected recipes (blogs, tournaments,
// atwiki, players' decks… — packages/engine/arena-decks), from the starters, or from the player's own decks. The shell
// hands the recipes over (AssetLoader.loadRecipes); a shell without them (Vita) does not offer ランダム.
import type { DeckApi, DeckEntry } from "../engineApi";
import { DECK_NAME_MAX } from "./deckBuilder";

/** A recipe has no name here: after the match its cards are shown, not what somebody called it (2026-12-25). */
export type RecipeDeck = { id: string; entries: DeckEntry[] };

/** `Settings.cpuDeck` for a deck drawn anew each match, and what the title calls it. */
export const RANDOM_RECIPE_DECK = "random:recipe";
export const RANDOM_STARTER_DECK = "random:starter";
export const RANDOM_CUSTOM_DECK = "random:custom";
export const RANDOM_DECK_LABELS: Readonly<Record<string, string>> = {
  [RANDOM_RECIPE_DECK]: "みんなのデッキからランダム",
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
    if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "string") continue;
    const entries = row[1].split(",").map((part) => {
      const [cardId, count] = part.split("*");
      return { cardId: cardId!, count: count === undefined ? 1 : Number(count) };
    });
    if (entries.every((e) => e.cardId && Number.isInteger(e.count) && e.count > 0)) decks.push({ id: row[0], entries });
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

/**
 * What a recipe is called once it is saved as the player's own deck: after its two most played cards, so that several
 * can be told apart in the list. Cut to what a deck name holds, with room for the number a second one of the same name gets.
 */
export function recipeDeckName(entries: readonly DeckEntry[], cardName: (id: string) => string): string {
  const top = [...entries].sort((a, b) => b.count - a.count).slice(0, 2).map((e) => cardName(e.cardId));
  const max = DECK_NAME_MAX - 2;
  const names = [`レシピ（${top.join("・")}）`, `レシピ（${top[0]}）`];
  return names.find((n) => n.length <= max) ?? `${names[1]!.slice(0, max - 1)}…`;
}
