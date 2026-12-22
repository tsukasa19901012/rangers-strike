import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";
import { testPlatform } from "../testing/engine";
import { measureText } from "../text/wrap";
import { rowGap } from "../view/gui";
import type { Rect, Viewport } from "../view/layout";
import { smallTileBadges, type TileBadge } from "../view/tileBadges";
import { computeWebDeckGeometry, computeWebGuiGeometry } from "../view/webGui";

// 2026-12-22: on an iPhone SE the badges (SP, BP, ライド中, 重N / 裏N) ran into each other and past the card, and inside
// Safari's bars the buttons under the board were off the screen (user's choice: 案B, the spare width goes between cards).
// Board: both sides full, 5-digit BPs, SP1 to SP3, a riding unit with cards under it, held units, two 常駐.

/** Logical screens as host.js makes them: a 320 wide phone is drawn 360 wide. */
const SMALL: Record<string, Viewport> = {
  "iPhone SE 2/3, Safari's bars": { width: 375, height: 553 },
  "iPhone SE 2/3, whole screen": { width: 375, height: 667 },
  "iPhone SE 1, Safari's bars": { width: 360, height: 511 },
  "iPhone SE 1, whole screen": { width: 360, height: 639 },
  "iPhone 13, Safari's bars": { width: 390, height: 664 },
  "iPhone 16 Pro, Safari's bars": { width: 402, height: 690 },
};

function open(viewport: Viewport) {
  const app = new AppController({
    platform: testPlatform(),
    viewport,
    cpuDelayFrames: 0,
    seed: () => 5,
    gui: true,
    layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry },
  });
  app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-se-board.json", import.meta.url), "utf8")))!);
  for (let i = 0; i < 5; i++) app.tick();
  return app.view().gui!;
}

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("small phone board", () => {
  for (const [name, viewport] of Object.entries(SMALL)) {
    describe(`${name} (${viewport.width}x${viewport.height})`, () => {
      const gui = open(viewport);
      const g = gui.geometry;
      const tiles = gui.rows.flatMap((row, r) =>
        row.tiles.map((tile, i) => {
          const covered = row.tiles[i + 1]?.ridingOn === tile.instanceId;
          return { row: row.key, tile, badges: smallTileBadges(tile, tile.rect, rowGap(g, r), covered) };
        }),
      );
      const boxes = (b: ReturnType<typeof smallTileBadges>) => [b.ride, b.stack, b.sp, b.sub].filter((x): x is TileBadge => !!x);

      it("keeps every part of the screen on it, from top to bottom", () => {
        expect([g.width, g.height]).toEqual([viewport.width, viewport.height]);
        expect(g.compact).toBe(true);
        // The selection window's caption under a card.
        expect(measureText("選択対象", 12)).toBeLessThanOrEqual(g.dialogTile!.tileW);
        const parts = [g.topBar, g.phaseRects[0]!, g.strips[0], ...g.rows.slice(0, 3), g.strips[1], ...g.rows.slice(3), g.endButton, g.footer];
        for (let i = 1; i < parts.length; i++) expect(parts[i]!.y).toBeGreaterThanOrEqual(parts[i - 1]!.y + parts[i - 1]!.h);
        expect(g.footer.y + g.footer.h).toBe(viewport.height);
        expect(g.endButton.h).toBeGreaterThanOrEqual(40);
      });

      it("draws no badge over another, on the same card or the next", () => {
        const all = tiles.flatMap(({ tile, row, badges }) => boxes(badges).map((badge) => ({ id: `${row} ${tile.cardId} ${badge.text}`, rect: badge.rect })));
        const hits = all.flatMap((a, i) => all.slice(i + 1).filter((b) => overlap(a.rect, b.rect)).map((b) => `${a.id} × ${b.id}`));
        expect(hits).toEqual([]);
        for (const { rect } of all) expect(rect.x >= 0 && rect.x + rect.w <= g.width).toBe(true);
      });

      it("fits every text in its badge, whole, at 9 px or more", () => {
        for (const { badges } of tiles) {
          for (const badge of boxes(badges)) {
            expect(measureText(badge.text, badge.px)).toBeLessThanOrEqual(badge.rect.w);
            expect(badge.px).toBeGreaterThanOrEqual(9);
          }
        }
        const texts = (key: string, kind: "sub" | "sp" | "ride" | "stack") => tiles.filter((t) => t.row === key).map((t) => t.badges[kind]?.text);
        expect(texts("player1:battle", "sub").filter(Boolean)).toEqual(["23000", "10500", "16000", "3000", "19000"]);
        expect(texts("player1:battle", "sp").filter(Boolean)).toEqual(["SP3", "SP1", "SP1", "SP1", "SP2"]);
        expect(texts("player1:battle", "ride").filter(Boolean)).toEqual(["ライド中"]);
        expect(texts("player1:battle", "stack").filter(Boolean)).toEqual(["裏4"]);
        expect(new Set(texts("player1:command", "sub"))).toEqual(new Set(["コマンド"]));
      });

      it("gives every BP on the board one size, held or not", () => {
        const bps = tiles.flatMap(({ badges }) => (badges.sub && /^\d+$/.test(badges.sub.text) ? [badges.sub.px] : []));
        // The hand's gap can be a pixel narrower than the board's.
        expect(Math.max(...bps) - Math.min(...bps)).toBeLessThanOrEqual(1);
      });

      it("shows コマンド in the strip instead of cutting it", () => {
        for (const strip of gui.strips) expect(strip).not.toContain("…");
        expect(gui.strips[0]).toContain("コマンド5");
      });
    });
  }

  it("leaves a tall phone and the PC as they were", () => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 402, height: 874 }, { width: 1280, height: 800 }]) {
      const g = computeWebGuiGeometry(viewport);
      expect(g.compact).toBeUndefined();
      expect(g.dialogTile).toBeUndefined();
      expect(g.rows.every((_, i) => rowGap(g, i) === g.tileGap)).toBe(true);
    }
    const g = computeWebGuiGeometry({ width: 390, height: 844 });
    expect([g.tileW, g.tileH, g.tilesPerRow, g.tileGap, g.topBar.h, g.endButton.h, g.footer.h]).toEqual([56, 82, 5, 4, 40, 48, 24]);
  });
});
