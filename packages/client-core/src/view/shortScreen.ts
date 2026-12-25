// How the title, the deck windows and the page itself fit a short screen: a phone held upright inside the
// browser's bars (Android Chrome 360x560〜412x730, iPhone Safari 390x664), or a low desktop window.
import { MATCH_MIN_PORTRAIT_H, WEB_MIN_PORTRAIT } from "./webGui";

/**
 * The logical height a screen needs when the phone is held upright. The host scales the page down below it, so that
 * nothing is cut off at the bottom. The match and 盤面を作る lay themselves out down to 480; the title and the deck
 * builder need 640. (Until 2026-12-24 the host never scaled a portrait page: on an Android phone inside Chrome's bars
 * the deck builder's card detail and the title's buttons fell off the screen.)
 */
export function portraitMinHeight(screen: "match" | "editor" | "other"): number {
  return screen === "other" ? WEB_MIN_PORTRAIT.height : MATCH_MIN_PORTRAIT_H;
}

/** What the window around a deck list takes: padding, title row, 「‹ 戻る」 row, the pager and the gaps between them. */
const PICKER_CHROME_H = 40 + 4 + 32 + 32 + 32 + 12 * 3;
const PICKER_ROW_H = 44 + 8;
const PICKER_MAX = 12;
/** Under this window width the list is one column (DeckPicker's deckW). */
export const PICKER_TWO_COLUMNS_W = 600;

/** Decks on one page of the list window (`windowW` wide): as many as fit the screen, at most 12. */
export function pickerPageSize(windowW: number, screenH: number): number {
  const rows = Math.max(3, Math.floor((screenH - 16 - PICKER_CHROME_H + 8) / PICKER_ROW_H));
  return Math.min(PICKER_MAX, rows * (windowW < PICKER_TWO_COLUMNS_W ? 1 : 2));
}

/** The height of a deck list window with `count` decks on the page (the view's own flex layout adds up to this). */
export function pickerWindowHeight(windowW: number, count: number): number {
  return PICKER_CHROME_H + Math.ceil(count / (windowW < PICKER_TWO_COLUMNS_W ? 1 : 2)) * PICKER_ROW_H - 8;
}

/**
 * What the result screen's box takes around the CPU's recipe: border and padding, 勝利／敗北, the turn and CPU思考 lines,
 * the heading, the pager, the two buttons and the gaps between them, and 8 px outside it.
 */
const RESULT_CHROME_H = 4 + 40 + 28 + 20 + 16 + 20 + 32 + 44 + 48 + 12 * 7 + 16;
export const RECIPE_ROW_H = 20;
/** From this box width the recipe is listed in two columns. */
const RECIPE_TWO_COLUMNS_W = 480;

/**
 * The CPU's recipe on the result screen (`boxW`: the width inside the box): kinds of cards in a column, and on a page.
 * A deck can have 90 kinds, so the rest is on further pages; the rows stay as many on every page (the buttons do not move).
 */
export function recipeListFit(boxW: number, screenH: number, kinds: number): { columns: number; rows: number; perPage: number; pages: number; height: number } {
  const columns = boxW >= RECIPE_TWO_COLUMNS_W ? 2 : 1;
  const most = Math.max(4, Math.min(20, Math.floor((screenH - RESULT_CHROME_H) / RECIPE_ROW_H)));
  const rows = Math.max(1, Math.min(most, Math.ceil(kinds / columns)));
  const perPage = rows * columns;
  return { columns, rows, perPage, pages: Math.max(1, Math.ceil(kinds / perPage)), height: RESULT_CHROME_H + rows * RECIPE_ROW_H };
}

/** 対戦設定: six blocks, so five gaps (gap-4, or gap-3 when compact). */
const TITLE_PANEL_H = 437;
const TITLE_PANEL_COMPACT_H = TITLE_PANEL_H - 5 * 4;
const TITLE_HEAD_H = 28;
const TITLE_SUB_H = 20;
const TITLE_BUTTONS_H = 52 + 44 + 44;
const TITLE_NOTICE_H = 20;
const TITLE_RECORDS_HEAD_H = 16;
const TITLE_RECORD_H = 16 + 4;

/** What the title shows on a screen `height` high: 対戦設定 and the three buttons always, the rest as far as it fits. */
export type TitleFit = { /** Smaller gaps. */ compact: boolean; heading: boolean; subtitle: boolean; records: number; height: number };

export function titleFit(height: number, recordCount: number, notice: boolean): TitleFit {
  const total = (compact: boolean, heading: boolean, subtitle: boolean, records: number): number => {
    const gap = compact ? 8 : 16;
    const inner = compact ? 8 : 12;
    const parts = [
      ...(heading ? [TITLE_HEAD_H] : []),
      ...(subtitle ? [TITLE_SUB_H] : []),
      compact ? TITLE_PANEL_COMPACT_H : TITLE_PANEL_H,
      TITLE_BUTTONS_H + inner * 2 + (notice ? TITLE_NOTICE_H + inner : 0),
      ...(records ? [TITLE_RECORDS_HEAD_H + records * TITLE_RECORD_H] : []),
    ];
    return parts.reduce((a, b) => a + b, 0) + gap * (parts.length - 1);
  };
  const full = total(false, true, true, 0);
  if (full <= height) {
    let records = Math.min(4, recordCount);
    while (records > 0 && total(false, true, true, records) > height) records--;
    return { compact: false, heading: true, subtitle: true, records, height: total(false, true, true, records) };
  }
  const heading = total(true, true, false, 0) <= height;
  return { compact: true, heading, subtitle: false, records: 0, height: total(true, heading, false, 0) };
}

/** Row heights of the 自動進行 settings panel. */
const SETTINGS_ROOMY = { pad: 16, title: 30, toggle: 48, toggleGap: 8, order: 38, gap: 4, foot: 12 };
const SETTINGS_LOW: typeof SETTINGS_ROOMY = { pad: 12, title: 26, toggle: 44, toggleGap: 6, order: 32, gap: 4, foot: 8 };
/** 閉じる. */
export const SETTINGS_BUTTON_H = 40;

/**
 * The settings panel's rows and height on a screen `screenH` high, with `orders` orders of the start phase to choose
 * from. The panel also opens over a match, whose page goes down to 480 on a low phone: there the rows are lower
 * (until 2026-12-24 the panel was always 508 high, and 閉じる fell off the bottom).
 */
export function settingsRows(screenH: number, orders: number): typeof SETTINGS_ROOMY & { height: number } {
  const total = (m: typeof SETTINGS_ROOMY) => m.pad * 2 + m.title * 2 + (m.toggle + m.toggleGap) * 2 + orders * (m.order + m.gap) + m.foot + SETTINGS_BUTTON_H;
  const m = total(SETTINGS_ROOMY) + 16 <= screenH ? SETTINGS_ROOMY : SETTINGS_LOW;
  return { ...m, height: total(m) };
}
