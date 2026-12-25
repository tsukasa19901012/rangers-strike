// Deck builder over the full card pool, as a graphical screen like GuiMatch:
// a filterable grid of cards, the focused card's image and text on the left,
// and a menu for starting points, saving and leaving. Deck rules (40 cards,
// copies per same name) come from the engine's DeckApi; the core only counts.
//
// Controls (Vita): D-pad moves over the grid (pages flip at the edges),
// ○ adds one copy, □ removes one, L switches catalog / deck, R cycles the
// category filter, △ the type filter, × opens the menu (its 絞り込み item opens
// the filter panel, deckFilterPanel.ts). Tapping a filter chip opens the panel.
//
// Free-text search (card number, name, features, effect text) and the deck
// name are typed in the shell: the web shell puts text fields over
// geometry.search / geometry.nameField and calls setText(). Filters and
// search live in cardSearch.ts.
import type { CardDefinition, DeckApi, DeckEntry, EngineApi } from "../engineApi";
import { ListCursor, type LogicalInput } from "../input/actions";
import type { CustomDeck } from "../platform/settings";
import { fitLine, measureText, wrapText, type WrapOptions } from "../text/wrap";
import { cardFieldLines, cardKindLabel, effectParagraphs } from "../view/cardFields";
import { detailArtWidth, isWideDetail } from "../view/gui";
import type { Rect, Viewport } from "../view/layout";
import { boxMarks, type GuiBox, type MenuRowView, type PanelLine, type PanelTone } from "./guiMatch";
import {
  cardFilters,
  cardSearchText,
  emptySelection,
  filterSummary,
  FILTER_KEYS,
  matchesFilters,
  matchesTerms,
  searchTerms,
  toggleFilterOption,
  type CardFilter,
  type FilterKey,
  type FilterSelection,
} from "./cardSearch";
import {
  filterPanelView,
  layoutFilterPanel,
  maxScroll,
  panelNeighbor,
  scrollToShow,
  type DeckFilterPanelView,
  type FilterPanelLayout,
  type PanelMetrics,
} from "./deckFilterPanel";

const FONT_PX = 12;
const LINE_H = 15;
const CARD_ASPECT = 190 / 130;
const TOAST_FRAMES = 120;
const MENU_ROWS = 12;

/**
 * What a filter chip does: "view" switches catalog / deck, "filters" or a filter
 * key opens the filter panel (at that filter's row), "clear" resets the filters
 * and the search text.
 */
export type DeckChipKey = "view" | FilterKey | "filters" | "clear";
const DEFAULT_CHIPS: readonly DeckChipKey[] = ["view", "type", "category"];
/** Console button names on the default (Vita) chips. */
const CHIP_BUTTONS: Partial<Record<DeckChipKey, string>> = { view: "L", type: "△", category: "R" };
export const DECK_NAME_MAX = 24;

/** A text field the shell draws (the core only keeps the text). */
export type DeckTextField = { id: "search" | "name"; rect: Rect; text: string; placeholder: string; maxLength: number };

export type DeckGeometry = {
  width: number;
  height: number;
  fontPx: number;
  lineHeight: number;
  topBar: Rect;
  footer: Rect;
  detail: Rect;
  chips: Rect[];
  /** What each chip rect is (default: view, type, category). */
  chipKeys?: readonly DeckChipKey[];
  /** Where a chip per chosen filter goes (「Sユニット」「コスト0・1・2」), after the fixed chips. */
  summary?: Rect;
  /** Where the shell shows a text field for free-text search (none on Vita). */
  search?: Rect;
  /** Where the shell shows a text field for the deck name (none on Vita). */
  nameField?: Rect;
  grid: Rect;
  cols: number;
  rows: number;
  tileW: number;
  tileH: number;
  gap: number;
};

export type DeckTileView = {
  cardId: string;
  rect: Rect;
  /** Copies of this card in the deck. */
  count: number;
  /** "2/3" style badge; empty when nothing is in the deck and the card can be added. */
  badge: string;
  /** No copy can be added (same-name limit reached) and none is in the deck. */
  dimmed: boolean;
  focused: boolean;
  /** Short name for builds without card images. */
  name: string;
};

export type DeckBuilderView = {
  geometry: DeckGeometry;
  topBar: string;
  /** The deck is legal (40+ cards, copy limits). */
  valid: boolean;
  toast: string;
  chips: { key: DeckChipKey; text: string; rect: Rect; active: boolean }[];
  /** Search and deck-name fields, when the geometry has them (hidden while a menu is open). */
  textFields: DeckTextField[];
  tiles: DeckTileView[];
  pageText: string;
  emptyText: string;
  detailArt?: { cardId: string; hidden: boolean; rect: Rect };
  detailLines: PanelLine[];
  /** The focused card whole (attributes and text), for the shell's full-text panel. */
  detailFull?: { name: string; fields: string[]; text: string };
  /** The detail panel left some of the card out: its last line says that a tap opens `detailFull`. */
  detailCut: boolean;
  /** Add / remove buttons for the focused card in a phone's detail panel (no right click there). */
  detailButtons: { id: "add" | "remove"; text: string; enabled: boolean; rect: Rect }[];
  menu?: GuiBox;
  /** The 絞り込み panel, when open. */
  filterPanel?: DeckFilterPanelView;
  footer: string;
};

