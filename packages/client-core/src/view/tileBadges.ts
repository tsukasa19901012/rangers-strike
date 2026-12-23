// What a small card on a phone says over its picture (ライド中, 重N / 裏N, SP, BP), each with its own box and
// text size, so that nothing runs into the next card or covers another badge. Used where the geometry is
// `compact` (cards under 50 px wide: an iPhone SE, or any iPhone inside Safari's bars); a 5-digit BP needs 46 px
// and 「ライド中」 48 px at the usual 12 px, more than such a card is wide.
import { measureText } from "../text/wrap";
import { HELD_SLOT_SCALE, type GuiTile, type GuiTileStack } from "./gui";
import type { Rect } from "./layout";

/** `px`: the text's size; under 12 the shell draws its 12 px text scaled down. */
export type TileBadge = { text: string; rect: Rect; px: number };

export type TileBadges = { ride?: TileBadge; stack?: TileBadge & { hidden: boolean }; sp?: TileBadge; sub?: TileBadge };

const FULL_PX = 12;
const MIN_PX = 9;
/** The longest BP printed: every BP on the board takes the size at which this one fits. */
const LONGEST_BP = "00000";
const RIDING = "ライド中";
/** The card under the unit is only a stacked card right now (GuiTile.ridePaused). */
const STACKED_ON = "重ね";
/** The badge of a unit drawn on another card. */
export const ridingLabel = (tile: Pick<GuiTile, "ridePaused">): string => (tile.ridePaused ? STACKED_ON : RIDING);

/** The largest size from 12 px down to `min` at which `text` is at most `room` wide. */
export function fitTextPx(text: string, room: number, min = MIN_PX): number {
  for (let px = FULL_PX; px > min; px--) if (measureText(text, px) <= room) return px;
  return min;
}

/** 「重3」 (any of them face up) or 「裏4」 (all face down), the words the 常駐 pile uses. */
export function stackLabel(stack: Pick<GuiTileStack, "count" | "hidden">): string {
  return `${stack.hidden === stack.count ? "裏" : "重"}${stack.count}`;
}

/**
 * The badges of a small card at `rect`, whose neighbours are `gap` away: a badge wider than the card may reach
 * into the gap, short of its middle on either side. `covered`: a vehicle under its rider shows no BP and no SP.
 */
export function smallTileBadges(tile: Pick<GuiTile, "sub" | "sp" | "stack" | "ridingOn" | "ridePaused" | "kind" | "held">, rect: Rect, gap: number, covered = false): TileBadges {
  const over = Math.max(0, gap - 2);
  // A held card's slot is wider; its texts keep the size of the upright cards beside it.
  const room = (tile.held ? Math.round(rect.w / HELD_SLOT_SCALE) : rect.w) + over;
  const right = rect.x + rect.w;
  const centred = (w: number) => rect.x + Math.round((rect.w - w) / 2);
  const width = (text: string, px: number, pad: number) => Math.ceil(measureText(text, px)) + pad;

  const bpPx = fitTextPx(LONGEST_BP, room - 4);
  const subH = bpPx + 4;
  const subTop = rect.y + rect.h - subH - 1;
  const out: TileBadges = {};
  if (!covered && tile.kind !== "hidden" && tile.sub) {
    const isBp = /^-?\d+$/.test(tile.sub);
    const px = isBp ? Math.min(bpPx, fitTextPx(tile.sub, room - 4)) : fitTextPx(tile.sub, room - 1, 7);
    const w = Math.max(rect.w - 2, width(tile.sub, px, isBp ? 4 : 1));
    out.sub = { text: tile.sub, px, rect: { x: centred(w), y: subTop, w, h: subH } };
  }

  const ridePx = fitTextPx(RIDING, room - 1);
  if (tile.ridingOn) {
    const w = Math.max(rect.w - 2, width(RIDING, ridePx, 1));
    out.ride = { text: ridingLabel(tile), px: ridePx, rect: { x: centred(w), y: rect.y + 1, w, h: ridePx + 2 } };
  }

  const px = Math.min(11, bpPx);
  const h = px + 3;
  const spText = `SP${tile.sp}`;
  const spW = !covered && tile.sp ? width(spText, px, 4) : 0;
  const stackText = tile.stack ? stackLabel(tile.stack) : "";
  const stackW = tile.stack ? width(stackText, px, 4) : 0;
  const stackY = tile.ridingOn ? rect.y + ridePx + 4 : rect.y + 1;
  const spY = subTop - h;
  // At the same height (under 「ライド中」, or on a very low card) they part to the two sides, into the gap if they must.
  const crowd = spW && stackW && stackY + h > spY ? Math.max(0, spW + stackW + 2 - rect.w) : 0;
  if (tile.stack) {
    out.stack = { text: stackText, px, hidden: tile.stack.hidden === tile.stack.count, rect: { x: right - stackW - 1 + Math.ceil(crowd / 2), y: stackY, w: stackW, h } };
  }
  if (spW) out.sp = { text: spText, px, rect: { x: rect.x + 1 - Math.floor(crowd / 2), y: spY, w: spW, h } };
  return out;
}
