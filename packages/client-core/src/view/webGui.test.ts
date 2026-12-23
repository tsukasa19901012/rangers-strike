import { afterEach, describe, expect, it } from "vitest";
import { AppController } from "../app/controller";
import { input } from "../input/actions";
import { hitTestGui } from "../input/devices";
import { testEngine, testPlatform } from "../testing/engine";
import type { Rect } from "./layout";
import { buildGuiRows, HELD_SLOT_SCALE, rowFit, rowGap, rowMaxOffset, rowTileRects, rowTiles } from "./gui";
import { CPU, HUMAN } from "../engineApi";
import { computeWebDeckGeometry, computeWebGuiGeometry, isPortrait, webPileRect, WEB_GUI_ROWS, WEB_MIN_VIEWPORT } from "./webGui";
import { ridingLabel } from "./tileBadges";

// 1件ごとに処理を返す（待たないテストが続いて合わせて60秒を超えると、vitest の worker との通信が時間切れになる。CI の「Timeout calling onTaskUpdate」）。
afterEach(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const SIZES = [
  { width: 1024, height: 640 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1680, height: 1050 },
];

// Phones held upright (logical px as the host picks them).
const PORTRAIT_SIZES = [
  { width: 360, height: 640 },
  { width: 375, height: 667 },
  { width: 430, height: 736 },
  { width: 430, height: 931 },
  { width: 600, height: 800 },
];

/** Inside Safari's bars: iPhone SE 2nd/3rd (375x553) and 1st (320x454, drawn 360x511). The match screen only. */
const SHORT_SIZES = [
  { width: 375, height: 553 },
  { width: 360, height: 511 },
];

const within = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

describe("web geometry", () => {
  it("fits the match board, piles and side column inside the screen", () => {
    for (const size of SIZES) {
      const g = computeWebGuiGeometry(size);
      const screen = { x: 0, y: 0, w: size.width, h: size.height };
      for (const r of [g.topBar, g.footer, g.detail, g.board, g.side, g.endButton, ...g.phaseRects, ...g.strips]) expect(within(r, screen)).toBe(true);
      for (let i = 0; i < g.rows.length; i++) {
        const row = g.rows[i]!;
        expect(within(row, g.board)).toBe(true);
        expect(g.tilesPerRow * (g.tileW + g.tileGap) - g.tileGap).toBeLessThanOrEqual(row.w);
        if (i > 0) expect(row.y).toBeGreaterThanOrEqual(g.rows[i - 1]!.y + g.rows[i - 1]!.h);
      }
      // The pile columns sit between the rows and the board's right edge, CPU above the player.
      const cpuPile = webPileRect(g, CPU);
      const humanPile = webPileRect(g, HUMAN);
      for (const pile of [cpuPile, humanPile]) {
        expect(pile.x).toBeGreaterThan(g.rows[0]!.x + g.rows[0]!.w);
        expect(pile.x + pile.w).toBeLessThanOrEqual(g.board.x + g.board.w);
        expect(pile.w).toBeGreaterThanOrEqual(110);
      }
      expect(cpuPile.y + cpuPile.h).toBeLessThanOrEqual(humanPile.y);
      expect(g.tileH / g.tileW).toBeCloseTo(190 / 130, 1);
      expect(g.tilesPerRow).toBeGreaterThanOrEqual(7);
    }
  });

  it("shows both command zones as card rows", () => {
    const g = computeWebGuiGeometry(SIZES[1]!);
    expect(g.rowDefs).toBe(WEB_GUI_ROWS);
    expect(g.rows.length).toBe(WEB_GUI_ROWS.length);
    expect(WEB_GUI_ROWS.filter((r) => r.zone === "command").map((r) => r.player)).toEqual([CPU, HUMAN]);
  });

  it("stacks the match screen on a phone held upright", () => {
    for (const size of [...PORTRAIT_SIZES, ...SHORT_SIZES]) {
      const g = computeWebGuiGeometry(size);
      expect(isPortrait(g)).toBe(true);
      const screen = { x: 0, y: 0, w: size.width, h: size.height };
      for (const r of [g.topBar, g.footer, g.detail, g.board, g.endButton, ...g.phaseRects, ...g.strips]) expect(within(r, screen)).toBe(true);
      // Phases, board, buttons and footer from top to bottom; the log (detail) is drawn over the board.
      expect(g.phaseRects[0]!.y).toBeGreaterThanOrEqual(g.topBar.y + g.topBar.h);
      expect(g.board.y).toBeGreaterThanOrEqual(g.phaseRects[0]!.y + g.phaseRects[0]!.h);
      expect(within(g.detail, g.board)).toBe(true);
      expect(g.endButton.y).toBeGreaterThanOrEqual(g.board.y + g.board.h);
      expect(g.footer.y).toBeGreaterThanOrEqual(g.endButton.y + g.endButton.h);
      g.rows.forEach((row, i) => {
        const tiles = rowTiles(g, i);
        expect(within(row, g.board)).toBe(true);
        expect((tiles.inset ?? 0) + tiles.tilesPerRow * (tiles.tileW + rowGap(g, i)) - rowGap(g, i)).toBeLessThanOrEqual(row.w);
        expect(tiles.tileH).toBeLessThanOrEqual(row.h);
      });
      // The hand takes the whole width with the board's card size, so it fits more across.
      const hand = WEB_GUI_ROWS.findIndex((r) => r.zone === "hand");
      expect(g.rows[hand]!.w).toBe(g.board.w);
      expect(rowTiles(g, hand).tileW).toBe(g.tileW);
      expect(rowTiles(g, hand).tileH).toBe(g.tileH);
      expect(rowTiles(g, hand).tilesPerRow).toBeGreaterThan(g.tilesPerRow);
      // The pile panel overhangs its rows by a few px, like the row backgrounds.
      const around = { x: g.board.x, y: g.board.y - 4, w: g.board.w, h: g.board.h + 8 };
      for (const player of [CPU, HUMAN]) expect(within(webPileRect(g, player), around)).toBe(true);
      expect(g.tilesPerRow).toBeGreaterThanOrEqual(5);
      expect(g.tileH).toBeGreaterThanOrEqual(size.height < 540 ? 44 : 50);
    }
  });

  it("fits the deck builder on a phone held upright", () => {
    for (const size of PORTRAIT_SIZES) {
      const g = computeWebDeckGeometry(size);
      expect(g.cols * (g.tileW + g.gap) - g.gap).toBeLessThanOrEqual(g.grid.w);
      expect(g.rows * (g.tileH + g.gap) - g.gap).toBeLessThanOrEqual(g.grid.h);
      expect(g.grid.y + g.grid.h).toBeLessThanOrEqual(g.detail.y);
      expect(g.cols * g.rows).toBeGreaterThanOrEqual(4);
    }
  });

  it("fills the deck builder grid with whole cards", () => {
    for (const size of SIZES) {
      const g = computeWebDeckGeometry(size);
      expect(g.cols * (g.tileW + g.gap) - g.gap).toBeLessThanOrEqual(g.grid.w);
      expect(g.rows * (g.tileH + g.gap) - g.gap).toBeLessThanOrEqual(g.grid.h);
      expect(g.cols * g.rows).toBeGreaterThanOrEqual(18);
    }
  });

  it("gives the deck builder non-overlapping chips, search and name fields", () => {
    const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const size of [...SIZES, ...PORTRAIT_SIZES]) {
      const g = computeWebDeckGeometry(size);
      const screen = { x: 0, y: 0, w: g.width, h: g.height };
      expect(g.chipKeys?.length).toBe(g.chips.length);
      const boxes = [...g.chips, g.search!, g.nameField!];
      for (const r of boxes) {
        expect(within(r, screen)).toBe(true);
        expect(overlap(r, g.grid)).toBe(false);
        expect(overlap(r, g.detail)).toBe(false);
      }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]!, boxes[j]!)).toBe(false);
    }
  });

  it("never lays out below the minimum screen", () => {
    const g = computeWebGuiGeometry({ width: 640, height: 400 });
    expect(g.width).toBe(WEB_MIN_VIEWPORT.width);
    expect(g.height).toBe(WEB_MIN_VIEWPORT.height);
  });
});

