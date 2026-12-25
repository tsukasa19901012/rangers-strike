import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { cardFilters } from "./cardSearch";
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

  it("R-DECK-03: 無制限版（XG7-049）が3枚以上なら同名の制限版（XG6-056）は入れられず、制限版がある間は無制限版も同名3枚まで", () => {
    const app = openBuilder();
    pickMenu(app, /空のデッキ/);
    const tile = () => app.view().deck!.tiles[0]!;
    // XG7-049 は「好きな枚数」なので4枚入る。
    app.setDeckText("search", "XG7-049");
    for (let i = 0; i < 4; i++) app.dispatch(input.confirm);
    expect(tile().count).toBe(4);
    // 同名の XG6-056 は同名3枚制限に従うので、もう入れられない。
    app.setDeckText("search", "XG6-056");
    app.dispatch(input.confirm);
    expect(tile().count).toBe(0);
    // XG7-049 を2枚まで減らせば XG6-056 は1枚だけ入る。
    app.setDeckText("search", "XG7-049");
    app.dispatch(input.alt);
    app.dispatch(input.alt);
    expect(tile().count).toBe(2);
    app.setDeckText("search", "XG6-056");
    app.dispatch(input.confirm);
    app.dispatch(input.confirm);
    expect(tile().count).toBe(1);
    // 制限版が入っている間は無制限版も同名合計3枚まで。
    app.setDeckText("search", "XG7-049");
    app.dispatch(input.confirm);
    expect(tile().count).toBe(2);
    expect(tile().badge).toBe("2/3");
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

  it("finds ギンクロン (XG4-103) by name and by number (2026-12-20 report: missing from the catalog)", () => {
    const app = openBuilder();
    pickMenu(app, /空のデッキ/);
    const ids = () => app.view().deck!.tiles.map((t) => t.cardId);
    app.setDeckText("search", "ギンクロン");
    expect(ids()).toContain("XG4-103");
    app.setDeckText("search", "ぎんくろん");
    expect(ids()).toContain("XG4-103");
    app.setDeckText("search", "XG4-103");
    expect(ids()).toEqual(["XG4-103"]);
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
    // The menu's 絞り込み opens the panel: the d-pad moves over its buttons, ○ turns one on or off.
    app.dispatch(input.cancel);
    pickMenu(app, /^絞り込み/);
    const panel = () => app.view().deck!.filterPanel!;
    expect(panel()).toBeDefined();
    expect(app.view().deck!.menu).toBeUndefined();
    const focused = () => panel().items.find((i) => i.focused)!;
    expect(focused().key).toBe("type");
    for (let guard = 0; guard < 40 && focused().key !== "cost"; guard++) app.dispatch(input.next);
    for (let guard = 0; guard < 20 && focused().id !== "0"; guard++) app.dispatch(input.pagePrev);
    expect(focused().id).toBe("0");
    for (let i = 0; i < 3; i++) app.dispatch(input.pageNext);
    expect(focused().id).toBe("3");
    app.dispatch(input.confirm);
    const cost3 = total();
    expect(cost3).toBeLessThan(all);
    expect(panel().items.find((i) => i.id === "3")!.on).toBe(true);
    // □ clears every choice; × closes the panel.
    app.dispatch(input.alt);
    expect(total()).toBe(all);
    app.dispatch(input.cancel);
    expect(app.view().deck!.filterPanel).toBeUndefined();
    // R cycles one category at a time on the console.
    app.dispatch(input.menu);
    expect(total()).toBeLessThan(all);
    expect(app.view().deck!.chips[2]!.text).toMatch(/^ET/);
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
    expect(deck.chips.map((c) => c.key)).toEqual(["view", "filters", "clear"]);
    // Tapping 絞り込み opens the panel (the text fields hide under it).
    app.dispatch({ type: "selectTab", tab: 1 });
    expect(app.view().deck!.filterPanel).toBeDefined();
    expect(app.view().deck!.textFields).toEqual([]);
  });

  describe("filter panel (2026-12-16 案B: 項目内は複数選択のOR、項目どうしはAND、サイズとレアリティも)", () => {
    const openWeb = (viewport: { width: number; height: number }) => {
      const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, layouts: { deck: computeWebDeckGeometry } });
      app.openDeckBuilder();
      pickMenu(app, /空のデッキ/);
      return app;
    };
    const total = (app: AppController) => Number(app.view().deck!.pageText.split(" ")[0]!.split("/")[1] ?? 0);
    const tap = (app: AppController, key: string, id: string) => {
      const item = app.view().deck!.filterPanel!.items.find((i) => i.key === key && i.id === id);
      if (!item) throw new Error(`no ${key}:${id} button in view`);
      app.dispatch(hitTestDeck(app.view().deck!, { x: item.rect.x + 2, y: item.rect.y + 2 })!);
    };
    const tapButton = (app: AppController, kind: "clear" | "close") => {
      const item = app.view().deck!.filterPanel!.items.find((i) => i.kind === kind)!;
      app.dispatch(hitTestDeck(app.view().deck!, { x: item.rect.x + 2, y: item.rect.y + 2 })!);
    };
    const count = (app: AppController, test: (c: import("../engineApi").CardDefinition) => boolean) => app.deckApi!.cards.filter(test).length;
    const cost = (c: import("../engineApi").CardDefinition) => (typeof c.powerCost === "number" ? c.powerCost : Number.parseInt(String(c.powerCost), 10));

    it("ORs the choices inside an item and ANDs the items, with sizes, rarity and chips (PC)", () => {
      const app = openWeb({ width: 1280, height: 800 });
      const all = total(app);
      app.dispatch({ type: "selectTab", tab: 1 });
      const panel = app.view().deck!.filterPanel!;
      // Every row is in view on a PC, inside the panel, and the titles include レアリティ.
      expect(panel.more).toEqual({ up: false, down: false });
      expect(panel.labels.map((l) => l.text)).toEqual(["種類", "カテゴリ", "弾", "コスト", "BP", "SP", "NC", "レアリティ"]);
      for (const item of panel.items) {
        expect(item.rect.x).toBeGreaterThanOrEqual(panel.rect.x);
        expect(item.rect.x + item.rect.w).toBeLessThanOrEqual(panel.rect.x + panel.rect.w);
        expect(item.rect.y + item.rect.h).toBeLessThanOrEqual(panel.rect.y + panel.rect.h);
      }
      expect(panel.items.filter((i) => i.key === "type").map((i) => i.text)).toEqual(["ユニット全部", "S", "M", "L", "XL", "SC", "ビークル全部", "S", "M", "L", "オペレーション全部", "常駐", "カウンター"]);
      // コスト0・1・2: every card of cost 0, 1 or 2.
      for (const id of ["0", "1", "2"]) tap(app, "cost", id);
      const low = count(app, (c) => [0, 1, 2].includes(cost(c)));
      expect(total(app)).toBe(low);
      expect(app.view().deck!.filterPanel!.hit).toBe(`${low}枚 が当てはまります`);
      // And Sユニット: only S units of those costs.
      tap(app, "type", "unit:S");
      const lowS = count(app, (c) => [0, 1, 2].includes(cost(c)) && c.type === "unit" && c.size === "S");
      expect(total(app)).toBe(lowS);
      expect(lowS).toBeLessThan(low);
      // ユニット全部 replaces the size; adding ビークル ORs inside 種類.
      tap(app, "type", "unit");
      tap(app, "type", "vehicle");
      expect(total(app)).toBe(count(app, (c) => [0, 1, 2].includes(cost(c)) && (c.type === "unit" || c.type === "vehicle")));
      tapButton(app, "clear");
      expect(total(app)).toBe(all);
      // Rarity: SR or MR.
      tap(app, "rarity", "SR");
      tap(app, "rarity", "MR");
      expect(total(app)).toBe(count(app, (c) => c.rarity === "SR" || c.rarity === "MR"));
      tap(app, "type", "unit:XL");
      expect(total(app)).toBe(count(app, (c) => (c.rarity === "SR" || c.rarity === "MR") && c.type === "unit" && c.size === "XL"));
      // Closing shows a chip per chosen item after 絞り込み(2).
      tapButton(app, "close");
      const deck = app.view().deck!;
      expect(deck.filterPanel).toBeUndefined();
      expect(deck.chips.map((c) => c.text)).toEqual(["カード一覧", "絞り込み(2)", "解除", "XLユニット", "SR・MR"]);
      // A chosen item's chip opens the panel at its row; 解除 clears everything.
      app.dispatch({ type: "selectTab", tab: 4 });
      expect(app.view().deck!.filterPanel!.items.find((i) => i.focused)!.key).toBe("rarity");
      app.dispatch(input.cancel);
      app.dispatch({ type: "selectTab", tab: 2 });
      expect(total(app)).toBe(all);
      expect(app.view().deck!.chips).toHaveLength(3);
      // A short choice still gets its chip.
      app.dispatch({ type: "selectTab", tab: 1 });
      tap(app, "rarity", "N");
      tap(app, "rarity", "R");
      tapButton(app, "close");
      expect(app.view().deck!.chips.map((c) => c.text)).toEqual(["カード一覧", "絞り込み(1)", "解除", "N・R"]);
    });

    it("keeps a kind and its sizes / kinds on one line", () => {
      for (const viewport of [{ width: 1280, height: 800 }, { width: 1024, height: 768 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }, { width: 375, height: 667 }]) {
        const app = openWeb(viewport);
        app.dispatch({ type: "selectTab", tab: 1 });
        const items = app.view().deck!.filterPanel!.items.filter((i) => i.key === "type");
        for (const kind of ["unit", "vehicle", "operation"]) {
          const lines = new Set(items.filter((i) => i.id === kind || i.id!.startsWith(`${kind}:`)).map((i) => i.rect.y));
          expect([viewport.width, kind, lines.size]).toEqual([viewport.width, kind, 1]);
        }
      }
    });

    it("is a sheet from the bottom on a phone, and scrolls on a small one", () => {
      const phone = openWeb({ width: 390, height: 844 });
      phone.dispatch({ type: "selectTab", tab: 1 });
      const sheet = phone.view().deck!.filterPanel!;
      expect(sheet.rect.y + sheet.rect.h).toBe(phone.view().deck!.geometry.footer.y);
      expect(sheet.rect.w).toBe(390);
      expect(sheet.more.up).toBe(false);
      tap(phone, "cost", "0");
      tap(phone, "cost", "1");
      expect(phone.view().deck!.chips.find((c) => c.key === "filters")!.text).toBe("絞り込み(1)");

      const se = openWeb({ width: 375, height: 667 });
      se.dispatch({ type: "selectTab", tab: 1 });
      const small = () => se.view().deck!.filterPanel!;
      expect(small().more.down).toBe(true);
      for (const item of small().items) expect(item.rect.y + item.rect.h).toBeLessThanOrEqual(667);
      // Swiping (scroll) brings the lower rows up: every filter's every button is in view at some point.
      const seen = new Set<string>();
      const note = () => small().items.forEach((i) => i.key && seen.add(`${i.key}:${i.id}`));
      note();
      for (let i = 0; i < 10 && small().more.down; i++) {
        se.dispatch(input.scroll("rows", 1));
        note();
      }
      expect([...seen].sort()).toEqual(cardFilters(se.deckApi!.cards).flatMap((f) => f.options.map((o) => `${f.key}:${o.id}`)).sort());
      expect(small().more.down).toBe(false);
      expect(small().more.up).toBe(true);
      tap(se, "rarity", "SR");
      expect(total(se)).toBe(count(se, (c) => c.rarity === "SR"));
      // A tap outside the sheet closes it.
      se.dispatch(hitTestDeck(se.view().deck!, { x: 10, y: 5 })!);
      expect(se.view().deck!.filterPanel).toBeUndefined();
    });

    it("keeps the focused button in view on the console", () => {
      const app = openBuilder();
      pickMenu(app, /空のデッキ/);
      app.dispatch(input.cancel);
      pickMenu(app, /^絞り込み/);
      const panel = () => app.view().deck!.filterPanel!;
      for (let i = 0; i < 30; i++) {
        app.dispatch(input.next);
        const focused = panel().items.find((item) => item.focused);
        expect(focused).toBeDefined();
      }
      expect(panel().items.find((item) => item.focused)!.kind).not.toBe("option");
    });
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

  it("gives every focused card whole, and says only of a cut one that a tap opens it", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 720 }, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, layouts: { deck: computeWebDeckGeometry } });
    app.openDeckBuilder();
    pickMenu(app, /空のデッキ/);
    const cards = new Map(app.deckApi!.cards.map((c) => [c.id, c.name]));
    const cut = new Set<boolean>();
    for (let i = 0; i < 400; i++) {
      const deck = app.view().deck!;
      expect(deck.detailFull!.name).toBe(cards.get(deck.detailArt!.cardId));
      expect(deck.detailLines.some((l) => l.text === "▼ タップで全文")).toBe(deck.detailCut);
      cut.add(deck.detailCut);
      app.dispatch(input.pageNext);
    }
    expect([...cut].sort()).toEqual([false, true]);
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
    // Cancel in the starter list comes back to the four choices, not to the title.
    pickMenu(app, /スターターを元にする/);
    expect(rows()).not.toContain("空のデッキから作る");
    app.dispatch(input.cancel);
    expect(app.currentScreen).toBe("deck");
    expect(app.view().deck!.menu!.title).toMatch(/始め方/);
    // Save a deck; 自作デッキを元にする then lists it, and picking it opens it for editing.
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

  it("gives the web shell every builder menu as a window (the title's deck-picker window)", () => {
    const app = new AppController({ platform: testPlatform(), viewport: VITA, cpuDelayFrames: 0, seed: () => 5, gui: true, cardArt: true, deckSharing: true });
    app.dispatch(input.select(4, true));
    const win = () => app.builderMenu()!;
    // The four choices: the deck lists carry their counts, 自作デッキ can't be pressed with none saved.
    let start = win();
    expect(start.kind).toBe("choices");
    if (start.kind !== "choices") return;
    expect(start.title).toMatch(/始め方/);
    expect(start.items.map((i) => i.label)).toEqual(["空のデッキから作る", "テキストから取り込む", "スターターを元にする", "自作デッキを元にする", "やめる（タイトルへ）"]);
    expect(start.items[2]!.note).toMatch(/^\d+種$/);
    expect(start.items[3]).toMatchObject({ note: "まだありません", disabled: true });
    app.pickBuilderMenu(3);
    expect(win().kind).toBe("choices");
    // スターターを元にする: a deck list; ‹ 戻る / 閉じる go back to the four choices.
    app.pickBuilderMenu(2);
    const starters = win();
    expect(starters.kind).toBe("decks");
    if (starters.kind !== "decks") return;
    expect(starters.heading).toBe(`スターター（${starters.decks.length}種）`);
    expect(starters.decks.some((d) => d.name === "‹ 戻る")).toBe(false);
    app.cancelBuilderMenu();
    expect(win().title).toMatch(/始め方/);
    // Picking a starter starts a deck from it and closes the window.
    app.pickBuilderMenu(2);
    const first = (win() as Extract<ReturnType<typeof win>, { kind: "decks" }>).decks[0]!;
    app.pickBuilderMenu(first.index);
    expect(app.builderMenu()).toBeNull();
    expect(app.builderDeck()!.name).toBe(`${first.name}改`);
    // The main menu (×): its rows as buttons, 削除 only for a saved deck; 保存して戻る leaves the builder.
    app.dispatch(input.cancel);
    const main = win();
    expect(main.kind).toBe("choices");
    if (main.kind !== "choices") return;
    expect(main.items.map((i) => i.label)).toContain("保存して戻る");
    expect(main.items.some((i) => i.danger)).toBe(false);
    app.cancelBuilderMenu();
    expect(app.builderMenu()).toBeNull();
    app.dispatch(input.cancel);
    app.pickBuilderMenu((win() as Extract<ReturnType<typeof win>, { kind: "choices" }>).items.findIndex((i) => i.label === "保存して戻る"));
    expect(app.currentScreen).toBe("title");
    expect(app.builderMenu()).toBeNull();
    // Now 自作デッキを元にする lists the saved deck.
    app.openDeckBuilder();
    start = win();
    if (start.kind !== "choices") throw new Error("start menu");
    expect(start.items[3]).toMatchObject({ note: "1件", disabled: false });
    app.pickBuilderMenu(3);
    const saved = win();
    if (saved.kind !== "decks") throw new Error("saved list");
    expect(saved.heading).toBe("自作デッキ（1件）");
    expect(saved.title).toBe("自作デッキを元にする");
    app.pickBuilderMenu(saved.decks[0]!.index);
    expect(app.builderMenu()).toBeNull();
    // A saved deck's main menu has the red 削除 row.
    app.dispatch(input.cancel);
    const again = win();
    if (again.kind !== "choices") throw new Error("main menu");
    expect(again.items.find((i) => i.danger)?.label).toBe("このデッキを削除");
  });

  it("lists the saved decks in the builder's own menu on Vita", () => {
    const app = openBuilder();
    const rows = () => app.view().deck!.menu!.rows.map((r) => r.text);
    // No saved deck yet: the list says so and only goes back.
    pickMenu(app, /自作デッキを元にする/);
    expect(app.view().deck!.menu!.title).toMatch(/まだありません/);
    expect(rows()).toEqual(["‹ 戻る"]);
    app.dispatch(input.confirm);
    expect(app.view().deck!.menu!.title).toMatch(/始め方/);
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