export type DeckBuilderResult = { kind: "saved"; deck: CustomDeck } | { kind: "deleted"; id: string } | { kind: "closed" };

/** What the builder asks the shell to show over it: the share panel, the box to paste a card list into, or the deck as card images. */
export type DeckShellRequest = "share" | "paste" | "list";

type MenuItem = {
  label: string;
  run: () => void;
  /** A short note the shell's window shows beside the label (「47種」, 「2件」). */
  note?: string;
  /** Shown but not pressable in the shell's window (自作デッキ with none saved). */
  disabled?: boolean;
  /** Deletes something: the shell's window shows it in red. */
  danger?: boolean;
  /** A deck in a deck list (the shell's window shows those as a grid of decks, without the ‹ 戻る row). */
  deck?: boolean;
};

/**
 * The open menu for a shell that draws its own windows (web): the same window as the title's deck picker.
 * `choices` are the menu's buttons; a `decks` menu is a deck list (‹ 戻る, then the decks as a grid).
 * Pick a row with `pickMenu(index)`; 閉じる / ‹ 戻る / Esc is `cancelMenu()`.
 */
export type DeckMenuWindow =
  | { kind: "choices"; title: string; items: { index: number; label: string; note?: string; disabled?: boolean; danger?: boolean }[] }
  | { kind: "decks"; title: string; heading: string; decks: { index: number; name: string }[]; empty: string };

export function computeDeckGeometry(viewport: Viewport): DeckGeometry {
  const width = Math.max(400, Math.floor(viewport.width));
  const height = Math.max(240, Math.floor(viewport.height));
  const topBar = { x: 0, y: 0, w: width, h: LINE_H };
  const footer = { x: 0, y: height - LINE_H, w: width, h: LINE_H };
  const detailW = Math.round(width * 0.245);
  const detail = { x: 0, y: LINE_H, w: detailW, h: footer.y - LINE_H };
  const left = detailW + 2;
  const chipW = Math.floor((width - left - 2 * 3) / 3);
  const chips = [0, 1, 2].map((i) => ({ x: left + i * (chipW + 2), y: LINE_H + 1, w: chipW, h: LINE_H }));
  const grid = { x: left, y: LINE_H * 2 + 3, w: width - left - 2, h: footer.y - (LINE_H * 2 + 3) - 2 };
  const gap = 2;
  const cols = Math.max(4, Math.floor((grid.w + gap) / (40 + gap)));
  const tileW = Math.floor((grid.w + gap) / cols) - gap;
  const tileH = Math.round(tileW * CARD_ASPECT);
  const rows = Math.max(1, Math.floor((grid.h + gap) / (tileH + gap)));
  return { width, height, fontPx: FONT_PX, lineHeight: LINE_H, topBar, footer, detail, chips, grid, cols, rows, tileW, tileH, gap };
}

export class DeckBuilder {
  private geometry: DeckGeometry;
  private readonly deck: DeckApi;
  private entries = new Map<string, number>();
  private deckId: string | null = null;
  private deckName = "";
  /** A deck is open (the start menu has been answered). */
  private loaded = false;
  private dirty = false;
  private showDeck = false;
  private readonly filters: CardFilter[];
  /** Chosen options per filter (none = every card). */
  private selection: FilterSelection = emptySelection();
  /** The 絞り込み panel: the focused button and how far its rows are scrolled (px). */
  private panel: { focus: number; scroll: number } | null = null;
  private query = "";
  private terms: string[] = [];
  private searchIndex: Map<string, string> | null = null;
  private index = 0;
  private page = 0;
  private menu: { title: string; items: MenuItem[]; cursor: ListCursor; back?: () => void; list?: "starter" | "saved" } | null = null;
  private toastText = "";
  private toastFrames = 0;
  private listCache: { key: string; cards: CardDefinition[] } | null = null;
  private countsByName = new Map<string, number>();
  private validation = { ok: false, total: 0, errors: [] as string[] };
  private readonly byId: Map<string, CardDefinition>;
  /** Set when the builder wants to close; the controller reads and clears it. */
  result: DeckBuilderResult | null = null;
  /** Set when a menu row asks for the shell's share panel or paste box; the shell takes it. */
  request: DeckShellRequest | null = null;

  constructor(
    private readonly engine: EngineApi,
    viewport: Viewport,
    private readonly saved: () => CustomDeck[],
    private readonly cardArt = false,
    /** Screen geometry for a viewport (the Vita layout unless a shell supplies its own). */
    private readonly layout: (viewport: Viewport) => DeckGeometry = computeDeckGeometry,
    /** The shell can share decks and read pasted card lists (web; Vita has neither). */
    private readonly sharing = false,
  ) {
    this.deck = engine.deckApi;
    this.byId = new Map(this.deck.cards.map((card) => [card.id, card]));
    this.filters = cardFilters(this.deck.cards);
    this.geometry = layout(viewport);
    this.recount();
    this.openStartMenu();
  }

  setViewport(viewport: Viewport): void {
    this.geometry = this.layout(viewport);
  }

  /** Call once per frame (toast timer). Returns true when the view changed. */
  frame(): boolean {
    if (this.toastFrames <= 0) return false;
    this.toastFrames--;
    return this.toastFrames === 0;
  }

  // ------------------------------------------------------------ deck state

