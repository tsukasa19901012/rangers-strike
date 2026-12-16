import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { hitTestDeck } from "../input/devices";
import { starterDecks } from "@rangers-strike/cards";
import { testPlatform } from "../testing/engine";
import { computeWebDeckGeometry } from "../view/webGui";

const VITA = { width: 480, height: 272 };

function openBuilder() {
  const app = new AppController({ platform: testPlatform(), viewport: VITA, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true });
  app.dispatch(input.select(4, true));
  expect(app.currentScreen).toBe("deck");
  return app;
}

function pickMenu(app: AppController, label: RegExp) {
  const menu = app.view().deck!.menu!;
  for (let guard = 0; guard < 200; guard++) {
    const row = app.view().deck!.menu!.rows.find((r) => r.selected)!;
    if (label.test(row.text)) {
      app.dispatch(input.confirm);
      return;
    }
    app.dispatch(input.next);
  }
  throw new Error(`menu row ${label} not found in ${menu.title}`);
}

/** 40 cards: 3 copies each of 13 different names, then 1 more. */
function legalDeck(app: AppController) {
  const api = app.deckApi!;
  const names = new Set<string>();
  const picked = api.cards.filter((c) => {
    const key = api.sameNameKey(c);
    if (c.type !== "unit" || api.maxCopies(c) < 3 || names.has(key)) return false;
    names.add(key);
    return true;
  });
  const entries = picked.slice(0, 14).map((c, i) => ({ cardId: c.id, count: i < 13 ? 3 : 1 }));
  expect(api.validate(entries).ok).toBe(true);
  return entries;
}