describe("riding pairs", () => {
  it("stacks a riding unit on its vehicle, and a click on the overlap picks the unit", () => {
    const app = new AppController({
      platform: testPlatform(),
      viewport: { width: 1280, height: 720 },
      cpuDelayFrames: 0,
      seed: () => 11,
      gui: true,
      cardArt: true,
      layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry },
    });
    app.startMatch();
    const session = app.session!;
    const s = session.state;
    const inst = (cardId: string, suffix: string) => ({ instanceId: `${cardId}:${suffix}`, cardId });
    // The rider listed before its vehicle still draws on top of it.
    session.state = {
      ...s,
      players: {
        ...s.players,
        [HUMAN]: { ...s.players[HUMAN], battle: [{ ...inst("RK-023", "r"), mountedOnInstanceId: "RK-058:v" }, inst("RK-024", "x"), inst("RK-058", "v")] },
      },
    };
    session.version++;
    const gui = app.view().gui!;
    const row = gui.rows.find((r) => r.key === `${HUMAN}:battle`)!;
    expect(row.tiles.map((t) => t.instanceId)).toEqual(["RK-058:v", "RK-023:r", "RK-024:x"]);
    const [vehicle, rider, other] = row.tiles;
    expect(rider!.ridingOn).toBe("RK-058:v");
    expect(rider!.rect.x - vehicle!.rect.x).toBeGreaterThan(0);
    expect(rider!.rect.x - vehicle!.rect.x).toBeLessThan(vehicle!.rect.w);
    expect(other!.rect.x).toBeGreaterThanOrEqual(rider!.rect.x + rider!.rect.w);
    const r = gui.rows.indexOf(row);
    expect(hitTestGui(gui, { x: rider!.rect.x + 2, y: rider!.rect.y + 10 })).toMatchObject({ type: "focusTile", row: r, slot: 1 });
    expect(hitTestGui(gui, { x: vehicle!.rect.x + 2, y: vehicle!.rect.y + 10 })).toMatchObject({ type: "focusTile", row: r, slot: 0 });

    // A paused ride (engine rules/pausedRide.ts) is drawn the same way, but says 「重ね」 instead of 「ライド中」.
    // Built from the state itself: an action would settle this made-up board back to a ride.
    const me = session.state.players[HUMAN];
    const battle = me.battle.map((c) => (c.mountedOnInstanceId ? { instanceId: c.instanceId, cardId: c.cardId, ridePausedOnInstanceId: c.mountedOnInstanceId } : c));
    const pausedState = { ...session.state, players: { ...session.state.players, [HUMAN]: { ...me, battle } } };
    const paused = buildGuiRows(testEngine, pausedState, computeWebGuiGeometry({ width: 1280, height: 720 }), []).find((x) => x.key === `${HUMAN}:battle`)!.tiles;
    expect(paused.map((t) => t.instanceId)).toEqual(["RK-058:v", "RK-023:r", "RK-024:x"]);
    expect(paused[1]!).toMatchObject({ ridingOn: "RK-058:v", ridePaused: true });
    expect([ridingLabel(rider!), ridingLabel(paused[1]!)]).toEqual(["ライド中", "重ね"]);
  });
});