  private load(entries: readonly DeckEntry[], name: string, id: string | null): void {
    this.entries = new Map(entries.filter((e) => e.count > 0).map((e) => [e.cardId, e.count]));
    this.deckName = name;
    this.loaded = true;
    this.deckId = id;
    this.dirty = false;
    this.index = 0;
    this.page = 0;
    this.recount();
  }

  /** Opens a saved deck for editing (skips the start menu). */
  open(deck: CustomDeck): void {
    this.load(deck.entries, deck.name, deck.id);
    this.menu = null;
  }

  /** Starts a new, unsaved deck from a pasted card list. */
  importDeck(name: string, entries: readonly DeckEntry[]): void {
    this.load(entries, this.nextName(name.trim() || "取り込んだデッキ"), null);
    this.dirty = true;
    this.menu = null;
    this.toast(`${this.validation.total}枚を取り込みました`);
  }

  /** The deck being edited, for the share panel. */
  currentDeck(): { name: string; entries: DeckEntry[] } {
    return { name: this.deckName.trim() || "名前なし", entries: this.deckEntries() };
  }

  private deckEntries(): DeckEntry[] {
    return [...this.entries].map(([cardId, count]) => ({ cardId, count })).sort((a, b) => a.cardId.localeCompare(b.cardId));
  }

  private recount(): void {
    this.countsByName.clear();
    for (const [cardId, count] of this.entries) {
      const card = this.byId.get(cardId);
      if (!card) continue;
      const key = this.deck.sameNameKey(card);
      this.countsByName.set(key, (this.countsByName.get(key) ?? 0) + count);
    }
    this.validation = this.deck.validate(this.deckEntries());
    this.listCache = null;
  }

  private remaining(card: CardDefinition): number {
    return Math.max(0, this.effectiveMax(card) - (this.countsByName.get(this.deck.sameNameKey(card)) ?? 0));
  }

  /**
   * 同名グループに枚数制限のある版が入っていれば、無制限版もその上限（同名3枚）に従う。
   * 例: XG6-056 を入れたら XG7-049 も同名合計3枚まで。ルール: R-DECK-03
   */
  private effectiveMax(card: CardDefinition): number {
    let max = this.deck.maxCopies(card);
    const key = this.deck.sameNameKey(card);
    for (const [cardId, count] of this.entries) {
      if (count <= 0) continue;
      const other = this.byId.get(cardId);
      if (!other || this.deck.sameNameKey(other) !== key) continue;
      max = Math.min(max, this.deck.maxCopies(other));
    }
    return max;
  }

  private add(card: CardDefinition): void {
    if (this.remaining(card) <= 0) {
      this.toast(`${card.name} はこれ以上入れられません`);
      return;
    }
    this.entries.set(card.id, (this.entries.get(card.id) ?? 0) + 1);
    this.dirty = true;
    this.recount();
    this.toast(`${card.name} を入れた（${this.validation.total}枚）`);
  }

  private remove(card: CardDefinition): void {
    const count = this.entries.get(card.id) ?? 0;
    if (count <= 0) return;
    if (count === 1) this.entries.delete(card.id);
    else this.entries.set(card.id, count - 1);
    this.dirty = true;
    this.recount();
    this.toast(`${card.name} を抜いた（${this.validation.total}枚）`);
    this.clampIndex();
  }

  private toast(text: string): void {
    this.toastText = text;
    this.toastFrames = TOAST_FRAMES;
  }

  // ------------------------------------------------------------ list / cursor

  private list(): CardDefinition[] {
    const key = `${this.showDeck}|${FILTER_KEYS.map((k) => [...this.selection[k]].join("+")).join(",")}|${this.terms.join(" ")}`;
    if (this.listCache?.key === key) return this.listCache.cards;
    const source = this.showDeck
      ? this.deckEntries().map((e) => this.byId.get(e.cardId)).filter((c): c is CardDefinition => !!c)
      : this.deck.cards;
    const active = this.activeFilters() > 0;
    const index = this.terms.length ? this.searchText() : null;
    const cards = source.filter((card) => {
      if (active && !matchesFilters(card, this.deck.categories(card), this.filters, this.selection)) return false;
      return !index || matchesTerms(index.get(card.id) ?? "", this.terms);
    });
    this.listCache = { key, cards };
    return cards;
  }

  /** Folded search text per card id, built on the first search. */
  private searchText(): Map<string, string> {
    this.searchIndex ??= new Map(this.deck.cards.map((card) => [card.id, cardSearchText(card)]));
    return this.searchIndex;
  }

  // ------------------------------------------------------------ filters / search

  /** Free-text search over number, name, features and effect text (space-separated words must all match). */
  setSearch(text: string): void {
    if (text === this.query) return;
    this.query = text;
    const terms = searchTerms(text);
    if (terms.join(" ") === this.terms.join(" ")) return;
    this.terms = terms;
    this.resetList();
  }

  get searchQuery(): string {
    return this.query;
  }

  /** Text typed into a shell's field (search or deck name). */
  setText(id: DeckTextField["id"], text: string): void {
    if (id === "search") this.setSearch(text);
    else this.setName(text);
  }

  /** Renames the deck; saving uses the trimmed name (an empty one falls back to a default). */
  setName(text: string): void {
    const name = [...text].slice(0, DECK_NAME_MAX).join("");
    if (name === this.deckName) return;
    this.deckName = name;
    this.dirty = true;
  }

