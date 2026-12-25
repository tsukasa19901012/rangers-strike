import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain Node script without types (shared with the web build)
import { loadCpuRecipes, packCpuRecipes, recipeName } from "../../../engine/scripts/cpuRecipes.mjs";
import { testEngine, testPlatform } from "../testing/engine";
import type { Platform } from "../platform/interfaces";
import { AppController } from "./controller";
import type { GameRecord } from "./gameRecord";
import { input } from "../input/actions";
import { drawDeck, parseRecipes, playableRecipes, RANDOM_CUSTOM_DECK, RANDOM_RECIPE_DECK, RANDOM_STARTER_DECK, RECIPE_DECK_PREFIX, type RecipeDeck } from "./recipeDecks";

// What the web build ships as dist/recipes.json, read as the app reads it.
const POOL: RecipeDeck[] = parseRecipes(JSON.parse(packCpuRecipes(loadCpuRecipes()) as string));

type Setup = { loadRecipes?: () => Promise<RecipeDeck[]>; random?: () => number; sent?: GameRecord[]; storage?: Platform["storage"] };

function open(setup: Setup = {}): AppController {
  const base = testPlatform();
  const platform: Platform = {
    ...base,
    ...(setup.storage ? { storage: setup.storage } : {}),
    ...(setup.random ? { random: setup.random } : {}),
    ...(setup.sent ? { sendGameRecord: (r) => setup.sent!.push(r) } : {}),
    assets: { ...base.assets, ...(setup.loadRecipes ? { loadRecipes: setup.loadRecipes } : {}) },
  };
  return new AppController({ platform, viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5 });
}

const settle = () => new Promise((r) => setTimeout(r, 0));

function playOut(app: AppController): void {
  for (let frame = 0; frame < 20000 && app.currentScreen === "match"; frame++) {
    if (!app.tick() && app.view().rows.length > 0) app.dispatch(input.confirm);
  }
}