describe("rows that do not fit their cards", () => {
  it("pages a phone's hand and battle area by scrollRow", () => {
    const app = new AppController({
      platform: testPlatform(),
      viewport: PORTRAIT_SIZES[0]!,
      cpuDelayFrames: 0,
      seed: () => 11,
      gui: true,
      cardArt: true,
      layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry },
    });
    app.startMatch();
    const session = app.session!;
    const s = session.state;
    const cards = (zone: string, n: number) => Array.from({ length: n }, (_, i) => ({ instanceId: `RS-052:${zone}${i}`, cardId: "RS-052" }));
    session.state = { ...s, players: { ...s.players, [HUMAN]: { ...s.players[HUMAN], hand: cards("h", 11), battle: cards("b", 12) } } };
    session.version++;
    const row = (key: string) => {
      const gui = app.view().gui!;
      const index = gui.rows.findIndex((r) => r.key === key);
      return { index, view: gui.rows[index]! };
    };
    for (const key of [`${HUMAN}:hand`, `${HUMAN}:battle`]) {
      const { index, view } = row(key);
      const shown = view.tiles.length;
      expect(view.moreLeft).toBe(0);
      expect(view.moreRight).toBeGreaterThan(0);
      expect(app.scrollRow(index, 2)).toBe(true);
      expect(row(key).view.moreLeft).toBe(2);
      expect(row(key).view.tiles[0]!.instanceId).toBe(view.tiles[2]!.instanceId);
      // Past the end it stops at the last card; back at the start nothing moves.
      app.scrollRow(index, 99);
      expect(row(key).view.moreRight).toBe(0);
      expect(row(key).view.tiles.length).toBe(shown);
      app.scrollRow(index, -99);
      expect(row(key).view.moreLeft).toBe(0);
      expect(app.scrollRow(index, -1)).toBe(false);
    }
  });
});

describe("pointer shell over the web layout", () => {
  it("plays a match by clicking at the drawn rectangles", () => {
    playByClicks({ width: 1280, height: 720 }, 24);
  });

  it("plays a match on a phone by tapping finger-sized menu rows", () => {
    playByClicks(PORTRAIT_SIZES[0]!, 44);
  });

  it("plays a match on the narrowest phone layout (360 wide)", () => {
    playByClicks({ width: 360, height: 640 }, 44);
  });

  it("plays a match inside Safari's bars on an iPhone SE (375x553)", () => {
    playByClicks(SHORT_SIZES[0]!, 44);
  });

  it("plays a match inside Safari's bars on a 1st iPhone SE (360x511 logical)", () => {
    playByClicks(SHORT_SIZES[1]!, 44);
  });
});