  get name(): string {
    return this.deckName;
  }

  private filter(key: FilterKey): CardFilter {
    return this.filters.find((f) => f.key === key)!;
  }

  /** Console R / △: one option at a time (a type's sizes are left to the panel), then every card again. */
  private cycleFilter(key: FilterKey): void {
    const f = this.filter(key);
    const options = f.options.filter((o) => !o.parent);
    const chosen = this.selection[key];
    const at = chosen.size === 1 ? options.findIndex((o) => chosen.has(o.id)) : -1;
    chosen.clear();
    const next = options[at + 1];
    if (next) chosen.add(next.id);
    this.resetList();
  }

  private activeFilters(): number {
    return this.filters.filter((f) => this.selection[f.key].size > 0).length;
  }

  private clearSelection(): void {
    for (const key of FILTER_KEYS) this.selection[key].clear();
    this.resetList();
  }

  private clearFilters(): void {
    this.clearSelection();
    this.query = "";
    this.terms = [];
    this.toast("絞り込みを解除しました");
  }

  // ------------------------------------------------------------ filter panel

  private panelMetrics(): PanelMetrics {
    const g = this.geometry;
    const base = { width: g.width, height: g.height, fontPx: g.fontPx, lineHeight: g.lineHeight };
    // A web landscape screen: over the card grid, under the chips. Otherwise a sheet from the bottom.
    if (g.summary && g.grid.w >= 640) {
      const chip = g.chips[0]!;
      return { ...base, top: chip.y + chip.h + 6, bottom: g.footer.y - 6, left: g.grid.x, right: g.grid.x + g.grid.w };
    }
    return { ...base, top: g.topBar.y + g.topBar.h + 4, bottom: g.footer.y, left: 0, right: g.width };
  }

  private panelLayout(): FilterPanelLayout {
    return layoutFilterPanel(this.panelMetrics(), this.filters);
  }

  /** Opens the panel, focused on the first button of `key`'s row (or the first row). */
  private openFilterPanel(key?: FilterKey): void {
    const layout = this.panelLayout();
    const focus = Math.max(0, key ? layout.items.findIndex((i) => i.kind === "option" && i.key === key) : 0);
    this.panel = { focus, scroll: scrollToShow(layout, focus, 0) };
  }

  private focusPanel(focus: number, layout = this.panelLayout()): void {
    if (!this.panel) return;
    this.panel.focus = Math.max(0, Math.min(layout.items.length - 1, focus));
    this.panel.scroll = scrollToShow(layout, this.panel.focus, this.panel.scroll);
  }

  private pressPanel(index: number, layout = this.panelLayout()): void {
    const item = layout.items[index];
    if (!item) return;
    if (item.kind === "close") this.panel = null;
    else if (item.kind === "clear") this.clearSelection();
    else if (item.kind === "option") {
      toggleFilterOption(this.filter(item.key), this.selection[item.key], item.id);
      this.resetList();
    }
  }

  private panelInput(event: LogicalInput): void {
    const panel = this.panel!;
    const layout = this.panelLayout();
    switch (event.type) {
      case "prev":
      case "next":
        this.focusPanel(panelNeighbor(layout, panel.focus, event.type === "next" ? 1 : -1), layout);
        return;
      case "pagePrev":
      case "pageNext":
        this.focusPanel(panel.focus + (event.type === "pageNext" ? 1 : -1), layout);
        return;
      case "scroll":
        panel.scroll = Math.max(0, Math.min(maxScroll(layout), panel.scroll + event.direction * layout.step * 2));
        return;
      case "select":
        if (!layout.items[event.row]) return;
        panel.focus = event.row;
        if (event.confirm) this.pressPanel(event.row, layout);
        return;
      case "confirm":
        this.pressPanel(panel.focus, layout);
        return;
      case "alt":
        this.clearSelection();
        return;
      case "cancel":
      case "menu":
        this.panel = null;
        return;
      default:
        return;
    }
  }

  /** The chips: the geometry's fixed ones, then one per chosen filter where the geometry has room for them. */
  private chipList(): { key: DeckChipKey; rect: Rect }[] {
    const g = this.geometry;
    const keys = this.chipKeys();
    const list: { key: DeckChipKey; rect: Rect }[] = g.chips.map((rect, i) => ({ key: keys[i] ?? "filters", rect }));
    const area = g.summary;
    if (!area) return list;
    let x = area.x;
    for (const f of this.filters) {
      if (!this.selection[f.key].size) continue;
      const want = Math.ceil(measureText(filterSummary(f, this.selection[f.key]), g.fontPx)) + 28;
      const room = area.x + area.w - x;
      if (room < Math.min(want, 64)) break;
      const w = Math.min(want, room);
      list.push({ key: f.key, rect: { x, y: area.y, w, h: area.h } });
      x += w + 8;
    }
    return list;
  }

  private chipKeys(): readonly DeckChipKey[] {
    return this.geometry.chipKeys ?? DEFAULT_CHIPS;
  }

  private pressChip(key: DeckChipKey | undefined): void {
    if (!key) return;
    if (key === "view") {
      this.showDeck = !this.showDeck;
      this.resetList();
    } else if (key === "filters") this.openFilterPanel();
    else if (key === "clear") this.clearFilters();
    else this.openFilterPanel(key);
  }

