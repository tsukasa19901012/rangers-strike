// Geometry for pointer-first, large-screen shells (the PocketJS web app):
// the same GuiGeometry / DeckGeometry the match and deck builder already use,
// laid out like a desktop card game instead of the 480x272 Vita screen.
//
//   [top bar: turn, phases                                        ]
//   [card detail | CPU rush / battle                  | phase list ]
//   [ (art+text) | ---- strips ----                   | end button ]
//   [            | own battle / rush / command / hand |            ]
//   [footer hints                                                 ]
//
// A portrait viewport (phones) stacks the same parts instead: phases on top,
// the board in the middle, the card detail and the buttons at the bottom.
//
// Tiles keep the printed card's 130:190 aspect so the whole card image fits.
import type { DeckChipKey, DeckGeometry } from "../app/deckBuilder";
import { PHASE_ORDER, type GuiGeometry, type GuiRowDef, type RowTiles } from "./gui";
import type { Rect, Viewport } from "./layout";
import { CPU, HUMAN, type PlayerId } from "../engineApi";

export const WEB_FONT_PX = 14;
export const WEB_LINE_H = 24;
const CARD_ASPECT = 190 / 130;
const TOP_H = 44;
const FOOTER_H = 26;
const STRIP_H = 26;
const ROW_GAP = 6;
const TILE_GAP = 6;

/** The smallest landscape screen the web layouts are designed for; shells scale below it. */
export const WEB_MIN_VIEWPORT: Viewport = { width: 1024, height: 640 };
/** The smallest portrait (phone) screen. */
export const WEB_MIN_PORTRAIT: Viewport = { width: 360, height: 640 };
/**
 * The match screen goes shorter than that: inside Safari's bars an iPhone SE leaves about 375x553 (2nd/3rd) or
 * 320x454 (1st, 360x511 logical). Below WEB_MIN_PORTRAIT.height the bars around the board are thinner (PORTRAIT_SHORT).
 */
export const MATCH_MIN_PORTRAIT_H = 480;

/** Board rows of the web match screen: both players' command zones are open cards. */
export const WEB_GUI_ROWS: readonly GuiRowDef[] = [
  { player: CPU, zone: "command" },
  { player: CPU, zone: "rush" },
  { player: CPU, zone: "battle" },
  { player: HUMAN, zone: "battle" },
  { player: HUMAN, zone: "rush" },
  { player: HUMAN, zone: "command" },
  { player: HUMAN, zone: "hand" },
];