describe("CPU のデッキ「ランダム」", () => {
  it("draws a recipe for each match (デッキレシピ), and names it in the records under an id of its own", async () => {
    const sent: GameRecord[] = [];
    const app = open({ loadRecipes: async () => POOL, sent });
    app.updateSettings({ cpuDeck: RANDOM_RECIPE_DECK });
    expect(app.matchSettings.cpuDeck).toBe(RANDOM_RECIPE_DECK);
    app.startMatch();
    // The recipes are not here yet: the title waits, and a second press starts nothing more.
    expect(app.currentScreen).toBe("loading");
    app.startMatch();
    await settle();
    expect(app.tick()).toBe(true);
    expect(app.currentScreen).toBe("match");
    const recipe = POOL.find((d) => `${RECIPE_DECK_PREFIX}${d.id}` === app.session!.options.cpuDeck)!;
    const cpu = app.session!.state.players.player2;
    const cards = Object.values(cpu).flatMap((zone) => (Array.isArray(zone) ? zone : [])).filter((c): c is { cardId: string } => typeof c === "object" && c !== null && "cardId" in c);
    expect(cards.map((c) => c.cardId).sort()).toEqual(recipe.entries.flatMap((e) => Array<string>(e.count).fill(e.cardId)).sort());
    expect(app.drawnDeckName).toBe(recipe.name);

    playOut(app);
    expect(app.currentScreen).toBe("result");
    // The replay needs the cards; the id is not custom:…, which the daily deck intake would take for a player's deck.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ cpuDeck: `recipe:${recipe.id}`, cpuDeckName: recipe.name });
    expect(sent[0]!.cpuCards).toHaveLength(recipe.entries.reduce((n, e) => n + e.count, 0));
    expect(app.recordDeckNames(app.matchRecords()[0]!).cpu).toBe(recipe.name);

    // The next match starts at once with another deck, and the setting stays ランダム.
    app.backToTitle();
    app.startMatch();
    expect(app.currentScreen).toBe("match");
    expect(app.session!.options.cpuDeck).not.toBe(`recipe:${recipe.id}`);
    expect(app.matchSettings.cpuDeck).toBe(RANDOM_RECIPE_DECK);
  }, 60_000);

  it("draws from the starters alone (スターター), another one each match", async () => {
    let n = 0;
    const app = open({ loadRecipes: async () => POOL, random: () => (n++ * 0.37) % 1 });
    app.updateSettings({ cpuDeck: RANDOM_STARTER_DECK });
    const drawn: string[] = [];
    for (let i = 0; i < 12; i++) {
      app.startMatch();
      expect(app.currentScreen).toBe("match");
      drawn.push(app.session!.options.cpuDeck);
      expect(app.drawnDeckName).toBe(testEngine.starterDecks[drawn.at(-1)!]!.name);
      app.leaveMatch();
    }
    for (const [i, id] of drawn.entries()) {
      expect(testEngine.ALL_STARTER_DECK_IDS).toContain(id);
      if (i > 0) expect(id).not.toBe(drawn[i - 1]);
    }
    expect(new Set(drawn).size).toBeGreaterThan(3);
    // A deck chosen by hand is not called a drawn one.
    app.updateSettings({ cpuDeck: "dekaranger" });
    app.startMatch();
    expect([app.session!.options.cpuDeck, app.drawnDeckName]).toEqual(["dekaranger", null]);
  });

  it("draws from the player's own decks alone (自作デッキ), skipping those that break the deck rules", () => {
    const app = open({ loadRecipes: async () => POOL });
    const before = app.matchSettings.cpuDeck;
    // No own deck yet: not offered.
    app.updateSettings({ cpuDeck: RANDOM_CUSTOM_DECK });
    expect(app.matchSettings.cpuDeck).toBe(before);
    const unfinished = app.saveSharedDeck("作りかけ", [{ cardId: "RS-001", count: 1 }]);
    app.updateSettings({ cpuDeck: RANDOM_CUSTOM_DECK });
    app.startMatch();
    expect(app.currentScreen).toBe("title");
    expect(app.notice).toMatch(/対戦に使える自作デッキがありません/);
    // One deck that can be played: that one every time.
    const one = app.saveSharedDeck("一つ目", POOL[0]!.entries);
    for (let i = 0; i < 2; i++) {
      app.startMatch();
      expect([app.session!.options.cpuDeck, app.drawnDeckName]).toEqual([`custom:${one.id}`, "一つ目"]);
      app.leaveMatch();
    }
    // Two: they take turns, and the unfinished one never comes.
    const two = app.saveSharedDeck("二つ目", POOL[1]!.entries);
    const drawn = Array.from({ length: 4 }, () => {
      app.startMatch();
      const id = app.session!.options.cpuDeck;
      app.leaveMatch();
      return id;
    });
    expect(drawn).toEqual([two, one, two, one].map((d) => `custom:${d.id}`));
    expect(drawn).not.toContain(`custom:${unfinished.id}`);
  });

  it("goes back to the title with a notice when the recipes cannot be loaded, and tries again on the next press", async () => {
    let tries = 0;
    const app = open({ loadRecipes: async () => (++tries < 3 ? Promise.reject(new Error("offline")) : POOL) });
    app.updateSettings({ cpuDeck: RANDOM_RECIPE_DECK });
    app.prefetchRecipes();
    await settle();
    expect(app.notice).toBe("");
    app.startMatch();
    await settle();
    expect(app.currentScreen).toBe("title");
    expect(app.notice).toMatch(/読み込めませんでした/);
    app.startMatch();
    await settle();
    expect(app.currentScreen).toBe("match");
  });

  it("does not pull the player out of the deck builder opened while the recipes load", async () => {
    const app = open({ loadRecipes: async () => POOL });
    app.updateSettings({ cpuDeck: RANDOM_RECIPE_DECK });
    app.startMatch();
    app.openDeckBuilder();
    await settle();
    expect(app.currentScreen).toBe("deck");
    expect(app.recipeCount).toBe(POOL.length);
  });

  it("is only for the CPU, and only where the shell has the recipes (not on Vita)", () => {
    const web = open({ loadRecipes: async () => POOL });
    const human = web.matchSettings.humanDeck;
    const vita = open();
    const before = vita.matchSettings.cpuDeck;
    for (const random of [RANDOM_RECIPE_DECK, RANDOM_STARTER_DECK]) {
      web.updateSettings({ humanDeck: random, cpuDeck: random });
      expect(web.matchSettings).toMatchObject({ humanDeck: human, cpuDeck: random });
      vita.updateSettings({ cpuDeck: random });
      expect(vita.matchSettings.cpuDeck).toBe(before);
    }
  });

  it("keeps ランダム in the saved settings, and falls back to a starter where it cannot be used", () => {
    const { storage } = testPlatform();
    open({ storage, loadRecipes: async () => POOL }).updateSettings({ cpuDeck: RANDOM_RECIPE_DECK });
    expect(open({ storage, loadRecipes: async () => POOL }).matchSettings.cpuDeck).toBe(RANDOM_RECIPE_DECK);
    expect(testEngine.ALL_STARTER_DECK_IDS).toContain(open({ storage }).matchSettings.cpuDeck);
  });

  it("can draw every recipe, and not the same one twice in a row", () => {
    const drawn = new Set(POOL.map((_, i) => drawDeck(POOL, (i + 0.5) / POOL.length)!.id));
    expect(drawn.size).toBe(POOL.length);
    expect(drawDeck(POOL, 0.999999999)!.id).toBe(POOL.at(-1)!.id);
    for (let i = 0; i < POOL.length; i++) expect(drawDeck(POOL, (i + 0.5) / POOL.length, POOL[i]!.id)!.id).not.toBe(POOL[i]!.id);
    expect(drawDeck([], 0.5)).toBeNull();
  });

  it("drops rows it cannot read, and recipes with cards this page's engine does not know", () => {
    expect(parseRecipes({})).toEqual([]);
    expect(parseRecipes([["a", "A", "RS-001*3,RS-002"], ["b", "B"], ["c", "C", "RS-001*x"], null])).toEqual([
      { id: "a", name: "A", entries: [{ cardId: "RS-001", count: 3 }, { cardId: "RS-002", count: 1 }] },
    ]);
    const future: RecipeDeck = { ...POOL[0]!, id: "future", entries: [...POOL[0]!.entries, { cardId: "ZZ-999", count: 1 }] };
    expect(playableRecipes([future, POOL[0]!], testEngine.deckApi)).toEqual([POOL[0]]);
  });
});