  private perPage(): number {
    return this.geometry.cols * this.geometry.rows;
  }

  private clampIndex(): void {
    const count = this.list().length;
    this.index = Math.min(this.index, Math.max(0, count - 1));
    this.page = Math.floor(this.index / this.perPage());
  }

  private moveCursor(delta: number): void {
    const count = this.list().length;
    if (count === 0) return;
    this.index = Math.min(count - 1, Math.max(0, this.index + delta));
    this.page = Math.floor(this.index / this.perPage());
  }

  private focusedCard(): CardDefinition | undefined {
    return this.list()[this.index];
  }

  private resetList(): void {
    this.listCache = null;
    this.index = 0;
    this.page = 0;
  }

  // ------------------------------------------------------------ menus

  /**
   * Opens a menu; `back` is where cancelling it goes (a sub-list goes back to the menu it came from).
   * `list` marks a deck list (the shell's window draws it as a grid of decks).
   */
  private openMenu(title: string, items: MenuItem[], back?: () => void, list?: "starter" | "saved"): void {
    const cursor = new ListCursor();
    cursor.reset(items.length, MENU_ROWS);
    this.menu = { title, items, cursor, back, list };
  }

  /** The start menu: four ways to begin. 「スターターを元にする」「自作デッキを元にする」 open that list. */
  private openStartMenu(): void {
    const saved = this.saved();
    const items: MenuItem[] = [
      { label: "空のデッキから作る", run: () => this.load([], this.nextName("自作デッキ"), null) },
      ...(this.sharing
        ? [
            {
              label: "テキストから取り込む",
              // The start menu stays under the paste box: cancelling it comes back here.
              run: () => {
                this.openStartMenu();
                this.request = "paste";
              },
            },
          ]
        : []),
      { label: "スターターを元にする", note: `${Object.keys(this.engine.starterDecks).length}種`, run: () => this.openStarterList() },
      {
        label: "自作デッキを元にする",
        note: saved.length ? `${saved.length}件` : "まだありません",
        disabled: saved.length === 0,
        run: () => this.openSavedList(),
      },
      { label: "やめる（タイトルへ）", run: () => (this.result = { kind: "closed" }) },
    ];
    this.openMenu("デッキ構築: 始め方を選ぶ", items);
  }

  /** The starter decks; picking one starts a new, unsaved deck from it. */
  private openStarterList(): void {
    const starters = Object.values(this.engine.starterDecks).sort((a, b) => a.name.localeCompare(b.name, "ja"));
    const back = () => this.openStartMenu();
    this.openMenu(
      "スターターを元にする",
      [
        ...starters.map((deck) => ({
          label: deck.name,
          deck: true,
          run: () => this.load(deck.entries, this.nextName(`${deck.name}改`), null),
        })),
        { label: "‹ 戻る", run: back },
      ],
      back,
      "starter",
    );
  }

  /** The saved decks; picking one opens it for editing (saving updates that deck). */
  private openSavedList(): void {
    const saved = this.saved();
    const back = () => this.openStartMenu();
    this.openMenu(
      saved.length ? "自作デッキを元にする" : "自作デッキを元にする（保存したデッキはまだありません）",
      [
        ...saved.map((deck) => ({
          label: deck.name,
          deck: true,
          run: () => this.load(deck.entries, deck.name, deck.id),
        })),
        { label: "‹ 戻る", run: back },
      ],
      back,
      "saved",
    );
  }

  private nextName(base: string, except: string | null = null): string {
    const names = new Set(this.saved().filter((d) => d.id !== except).map((d) => d.name));
    if (!names.has(base)) return base;
    for (let n = 2; ; n++) if (!names.has(`${base}${n}`)) return `${base}${n}`;
  }

  private openMainMenu(): void {
    const items: MenuItem[] = [
      { label: "続ける", run: () => {} },
      {
        label: this.validation.ok ? "保存して戻る" : `保存して戻る（${this.validation.total}枚・対戦には40枚以上）`,
        run: () => this.save(),
      },
      { label: this.dirty ? "保存せずに戻る（変更を捨てる）" : "戻る", run: () => (this.result = { kind: "closed" }) },
      ...(this.sharing
        ? [
            { label: "デッキ一覧（カード画像で見る）", run: () => (this.request = "list") },
            { label: "共有する（URL・テキスト・QR）", run: () => (this.request = "share") },
          ]
        : []),
      { label: "絞り込み", run: () => this.openFilterPanel() },
      { label: "別のデッキを開く", run: () => this.openStartMenu() },
    ];
    if (this.deckId) {
      const id = this.deckId;
      items.push({ label: "このデッキを削除", danger: true, run: () => (this.result = { kind: "deleted", id }) });
    }
    this.openMenu(`${this.deckName.trim() || "名前なし"}（${this.validation.total}枚）`, items);
  }

