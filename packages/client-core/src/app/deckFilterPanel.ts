// The deck builder's 絞り込み panel (2026-12-16 案B): every filter as a row of
// toggle buttons in one panel. Inside a row any chosen option matches (OR),
// across rows every row must match (AND). ユニット, ビークル and オペレーション sit
// in a frame with their sizes / kinds, and so do マルチのみ / マルチ除外. Wide screens get the panel over the card grid with each
// row's title on its left; narrow ones (phones, Vita) a sheet from the bottom
// with the titles above the buttons. When the rows do not fit they scroll.
// Pure layout: the DeckBuilder keeps the selection, focus and scroll.
import { fitLine, measureText } from "../text/wrap";
import type { Rect } from "../view/layout";
import type { CardFilter, FilterKey, FilterOption, FilterSelection } from "./cardSearch";

/** One button of the panel: a filter option, or 「すべて解除」 / 「閉じる」 at the bottom. */
export type FilterPanelItem =
  | { kind: "option"; key: FilterKey; id: string; text: string; parent?: string; rect: Rect; line: number }
  | { kind: "clear" | "close"; text: string; rect: Rect; line: number };

export type DeckFilterPanelView = {
  rect: Rect;
  title: string;
  titleRect: Rect;
  note: string;
  noteRect: Rect;
  /** Row titles (種類, カテゴリ, ...) that are in view. */
  labels: { text: string; rect: Rect }[];
  /** Frames around options that belong together, like a kind and its sizes (one per line they take). */
  frames: Rect[];
  /** Buttons in view; `index` is what a tap sends back (select row). */
  items: { index: number; kind: FilterPanelItem["kind"]; key?: FilterKey; id?: string; text: string; on: boolean; focused: boolean; rect: Rect }[];
  /** 「379枚 が当てはまります」 */
  hit: string;
  hitRect: Rect;
  /** Rows above / below the visible part (▲ / ▼ marks). */
  more: { up: boolean; down: boolean };
  /** Where the ▲ / ▼ marks go (top and bottom edge of the rows). */
  moreRects: { up: Rect; down: Rect };
  /** The rows' area (a swipe over it scrolls). */
  body: Rect;
};

export type FilterPanelLayout = {
  rect: Rect;
  body: Rect;
  /** Every button in content coordinates (body top = 0), options first, then clear and close. */
  items: FilterPanelItem[];
  labels: { text: string; rect: Rect }[];
  contentH: number;
  /** One scroll step (a line of buttons). */
  step: number;
  wide: boolean;
  pad: number;
};

export type PanelMetrics = { width: number; height: number; fontPx: number; lineHeight: number; top: number; bottom: number; left: number; right: number };

const CHECK = "✓ ";