describe("the recipes the web version ships", () => {
  // The daily intake adds files to arena-decks and nothing else: every file there has to reach the pool.
  it("has every deck of arena-decks, so a newly imported one is in without another change", () => {
    const files = readdirSync(resolve(__dirname, "../../../engine/arena-decks")).filter((f) => f.endsWith(".json"));
    expect(POOL.map((d) => d.id).sort()).toEqual(files.map((f) => f.slice(0, -".json".length)).sort());
    expect(playableRecipes(POOL, testEngine.deckApi)).toHaveLength(files.length);
    for (const prefix of ["shared-", "record-", "blog-", "rstournament-", "wiki-"]) expect(POOL.some((d) => d.id.startsWith(prefix))).toBe(true);
  });

  it("shows deck names without article dates, build notes or the names of people", () => {
    expect(POOL.filter((d) => !d.name || /\d{4}-\d{2}-\d{2}|atwiki|原文/.test(d.name))).toEqual([]);
    const nameOf = (id: string) => POOL.find((d) => d.id === id)!.name;
    expect(nameOf("rstournament-39551963-1")).toBe("タイタントリロジー");
    expect(nameOf("wiki-1420")).toBe("青黒黄クライマックス刑事");
    expect(nameOf("blog-jimdo-ccrs-black")).toBe("黒単（CCRS大会 運営デッキ）");
    // Players' decks go by their cards; the names people gave the decks they shared show only with the switch on.
    expect(POOL.filter((d) => /^(shared|record)-/.test(d.id) && !/^プレイヤーのデッキ（.+）$/.test(d.name))).toEqual([]);
    const shared = { id: "shared-x", name: "人が付けた名前", entries: [{ cardId: "RS-110", count: 3 }] };
    expect(recipeName(shared)).toBe("プレイヤーのデッキ（デカピンク）");
    expect(recipeName(shared, { showSharedNames: true })).toBe("人が付けた名前");
  });

  // A deck that cannot start, or a CPU that stops on its first turn, would leave the player on a dead screen.
  const CHUNK = 100;
  const chunks = Array.from({ length: Math.ceil(POOL.length / CHUNK) }, (_, n) => [n * CHUNK, POOL.slice(n * CHUNK, (n + 1) * CHUNK)] as const);
  it.each(chunks)("every recipe starts a match in which the CPU plays its first turn (from %i)", async (from, decks) => {
    const problems: string[] = [];
    for (const [n, deck] of decks.entries()) {
      // Lets the test runner breathe.
      if (n % 10 === 0) await settle();
      let state = testEngine.createStarterGame({
        player1Starter: testEngine.ALL_STARTER_DECK_IDS[(from + n) % testEngine.ALL_STARTER_DECK_IDS.length]!,
        player2Starter: `${RECIPE_DECK_PREFIX}${deck.id}`,
        player2Deck: testEngine.deckApi.build(deck.entries),
        seed: from + n,
        firstPlayer: "player2",
      });
      let problem = "";
      for (let step = 0; step < 200 && state.activePlayer === "player2" && !state.winner && !problem; step++) {
        const player = testEngine.getActionPlayerId(state);
        const action = testEngine.pickCpuAction(state, player, 1) ?? testEngine.pickCpuFallbackAction(state, player);
        const result = action ? testEngine.applyAction(state, action) : null;
        if (result?.ok) state = result.state;
        else problem = action ? `${JSON.stringify(action)} was refused` : "no move";
      }
      if (!problem && state.activePlayer === "player2" && !state.winner) problem = "the first turn does not end";
      if (problem) problems.push(`${deck.id}: ${problem}`);
    }
    expect(problems).toEqual([]);
  }, 120_000);
});