describe("DeckBuilder", () => {
  it("starts from a starter, edits, saves and plays the custom deck", () => {
    const app = openBuilder();
    pickMenu(app, /スターターを元にする/);
    expect(app.view().deck!.menu!.title).toMatch(/^スターターを元にする/);
    app.dispatch(input.confirm);
    let deck = app.view().deck!;
    expect(deck.menu).toBeUndefined();
    expect(deck.topBar).toMatch(/40枚 対戦可/);
    // Remove one copy from the deck view, add it back from the same tile.
    app.dispatch(input.toggleLog);
    deck = app.view().deck!;
    expect(deck.tiles[0]!.count).toBeGreaterThan(0);
    app.dispatch(input.alt);
    expect(app.view().deck!.topBar).toMatch(/39枚 あと1枚/);
    app.dispatch(input.confirm);
    expect(app.view().deck!.topBar).toMatch(/40枚 対戦可/);
    // Category / type filters narrow the catalog.
    app.dispatch(input.toggleLog);
    const all = app.view().deck!.pageText;
    app.dispatch(input.menu);
    expect(app.view().deck!.pageText).not.toBe(all);
    // Save and start a match with it.
    app.dispatch(input.cancel);
    pickMenu(app, /保存して戻る/);
    expect(app.currentScreen).toBe("title");
    expect(app.view().rows[0]!.text).toMatch(/自作:/);
    app.dispatch(input.select(3, true));
    expect(app.currentScreen).toBe("match");
    expect(app.session!.state.players.player1.deck.length + app.session!.state.players.player1.hand.length).toBe(40);
  });

  it("enforces the copy limit and refuses to start an illegal deck", () => {
    const app = openBuilder();
    pickMenu(app, /空のデッキ/);
    for (let i = 0; i < 5; i++) app.dispatch(input.confirm);
    const deck = app.view().deck!;
    expect(deck.tiles[0]!.count).toBe(3);
    expect(deck.toast).toMatch(/これ以上/);
    app.dispatch(input.cancel);
    pickMenu(app, /保存して戻る/);
    app.dispatch(input.select(3, true));
    expect(app.currentScreen).toBe("title");
  });

  it("keeps tiles and detail inside the screen", () => {
    const app = openBuilder();
    pickMenu(app, /スターターを元にする/);
    app.dispatch(input.confirm);
    const deck = app.view().deck!;
    expect(deck.tiles.length).toBe(deck.geometry.cols * deck.geometry.rows);
    for (const t of deck.tiles) {
      expect(t.rect.x + t.rect.w).toBeLessThanOrEqual(480);
      expect(t.rect.y + t.rect.h).toBeLessThanOrEqual(deck.geometry.footer.y);
    }
    expect(deck.detailArt).toBeDefined();
  });

  it("narrows the catalog by free-text search and by every filter", () => {
    const app = openBuilder();
    pickMenu(app, /空のデッキ/);
    const total = () => Number(app.view().deck!.pageText.split(" ")[0]!.split("/")[1] ?? 0);
    const all = total();
    expect(all).toBeGreaterThan(1000);
    app.setDeckText("search", "レッド");
    const red = total();
    expect(red).toBeGreaterThan(0);
    expect(red).toBeLessThan(all);
    for (const tile of app.view().deck!.tiles) expect(tile.cardId).toBeTruthy();
    // Hiragana finds the same cards; a second word narrows further.
    app.setDeckText("search", "れっど");
    expect(total()).toBe(red);
    app.setDeckText("search", "れっど 登場");
    expect(total()).toBeLessThan(red);
    app.setDeckText("search", "存在しないカード名ああああ");
    expect(app.view().deck!.emptyText).toMatch(/条件に合う/);
    app.setDeckText("search", "");
    expect(total()).toBe(all);
    // The 絞り込み menu reaches the set / cost / BP filters too.
    app.dispatch(input.cancel);
    pickMenu(app, /^絞り込み/);
    pickMenu(app, /^コスト/);
    pickMenu(app, /コスト3/);
    const cost3 = total();
    expect(cost3).toBeLessThan(all);
    app.dispatch(input.cancel);
    pickMenu(app, /^絞り込み/);
    pickMenu(app, /^弾/);
    pickMenu(app, /^XG3$/);
    expect(total()).toBeLessThan(cost3);
    app.dispatch(input.cancel);
    pickMenu(app, /^絞り込み/);
    pickMenu(app, /すべて解除/);
    expect(total()).toBe(all);
  });

  it("names a new deck and renames a saved one", () => {
    const app = openBuilder();
    pickMenu(app, /空のデッキ/);
    app.dispatch(input.confirm);
    app.setDeckText("name", "  赤単アグロ  ");
    app.dispatch(input.cancel);
    pickMenu(app, /保存して戻る/);
    expect(app.deckChoices().find((d) => d.custom)!.name).toBe("自作: 赤単アグロ");
    app.openDeckBuilder();
    pickMenu(app, /自作デッキを元にする/);
    pickMenu(app, /^赤単アグロ$/);
    app.setDeckText("name", "新しい名前");
    app.dispatch(input.cancel);
    pickMenu(app, /保存して戻る/);
    const custom = app.deckChoices().filter((d) => d.custom);
    expect(custom.map((d) => d.name)).toEqual(["自作: 新しい名前"]);
    // An empty name saves as a default one; clearing it does not lose the open deck.
    app.openDeckBuilder();
    pickMenu(app, /自作デッキを元にする/);
    pickMenu(app, /^新しい名前$/);
    app.setDeckText("name", "");
    app.dispatch(input.cancel);
    expect(app.currentScreen).toBe("deck");
    pickMenu(app, /保存して戻る/);
    expect(app.deckChoices().filter((d) => d.custom)[0]!.name).toBe("自作: 自作デッキ");
  });

  it("shows text fields and filter chips on the web layout", () => {
    const app = new AppController({
      platform: testPlatform(),
      viewport: { width: 1280, height: 720 },
      cpuDelayFrames: 0,
      seed: () => 5,
      gui: true,
      cardArt: true,
      layouts: { deck: computeWebDeckGeometry },
    });
    app.openDeckBuilder();
    expect(app.view().deck!.textFields).toEqual([]);
    pickMenu(app, /空のデッキ/);
    const deck = app.view().deck!;
    expect(deck.textFields.map((f) => f.id)).toEqual(["name", "search"]);
    expect(deck.textFields[0]!.text).toBe("自作デッキ");
    expect(deck.chips.map((c) => c.key)).toEqual(["view", "type", "category", "set", "cost", "bp", "clear"]);
    // Tapping a filter chip opens its choices.
    app.dispatch({ type: "selectTab", tab: 4 });
    expect(app.view().deck!.menu!.title).toMatch(/コスト/);
    expect(app.view().deck!.textFields).toEqual([]);
  });

  it("shows the wiki-style attributes in the detail panel, and the whole card on a phone", () => {
    const open = (viewport: { width: number; height: number }) => {
      const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, layouts: { deck: computeWebDeckGeometry } });
      app.openDeckBuilder();
      pickMenu(app, /空のデッキ/);
      return app.view().deck!;
    };
    const pc = open({ width: 1280, height: 720 });
    const lines = pc.detailLines.map((l) => l.text);
    expect(lines.some((t) => t.startsWith("カテゴリ："))).toBe(true);
    expect(lines.some((t) => t.startsWith("必要パワー："))).toBe(true);
    const phone = open({ width: 390, height: 844 });
    expect(phone.detailLines.some((l) => l.text.startsWith("カテゴリ："))).toBe(false);
    expect(phone.detailLines.at(-1)!.text).toMatch(/▼ タップで(詳細|全文)/);
    expect(phone.detailFull!.fields[0]).toMatch(/^種類：/);
    expect(phone.detailFull!.fields[1]).toMatch(/^カテゴリ：/);
    // The kind shows once on a PC, just above the categories (not beside the image), and in the stats line on a phone.
    const kind = phone.detailFull!.fields[0]!.slice("種類：".length);
    const kindAt = lines.indexOf(`種類：${kind}`);
    expect(kindAt).toBeGreaterThan(0);
    expect(lines[kindAt + 1]).toMatch(/^カテゴリ：/);
    expect(lines).not.toContain(kind);
    expect(phone.detailLines.some((l) => l.text.split(" ").includes(kind))).toBe(true);
    expect(pc.detailButtons).toEqual([]);
    expect(phone.detailButtons.map((b) => [b.id, b.enabled])).toEqual([["add", true], ["remove", false]]);
  });

  it("picks a card on the first phone tap, adds on the second, and removes with －", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 390, height: 844 }, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, layouts: { deck: computeWebDeckGeometry } });
    app.openDeckBuilder();
    pickMenu(app, /空のデッキ/);
    app.dispatch(input.focusTile(0, 1, true));
    const picked = app.view().deck!;
    expect(picked.tiles[1]!.focused).toBe(true);
    expect(picked.tiles[1]!.count).toBe(0);
    app.dispatch(input.focusTile(0, 1, true));
    expect(app.view().deck!.tiles[1]!.count).toBe(1);
    expect(app.view().deck!.detailButtons.find((b) => b.id === "remove")!.enabled).toBe(true);
    app.dispatch(input.alt);
    expect(app.view().deck!.tiles[1]!.count).toBe(0);
  });

  it("reaches every starter deck in the スターター list by tapping ▼次へ (a phone has no wheel)", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 360, height: 640 }, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, layouts: { deck: computeWebDeckGeometry } });
    app.openDeckBuilder();
    pickMenu(app, /スターターを元にする/);
    const center = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    const menu = () => app.view().deck!.menu!;
    const g = app.view().deck!.geometry;
    const inScreen = (r: { x: number; y: number; w: number; h: number }) => r.x >= 0 && r.y >= 0 && r.x + r.w <= g.width && r.y + r.h <= g.height;
    expect(menu().marks!.map((m) => m.text)).toEqual([expect.stringMatching(/^▼ 次へ（\d+件）$/)]);
    const seen = new Set<string>();
    for (let guard = 0; guard < 50; guard++) {
      expect(inScreen(menu().rect)).toBe(true);
      for (const row of menu().rows) seen.add(row.text);
      const next = menu().marks!.find((m) => m.direction > 0);
      if (!next) break;
      expect(inScreen(next.rect)).toBe(true);
      app.dispatch(hitTestDeck(app.view().deck!, center(next.rect)));
    }
    const starters = Object.values(starterDecks).length;
    // Every starter has its own row, and rows of one product stay apart when cut (「（type A：…」 kept).
    expect([...seen].filter((t) => t !== "‹ 戻る").length).toBe(starters);
    expect(menu().marks!.map((m) => m.text)).toEqual([expect.stringMatching(/^▲ 前へ/)]);
    // The last starter row opens that deck; ▲前へ goes back.
    const lastStarter = [...menu().rows].reverse().find((r) => r.text !== "‹ 戻る")!;
    app.dispatch(hitTestDeck(app.view().deck!, center(menu().marks![0]!.rect)));
    expect(menu().marks!.some((m) => m.direction > 0)).toBe(true);
    for (let guard = 0; guard < 50 && menu().marks!.some((m) => m.direction > 0); guard++) app.dispatch(input.scroll("rows", 1));
    app.dispatch(hitTestDeck(app.view().deck!, center(lastStarter.rect)));
    const deck = app.view().deck!;
    expect(deck.menu).toBeUndefined();
    const lastName = Object.values(starterDecks).map((d) => d.name).sort((a, b) => a.localeCompare(b, "ja")).at(-1)!;
    expect(deck.textFields.find((f) => f.id === "name")!.text).toBe(`${lastName}改`);
  });

  it("starts with four choices, and the starter / saved-deck rows open their own lists", () => {
    const app = new AppController({ platform: testPlatform(), viewport: VITA, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, deckSharing: true });
    app.dispatch(input.select(4, true));
    const rows = () => app.view().deck!.menu!.rows.map((r) => r.text);
    expect(rows()).toEqual(["空のデッキから作る", "テキストから取り込む", "スターターを元にする", "自作デッキを元にする", "やめる（タイトルへ）"]);
    // No saved deck yet: the list says so and only goes back.
    pickMenu(app, /自作デッキを元にする/);
    expect(app.view().deck!.menu!.title).toMatch(/まだありません/);
    expect(rows()).toEqual(["‹ 戻る"]);
    app.dispatch(input.confirm);
    expect(app.view().deck!.menu!.title).toMatch(/始め方/);
    // Cancel in the starter list comes back to the four choices, not to the title.
    pickMenu(app, /スターターを元にする/);
    expect(rows()).not.toContain("空のデッキから作る");
    app.dispatch(input.cancel);
    expect(app.currentScreen).toBe("deck");
    expect(app.view().deck!.menu!.title).toMatch(/始め方/);
    // Save a deck; it then shows in the saved-deck list and opens for editing.
    pickMenu(app, /空のデッキ/);
    app.setDeckText("name", "青の守り");
    app.dispatch(input.cancel);
    pickMenu(app, /保存して戻る/);
    app.openDeckBuilder();
    pickMenu(app, /自作デッキを元にする/);
    expect(rows()).toEqual(["青の守り", "‹ 戻る"]);
    pickMenu(app, /^青の守り$/);
    expect(app.view().deck!.menu).toBeUndefined();
    expect(app.builderDeck()!.name).toBe("青の守り");
  });

  it("shares and imports decks when the shell can (web), and hides the rows on Vita", () => {
    const vita = openBuilder();
    expect(vita.view().deck!.menu!.rows.some((r) => /テキストから取り込む/.test(r.text))).toBe(false);

    const app = new AppController({ platform: testPlatform(), viewport: VITA, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, deckSharing: true });
    app.dispatch(input.select(4, true));
    // The paste row asks the shell for its box and leaves the start menu under it.
    pickMenu(app, /テキストから取り込む/);
    expect(app.takeDeckRequest()).toBe("paste");
    expect(app.takeDeckRequest()).toBeNull();
    expect(app.view().deck!.menu!.title).toMatch(/始め方/);
    const entries = legalDeck(app);
    app.importDeckToBuilder("赤の戦士", entries);
    expect(app.view().deck!.menu).toBeUndefined();
    expect(app.view().deck!.topBar).toMatch(/40枚 対戦可（未保存）/);
    expect(app.builderDeck()!.name).toBe("赤の戦士");
    // 共有する asks for the share panel.
    app.dispatch(input.cancel);
    pickMenu(app, /共有する/);
    expect(app.takeDeckRequest()).toBe("share");
    expect(app.builderDeck()!.entries.reduce((n, e) => n + e.count, 0)).toBe(40);
    // デッキ一覧 asks for the card-image list.
    app.dispatch(input.cancel);
    pickMenu(app, /デッキ一覧/);
    expect(app.takeDeckRequest()).toBe("list");
  });

  it("saves a deck opened from a URL once, then edits or plays it", () => {
    const app = new AppController({ platform: testPlatform(), viewport: VITA, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, deckSharing: true });
    const entries = legalDeck(app);
    const deck = app.saveSharedDeck("共有デッキ", entries);
    expect(app.saveSharedDeck("共有デッキ", [...entries].reverse()).id).toBe(deck.id);
    const other = app.saveSharedDeck("共有デッキ", entries.slice(1));
    expect(other.name).toBe("共有デッキ2");
    app.editSavedDeck(deck.id);
    expect(app.currentScreen).toBe("deck");
    expect(app.view().deck!.menu).toBeUndefined();
    expect(app.view().deck!.textFields).toEqual([]);
    expect(app.builderDeck()!.name).toBe("共有デッキ");
    app.dispatch(input.cancel);
    pickMenu(app, /^戻る/);
    app.playSavedDeck(deck.id);
    expect(app.currentScreen).toBe("match");
    expect(app.matchSettings.humanDeck).toBe(`custom:${deck.id}`);
  });
});