/** Lays out the panel; option buttons and labels in content coordinates, the frame and footer on screen. */
export function layoutFilterPanel(m: PanelMetrics, filters: readonly CardFilter[]): FilterPanelLayout {
  const wide = m.right - m.left >= 640;
  const btnH = Math.round(m.lineHeight * 1.34);
  const gap = Math.max(3, Math.round(m.fontPx * 0.43));
  const padX = Math.max(4, Math.round(m.fontPx * (wide ? 0.55 : 0.43)));
  const pad = Math.max(6, Math.round(m.fontPx * (wide ? 1.0 : 0.7)));
  // Room for the ✓ a chosen button gets (the glyph is narrower than measureText's full-width guess). A narrow
  // sheet has no room for it: a chosen button there shows by its colour alone.
  const checkW = wide ? Math.round(m.fontPx * 0.9) : 0;
  const rect: Rect = wide
    ? { x: m.left, y: m.top, w: m.right - m.left, h: 0 }
    : { x: 0, y: m.top, w: m.width, h: m.bottom - m.top };
  const headH = m.lineHeight + pad;
  const footH = btnH + pad * 2;
  const labelW = wide ? Math.max(...filters.map((f) => measureText(f.title, m.fontPx))) + pad : 0;
  const x0 = rect.x + pad + labelW;
  const x1 = rect.x + rect.w - pad;
  const items: FilterPanelItem[] = [];
  const labels: { text: string; rect: Rect }[] = [];
  let y = 0;
  let line = 0;
  for (const f of filters) {
    if (!wide) {
      labels.push({ text: f.title, rect: { x: rect.x + pad, y, w: x1 - rect.x - pad, h: m.lineHeight } });
      y += m.lineHeight;
    } else {
      labels.push({ text: f.title, rect: { x: rect.x + pad, y: y + Math.round((btnH - m.lineHeight) / 2), w: labelW, h: m.lineHeight } });
    }
    let x = x0;
    let prevFamily: string | undefined;
    const familyOf = (option: FilterOption) => option.narrows ?? option.parent ?? (f.options.some((o) => o.parent === option.id) ? option.id : undefined);
    const widthOf = (option: FilterOption) => Math.ceil(measureText(option.short, m.fontPx) + checkW + padX * 2);
    for (const option of f.options) {
      const family = familyOf(option);
      // A little more room where a framed kind starts or ends.
      if (x > x0 && family !== prevFamily) x += gap;
      const w = widthOf(option);
      // A framed kind that fits on one line is not split over two (「S M L」 alone would not say of what).
      const whole = family && family !== prevFamily ? f.options.filter((o) => familyOf(o) === family).reduce((sum, o) => sum + widthOf(o) + gap, -gap) : 0;
      const need = whole <= x1 - x0 ? Math.max(w, whole) : w;
      if (x > x0 && x + need > x1) {
        x = x0;
        y += btnH + gap;
        line++;
      }
      items.push({ kind: "option", key: f.key, id: option.id, text: option.short, parent: family, rect: { x, y, w: Math.min(w, x1 - x0), h: btnH }, line });
      x += w + gap;
      prevFamily = family;
    }
    y += btnH + gap * (wide ? 3 : 2);
    line++;
  }
  const contentH = y - gap * (wide ? 2 : 1);
  // Only as tall as the rows need: over the grid from the top on a wide screen, a sheet from the bottom otherwise.
  const h = Math.min(m.bottom - m.top, headH + contentH + footH);
  if (!wide) rect.y = m.bottom - h;
  rect.h = h;
  const body: Rect = { x: rect.x, y: rect.y + headH, w: rect.w, h: rect.h - headH - footH };
  // Footer buttons, on screen (not in content coordinates).
  const footY = rect.y + rect.h - pad - btnH;
  const closeW = Math.ceil(measureText("閉じる", m.fontPx) + padX * 4);
  const clearW = Math.ceil(measureText("すべて解除", m.fontPx) + padX * 2);
  items.push(
    { kind: "clear", text: "すべて解除", rect: { x: x1 - closeW - gap * 2 - clearW, y: footY, w: clearW, h: btnH }, line },
    { kind: "close", text: "閉じる", rect: { x: x1 - closeW, y: footY, w: closeW, h: btnH }, line },
  );
  return { rect, body, items, labels, contentH, step: btnH + gap, wide, pad };
}