/** Phones held upright get the stacked layout. */
export function isPortrait(viewport: { width: number; height: number }): boolean {
  return viewport.width < viewport.height;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Width of the pile column at the right end of the board rows (web match screen). */
export function webPileWidth(tileW: number): number {
  return clamp(tileW * 2 + 18, 120, 170);
}

/** Pile column (deck, discard, power) at the right end of a player's rows. */
export function webPileRect(g: GuiGeometry, player: PlayerId): Rect {
  const defs = g.rowDefs ?? WEB_GUI_ROWS;
  // A phone's hand row takes the whole width, under the pile column.
  const portrait = isPortrait(g);
  const rows = g.rows.filter((_, i) => defs[i]?.player === player && !(portrait && defs[i]?.zone === "hand"));
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const gap = isPortrait(g) ? 6 : 10;
  const x = first.x + first.w + gap;
  return { x, y: first.y - 3, w: g.board.x + g.board.w - x, h: last.y + last.h - first.y + 6 };
}

/** Height the card rows of a board `height` high share (the two strips and the gaps taken out). */
function rowsHeight(height: number, stripH: number, rowGap: number): number {
  return height - stripH * 2 - 12 - rowGap * (WEB_GUI_ROWS.length - 1);
}

/** Rows and strips stacked from `top`, the tile size filling `height`. */
function stackRows(board: Rect, top: number, height: number, stripH: number, rowGap: number) {
  const tileH = Math.floor(rowsHeight(height, stripH, rowGap) / WEB_GUI_ROWS.length);
  const rows: Rect[] = [];
  let y = top;
  const cpuStrip: Rect = { x: board.x, y, w: board.w, h: stripH };
  y += stripH + 4;
  let humanStrip = cpuStrip;
  for (const def of WEB_GUI_ROWS) {
    if (def.player === HUMAN && def.zone === "battle") {
      y += 4;
      humanStrip = { x: board.x, y, w: board.w, h: stripH };
      y += stripH + 4;
    }
    rows.push({ x: board.x, y, w: board.w, h: tileH });
    y += tileH + rowGap;
  }
  return { rows, tileH, strips: [cpuStrip, humanStrip] as [Rect, Rect] };
}

export function computeWebGuiGeometry(viewport: Viewport): GuiGeometry {
  if (isPortrait(viewport)) return computePortraitGuiGeometry(viewport);
  const width = Math.max(WEB_MIN_VIEWPORT.width, Math.floor(viewport.width));
  const height = Math.max(WEB_MIN_VIEWPORT.height, Math.floor(viewport.height));
  const detailW = clamp(Math.round(width * 0.22), 250, 380);
  const sideW = clamp(Math.round(width * 0.11), 132, 180);
  const topBar: Rect = { x: 0, y: 0, w: width, h: TOP_H };
  const footer: Rect = { x: 0, y: height - FOOTER_H, w: width, h: FOOTER_H };
  const body = { y: TOP_H + 8, h: footer.y - TOP_H - 16 };
  const detail: Rect = { x: 8, y: body.y, w: detailW, h: body.h };
  const side: Rect = { x: width - sideW - 8, y: body.y, w: sideW, h: body.h };
  const board: Rect = { x: detail.x + detail.w + 10, y: body.y, w: side.x - 10 - (detail.x + detail.w + 10), h: body.h };

  // Seven card rows and two player strips share the board height.
  const { rows, tileH, strips } = stackRows(board, board.y, board.h, STRIP_H, ROW_GAP);
  const tileW = Math.floor(tileH / CARD_ASPECT);
  // Rows keep a label column on the left and the piles (deck, discard,
  // power...) on the right; tiles go between.
  const labelW = 64;
  const pileW = webPileWidth(tileW);
  rows.forEach((row) => {
    row.x += labelW;
    row.w -= labelW + pileW + 10;
  });
  const rowW = rows[0]!.w;
  const tilesPerRow = Math.max(3, Math.floor((rowW + TILE_GAP) / (tileW + TILE_GAP)));

  const phaseH = 30;
  const phaseRects = PHASE_ORDER.map((_, i) => ({ x: side.x, y: side.y + 30 + i * (phaseH + 6), w: side.w, h: phaseH }));
  const endTop = phaseRects[phaseRects.length - 1]!.y + phaseH + 20;
  const endButton: Rect = { x: side.x, y: endTop, w: side.w, h: 96 };
  const slotH = (endButton.h - 6) / 2;
  const endSlots = { rush: { ...endButton, h: slotH }, battle: { ...endButton, y: endButton.y + slotH + 6, h: slotH } };
  return {
    width,
    height,
    fontPx: WEB_FONT_PX,
    lineHeight: WEB_LINE_H,
    topBar,
    footer,
    detail,
    board,
    side,
    strips,
    rows,
    rowDefs: WEB_GUI_ROWS,
    tileW,
    tileH,
    tileGap: TILE_GAP,
    tilesPerRow,
    phaseRects,
    endButton,
    endSlots,
    detailLines: Math.max(4, Math.floor((detail.h - 12) / WEB_LINE_H)),
    detailTextWidth: detail.w - 24,
    spelledStrip: true,
  };
}

//   [top bar: turn                    leave]
//   [phase pills                           ]
//   [CPU command / rush / battle     |piles]
//   [own battle / rush / command     |piles]
//   [hand: larger cards, the whole width   ]
//   [every action | log | end phase        ]
//   [footer hints                          ]
// The card detail has no place of its own: the shell shows it over the
// board when a card is long-pressed, and the log (`detail`) over the board's
// lower half when the log button is on.
const PORTRAIT_TOP_H = 40;
const PORTRAIT_FOOTER_H = 24;
/** Heights around the board: `pad` between the parts, `strip` the players' lines, `rowGap` between card rows. */
const PORTRAIT_BARS = { top: PORTRAIT_TOP_H, phaseTop: 4, phase: 28, phaseBottom: 6, pad: 6, buttons: 48, footer: PORTRAIT_FOOTER_H, strip: 22, rowGap: 4 };
/** The same on a screen under 640 high: about 36 px less, all of it for the cards. */
const PORTRAIT_SHORT: typeof PORTRAIT_BARS = { top: 34, phaseTop: 2, phase: 23, phaseBottom: 4, pad: 3, buttons: 40, footer: 18, strip: 18, rowGap: 3 };
/** The width ターン終了・全操作・ログ and the spaces around them take on a phone (the shell's matchButtons). */
const PORTRAIT_SIDE_BUTTONS = 176;
/** Cards narrower than this have no room for 12 px badges: `compact`. */
const COMPACT_TILE_W = 50;
/** Space between compact cards: at least 8 (a 5-digit BP reaches past its card), 10 when the row has it to spare. */
const COMPACT_GAP: readonly [number, number] = [8, 10];
/** Compact cards that fit across one row beside the pile column. */
const COMPACT_BOARD_CARDS = 6;
/** Selection-window cards on such a screen: as wide as 「選択対象」 under them (12 px); the window has room that seven board rows do not. */
const COMPACT_DIALOG_W = 48;
/** Menu rows on a phone: about a fingertip (44 logical ≈ 40 CSS px on a 390-wide phone), not a text line. */
const PORTRAIT_MENU_ROW_H = 44;
/** Board cards that fit across one row beside the pile column. */
const PORTRAIT_BOARD_CARDS = 5;

function computePortraitGuiGeometry(viewport: Viewport): GuiGeometry {
  const width = Math.max(WEB_MIN_PORTRAIT.width, Math.floor(viewport.width));
  const height = Math.max(MATCH_MIN_PORTRAIT_H, Math.floor(viewport.height));
  const bars = height < WEB_MIN_PORTRAIT.height ? PORTRAIT_SHORT : PORTRAIT_BARS;
  const pad = 8;
  const topBar: Rect = { x: 0, y: 0, w: width, h: bars.top };
  const footer: Rect = { x: 0, y: height - bars.footer, w: width, h: bars.footer };
  const buttonsY = footer.y - bars.pad - bars.buttons;
  const phaseY = bars.top + bars.phaseTop;
  const phaseW = Math.floor((width - pad * 2 - 4 * 4) / PHASE_ORDER.length);
  const phaseRects = PHASE_ORDER.map((_, i) => ({ x: pad + i * (phaseW + 4), y: phaseY, w: phaseW, h: bars.phase }));
  const boardY = phaseY + bars.phase + bars.phaseBottom;
  const board: Rect = { x: pad, y: boardY, w: width - pad * 2, h: buttonsY - bars.pad - boardY };
  const detailY = board.y + Math.round(board.h * 0.45);
  const detail: Rect = { x: pad, y: detailY, w: board.w, h: board.y + board.h - detailY };
  // No side column: popups may use the whole width.
  const side: Rect = { x: width - pad, y: board.y, w: 0, h: board.h };
  // ターン終了・全操作・ログ keep at least PORTRAIT_SIDE_BUTTONS; on a wider screen the two phase-end buttons stop at 120 each.
  const endW = Math.min(board.w - PORTRAIT_SIDE_BUTTONS, Math.max(Math.round(board.w * 0.42), 246));
  const endButton: Rect = { x: width - pad - endW, y: buttonsY, w: endW, h: bars.buttons };
  const slotW = Math.floor((endW - 6) / 2);
  const endSlots = { rush: { ...endButton, w: slotW }, battle: { ...endButton, x: endButton.x + endW - slotW, w: slotW } };

  const gap = 4;
  const stacked = stackRows(board, board.y, board.h, bars.strip, bars.rowGap);
  const { rows, strips } = stacked;
  // Every row, the hand too, uses one tile size: small enough for PORTRAIT_BOARD_CARDS beside the pile.
  const fitW = (w: number) => Math.floor((w + gap) / PORTRAIT_BOARD_CARDS) - gap;
  const pileFor = (tileW: number) => clamp(tileW + 12, 56, 80);
  let tileW = Math.floor(stacked.tileH / CARD_ASPECT);
  while (tileW > fitW(board.w - pileFor(tileW) - 6)) tileW--;
  // Compact cards leave each other more room; COMPACT_BOARD_CARDS of them still share a row.
  const compact = tileW < COMPACT_TILE_W;
  if (compact) tileW = Math.min(tileW, Math.floor((board.w - pileFor(tileW) - 6 + COMPACT_GAP[0]) / COMPACT_BOARD_CARDS) - COMPACT_GAP[0]);
  const tileH = Math.min(stacked.tileH, Math.round(tileW * CARD_ASPECT));
  const pileW = pileFor(tileW);
  rows.forEach((row, i) => {
    if (WEB_GUI_ROWS[i]!.zone !== "hand") row.w -= pileW + 6;
  });
  // Compact cards: the row's spare width goes between them, so a badge wider than its card stays clear of the next one.
  const spread = (rowW: number): RowTiles => {
    const [minGap, maxGap] = COMPACT_GAP;
    const n = Math.max(3, Math.floor((rowW + minGap) / (tileW + minGap)));
    const spare = rowW - n * tileW;
    const between = Math.min(maxGap, Math.floor(spare / (n - 1)));
    return { tileW, tileH, tilesPerRow: n, gap: between, inset: Math.min(4, Math.floor((spare - between * (n - 1)) / 2)) };
  };
  const tilesPerRow = compact ? spread(rows[0]!.w).tilesPerRow : Math.max(3, Math.floor((rows[0]!.w + gap) / (tileW + gap)));
  // The hand has no pile beside it, so the same tiles fit more across.
  const rowTiles = compact
    ? rows.map((row) => spread(row.w))
    : WEB_GUI_ROWS.map((def) =>
        def.zone === "hand" ? { tileW, tileH, tilesPerRow: Math.max(3, Math.floor((board.w + gap) / (tileW + gap))) } : undefined,
      );
  return {
    width,
    height,
    fontPx: WEB_FONT_PX,
    lineHeight: WEB_LINE_H,
    topBar,
    footer,
    detail,
    board,
    side,
    strips,
    rows,
    rowDefs: WEB_GUI_ROWS,
    tileW,
    tileH,
    tileGap: gap,
    tilesPerRow,
    rowTiles,
    ...(compact ? { compact, dialogTile: { tileW: COMPACT_DIALOG_W, tileH: Math.round(COMPACT_DIALOG_W * CARD_ASPECT), tileGap: COMPACT_GAP[1] } } : {}),
    phaseRects,
    endButton,
    endSlots,
    detailLines: Math.max(3, Math.floor((detail.h - 8) / WEB_LINE_H)),
    detailTextWidth: detail.w - 16,
    rowHeight: PORTRAIT_MENU_ROW_H,
    spelledStrip: true,
  };
}

export function computeWebDeckGeometry(viewport: Viewport): DeckGeometry {
  if (isPortrait(viewport)) return computePortraitDeckGeometry(viewport);
  const width = Math.max(WEB_MIN_VIEWPORT.width, Math.floor(viewport.width));
  const height = Math.max(WEB_MIN_VIEWPORT.height, Math.floor(viewport.height));
  const topBar: Rect = { x: 0, y: 0, w: width, h: TOP_H };
  const footer: Rect = { x: 0, y: height - FOOTER_H, w: width, h: FOOTER_H };
  const detailW = clamp(Math.round(width * 0.24), 260, 400);
  const detail: Rect = { x: 8, y: TOP_H + 8, w: detailW, h: footer.y - TOP_H - 16 };
  const left = detail.x + detail.w + 12;
  const right = width - 8;
  // Top bar: title and count on the left, the deck name field, the menu button (DeckView) on the right.
  const nameField: Rect = { x: 380, y: 6, w: clamp(width - 380 - 184, 200, 360), h: 32 };
  // Row 1: view, 絞り込み, then a chip per chosen filter (summary). Row 2: the search field and "clear".
  const keys = LANDSCAPE_CHIPS;
  const chipW = 140;
  const chips = keys.map((_, i) => ({ x: left + i * (chipW + 8), y: TOP_H + 8, w: chipW, h: 32 }));
  const summaryX = left + keys.length * (chipW + 8);
  const summary: Rect = { x: summaryX, y: TOP_H + 8, w: right - summaryX, h: 32 };
  const clearW = 96;
  const searchY = TOP_H + 8 + 32 + 8;
  const search: Rect = { x: left, y: searchY, w: right - left - clearW - 8, h: 32 };
  chips.push({ x: right - clearW, y: searchY, w: clearW, h: 32 });
  const gridTop = searchY + 32 + 10;
  const pagerH = 36;
  const grid: Rect = { x: left, y: gridTop, w: right - left, h: footer.y - gridTop - pagerH - 8 };
  const gap = 8;
  // Rows of about 170 px fill the height; as many columns as fit the width.
  const rows = Math.max(2, Math.round(grid.h / 170));
  const tileH = Math.floor((grid.h + gap) / rows) - gap;
  const tileW = Math.floor(tileH / CARD_ASPECT);
  const cols = Math.max(4, Math.floor((grid.w + gap) / (tileW + gap)));
  return {
    width,
    height,
    fontPx: WEB_FONT_PX,
    lineHeight: WEB_LINE_H,
    topBar,
    footer,
    detail,
    chips,
    chipKeys: [...keys, "clear"],
    summary,
    search,
    nameField,
    grid,
    cols,
    rows,
    tileW,
    tileH,
    gap,
  };
}

const LANDSCAPE_CHIPS: readonly DeckChipKey[] = ["view", "filters"];

//   [top bar: count                  menu]
//   [deck name field          list/deck ]
//   [search field             filters   ]
//   [card grid                           ]
//   [prev        page              next  ]
//   [card detail (image + text)          ]
//   [footer hints                        ]
function computePortraitDeckGeometry(viewport: Viewport): DeckGeometry {
  const width = Math.max(WEB_MIN_PORTRAIT.width, Math.floor(viewport.width));
  const height = Math.max(WEB_MIN_PORTRAIT.height, Math.floor(viewport.height));
  const pad = 8;
  const topBar: Rect = { x: 0, y: 0, w: width, h: PORTRAIT_TOP_H };
  const footer: Rect = { x: 0, y: height - PORTRAIT_FOOTER_H, w: width, h: PORTRAIT_FOOTER_H };
  const detailH = clamp(Math.round(height * 0.18), 120, 190);
  const detail: Rect = { x: pad, y: footer.y - 6 - detailH, w: width - pad * 2, h: detailH };
  // Chips: list/deck beside the name, the filter menu beside the search field.
  const chipW = 110;
  const fieldW = width - pad * 2 - chipW - 6;
  const row1 = PORTRAIT_TOP_H + 6;
  const row2 = row1 + 32 + 6;
  const nameField: Rect = { x: pad, y: row1, w: fieldW, h: 32 };
  const search: Rect = { x: pad, y: row2, w: fieldW, h: 32 };
  const chips = [row1, row2].map((y) => ({ x: width - pad - chipW, y, w: chipW, h: 32 }));
  const gridTop = row2 + 32 + 8;
  const pagerH = 36;
  const grid: Rect = { x: pad, y: gridTop, w: width - pad * 2, h: detail.y - 8 - pagerH - gridTop };
  const gap = 6;
  const cols = 4;
  const tileW = Math.floor((grid.w + gap) / cols) - gap;
  const tileH = Math.floor(tileW * CARD_ASPECT);
  const rows = Math.max(1, Math.floor((grid.h + gap) / (tileH + gap)));
  const chipKeys: DeckChipKey[] = ["view", "filters"];
  return { width, height, fontPx: WEB_FONT_PX, lineHeight: WEB_LINE_H, topBar, footer, detail, chips, chipKeys, search, nameField, grid, cols, rows, tileW, tileH, gap };
}
