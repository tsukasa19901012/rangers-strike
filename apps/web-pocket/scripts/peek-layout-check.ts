// Layout check of a pile zone's enlarged cards (パワー・捨札・除外・常駐) under the zone's menu:
//   npm run web:peek-check
// A tap on a zone whose cards can do something opens its menu and keeps the cards shown under it. On a phone
// the cards cover the board, and the menu (anchored at the zone's label) used to cover the right-hand cards:
// 「パワーゾーンのカードが全部確認できない」. For phone and PC screens, every count of cards and menu length,
// this places the menu as client-core does (guiMatch popup: under an anchor that starts in the upper half of
// the board, above it otherwise) and checks that no card is under the menu or off the screen.
// Exits 1 when any card is hidden.
import type { PilePeek } from "../src/MatchView";
import { computeWebGuiGeometry, webPileRect } from "@rangers-strike/client-core";

// MatchView imports the app's engine module, which wants the host's engine: a stub is enough for layout.
(globalThis as { __rsEngine?: object }).__rsEngine = { fullPlayableCatalog: { cards: [] } };
const { peekLayout, peekMenuAnchor } = await import("../src/MatchView");

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** client-core guiMatch's popup rectangle for `verbs` rows (several cards: no card info), ~150 px wide. */
function menuRect(g: ReturnType<typeof computeWebGuiGeometry>, a: Box, verbs: number, wide: boolean): Box {
  // A short label (「捨札」) keeps the menu narrow; a long one (「自身をラッシュ: タイムシャドウSM（ゾーン:パワー）」) widens it to the board.
  const w = wide ? g.board.w : Math.min(g.board.w, 160);
  const rowH = g.rowHeight ?? g.lineHeight;
  const h = g.lineHeight + (Math.min(verbs, 6) + (verbs > 6 ? 1 : 0)) * rowH + 4;
  const y = a.y < g.board.y + g.board.h / 2 ? Math.min(a.y + a.h + 2, g.footer.y - h) : Math.max(g.board.y, a.y - h - 2);
  const x = Math.max(g.board.x, Math.min(a.x, g.side.x + g.side.w - w - 2, g.width - w - 16));
  return { x, y, w, h };
}

let failures = 0;
for (const screen of [
  { width: 390, height: 844 },
  { width: 402, height: 874 }, // iPhone 16 Pro (a home-screen app)
  { width: 402, height: 760 }, // iPhone 16 Pro in Safari, toolbars shown
  { width: 402, height: 680 },
  { width: 430, height: 932 },
  { width: 375, height: 667 },
  { width: 320, height: 568 },
  { width: 844, height: 390 },
  { width: 874, height: 402 },
  { width: 1280, height: 720 },
]) {
  const g = computeWebGuiGeometry(screen);
  const pile = webPileRect(g, "player1");
  // The zone's label in the pile column (パワー sits about half-way down it).
  const label = { x: pile.x, y: pile.y + Math.round(pile.h * 0.45), w: pile.w, h: 18 };
  for (const n of [1, 3, 8, 12, 13, 15, 16, 20, 30]) {
    for (const verbs of [1, 2, 3, 7]) for (const wide of [false, true]) {
      const peek: PilePeek = {
        key: `k${n}`,
        title: `自分のパワー ${n + 2}（パワーゾーン${n}枚＋相手のマルチカテゴリ2）`,
        cards: Array.from({ length: n }, () => ({ cardId: "RS-001", hidden: false })),
        anchor: label,
        ids: ["a"],
      };
      const menu = menuRect(g, peekMenuAnchor(g, peek), verbs, wide);
      const { cards } = peekLayout(g, peek, menu);
      const hidden = cards.filter((c) => overlaps(c.rect, menu)).length;
      const off = cards.filter((c) => c.rect.x < 0 || c.rect.y < 0 || c.rect.x + c.rect.w > g.width || c.rect.y + c.rect.h > g.height).length;
      if (hidden || off) {
        failures++;
        console.log(`✗ ${screen.width}x${screen.height} ${n} cards, ${verbs}-row ${wide ? "wide" : "narrow"} menu: ${hidden} under the menu, ${off} off the screen`);
      }
    }
  }
}
console.log(failures ? `${failures} layouts hide cards` : "✓ every enlarged card stays clear of the zone's menu");
process.exit(failures ? 1 : 0);