/** Plays by clicking the centre of drawn rectangles; every popup, list and selection-window row is `rowH` high. */
function playByClicks(viewport: { width: number; height: number }, rowH: number): void {
  const app = new AppController({
    platform: testPlatform(),
    viewport,
    cpuDelayFrames: 0,
    seed: () => 11,
    gui: true,
    cardArt: true,
    layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry },
  });
  const decks = app.deckChoices();
  expect(decks.length).toBeGreaterThan(10);
  app.updateSettings({ humanDeck: decks[2]!.id, cpuLevel: 9 });
  expect(app.matchSettings.humanDeck).toBe(decks[2]!.id);
  expect(app.matchSettings.cpuLevel).toBe(7);
  app.startMatch();
  expect(app.currentScreen).toBe("match");
  const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  let applied = 0;
  for (let step = 0; step < 3000 && app.currentScreen === "match"; step++) {
    if (app.session!.turnOwner() !== "human") {
      app.tick();
      continue;
    }
    const gui = app.view().gui!;
    const screen = { x: 0, y: 0, w: gui.geometry.width, h: gui.geometry.height };
    for (const box of [gui.popup, gui.list]) if (box) expect(within(box.rect, screen)).toBe(true);
    for (const row of [...(gui.popup?.rows ?? []), ...(gui.list?.rows ?? []), ...(gui.dialog?.buttons ?? [])]) expect(row.rect.h).toBe(rowH);
    const before = app.session!.version;
    const box = gui.list ?? gui.popup;
    let target: Rect | undefined;
    if (box) target = box.rows[step % box.rows.length]!.rect;
    else if (gui.dialog) {
      const picks = [...gui.dialog.cards.map((c) => c.rect), ...gui.dialog.buttons.map((b) => b.rect)];
      target = picks[step % picks.length];
    } else if (gui.footerAccent) {
      target = gui.rows.flatMap((r) => r.tiles).find((t) => t.targetable)?.rect;
    } else {
      const tiles = gui.rows.flatMap((r) => r.tiles).filter((t) => t.actionable);
      target = step % 4 === 3 || tiles.length === 0 ? gui.endButton.rect : tiles[step % tiles.length]!.rect;
    }
    const event = target ? hitTestGui(gui, center(target)) : input.cancel;
    app.dispatch(event ?? input.cancel);
    if (app.session && app.session.version !== before) applied++;
  }
  expect(applied).toBeGreaterThan(20);
  if (app.currentScreen === "match") {
    app.leaveMatch();
    expect(app.currentScreen).toBe("title");
    expect(app.session).toBeNull();
  }
}

describe("held command slots", () => {
  const tile = (n: number, held: boolean) => ({ instanceId: `c${n}`, held });

  it("widens held commands and keeps the visible window inside the row", () => {
    for (const size of [...SIZES, ...PORTRAIT_SIZES, ...SHORT_SIZES]) {
      const g = computeWebGuiGeometry(size);
      const row = WEB_GUI_ROWS.findIndex((r) => r.zone === "command");
      const { tileW, tilesPerRow } = rowTiles(g, row);
      const tiles = Array.from({ length: tilesPerRow + 2 }, (_, i) => tile(i, i % 2 === 0));
      const n = rowFit(g, row, tiles, 0);
      expect(n).toBeLessThanOrEqual(tilesPerRow);
      const rects = rowTileRects(g, row, tiles.slice(0, n));
      expect(rects[0]!.w).toBe(Math.round(tileW * HELD_SLOT_SCALE));
      expect(rects[1]!.w).toBe(tileW);
      for (const rect of rects) expect(within(rect, g.rows[row]!)).toBe(true);
      const last = rowMaxOffset(g, row, tiles);
      expect(last + rowFit(g, row, tiles, last)).toBe(tiles.length);
    }
  });

  it("leaves a row without held cards at its usual count", () => {
    const g = computeWebGuiGeometry(SIZES[0]!);
    const row = WEB_GUI_ROWS.findIndex((r) => r.zone === "command");
    const { tilesPerRow } = rowTiles(g, row);
    const tiles = Array.from({ length: tilesPerRow + 2 }, (_, i) => tile(i, false));
    expect(rowFit(g, row, tiles, 0)).toBe(tilesPerRow);
    expect(rowMaxOffset(g, row, tiles)).toBe(2);
  });
});

describe("end-turn question", () => {
  it("says what ending the turn would skip, and nothing on the CPU's turn", () => {
    const app = new AppController({
      platform: testPlatform(),
      viewport: PORTRAIT_SIZES[0]!,
      cpuDelayFrames: 0,
      seed: () => 11,
      gui: true,
      cardArt: true,
      layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry },
    });
    app.startMatch();
    for (let i = 0; i < 200 && app.session!.turnOwner() !== "human"; i++) app.tick();
    // The charge phase offers charging any hand card: the button would skip the charge.
    expect(app.endTurnWarning()).toBe("まだチャージしていません");
    app.endTurn();
    for (let i = 0; i < 400 && app.session!.turnOwner() === "human"; i++) app.tick();
    expect(app.session!.turnOwner()).toBe("cpu");
    expect(app.endTurnWarning()).toBeNull();
  });
});