/** The panel as drawn: content shifted by the scroll, buttons outside the rows' area left out. */
export function filterPanelView(
  layout: FilterPanelLayout,
  m: PanelMetrics,
  selection: FilterSelection,
  focus: number,
  scroll: number,
  hitCount: number,
): DeckFilterPanelView {
  const { rect, body } = layout;
  const pad = layout.pad;
  const shown = (r: Rect) => r.y >= 0 && r.y + r.h <= body.h + 1;
  const toScreen = (r: Rect) => ({ ...r, y: body.y + r.y - scroll });
  const items: DeckFilterPanelView["items"] = [];
  const frames = new Map<string, Rect>();
  layout.items.forEach((item, index) => {
    if (item.kind === "option") {
      const r = { ...item.rect, y: item.rect.y - scroll };
      if (!shown(r)) return;
      const on = selection[item.key].has(item.id);
      items.push({ index, kind: "option", key: item.key, id: item.id, text: on && layout.wide ? `${CHECK}${item.text}` : item.text, on, focused: index === focus, rect: toScreen(item.rect) });
      if (item.parent) {
        const k = `${item.key}|${item.parent}|${item.line}`;
        const s = toScreen(item.rect);
        const f = frames.get(k);
        if (!f) frames.set(k, { x: s.x - 3, y: s.y - 3, w: s.w + 6, h: s.h + 6 });
        else f.w = s.x + s.w + 3 - f.x;
      }
    } else items.push({ index, kind: item.kind, text: item.text, on: false, focused: index === focus, rect: item.rect });
  });
  const labels = layout.labels
    .map((l) => ({ text: l.text, rect: { ...l.rect, y: l.rect.y - scroll } }))
    .filter((l) => shown(l.rect))
    .map((l) => ({ text: l.text, rect: { ...l.rect, y: body.y + l.rect.y } }));
  const titleW = measureText("絞り込み", m.fontPx) + pad;
  const noteText = layout.wide ? "同じ項目の中は「どれか」、項目どうしは「すべて」に当てはまるカード" : "項目の中は「どれか」・項目どうしは「すべて」";
  const noteW = rect.w - pad * 2 - titleW;
  const footer = layout.items[layout.items.length - 2]!.rect;
  return {
    rect,
    title: "絞り込み",
    titleRect: { x: rect.x + pad, y: rect.y + Math.round(pad / 2), w: titleW, h: m.lineHeight },
    note: fitLine(noteText, { fontPx: Math.max(10, m.fontPx - 2), maxWidthPx: noteW }),
    noteRect: { x: rect.x + pad + titleW, y: rect.y + Math.round(pad / 2), w: noteW, h: m.lineHeight },
    labels,
    frames: [...frames.values()],
    items,
    hit: `${hitCount}枚 が当てはまります`,
    hitRect: { x: rect.x + pad, y: footer.y, w: Math.max(0, footer.x - rect.x - pad), h: footer.h },
    more: { up: scroll > 0, down: scroll + body.h < layout.contentH },
    moreRects: {
      up: { x: rect.x + rect.w - pad - 40, y: body.y - m.lineHeight + 2, w: 40, h: m.lineHeight },
      down: { x: rect.x + rect.w - pad - 40, y: body.y + body.h - 4, w: 40, h: m.lineHeight },
    },
    body,
  };
}

/** The scroll (a multiple of the step, within the content) that shows the button `index`. */
export function scrollToShow(layout: FilterPanelLayout, index: number, scroll: number): number {
  const item = layout.items[index];
  if (!item || item.kind !== "option") return scroll;
  const max = maxScroll(layout);
  let next = scroll;
  if (item.rect.y < next) next = item.rect.y;
  if (item.rect.y + item.rect.h > next + layout.body.h) next = item.rect.y + item.rect.h - layout.body.h;
  return Math.max(0, Math.min(max, next));
}

export function maxScroll(layout: FilterPanelLayout): number {
  return Math.max(0, layout.contentH - layout.body.h);
}

/** The button on the line above / below `index` nearest to it across. */
export function panelNeighbor(layout: FilterPanelLayout, index: number, direction: 1 | -1): number {
  const items = layout.items;
  const from = items[index];
  if (!from) return 0;
  const lines = [...new Set(items.map((i) => i.line))].sort((a, b) => a - b);
  const at = lines.indexOf(from.line);
  const target = lines[at + direction];
  if (target === undefined) return index;
  const center = from.rect.x + from.rect.w / 2;
  let best = index;
  let bestD = Infinity;
  items.forEach((item, i) => {
    if (item.line !== target) return;
    const d = Math.abs(item.rect.x + item.rect.w / 2 - center);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}