  /** Saves the deck and leaves the builder (its menu, or the shell's デッキ一覧 panel). */
  save(): void {
    const name = this.deckName.trim() || this.nextName("自作デッキ", this.deckId);
    const deck: CustomDeck = {
      id: this.deckId ?? `d${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
      name,
      entries: this.deckEntries(),
      updatedAt: Date.now(),
    };
    this.result = { kind: "saved", deck };
  }

  // ------------------------------------------------------------ input

  dispatch(event: LogicalInput): void {
    if (this.panel && !this.menu) {
      this.panelInput(event);
      return;
    }
    const menu = this.menu;
    if (menu) {
      switch (event.type) {
        case "prev":
          menu.cursor.move(-1);
          return;
        case "next":
          menu.cursor.move(1);
          return;
        case "pagePrev":
          menu.cursor.page(-1);
          return;
        case "pageNext":
          menu.cursor.page(1);
          return;
        case "scroll":
          // ▲前へ / ▼次へ under the rows, or a swipe over the menu (a phone has no wheel or d-pad).
          menu.cursor.turnPage(event.direction);
          return;
        case "select": {
          const index = menu.cursor.rowToIndex(event.row);
          if (index < 0) return;
          menu.cursor.index = index;
          if (event.confirm) this.runMenu();
          return;
        }
        case "confirm":
          this.runMenu();
          return;
        case "cancel":
          // A sub-list goes back to its menu; the start menu has no deck behind it to return to.
          if (menu.back) menu.back();
          else if (this.loaded) this.menu = null;
          else this.result = { kind: "closed" };
          return;
        default:
          return;
      }
    }
    const cols = this.geometry.cols;
    switch (event.type) {
      case "prev":
        this.moveCursor(-cols);
        break;
      case "next":
        this.moveCursor(cols);
        break;
      case "pagePrev":
        this.moveCursor(-1);
        break;
      case "pageNext":
        this.moveCursor(1);
        break;
      case "confirm": {
        const card = this.focusedCard();
        if (card) this.add(card);
        break;
      }
      case "alt": {
        const card = this.focusedCard();
        if (card) this.remove(card);
        break;
      }
      case "toggleLog":
      case "tabPrev":
        this.showDeck = !this.showDeck;
        this.resetList();
        break;
      case "menu":
      case "tabNext":
        this.cycleFilter("category");
        break;
      case "allActions":
        this.cycleFilter("type");
        break;
      case "cancel":
        this.openMainMenu();
        break;
      case "focusTile": {
        const index = this.page * this.perPage() + event.row * cols + event.slot;
        if (index >= this.list().length) break;
        const again = index === this.index;
        this.index = index;
        const card = this.focusedCard();
        if (again && event.open && card) this.add(card);
        break;
      }
      case "selectTab":
        this.pressChip(this.chipList()[event.tab]?.key);
        break;
      default:
        break;
    }
  }

  private chipView(key: DeckChipKey): { text: string; active: boolean } {
    switch (key) {
      case "view":
        return { text: this.showDeck ? "デッキ" : "カード一覧", active: this.showDeck };
      case "filters": {
        const n = this.activeFilters();
        return { text: n ? `絞り込み(${n})` : "絞り込み", active: n > 0 };
      }
      case "clear":
        return { text: "解除", active: false };
      default:
        return { text: filterSummary(this.filter(key), this.selection[key]), active: this.selection[key].size > 0 };
    }
  }

  /** The open menu as the shell's window draws it (null with no menu open). */
  menuWindow(): DeckMenuWindow | null {
    const menu = this.menu;
    if (!menu) return null;
    if (menu.list) {
      const decks = menu.items.flatMap((item, index) => (item.deck ? [{ index, name: item.label }] : []));
      const starters = menu.list === "starter";
      return {
        kind: "decks",
        title: starters ? "スターターを元にする" : "自作デッキを元にする",
        heading: starters ? `スターター（${decks.length}種）` : `自作デッキ（${decks.length}件）`,
        decks,
        empty: "保存したデッキはまだありません",
      };
    }
    return {
      kind: "choices",
      title: menu.title,
      items: menu.items.map((item, index) => ({ index, label: item.label, note: item.note, disabled: item.disabled, danger: item.danger })),
    };
  }

  /** The shell's window pressed a row of the open menu. */
  pickMenu(index: number): void {
    const menu = this.menu;
    const item = menu?.items[index];
    if (!menu || !item || item.disabled) return;
    menu.cursor.index = index;
    this.runMenu();
  }

  /** The shell's window was closed (閉じる / ‹ 戻る / Esc): the same as × on the menu. */
  cancelMenu(): void {
    if (this.menu) this.dispatch({ type: "cancel" });
  }

  private runMenu(): void {
    const menu = this.menu;
    if (!menu) return;
    const item = menu.items[menu.cursor.index];
    this.menu = null;
    item?.run();
  }

  // ------------------------------------------------------------ view

  view(): DeckBuilderView {
    const g = this.geometry;
    let wrap: WrapOptions = { fontPx: g.fontPx, maxWidthPx: g.detail.w - 14 };
    const list = this.list();
    const perPage = this.perPage();
    const pages = Math.max(1, Math.ceil(list.length / perPage));
    const start = this.page * perPage;

    const tiles: DeckTileView[] = list.slice(start, start + perPage).map((card, i) => {
      const count = this.entries.get(card.id) ?? 0;
      const remaining = this.remaining(card);
      const max = this.effectiveMax(card);
      return {
        cardId: card.id,
        rect: {
          x: g.grid.x + (i % g.cols) * (g.tileW + g.gap),
          y: g.grid.y + Math.floor(i / g.cols) * (g.tileH + g.gap),
          w: g.tileW,
          h: g.tileH,
        },
        count,
        badge: count > 0 ? (Number.isFinite(max) ? `${count}/${max}` : `${count}`) : "",
        dimmed: count === 0 && remaining === 0,
        focused: start + i === this.index,
        name: fitLine(card.name, { fontPx: g.fontPx, maxWidthPx: g.tileW - 2 }),
      };
    });

    // Detail panel: the focused card.
    const detailLines: PanelLine[] = [];
    let detailArt: DeckBuilderView["detailArt"];
    let detailFull: DeckBuilderView["detailFull"];
    let detailCut = false;
    let detailButtons: DeckBuilderView["detailButtons"] = [];
    let y = g.detail.y + 4;
    let textX = g.detail.x + 4;
    let textW = g.detail.w - 6;
    const bottom = g.detail.y + g.detail.h - 2;
    let clipped = false;
    const push = (tone: PanelTone, texts: string[]) => {
      for (const text of texts) {
        if (y + g.lineHeight > bottom) {
          clipped = true;
          return;
        }
        detailLines.push({ text, tone, rect: { x: textX, y, w: textW, h: g.lineHeight } });
        y += g.lineHeight;
      }
    };
    const card = this.focusedCard();
    if (card) {
      const stats = [
        card.id,
        cardKindLabel(card),
        card.powerCost !== undefined ? `P${card.powerCost}` : "",
        card.bp !== undefined ? `BP${card.bp}` : "",
        this.deck.categories(card).join("/"),
      ].filter(Boolean);
      const fields = cardFieldLines(card);
      const text = effectParagraphs(card.text ?? "");
      const count = this.entries.get(card.id) ?? 0;
      const remaining = this.remaining(card);
      const countLine = `デッキに${count}枚${Number.isFinite(remaining) ? ` あと${remaining}枚` : ""}`;
      let beside = false;
      if (this.cardArt && isWideDetail(g.detail)) {
        // Wide, short panel (phone portrait): every line beside the image; the
        // attributes are left out (a tap opens the whole card, `detailFull`).
        beside = true;
        const artW = detailArtWidth(g.detail);
        const rect = { x: g.detail.x + 4, y, w: artW, h: Math.round(artW * CARD_ASPECT) };
        detailArt = { cardId: card.id, hidden: false, rect };
        // A touch screen has no right click: ＋/－ buttons on the right add and remove a copy.
        const buttonW = 64;
        const buttonX = g.detail.x + g.detail.w - buttonW - 4;
        const buttonH = Math.floor((g.detail.h - 14) / 2);
        detailButtons = [
          { id: "add", text: "＋ 入れる", enabled: remaining > 0, rect: { x: buttonX, y: g.detail.y + 4, w: buttonW, h: buttonH } },
          { id: "remove", text: "－ 抜く", enabled: count > 0, rect: { x: buttonX, y: g.detail.y + 10 + buttonH, w: buttonW, h: buttonH } },
        ];
        textX = rect.x + rect.w + 6;
        textW = buttonX - textX - 4;
        wrap = { ...wrap, maxWidthPx: textW };
        push("head", wrapText(card.name, { ...wrap, maxLines: 1 }));
        push("dim", wrapText(stats.join(" "), { ...wrap, maxLines: 1 }));
        push("accent", wrapText(countLine, { ...wrap, maxLines: 1 }));
        push("body", wrapText(text, wrap));
      } else if (this.cardArt) {
        // Beside the image: the number; under it the name, the wiki-style attributes (the kind, Sユニット,
        // Mビークル, オペレーション, first, above the categories) and the text.
        const artW = Math.round(g.detail.w * 0.5);
        const rect = { x: g.detail.x + 4, y, w: artW, h: Math.round(artW * CARD_ASPECT) };
        detailArt = { cardId: card.id, hidden: false, rect };
        const sideX = rect.x + rect.w + 4;
        const sideW = g.detail.x + g.detail.w - sideX - 2;
        const tokens = [card.id];
        tokens.slice(0, Math.floor(rect.h / g.lineHeight)).forEach((token, i) =>
          detailLines.push({
            text: fitLine(token, { fontPx: g.fontPx, maxWidthPx: sideW }),
            tone: i === 0 ? "dim" : "body",
            rect: { x: sideX, y: rect.y + i * g.lineHeight, w: sideW, h: g.lineHeight },
          }),
        );
        y = rect.y + rect.h + 3;
        push("head", wrapText(card.name, { ...wrap, maxLines: 2 }));
        push("accent", wrapText(countLine, { ...wrap, maxLines: 2 }));
        for (const field of fields) push("dim", wrapText(field, wrap));
        push("body", wrapText(text, wrap));
      } else {
        push("head", wrapText(card.name, { ...wrap, maxLines: 2 }));
        push("dim", wrapText(stats.join(" "), { ...wrap, maxLines: 2 }));
        push("accent", wrapText(countLine, { ...wrap, maxLines: 2 }));
        push("body", wrapText(text, wrap));
      }
      if (this.cardArt) detailFull = { name: card.name, fields, text };
      // As on the match screen: when the panel left something out, its last line says the whole card opens on a tap.
      if (this.cardArt && (clipped || beside)) {
        const hint = clipped ? "▼ タップで全文" : "▼ タップで詳細";
        if (!clipped) push("accent", [hint]);
        const last = detailLines[detailLines.length - 1];
        if (last && last.text !== hint) detailLines[detailLines.length - 1] = { ...last, text: hint, tone: "accent" };
        detailCut = true;
      }
    }

    let menu: GuiBox | undefined;
    if (this.menu) {
      const m = this.menu;
      // Wide enough on a phone for the starter names (their 「（type A）」 tails stay, see below).
      const w = Math.min(g.width - 32, 340);
      const rowsShown = Math.min(m.items.length, m.cursor.rows);
      // One more line for the ▲前へ / ▼次へ marks when some rows are out of view.
      const markLine = m.items.length > rowsShown ? 1 : 0;
      const h = (rowsShown + 1 + markLine) * g.lineHeight + 6;
      const x = Math.round((g.width - w) / 2);
      const top = Math.max(g.topBar.h + 2, Math.round((g.height - h) / 2));
      const rowWrap: WrapOptions = { fontPx: g.fontPx, maxWidthPx: w - 8 };
      const rows: MenuRowView[] = [];
      for (let r = 0; r < m.cursor.rows; r++) {
        const index = m.cursor.rowToIndex(r);
        if (index < 0) break;
        rows.push({
          text: fitMenuLabel(m.items[index]!.label, rowWrap),
          selected: index === m.cursor.index,
          rect: { x: x + 4, y: top + 3 + (r + 1) * g.lineHeight, w: w - 8, h: g.lineHeight },
        });
      }
      menu = {
        rect: { x, y: top, w, h },
        title: fitLine(`${m.title}${m.items.length > rowsShown ? ` ${m.cursor.index + 1}/${m.items.length}` : ""}`, rowWrap),
        titleRect: { x: x + 4, y: top + 3, w: w - 8, h: g.lineHeight },
        rows,
        marks: markLine ? boxMarks(m.cursor, { x: x + 4, y: top + 3 + (rowsShown + 1) * g.lineHeight, w: w - 8, h: g.lineHeight }) : [],
      };
    }

    const v = this.validation;
    const status = v.ok ? "対戦可" : v.total < 40 ? `あと${40 - v.total}枚` : "枚数制限エラー";
    return {
      geometry: g,
      // With a name field the name is not repeated in the bar.
      topBar: fitLine(`${v.total}枚 ${status}${this.dirty ? "（未保存）" : ""}${g.nameField ? "" : ` ${this.deckName || "デッキ構築"}`}`, {
        fontPx: g.fontPx,
        maxWidthPx: g.width * 0.55,
      }),
      valid: v.ok,
      toast: this.toastFrames > 0 ? fitLine(this.toastText, { fontPx: g.fontPx, maxWidthPx: g.width * 0.44 }) : "",
      chips: this.chipList().map(({ key, rect }) => {
        const chip = this.chipView(key);
        // Button names only on the default (console) chips.
        const button = g.chipKeys ? undefined : CHIP_BUTTONS[key];
        return {
          key,
          active: chip.active,
          text: fitLine(button ? `${chip.text} (${button})` : chip.text, { fontPx: g.fontPx, maxWidthPx: rect.w - 6 }),
          rect,
        };
      }),
      textFields: this.menu || this.panel
        ? []
        : [
            g.nameField && { id: "name" as const, rect: g.nameField, text: this.deckName, placeholder: "デッキ名", maxLength: DECK_NAME_MAX },
            g.search && { id: "search" as const, rect: g.search, text: this.query, placeholder: "カード名・効果・特徴・作品・番号で検索", maxLength: 60 },
          ].filter((f): f is DeckTextField => !!f),
      tiles,
      pageText: list.length ? `${this.index + 1}/${list.length} ${this.page + 1}/${pages}頁` : "",
      emptyText: list.length
        ? ""
        : this.showDeck && this.validation.total === 0
          ? "デッキにカードがありません（L で一覧へ）"
          : "条件に合うカードがありません",
      detailArt,
      detailLines,
      detailFull,
      detailCut,
      detailButtons,
      menu,
      filterPanel: this.panel && !this.menu ? filterPanelView(this.panelLayout(), this.panelMetrics(), this.selection, this.panel.focus, this.panel.scroll, list.length) : undefined,
      footer: this.menu
        ? "↑↓:選ぶ ○:決定 ×:閉じる"
        : this.panel
          ? "↑↓←→:選ぶ ○:選ぶ/外す □:すべて解除 ×:閉じる"
        : "○:1枚入れる □:1枚抜く L:一覧/デッキ △:種類 R:カテゴリ ×:メニュー",
    };
  }
}

/**
 * One menu row. Starters of one product differ only in their 「（type A：…）」 part, so a label too
 * long for the row is cut before that part and inside it, never at its start:
 * 「元にする: ザ・Wインパクト…（type A：仮面ライ…」.
 */
export function fitMenuLabel(label: string, wrap: WrapOptions): string {
  if (measureText(label, wrap.fontPx, wrap.charWidth) <= wrap.maxWidthPx) return label;
  const open = label.indexOf("（");
  if (open <= 0) return fitLine(label, wrap);
  const tailPx = measureText(label.slice(open), wrap.fontPx, wrap.charWidth);
  const head = fitLine(label.slice(0, open), { ...wrap, maxWidthPx: Math.max(wrap.maxWidthPx * 0.45, wrap.maxWidthPx - tailPx) });
  return head + fitLine(label.slice(open), { ...wrap, maxWidthPx: wrap.maxWidthPx - measureText(head, wrap.fontPx, wrap.charWidth) });
}
