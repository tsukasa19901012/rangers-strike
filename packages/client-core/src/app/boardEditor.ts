// 盤面を作るツール（デバッグ用、2026-12-23 案A）: the screen that builds a board card by card. The board lies as on the
// match screen, with the CPU's hand and every pile as places too. This class keeps what is open and chosen, lays
// everything out, and answers taps, drags and typed text; the shell only draws `view().items` in order and passes
// the pointer on (apps/web-pocket/src/EditorView.tsx). The board itself is app/boardDraft.ts.
import type { CardDefinition, CardInstance, CpuLevel, EngineApi, GameState, PlayerId } from "../engineApi";
import { CPU, HUMAN } from "../engineApi";
import { HELD_SLOT_SCALE } from "../view/gui";
import type { Rect, Viewport } from "../view/layout";
import { fitTextPx, smallTileBadges, stackLabel } from "../view/tileBadges";
import { cardKindLabel, effectParagraphs } from "../view/cardFields";
import { isPortrait, WEB_MIN_PORTRAIT, WEB_MIN_VIEWPORT } from "../view/webGui";
import { fitLine, measureText, wrapText } from "../text/wrap";
import { cardFilters, cardSearchText, emptySelection, FILTER_KEYS, matchesFilters, matchesTerms, searchTerms, toggleFilterOption, type CardFilter, type FilterSelection } from "./cardSearch";
import { filterPanelView, layoutFilterPanel, maxScroll, type PanelMetrics } from "./deckFilterPanel";
import {
  addCard, boardWarnings, canFaceDown, canHold, canStack, copyCard, draftPayload, findCard, freeVehicles, hasTop, isDraftState, listPlayer, loadBoard, mount, moveCard,
  newBoard, placeError, removeCard, sameList, setDeck, setTiming, shiftCard, shownCards, shuffleList, swapSides, timingOf, updateCard, ZONE_NAMES,
  type DraftPhase, type DraftState, type DraftZone, type Lie, type ListRef,
} from "./boardDraft";
import type { SharePayload } from "./share";

type Point = { x: number; y: number };

export type EditorBoxTone =
  | "top" | "foot" | "field" | "sheet" | "window" | "menu" | "shade" | "detail" | "pile" | "cpuStrip" | "humanStrip"
  | "battle" | "rush" | "command" | "hand" | "slot" | "target" | "pick" | "fresh" | "focus" | "drop" | "dim";
export type EditorButtonTone = "plain" | "primary" | "on" | "danger" | "off" | "pile" | "slot";
export type EditorTextTone = "title" | "head" | "body" | "dim" | "accent" | "warn" | "good" | "cpu" | "battle" | "rush" | "command" | "hand" | "power" | "operation" | "exile" | "blue";
export type EditorBadgeTone = "name" | "sp" | "stack" | "stackHidden" | "ride" | "count" | "order" | "down";

/** What the shell draws, in this order (later ones on top). */
export type EditorItem =
  | { kind: "box"; rect: Rect; tone: EditorBoxTone }
  | { kind: "text"; rect: Rect; text: string; tone: EditorTextTone; px: 12 | 14 | 16; align: "left" | "center" | "right" }
  | { kind: "button"; rect: Rect; text: string; tone: EditorButtonTone; px: number; hot: boolean }
  | { kind: "card"; rect: Rect; cardId: string; name: string; hidden: boolean; sideways: boolean }
  | { kind: "badge"; rect: Rect; text: string; tone: EditorBadgeTone; px: number };

/** A text input the shell lays over the screen. */
export type EditorField = { id: "search" | "url"; rect: Rect; text: string; placeholder: string; maxLength: number };

export type BoardEditorView = { width: number; height: number; items: EditorItem[]; fields: EditorField[]; /** Changes when the items' meaning does (tests). */ revision: number };

/** What the editor asks the shell for: play the board, make its URL, open a pasted URL, or leave. */
export type EditorRequest = { type: "play" | "share"; payload: SharePayload } | { type: "loadUrl"; text: string } | { type: "close" };

export type EditorDecks = { list: () => { id: string; name: string; custom: boolean }[]; build: (id: string) => { starter?: string; cards?: CardDefinition[] } | null };

/** The editor as it is kept on the device. */
export type EditorSave = { v: 1; state: DraftState; cpuLevel: CpuLevel; decks: Record<PlayerId, string> };

/** Where the next card goes: a list and a place in it, moving on as cards are put in. */
type Dest = { ref: ListRef; index: number; held: boolean; faceDown: boolean; last: string | null };
type Source = "own" | "other" | "all";
type Win =
  | { kind: "timing" }
  | { kind: "decks" }
  | { kind: "deckList"; player: PlayerId; page: number }
  | { kind: "load" }
  | { kind: "move"; id: string }
  | { kind: "vehicle"; id: string }
  | { kind: "values"; id: string };
type Hit = {
  rect: Rect;
  key: string;
  run?: () => void;
  /** The card here (long press, hover detail). */
  cardId?: string;
  /** A card that can be dragged from here. */
  drag?: DragCard;
  /** Where a dragged card lands here, given the pointer. */
  drop?: (p: Point) => { ref: ListRef; index: number };
  /** Turns a page with the wheel or a swipe. */
  page?: (direction: 1 | -1) => void;
};
/** One step of undo: the board, and the decks named beside it. */
type Step = { state: DraftState; deckIds: Record<PlayerId, string> };
export type DragCard = { cardId: string; rect: Rect; instanceId?: string; source?: Source };

const HISTORY = 100;
const TOAST_FRAMES = 200;
const PHASES: readonly [DraftPhase, string][] = [["start", "スタート"], ["charge", "チャージ"], ["rush", "ラッシュ"], ["battle", "バトル"], ["end", "エンド"]];
const ROWS: readonly { player: PlayerId; zone: "battle" | "rush" | "command" | "hand" }[] = [
  { player: CPU, zone: "hand" }, { player: CPU, zone: "command" }, { player: CPU, zone: "rush" }, { player: CPU, zone: "battle" },
  { player: HUMAN, zone: "battle" }, { player: HUMAN, zone: "rush" }, { player: HUMAN, zone: "command" }, { player: HUMAN, zone: "hand" },
];
const PILES: readonly DraftZone[] = ["deck", "discard", "power", "operation", "exile"];
const PILE_TONES: Partial<Record<DraftZone, EditorTextTone>> = { power: "power", operation: "operation", exile: "exile" };
const ASPECT = 190 / 130;
const WHO: Record<PlayerId, string> = { player1: "自分", player2: "CPU" };

const inside = (r: Rect, p: Point) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });

type Frame = {
  portrait: boolean;
  width: number;
  height: number;
  top: Rect;
  timing: Rect;
  strips: [Rect, Rect];
  rows: Rect[];
  tileW: number;
  tileH: number;
  piles: Record<PlayerId, Rect[]>;
  /** The board with its strips and piles. */
  board: Rect;
  shelf: Rect;
  buttons: { undo: Rect; redo: Rect | null; clear: Rect; swap: Rect; share: Rect; play: Rect };
  footer: Rect;
  /** Room for the warnings on a wide screen. */
  notes: Rect | null;
};

/** Eight card rows and two strips stacked in `board`, the piles in a column of `pileW` on their right. */
function stackBoard(board: Rect, stripH: number, gap: number, pileW: number, labelW: number, middle: number) {
  const rowH = Math.floor((board.h - stripH * 2 - gap * (ROWS.length + 1) - middle) / ROWS.length);
  const rows: Rect[] = [];
  const strips: Rect[] = [];
  const piles = {} as Record<PlayerId, Rect[]>;
  let y = board.y;
  for (const player of [CPU, HUMAN]) {
    if (player === HUMAN) y += middle;
    strips.push({ x: board.x, y, w: board.w, h: stripH });
    y += stripH + gap;
    const top = y;
    for (let i = 0; i < ROWS.length / 2; i++) {
      rows.push({ x: board.x, y, w: board.w - pileW - 6, h: rowH });
      y += rowH + gap;
    }
    const h = Math.floor((y - gap - top - 4 * (PILES.length - 1)) / PILES.length);
    piles[player] = PILES.map((_, i) => ({ x: board.x + board.w - pileW, y: top + i * (h + 4), w: pileW, h }));
  }
  const tileH = rowH - 4;
  return { rows, strips: strips as [Rect, Rect], piles, tileH, tileW: Math.floor(tileH / ASPECT), labelW };
}

export function editorFrame(viewport: Viewport): Frame & { labelW: number } {
  if (isPortrait(viewport)) {
    const width = Math.max(WEB_MIN_PORTRAIT.width, Math.floor(viewport.width));
    const height = Math.max(480, Math.floor(viewport.height));
    const short = height < WEB_MIN_PORTRAIT.height;
    const topH = short ? 34 : 40;
    const footer: Rect = { x: 0, y: height - (short ? 18 : 22), w: width, h: short ? 18 : 22 };
    const btnH = short ? 38 : 46;
    const by = footer.y - 4 - btnH;
    const timing: Rect = { x: 8, y: topH + 3, w: width - 16, h: short ? 24 : 28 };
    const board: Rect = { x: 8, y: timing.y + timing.h + 4, w: width - 16, h: 0 };
    board.h = by - 5 - board.y;
    // Four small buttons, and what they leave for 「この盤面で開始」 (106 px on the narrowest phone).
    const side = Math.floor((width - 16) * 0.143);
    const x = (i: number) => 8 + i * (side + 6);
    const playX = x(4);
    return {
      portrait: true,
      width,
      height,
      top: { x: 0, y: 0, w: width, h: topH },
      timing,
      ...stackBoard(board, short ? 17 : 20, 3, 64, 0, 1),
      board,
      shelf: { x: 0, y: short ? 40 : Math.round(height * 0.32), w: width, h: height - (short ? 40 : Math.round(height * 0.32)) },
      buttons: { undo: { x: x(0), y: by, w: side, h: btnH }, redo: null, clear: { x: x(1), y: by, w: side, h: btnH }, swap: { x: x(2), y: by, w: side, h: btnH }, share: { x: x(3), y: by, w: side, h: btnH }, play: { x: playX, y: by, w: width - 8 - playX, h: btnH } },
      footer,
      notes: null,
    };
  }
  const width = Math.max(WEB_MIN_VIEWPORT.width, Math.floor(viewport.width));
  const height = Math.max(WEB_MIN_VIEWPORT.height, Math.floor(viewport.height));
  const top: Rect = { x: 0, y: 0, w: width, h: 44 };
  const footer: Rect = { x: 0, y: height - 26, w: width, h: 26 };
  const y = top.h + 8;
  const h = footer.y - 8 - y;
  const shelfW = clamp(Math.round(width * 0.25), 270, 380);
  const sideW = clamp(Math.round(width * 0.11), 132, 180);
  const side: Rect = { x: width - 8 - sideW, y, w: sideW, h };
  const board: Rect = { x: 8 + shelfW + 10, y, w: side.x - 10 - (8 + shelfW + 10), h };
  const button = (i: number): Rect => ({ x: side.x, y: y + 104 + i * 44, w: sideW, h: 36 });
  return {
    portrait: false,
    width,
    height,
    top,
    timing: { x: 128, y: 7, w: Math.min(400, width - 128 - 400), h: 30 },
    ...stackBoard(board, 24, 4, clamp(Math.round(board.w * 0.15), 104, 130), 64, 4),
    board,
    shelf: { x: 8, y, w: shelfW, h },
    buttons: { play: { x: side.x, y, w: sideW, h: 92 }, share: button(0), undo: button(1), redo: button(2), clear: button(3), swap: button(4) },
    footer,
    notes: { x: side.x, y: y + 104 + 5 * 44 + 4, w: sideW, h: Math.max(0, h - 104 - 5 * 44 - 4) },
  };
}

export class BoardEditor {
  /** Every card the engine knows. */
  private readonly defs: GameState["definitions"];
  private readonly filters: CardFilter[];
  private readonly searchIndex = new Map<string, string>();
  private viewport: Viewport;
  private state: DraftState;
  private past: Step[] = [];
  private future: Step[] = [];
  cpuLevel: CpuLevel = 2;
  private deckIds: Record<PlayerId, string>;
  /** Next deck shuffle's seed. */
  private seed: number;

  private dest: Dest;
  /** A phone's card shelf is open (on a PC it always is). */
  private shelfOpen = false;
  private source: Source = "own";
  private shelfPage = 0;
  private query = "";
  private terms: string[] = [];
  private selection: FilterSelection = emptySelection();
  private filterScroll: number | null = null;

  /** The pile (or stack) whose cards are laid out, its page and chosen card; `placing`: the next tap gives the chosen card its place. */
  private pile: { ref: ListRef; page: number; picked: string | null; placing: boolean } | null = null;
  /** The board card whose menu is open. */
  private menu: string | null = null;
  private win: Win | null = null;
  private url = "";

  private focus: string | null = null;
  private hot: string | null = null;
  private dragOver: Rect | null = null;
  /** Where the arrow keys are (null while the pointer is used). */
  private cursor: Point | null = null;
  private toastText = "";
  private toastFrames = 0;
  private revision = 0;
  private cache: { view: BoardEditorView; hits: Hit[] } | null = null;

  request: EditorRequest | null = null;

  constructor(
    private readonly engine: EngineApi,
    viewport: Viewport,
    private readonly decks: EditorDecks,
    start: { decks: Record<PlayerId, string>; cpuLevel: CpuLevel; saved?: unknown; seed: number },
    private readonly random: () => number = Math.random,
  ) {
    this.viewport = viewport;
    this.filters = cardFilters(engine.deckApi.cards);
    this.deckIds = { ...start.decks };
    this.cpuLevel = start.cpuLevel;
    this.seed = start.seed;
    const [one, two = one] = engine.ALL_STARTER_DECK_IDS;
    this.defs = engine.createStarterGame({ player1Starter: one, player2Starter: two, seed: 1 }).definitions;
    this.state = this.fresh();
    const saved = start.saved as Partial<EditorSave> | null | undefined;
    if (saved?.v === 1 && isDraftState(saved.state)) {
      this.state = this.known(saved.state);
      if (saved.decks) this.deckIds = { ...this.deckIds, ...saved.decks };
      if (saved.cpuLevel && saved.cpuLevel >= 1 && saved.cpuLevel <= 7) this.cpuLevel = saved.cpuLevel;
    }
    this.dest = this.destFor({ player: HUMAN, zone: "battle" });
  }


  /** Both decks undealt. */
  private fresh(): DraftState {
    const spec = (player: PlayerId) => this.decks.build(this.deckIds[player]) ?? { starter: this.engine.ALL_STARTER_DECK_IDS[player === HUMAN ? 0 : 1] };
    return newBoard(this.engine, { player1: spec(HUMAN), player2: spec(CPU) }, this.seed++);
  }

  /** The board without the cards this version does not know. */
  private known(state: DraftState): DraftState {
    let next = state;
    const visit = (cards: readonly CardInstance[]) => {
      for (const c of cards) {
        if (!this.defs[c.cardId]) next = removeCard(next, c.instanceId);
        else if (c.stackedCards) visit(c.stackedCards);
      }
    };
    for (const player of [HUMAN, CPU]) for (const { zone } of [...ROWS.filter((r) => r.player === player), ...PILES.map((z) => ({ zone: z }))]) visit(state.players[player][zone] ?? []);
    return next;
  }

  // ------------------------------------------------------------ for the controller

  /** Every card, for the shell's whole-card view. */
  get definitions(): GameState["definitions"] {
    return this.defs;
  }

  get board(): DraftState {
    return this.state;
  }

  save(): EditorSave {
    return { v: 1, state: this.state, cpuLevel: this.cpuLevel, decks: this.deckIds };
  }

  payload(): SharePayload {
    return draftPayload(this.state, this.cpuLevel);
  }

  /** Opens a board from a match or a shared URL (one step of undo away from the board before it). */
  load(state: DraftState, cpuLevel: CpuLevel): void {
    this.commit(this.known(loadBoard(state)));
    this.cpuLevel = cpuLevel;
    this.win = null;
    this.menu = null;
    this.pile = null;
    this.shelfOpen = false;
    this.url = "";
    this.setDest(this.destFor({ player: HUMAN, zone: "battle" }));
    this.toast("盤面を読み込みました");
  }

  setViewport(viewport: Viewport): void {
    this.viewport = viewport;
    this.touch();
  }

  /** Once per frame (the notice's timer). True when the view changed. */
  frame(): boolean {
    if (this.toastFrames <= 0 || --this.toastFrames > 0) return false;
    this.touch();
    return true;
  }

  toast(text: string): void {
    this.toastText = text;
    this.toastFrames = TOAST_FRAMES;
    this.touch();
  }

  private touch(): void {
    this.revision++;
    this.cache = null;
  }

  private commit(next: DraftState, deckIds = this.deckIds): void {
    if (next === this.state) return;
    this.past.push({ state: this.state, deckIds: this.deckIds });
    if (this.past.length > HISTORY) this.past.shift();
    this.future = [];
    this.state = next;
    this.deckIds = deckIds;
    this.touch();
  }

  private travel(from: Step[], to: Step[]): void {
    const step = from.pop();
    if (!step) return;
    to.push({ state: this.state, deckIds: this.deckIds });
    const next = step.state;
    this.state = next;
    this.deckIds = step.deckIds;
    // What was open may name a card that is not there now.
    if (this.menu && !findCard(next, this.menu)) this.menu = null;
    if (this.pile && "hostId" in this.pile.ref && !findCard(next, this.pile.ref.hostId)) this.pile = null;
    if (this.pile?.picked && !findCard(next, this.pile.picked)) this.pile = { ...this.pile, picked: null, placing: false };
    if (this.win && "id" in this.win) this.win = null;
    if ("hostId" in this.dest.ref && !findCard(next, this.dest.ref.hostId)) this.dest = this.destFor({ player: HUMAN, zone: "battle" });
    this.dest = { ...this.dest, index: Math.min(this.dest.index, shownCards(next, this.dest.ref).length), last: null };
    this.touch();
  }

  undo(): void {
    this.travel(this.past, this.future);
  }

  redo(): void {
    this.travel(this.future, this.past);
  }

  // ------------------------------------------------------------ choosing where cards go

  private get portrait(): boolean {
    return isPortrait(this.viewport);
  }

  /** The usual next place: on top of a pile, after the last card of a row. */
  private destFor(ref: ListRef, index?: number): Dest {
    const zone = "hostId" in ref ? null : ref.zone;
    return { ref, index: index ?? (hasTop(ref) ? 0 : shownCards(this.state, ref).length), held: false, faceDown: zone === null, last: null };
  }

  private setDest(dest: Dest): void {
    const player = listPlayer(this.state, dest.ref);
    const before = listPlayer(this.state, this.dest.ref);
    this.dest = dest;
    if (player !== before) this.shelfPage = 0;
    this.touch();
  }

  private openShelf(dest: Dest): void {
    this.menu = null;
    this.setDest(dest);
    this.shelfOpen = this.portrait;
  }

  private openPile(ref: ListRef): void {
    this.menu = null;
    this.pile = { ref, page: 0, picked: null, placing: false };
    if (!this.portrait) this.setDest(this.destFor(ref));
    this.touch();
  }

  /** 「自分のバトル」「CPUの山札」「クウガUFの下」 */
  private refName(ref: ListRef): string {
    if ("hostId" in ref) {
      const host = findCard(this.state, ref.hostId);
      return `${host ? this.name(host.card.cardId) : ""}の下`;
    }
    return `${WHO[ref.player]}の${ZONE_NAMES[ref.zone]}`;
  }

  private name(cardId: string): string {
    return this.defs[cardId]?.name ?? cardId;
  }

  /** The owner of the deck a shelf tab shows. */
  private sourcePlayer(source: Source): PlayerId | null {
    if (source === "all") return null;
    const own = listPlayer(this.state, this.dest.ref) ?? HUMAN;
    return source === "own" ? own : own === HUMAN ? CPU : HUMAN;
  }

  /** The cards on the shelf: every card, or what is left of a deck with its count. */
  private shelfCards(): { cardId: string; count: number | null }[] {
    const player = this.sourcePlayer(this.source);
    const active = FILTER_KEYS.some((k) => this.selection[k].size > 0);
    const pass = (card: CardDefinition | undefined): boolean => {
      if (!card) return false;
      if (active && !matchesFilters(card, this.engine.deckApi.categories(card), this.filters, this.selection)) return false;
      if (!this.terms.length) return true;
      let text = this.searchIndex.get(card.id);
      if (text === undefined) this.searchIndex.set(card.id, (text = cardSearchText(card)));
      return matchesTerms(text, this.terms);
    };
    if (!player) return this.engine.deckApi.cards.filter(pass).map((c) => ({ cardId: c.id, count: null }));
    const counts = new Map<string, number>();
    for (const c of this.state.players[player].deck) counts.set(c.cardId, (counts.get(c.cardId) ?? 0) + 1);
    return [...counts].filter(([id]) => pass(this.defs[id])).sort(([a], [b]) => a.localeCompare(b)).map(([cardId, count]) => ({ cardId, count }));
  }

  /** A shelf card goes to the place chosen (or to where it was dropped). */
  private put(cardId: string, source: Source, at?: { ref: ListRef; index: number }): void {
    const ref = at?.ref ?? this.dest.ref;
    const error = placeError(this.defs[cardId], ref);
    if (error) return this.toast(error);
    const here = sameList(ref, this.dest.ref);
    const lie: Lie = here ? { held: this.dest.held && canHold(ref), faceDown: this.dest.faceDown && canFaceDown(ref) } : { faceDown: "hostId" in ref };
    const player = this.sourcePlayer(source);
    let index = at?.index ?? this.dest.index;
    let id: string;
    if (player) {
      // The lowest copy in the deck, so an order made at its top stays.
      const deckRef = { player, zone: "deck" } as const;
      const deck = shownCards(this.state, deckRef);
      const from = deck.map((c) => c.cardId).lastIndexOf(cardId);
      if (from < 0) return;
      id = deck[from]!.instanceId;
      if (sameList(ref, deckRef) && from < index) index--;
      this.commit(moveCard(this.state, id, ref, at?.index ?? this.dest.index, lie));
    } else {
      const next = addCard(this.state, cardId, ref, index, lie);
      const old = new Set(shownCards(this.state, ref).map((c) => c.instanceId));
      id = shownCards(next, ref).find((c) => !old.has(c.instanceId))!.instanceId;
      this.commit(next);
    }
    // The next card goes after this one: tapped in the order they should lie.
    const place = shownCards(this.state, ref).findIndex((c) => c.instanceId === id);
    if (here) this.dest = { ...this.dest, index: (place < 0 ? index : place) + 1, last: id };
    if (this.pile && sameList(this.pile.ref, ref)) this.pile = { ...this.pile, page: Math.floor(Math.max(0, place) / this.pilePerPage()) };
    this.touch();
  }

  /** The top card of the player's own deck goes to the place chosen (filling the power zone or a hand quickly). */
  private putTop(): void {
    const player = listPlayer(this.state, this.dest.ref) ?? HUMAN;
    const top = this.state.players[player].deck[0];
    if (!top) return this.toast(`${WHO[player]}の山札がありません`);
    const { ref } = this.dest;
    const error = placeError(this.defs[top.cardId], ref);
    if (error) return this.toast(error);
    this.commit(moveCard(this.state, top.instanceId, ref, this.dest.index, { held: this.dest.held && canHold(ref), faceDown: this.dest.faceDown && canFaceDown(ref) }));
    const place = shownCards(this.state, ref).findIndex((c) => c.instanceId === top.instanceId);
    this.dest = { ...this.dest, index: place + 1, last: top.instanceId };
    this.touch();
  }

  private relocate(id: string, ref: ListRef, index: number): boolean {
    const card = findCard(this.state, id);
    if (!card) return false;
    const error = placeError(this.defs[card.card.cardId], ref);
    if (error) {
      this.toast(error);
      return false;
    }
    this.commit(moveCard(this.state, id, ref, index));
    this.dest = { ...this.dest, index: Math.min(this.dest.index, shownCards(this.state, this.dest.ref).length), last: null };
    return true;
  }

  // ------------------------------------------------------------ pointer and keys

  private layout(): { view: BoardEditorView; hits: Hit[] } {
    return (this.cache ??= this.draw());
  }

  private hitAt(p: Point, want: (hit: Hit) => boolean = () => true): Hit | undefined {
    const hits = this.layout().hits;
    // Topmost first; a window's own background stops the search.
    for (let i = hits.length - 1; i >= 0; i--) {
      const hit = hits[i]!;
      if (!inside(hit.rect, p)) continue;
      if (want(hit)) return hit;
      if (hit.key.startsWith("shade")) return undefined;
    }
    return undefined;
  }

  tap(p: Point): void {
    this.hitAt(p, (h) => !!h.run || h.key.startsWith("shade"))?.run?.();
  }

  /** The pointer over the screen: lights the button and shows the card under it. True when the view changed. */
  hover(p: Point | null): boolean {
    const hit = p ? this.hitAt(p, (h) => !!h.run || !!h.cardId || h.key.startsWith("shade")) : undefined;
    const hot = hit?.run ? hit.key : null;
    const focus = hit?.cardId ?? this.focus;
    const keys = p ? this.cursor : null;
    if (p) this.cursor = null;
    if (hot === this.hot && focus === this.focus && !keys) return false;
    this.hot = hot;
    this.focus = focus;
    this.touch();
    return true;
  }

  /** The arrow keys: on to the nearest thing that can be pressed in that direction. */
  move(dx: -1 | 0 | 1, dy: -1 | 0 | 1): void {
    const spots = this.layout().hits.flatMap((hit) => {
      // A row is reached by its ＋, which does the same.
      const at = hit.run && !/^(shade|row:)/.test(hit.key) ? this.spotOn(hit) : null;
      return at ? [at] : [];
    });
    if (!spots.length) return;
    const from = this.cursor;
    let best: Point | null = null;
    let least = Infinity;
    for (const at of spots) {
      if (!from) {
        const d = at.y * 4 + at.x;
        if (d < least) (least = d), (best = at);
        continue;
      }
      const ahead = (at.x - from.x) * dx + (at.y - from.y) * dy;
      const aside = Math.abs((at.x - from.x) * dy) + Math.abs((at.y - from.y) * dx);
      if (ahead <= 2) continue;
      const d = ahead + aside * 8;
      if (d < least) (least = d), (best = at);
    }
    if (!best) return;
    this.hover(best);
    this.cursor = best;
    this.touch();
  }

  /** Enter: presses what the arrow keys are on. */
  press(): void {
    const at = this.cursor;
    if (!at) return this.move(0, 1);
    this.tap(at);
    this.hover(at);
    this.cursor = at;
    this.touch();
  }

  /** A point where this hit is the one a tap reaches: its middle, or its left edge when another card lies over it. */
  private spotOn(hit: Hit): Point | null {
    const y = hit.rect.y + hit.rect.h / 2;
    for (const p of [{ x: hit.rect.x + hit.rect.w / 2, y }, { x: hit.rect.x + 4, y }]) {
      if (this.hitAt(p, (h) => !!h.run || h.key.startsWith("shade")) === hit) return p;
    }
    return null;
  }

  /** Something under the pointer can be pressed (the pointer cursor). */
  pressable(p: Point): boolean {
    return !!this.hitAt(p, (h) => !!h.run || h.key.startsWith("shade"))?.run;
  }

  /** The card a long press shows whole. */
  cardAt(p: Point): { cardId: string; rect: Rect } | null {
    const hit = this.hitAt(p, (h) => !!h.cardId || h.key.startsWith("shade"));
    return hit?.cardId ? { cardId: hit.cardId, rect: hit.rect } : null;
  }

  /** The card a drag from here would take. */
  grab(p: Point): DragCard | null {
    return this.hitAt(p, (h) => !!h.drag || h.key.startsWith("shade"))?.drag ?? null;
  }

  /** While a card is dragged: marks where it would land. True when the mark moved. */
  dragTo(p: Point | null): boolean {
    const over = p ? this.hitAt(p, (h) => !!h.drop) : undefined;
    const rect = over?.rect ?? null;
    if (JSON.stringify(rect) === JSON.stringify(this.dragOver)) return false;
    this.dragOver = rect;
    this.touch();
    return true;
  }

  drop(card: DragCard, p: Point): void {
    const at = this.hitAt(p, (h) => !!h.drop || h.key.startsWith("shade"))?.drop?.(p);
    this.dragOver = null;
    this.touch();
    if (!at) return;
    this.menu = null;
    if (card.instanceId) {
      this.relocate(card.instanceId, at.ref, at.index);
      if (this.pile?.picked === card.instanceId && !sameList(findCard(this.state, card.instanceId)?.ref ?? this.pile.ref, this.pile.ref)) this.pile = { ...this.pile, picked: null };
    } else this.put(card.cardId, card.source ?? "all", at);
  }

  /** The wheel or a swipe: the next (1) or previous (-1) page of what is under the pointer. */
  turn(p: Point, direction: 1 | -1): boolean {
    const hit = this.hitAt(p, (h) => !!h.page || h.key.startsWith("shade"));
    if (!hit?.page) return false;
    hit.page(direction);
    this.touch();
    return true;
  }

  setText(id: string, text: string): void {
    if (id === "url") this.url = text;
    else if (id === "search" && text !== this.query) {
      this.query = text;
      this.terms = searchTerms(text);
      this.shelfPage = 0;
    }
    this.touch();
  }

  /** Esc, a right click: closes what is on top; with nothing open, leaves. */
  back(): void {
    if (this.filterScroll !== null) this.filterScroll = null;
    else if (this.win) this.win = this.win.kind === "deckList" ? { kind: "decks" } : null;
    else if (this.menu) this.menu = null;
    else if (this.shelfOpen) this.shelfOpen = false;
    else if (this.pile) this.closePile();
    else this.request = { type: "close" };
    this.touch();
  }

  private closePile(): void {
    this.pile = null;
    if (!this.portrait) this.setDest(this.destFor({ player: HUMAN, zone: "battle" }));
  }

  // ------------------------------------------------------------ drawing

  view(): BoardEditorView {
    return this.layout().view;
  }

  private draw(): { view: BoardEditorView; hits: Hit[] } {
    const f = editorFrame(this.viewport);
    const items: EditorItem[] = [];
    const hits: Hit[] = [];
    const pen = new Pen(items, hits, this.hot);
    const fields: EditorField[] = [];
    this.drawTop(pen, f);
    this.drawBoard(pen, f);
    this.drawButtons(pen, f);
    if (!f.portrait) this.drawShelf(pen, f, fields);
    if (this.pile) this.drawPile(pen, f);
    if (this.menu) this.drawMenu(pen, f);
    if (f.portrait && this.shelfOpen) {
      fields.length = 0;
      this.drawShelf(pen, f, fields);
    }
    if (this.filterScroll !== null) {
      fields.length = 0;
      this.drawFilters(pen, f);
    }
    if (this.win) {
      fields.length = 0;
      this.drawWindow(pen, f, this.win, fields);
    }
    if (this.dragOver) pen.ring(this.dragOver, "drop");
    if (this.cursor) {
      const at = this.cursor;
      const on = [...hits].reverse().find((h) => inside(h.rect, at) && (h.run || h.key.startsWith("shade")));
      if (on?.run && !on.key.startsWith("shade")) pen.ring(on.rect, "focus");
    }
    if (this.toastFrames > 0) {
      const text = fitLine(this.toastText, { fontPx: 14, maxWidthPx: f.width - 60 });
      const w = Math.ceil(measureText(text, 14)) + 36;
      const rect = { x: Math.round((f.width - w) / 2), y: f.portrait ? f.top.h + 2 : 8, w, h: 30 };
      pen.box(rect, "fresh");
      pen.text(rect, text, "head", 14, "center");
    }
    return { view: { width: f.width, height: f.height, items, fields, revision: this.revision }, hits };
  }

  private drawTop(pen: Pen, f: Frame): void {
    pen.box(f.top, "top");
    const h = f.top.h - 12;
    pen.text({ x: 12, y: 0, w: 110, h: f.top.h }, "盤面を作る", "title", 16);
    let x = f.width - 8;
    const buttons: [string, string, number, () => void][] = [
      ["leave", "やめる", f.portrait ? 60 : 96, () => (this.request = { type: "close" })],
      ["decks", f.portrait ? "デッキ" : "デッキを変える", f.portrait ? 60 : 130, () => this.openWin({ kind: "decks" })],
      ["load", f.portrait ? "読込" : "盤面を読み込む", f.portrait ? 52 : 130, () => this.openWin({ kind: "load" })],
    ];
    for (const [key, text, w, run] of buttons) {
      x -= w;
      pen.button({ x, y: 6, w, h }, text, "plain", key, run);
      x -= f.portrait ? 6 : 8;
    }
    pen.box(f.timing, "field");
    const mid = f.timing;
    const t = timingOf(this.state);
    const phase = PHASES.find(([p]) => p === t.phase)![1];
    let tx = mid.x + 10;
    for (const [text, tone] of [[`ターン${t.turn}`, "head"], [`${WHO[t.activePlayer]}の番`, t.activePlayer === HUMAN ? "blue" : "cpu"], [`${phase}フェイズ`, "accent"]] as const) {
      const w = Math.ceil(measureText(text, 14)) + 4;
      pen.text({ x: tx, y: mid.y, w, h: mid.h }, text, tone, 14);
      tx += w + 8;
    }
    pen.text({ x: mid.x, y: mid.y, w: mid.w - 10, h: mid.h }, "変更 ›", "dim", 12, "right");
    pen.hit({ rect: mid, key: "timing", run: () => this.openWin({ kind: "timing" }) });
    pen.box(f.footer, "foot");
    const warnings = boardWarnings(this.state, this.engine.WIN_DAMAGE);
    const hint = f.portrait
      ? "＋: 入れる / タップ: 向きや重ね / ドラッグ: 移動"
      : "場所をクリックして選び、左のカードをクリックかドラッグ / 盤面のカード: 向き・移動・重ね / 山札など: 中身と順番 / 右クリック・Esc: 閉じる";
    if (f.portrait && warnings.length) pen.text({ ...f.footer, x: 10, w: f.width - 20 }, `注意: ${warnings[0]}${warnings.length > 1 ? ` ほか${warnings.length - 1}件` : ""}`, "warn", 12);
    else pen.text({ ...f.footer, x: f.portrait ? 10 : 16, w: f.width - 24 }, hint, "dim", 12);
    if (f.notes && warnings.length) {
      let y = f.notes.y;
      for (const text of warnings.flatMap((w) => wrapText(`・${w}`, { fontPx: 12, maxWidthPx: f.notes!.w - 4 }))) {
        if (y + 18 > f.notes.y + f.notes.h) break;
        pen.text({ x: f.notes.x, y, w: f.notes.w, h: 18 }, text, "warn", 12);
        y += 18;
      }
    }
  }

  private openWin(win: Win): void {
    this.win = win;
    this.menu = null;
    this.touch();
  }

  private drawButtons(pen: Pen, f: Frame): void {
    const b = f.buttons;
    pen.button(b.undo, f.portrait ? "戻す" : "1つ戻す", this.past.length ? "plain" : "off", "undo", () => this.undo());
    if (b.redo) pen.button(b.redo, "進める", this.future.length ? "plain" : "off", "redo", () => this.redo());
    pen.button(b.clear, f.portrait ? "消去" : "全部消去", "plain", "clear", () => {
      this.commit(setTiming(this.fresh(), timingOf(this.state)));
      this.pile = null;
      this.menu = null;
      this.setDest(this.destFor({ player: HUMAN, zone: "battle" }));
      this.toast("全部消しました（「戻す」で元に戻せます）");
    });
    pen.button(b.swap, f.portrait ? "入替" : "盤面を入れ替え", "plain", "swap", () => this.swap());
    pen.button(b.share, f.portrait ? "共有" : "共有URLをコピー", "plain", "share", () => (this.request = { type: "share", payload: this.payload() }));
    pen.button(b.play, "この盤面で開始", "primary", "play", () => (this.request = { type: "play", payload: this.payload() }), f.portrait ? 14 : 16);
  }

  /** 自分とCPUの盤面を入れ替える: both sides change places, their decks' names and the turn with them (one step of undo). */
  private swap(): void {
    this.commit(swapSides(this.state), { player1: this.deckIds.player2, player2: this.deckIds.player1 });
    // What was open belongs to the other side now.
    this.pile = null;
    this.menu = null;
    this.setDest(this.destFor({ player: HUMAN, zone: "battle" }));
    this.toast("自分とCPUの盤面を入れ替えました");
  }

  /** The state with its definitions, for the engine's BP and SP. */
  private full(): GameState {
    return { ...this.state, definitions: this.defs } as GameState;
  }

  private values(full: GameState, player: PlayerId, card: CardInstance, field: boolean): { bp: number | null; sp: number } {
    const def = this.defs[card.cardId];
    if (!def || (def.type !== "unit" && def.type !== "vehicle")) return { bp: null, sp: 0 };
    if (!field) return { bp: def.bp ?? null, sp: 0 };
    try {
      return { bp: def.bp === undefined ? null : this.engine.effectiveBp(full, player, card), sp: def.type === "unit" ? this.engine.effectiveSp(full, player, card) : 0 };
    } catch {
      return { bp: def.bp ?? null, sp: 0 };
    }
  }

  private kindTag(cardId: string): string {
    const type = this.defs[cardId]?.type;
    return type === "operation" ? "オペ" : type === "vehicle" ? "ビークル" : "";
  }

  /** The tiles of a row between x and x+w: side by side while they fit, overlapping beyond that. */
  private rowTiles(cards: readonly CardInstance[], x: number, y: number, w: number, tileW: number, tileH: number, gap: number): Rect[] {
    const widths = cards.map((c) => (c.commandHeld ? Math.round(tileW * HELD_SLOT_SCALE) : tileW));
    const total = widths.reduce((sum, n) => sum + n + gap, -gap);
    const last = widths[widths.length - 1] ?? 0;
    const scale = total > w && cards.length > 1 ? (w - last) / (total - last) : 1;
    let at = 0;
    return widths.map((width) => {
      const rect = { x: Math.round(x + at * scale), y, w: width, h: tileH };
      at += width + gap;
      return rect;
    });
  }

  private tile(pen: Pen, full: GameState, ref: ListRef, player: PlayerId, card: CardInstance, rect: Rect, gap: number): void {
    const field = !("hostId" in ref) && (ref.zone === "battle" || ref.zone === "rush");
    const stacked = card.stackedCards;
    if (stacked?.length) {
      const top = stacked[stacked.length - 1]!;
      pen.card({ x: rect.x + 3, y: rect.y - 3, w: rect.w, h: rect.h }, top.cardId, this.name(top.cardId), !!top.faceDown, false);
    }
    pen.card(rect, card.cardId, this.name(card.cardId), false, !!card.commandHeld);
    const v = this.values(full, player, card, field);
    const command = !("hostId" in ref) && ref.zone === "command";
    const badges = smallTileBadges(
      {
        sub: command ? "" : v.bp !== null ? String(v.bp) : this.kindTag(card.cardId),
        ...(v.sp >= 1 ? { sp: v.sp } : {}),
        ...(stacked?.length ? { stack: { count: stacked.length, hidden: stacked.filter((c) => c.faceDown).length, topId: stacked[stacked.length - 1]!.cardId } } : {}),
        ...(card.mountedOnInstanceId ? { ridingOn: card.mountedOnInstanceId } : {}),
        kind: "unit",
        held: !!card.commandHeld,
      },
      rect,
      gap,
    );
    for (const [badge, tone] of [[badges.sub, "name"], [badges.ride, "ride"], [badges.stack, badges.stack?.hidden ? "stackHidden" : "stack"], [badges.sp, "sp"]] as const) {
      if (badge) pen.badge(badge.rect, badge.text, tone, badge.px);
    }
  }

  private drawBoard(pen: Pen, f: Frame & { labelW: number }): void {
    const full = this.full();
    [CPU, HUMAN].forEach((player, i) => {
      const strip = f.strips[i]!;
      pen.box(strip, player === CPU ? "cpuStrip" : "humanStrip");
      const p = this.state.players[player];
      pen.text({ ...strip, x: strip.x + 8, w: strip.w - 16 }, `${WHO[player]}${p.damage ? `　ダメージ${p.damage}` : ""}`, "head", 12);
      const name = this.deckName(player);
      const room = strip.w - 120;
      pen.text({ ...strip, x: strip.x + strip.w - 8 - room, w: room }, fitLine(name, { fontPx: 12, maxWidthPx: room }), "dim", 12, "right");
      PILES.forEach((zone, k) => {
        const rect = f.piles[player][k]!;
        const ref = { player, zone };
        const cards = p[zone] ?? [];
        const down = zone === "power" ? cards.filter((c) => c.faceDown).length : 0;
        const on = this.isDest(ref);
        pen.button(rect, "", "pile", `pile:${player}:${zone}`, () => this.openPile(ref));
        if (on) pen.box(rect, "target");
        const count = cards.length ? `${cards.length}${down ? ` 裏${down}` : ""}` : "＋";
        const tone = PILE_TONES[zone] ?? "hand";
        if (rect.w < 100 && rect.h >= 34) {
          const half = Math.floor(rect.h / 2);
          pen.text({ ...rect, y: rect.y + Math.max(1, half - 18), h: 18 }, ZONE_NAMES[zone], tone, 12, "center");
          pen.text({ ...rect, y: rect.y + half, h: 18 }, count, "head", 14, "center");
        } else {
          pen.text({ ...rect, x: rect.x + (rect.w < 100 ? 4 : 12) }, ZONE_NAMES[zone], tone, 12);
          pen.text({ ...rect, w: rect.w - (rect.w < 100 ? 4 : 12) }, count, "head", rect.w < 100 ? 12 : 14, "right");
        }
        pen.dropHere(() => ({ ref, index: hasTop(ref) ? 0 : cards.length }));
      });
    });
    ROWS.forEach(({ player, zone }, i) => {
      const row = f.rows[i]!;
      const ref = { player, zone };
      const cards = this.state.players[player][zone];
      pen.box(row, zone);
      if (this.isDest(ref)) pen.box(row, "target");
      const labelW = f.labelW;
      const gap = f.portrait ? 4 : 6;
      const plusW = Math.min(36, f.tileW + 4);
      const left = row.x + labelW + 3;
      const room = row.w - labelW - 3 - plusW - gap - 3;
      const rects = this.rowTiles(cards, left, row.y + 2, room, f.tileW, f.tileH, gap);
      const end = rects.length ? rects[rects.length - 1]!.x + rects[rects.length - 1]!.w + gap : left;
      if (labelW) {
        pen.text({ x: row.x + 8, y: row.y + row.h / 2 - 18, w: labelW - 8, h: 18 }, WHO[player], "dim", 12);
        pen.text({ x: row.x + 8, y: row.y + row.h / 2, w: labelW - 8, h: 18 }, ZONE_NAMES[zone], zone, 12);
      } else if (end + plusW + 6 + measureText(ZONE_NAMES[zone], 12) < row.x + row.w - 6) {
        pen.text({ x: row.x, y: row.y + row.h - 18, w: row.w - 6, h: 16 }, ZONE_NAMES[zone], zone, 12, "right");
      }
      const indexAt = (p: Point) => {
        const k = rects.findIndex((r) => p.x < r.x + r.w / 2);
        return k < 0 ? cards.length : k;
      };
      pen.hit({ rect: row, key: `row:${player}:${zone}`, run: () => this.openShelf(this.destFor(ref)), drop: (p) => ({ ref, index: indexAt(p) }) });
      const plus = { x: end, y: row.y + 4, w: plusW, h: row.h - 8 };
      pen.button(plus, "＋", "slot", `plus:${player}:${zone}`, () => this.openShelf(this.destFor(ref)), 16);
      cards.forEach((card, k) => {
        const rect = rects[k]!;
        this.tile(pen, full, ref, player, card, rect, gap);
        if (card.instanceId === this.menu) pen.ring(rect, "focus");
        else if (card.instanceId === this.dest.last) pen.ring(rect, "pick");
        // The part of an overlapped card that shows is its own; the topmost card wins the rest.
        pen.hit({
          rect,
          key: `card:${card.instanceId}`,
          cardId: card.cardId,
          run: () => {
            this.menu = this.menu === card.instanceId ? null : card.instanceId;
            this.focus = card.cardId;
            this.touch();
          },
          drag: { cardId: card.cardId, rect, instanceId: card.instanceId },
        });
      });
    });
  }

  private isDest(ref: ListRef): boolean {
    return (!this.portrait || this.shelfOpen) && sameList(ref, this.dest.ref);
  }

  private deckName(player: PlayerId): string {
    return this.decks.list().find((d) => d.id === this.deckIds[player])?.name ?? "";
  }

  // ------------------------------------------------------------ the shelf of cards

  private drawShelf(pen: Pen, f: Frame, fields: EditorField[]): void {
    const s = f.shelf;
    const { dest } = this;
    if (f.portrait) pen.shade(f, "shade:shelf", () => ((this.shelfOpen = false), this.touch()));
    pen.box(s, "sheet");
    pen.hit({ rect: s, key: "shade:sheet" });
    const x = s.x + 12;
    const w = s.w - 24;
    let y = s.y + 8;
    const list = shownCards(this.state, dest.ref);
    const order = hasTop(dest.ref);
    const where = `${this.refName(dest.ref)}${order ? `の上から${dest.index + 1}番目` : dest.index < list.length ? `の${dest.index + 1}番目` : ""}に入れる`;
    const titleW = f.portrait ? w - 80 : w;
    pen.text({ x, y, w: titleW, h: 28 }, fitLine(where, { fontPx: 14, maxWidthPx: titleW }), "accent", 14);
    if (f.portrait) pen.button({ x: x + w - 72, y, w: 72, h: 28 }, "閉じる", "plain", "shelf:close", () => ((this.shelfOpen = false), this.touch()));
    y += 32;
    // A phone's sheet covers the board: the cards around the place being filled show here.
    if (f.portrait) {
      const h = f.height < WEB_MIN_PORTRAIT.height ? 52 : 66;
      const row = { x, y, w, h };
      const zone = "hostId" in dest.ref ? "hand" : dest.ref.zone;
      pen.box(row, zone === "battle" || zone === "rush" || zone === "command" ? zone : "hand");
      const tileH = h - 4;
      const tileW = Math.floor(tileH / ASPECT);
      const first = Math.max(0, Math.min(dest.index - 3, list.length - 7));
      const shown = list.slice(first, first + 7);
      const rects = this.rowTiles(shown.map((c) => ({ ...c, ...(canHold(dest.ref) ? {} : { commandHeld: false }) })), x + 3, y + 2, w - 60, tileW, tileH, 4);
      shown.forEach((card, i) => {
        const rect = rects[i]!;
        pen.card(rect, card.cardId, this.name(card.cardId), false, canHold(dest.ref) && !!card.commandHeld);
        if (canFaceDown(dest.ref) && card.faceDown) pen.badge({ x: rect.x + 1, y: rect.y + 1, w: rect.w - 2, h: 15 }, "裏", "down", 11);
        if (order) pen.badge({ x: rect.x + 1, y: rect.y + rect.h - 16, w: rect.w - 2, h: 15 }, String(first + i + 1), "order", 11);
        if (card.instanceId === dest.last) pen.ring(rect, "pick");
      });
      pen.text({ x, y, w: w - 8, h }, `${list.length}枚`, "body", 12, "right");
      y += h + 6;
    }
    // Where the cards come from.
    const third = Math.floor((w - 12) / 3);
    const own = this.sourcePlayer("own")!;
    const other = this.sourcePlayer("other")!;
    const tabs: [Source, string][] = [
      ["own", `${WHO[own]}の山札 ${this.state.players[own].deck.length}`],
      ["other", `${WHO[other]}の山札 ${this.state.players[other].deck.length}`],
      ["all", "全カード"],
    ];
    tabs.forEach(([source, text], i) =>
      pen.button({ x: x + i * (third + 6), y, w: third, h: 32 }, text, this.source === source ? "on" : "plain", `source:${source}`, () => {
        this.source = source;
        this.shelfPage = 0;
        this.touch();
      }, 12),
    );
    y += 38;
    const filterW = 84;
    fields.push({ id: "search", rect: { x, y, w: w - filterW - 6, h: 32 }, text: this.query, placeholder: "カード名・効果・番号", maxLength: 60 });
    pen.box({ x, y, w: w - filterW - 6, h: 32 }, "field");
    const active = FILTER_KEYS.filter((k) => this.selection[k].size > 0).length;
    pen.button({ x: x + w - filterW, y, w: filterW, h: 32 }, active ? `絞り込み(${active})` : "絞り込み", active ? "on" : "plain", "filters", () => ((this.filterScroll = 0), this.touch()), 12);
    y += 38;
    // How they lie, and the deck's top card at one tap.
    let bx = x;
    const lie = (text: string, on: boolean, key: string, patch: Partial<Dest>, bw: number) => {
      pen.button({ x: bx, y, w: bw, h: 28 }, text, on ? "on" : "plain", key, () => ((this.dest = { ...this.dest, ...patch }), this.touch()), 12);
      bx += bw + 5;
    };
    if (canHold(dest.ref)) {
      lie("立て", !dest.held, "lie:up", { held: false }, 50);
      lie("ホールド", dest.held, "lie:held", { held: true }, 66);
    } else if (canFaceDown(dest.ref)) {
      lie("表", !dest.faceDown, "lie:face", { faceDown: false }, 42);
      const damage = !("hostId" in dest.ref);
      lie(damage ? "裏(ダメージ)" : "裏", dest.faceDown, "lie:down", { faceDown: true }, damage ? 84 : 42);
    }
    const ownDeck = !("hostId" in dest.ref) && dest.ref.zone === "deck";
    if (!ownDeck) {
      pen.button({ x: bx, y, w: 96, h: 28 }, "山札の上から1枚", "plain", "top", () => this.putTop(), 11);
      bx += 101;
    }
    const cards = this.shelfCards();
    y += 34;
    const cols = f.portrait ? 5 : f.shelf.w >= 340 ? 5 : 4;
    const gap = 6;
    const cw = Math.floor((w - gap * (cols - 1)) / cols);
    const ch = Math.round(cw * ASPECT);
    const bottom = s.y + s.h - (f.portrait ? 8 : 10);
    const pagerH = 30;
    const detailH = f.portrait ? 0 : clamp(Math.round(s.h * 0.27), 120, 230);
    const rows = Math.max(1, Math.floor((bottom - detailH - pagerH - y + gap) / (ch + gap)));
    const perPage = cols * rows;
    const pages = Math.max(1, Math.ceil(cards.length / perPage));
    this.shelfPage = clamp(this.shelfPage, 0, pages - 1);
    const page = (d: 1 | -1) => (this.shelfPage = clamp(this.shelfPage + d, 0, pages - 1));
    pen.hit({ rect: { x: s.x, y, w: s.w, h: bottom - detailH - y }, key: "shelf:grid", page });
    cards.slice(this.shelfPage * perPage, (this.shelfPage + 1) * perPage).forEach(({ cardId, count }, i) => {
      const rect = { x: x + (i % cols) * (cw + gap), y: y + Math.floor(i / cols) * (ch + gap), w: cw, h: ch };
      pen.card(rect, cardId, this.name(cardId), false, false);
      if (count !== null) pen.badge({ x: rect.x + rect.w - 26, y: rect.y + rect.h - 18, w: 26, h: 18 }, `×${count}`, "count", 12);
      if (!f.portrait && this.focus === cardId && this.hot === `shelf:${cardId}`) pen.ring(rect, "focus");
      const source = this.source;
      pen.hit({ rect, key: `shelf:${cardId}`, cardId, page, run: () => this.put(cardId, source), ...(f.portrait ? {} : { drag: { cardId, rect, source } }) });
    });
    if (!cards.length) {
      const text = this.terms.length || active ? "条件に合うカードがありません" : "山札にカードがありません";
      pen.text({ x, y: y + 20, w, h: 24 }, text, "dim", 14, "center");
    }
    const py = bottom - detailH - pagerH + 2;
    const pw = 64;
    pen.button({ x, y: py, w: pw, h: 26 }, "‹ 前へ", this.shelfPage > 0 ? "plain" : "off", "shelf:prev", () => (page(-1), this.touch()), 12);
    pen.text({ x: x + pw, y: py, w: w - pw * 2, h: 26 }, `${this.shelfPage + 1} / ${pages}（${cards.length}種）`, "dim", 12, "center");
    pen.button({ x: x + w - pw, y: py, w: pw, h: 26 }, "次へ ›", this.shelfPage < pages - 1 ? "plain" : "off", "shelf:next", () => (page(1), this.touch()), 12);
    if (detailH) this.drawDetail(pen, { x: s.x + 8, y: bottom - detailH + 4, w: s.w - 16, h: detailH - 4 });
  }

  private drawDetail(pen: Pen, r: Rect): void {
    pen.box(r, "detail");
    const card = this.focus ? this.defs[this.focus] : undefined;
    if (!card) {
      pen.text(r, "カードに乗せると詳細が出ます", "dim", 12, "center");
      return;
    }
    const artH = r.h - 12;
    const artW = Math.round(artH / ASPECT);
    pen.card({ x: r.x + 6, y: r.y + 6, w: artW, h: artH }, card.id, card.name, false, false);
    const x = r.x + artW + 14;
    const w = r.x + r.w - 6 - x;
    let y = r.y + 6;
    const push = (texts: string[], tone: EditorTextTone, px: 12 | 14, h: number) => {
      for (const text of texts) {
        if (y + h > r.y + r.h - 4) return;
        pen.text({ x, y, w, h }, text, tone, px);
        y += h;
      }
    };
    push(wrapText(card.name, { fontPx: 14, maxWidthPx: w, maxLines: 2 }), "head", 14, 20);
    const facts = [card.id, cardKindLabel(card), card.bp !== undefined ? `BP${card.bp}` : "", card.powerCost !== undefined ? `必要パワー${card.powerCost}` : ""].filter(Boolean).join("  ");
    push(wrapText(facts, { fontPx: 12, maxWidthPx: w }).map((l) => l.trim()), "dim", 12, 17);
    push(wrapText(effectParagraphs(card.text ?? ""), { fontPx: 12, maxWidthPx: w }), "body", 12, 17);
    pen.hit({ rect: r, key: "detail", cardId: card.id });
  }

  // ------------------------------------------------------------ a pile laid out (山札の順番)

  private pileBox(f: Frame): Rect {
    if (!f.portrait) return f.board;
    const y = f.timing.y;
    return { x: 6, y, w: f.width - 12, h: f.footer.y - 6 - y };
  }

  private pileGrid(f: Frame) {
    const box = this.pileBox(f);
    const cols = f.portrait ? (f.width >= 480 ? 6 : 5) : Math.max(6, Math.floor((box.w - 24) / 86));
    const gap = f.portrait ? 6 : 8;
    const x = box.x + 12;
    const w = box.w - 24;
    const cw = Math.min(f.portrait ? 200 : 92, Math.floor((w - gap * (cols - 1)) / cols));
    const ch = Math.round(cw * ASPECT);
    const y = box.y + 78;
    const per = f.portrait ? 4 : w >= 740 ? 9 : 6;
    const lines = f.portrait ? 3 : Math.ceil(9 / per);
    const bh = f.portrait ? 40 : 36;
    const bar = bh * lines + 6 * (lines - 1) + 30;
    const bottom = box.y + box.h - bar - 12 - 32;
    const rows = Math.max(1, Math.floor((bottom - y + gap) / (ch + gap)));
    return { box, cols, rows, gap, x, y, w, cw, ch, bottom, barY: bottom + 34, perPage: cols * rows, per, bh };
  }

  private pilePerPage(): number {
    return this.pileGrid(editorFrame(this.viewport)).perPage;
  }

  private drawPile(pen: Pen, f: Frame): void {
    const pile = this.pile!;
    const { ref } = pile;
    const g = this.pileGrid(f);
    const cards = shownCards(this.state, ref);
    if (f.portrait) pen.shade(f, "shade:pileout", () => (this.closePile(), this.touch()));
    pen.box(g.box, "window");
    pen.hit({ rect: g.box, key: "shade:pile", drop: () => ({ ref, index: hasTop(ref) ? 0 : cards.length }) });
    const topped = hasTop(ref);
    const title = `${this.refName(ref)}（${cards.length}枚${topped ? "・上から順" : ""}）`;
    pen.text({ x: g.x, y: g.box.y + 6, w: g.w - 80, h: 30 }, fitLine(title, { fontPx: 16, maxWidthPx: g.w - 84 }), "accent", 16);
    pen.button({ x: g.x + g.w - 76, y: g.box.y + 7, w: 76, h: 28 }, "閉じる", "plain", "pile:close", () => (this.closePile(), this.touch()));
    let bx = g.x;
    const by = g.box.y + 42;
    const tool = (text: string, key: string, run: () => void, w: number, on = true) => {
      pen.button({ x: bx, y: by, w, h: 28 }, text, on ? "plain" : "off", key, run, 12);
      bx += w + 6;
    };
    if (f.portrait) tool("＋ カードを入れる", "pile:add", () => this.openShelf(this.destFor(ref)), 120);
    tool("シャッフル", "pile:shuffle", () => (this.commit(shuffleList(this.state, ref, this.random)), this.toast("混ぜました")), 84, cards.length > 1);
    if (!f.portrait) pen.text({ x: bx + 6, y: by, w: g.x + g.w - bx - 6, h: 28 }, "左のカードをクリックすると、ここに入ります。ドラッグで順番を変えられます", "dim", 12);

    const pages = Math.max(1, Math.ceil(cards.length / g.perPage));
    const pageNo = clamp(pile.page, 0, pages - 1);
    const page = (d: 1 | -1) => {
      this.pile = { ...this.pile!, page: clamp(pageNo + d, 0, pages - 1) };
      this.touch();
    };
    pen.hit({ rect: { x: g.box.x, y: g.y, w: g.box.w, h: g.bottom - g.y }, key: "pile:grid", page, drop: () => ({ ref, index: cards.length }) });
    const picked = pile.picked ? cards.findIndex((c) => c.instanceId === pile.picked) : -1;
    cards.slice(pageNo * g.perPage, (pageNo + 1) * g.perPage).forEach((card, i) => {
      const index = pageNo * g.perPage + i;
      const rect = { x: g.x + (i % g.cols) * (g.cw + g.gap), y: g.y + Math.floor(i / g.cols) * (g.ch + g.gap), w: g.cw, h: g.ch };
      pen.card(rect, card.cardId, this.name(card.cardId), false, false);
      if (card.faceDown) {
        pen.box(rect, "dim");
        const text = "hostId" in ref ? "裏" : "裏（ダメージ）";
        pen.badge({ x: rect.x + 2, y: rect.y + rect.h - 20, w: rect.w - 4, h: 18 }, text, "down", fitTextPx(text, rect.w - 8, 8));
      }
      if (card.commandHeld) pen.badge({ x: rect.x + 2, y: rect.y + rect.h - 20, w: rect.w - 4, h: 18 }, "ホールド", "ride", 12);
      if (card.stackedCards?.length) {
        const text = stackLabel({ count: card.stackedCards.length, hidden: card.stackedCards.filter((c) => c.faceDown).length });
        pen.badge({ x: rect.x + rect.w - 32, y: rect.y + 2, w: 30, h: 17 }, text, "stack", 12);
      }
      const no = String(index + 1);
      pen.badge({ x: rect.x + 2, y: rect.y + 2, w: Math.max(18, 8 + no.length * 8), h: 17 }, no, "order", 12);
      if (index === picked) pen.ring(rect, "focus");
      else if (card.instanceId === this.dest.last) pen.ring(rect, "pick");
      pen.hit({
        rect,
        key: `pile:${card.instanceId}`,
        cardId: card.cardId,
        page,
        run: () => {
          const now = this.pile!;
          if (now.placing && now.picked) {
            this.relocate(now.picked, ref, index);
            this.pile = { ...now, placing: false };
          } else {
            this.pile = { ...now, picked: now.picked === card.instanceId ? null : card.instanceId };
            // On a PC the next card from the shelf goes before the chosen one.
            if (!this.portrait) this.setDest(this.destFor(ref, now.picked === card.instanceId ? undefined : index));
          }
          this.focus = card.cardId;
          this.touch();
        },
        drop: () => ({ ref, index }),
        // On a phone a swipe turns the page, so only the chosen card is picked up by a drag.
        ...(!f.portrait || index === picked ? { drag: { cardId: card.cardId, rect, instanceId: card.instanceId } } : {}),
      });
    });
    if (!cards.length) pen.text({ x: g.x, y: g.y + 20, w: g.w, h: 24 }, "まだカードがありません", "dim", 14, "center");
    if (pages > 1) {
      pen.button({ x: g.x, y: g.bottom + 2, w: 72, h: 28 }, "‹ 前へ", pageNo > 0 ? "plain" : "off", "pile:prev", () => page(-1), 12);
      pen.button({ x: g.x + g.w - 72, y: g.bottom + 2, w: 72, h: 28 }, "次へ ›", pageNo < pages - 1 ? "plain" : "off", "pile:next", () => page(1), 12);
      pen.text({ x: g.x + 72, y: g.bottom + 2, w: g.w - 144, h: 28 }, `${pageNo + 1} / ${pages}`, "dim", 12, "center");
    }

    // What can be done with the chosen card.
    const card = cards[picked];
    if (!card) {
      const text = f.portrait ? "カードをタップして選ぶと、順番や場所を変えられます" : "カードをクリックして選ぶと、順番や場所を変えられます";
      pen.text({ x: g.x, y: g.barY, w: g.w, h: 24 }, text, "dim", 12, "center");
      return;
    }
    const id = card.instanceId;
    const head = pile.placing ? "入れたい位置のカードをタップ（その前に入ります）" : `${picked + 1}番目: ${this.name(card.cardId)}`;
    pen.text({ x: g.x, y: g.barY, w: g.w, h: 24 }, fitLine(head, { fontPx: 14, maxWidthPx: g.w }), pile.placing ? "good" : "head", 14);
    const go = (index: number) => () => {
      this.relocate(id, ref, index);
      this.pile = { ...this.pile!, page: Math.floor(shownCards(this.state, ref).findIndex((c) => c.instanceId === id) / g.perPage), placing: false };
      this.touch();
    };
    const step = (d: -1 | 1) => () => {
      this.commit(shiftCard(this.state, id, d));
      this.pile = { ...this.pile!, page: Math.floor(shownCards(this.state, ref).findIndex((c) => c.instanceId === id) / g.perPage) };
      this.touch();
    };
    const first = picked === 0;
    const last = picked === cards.length - 1;
    const actions: Action[] = [
      { text: topped ? "一番上へ" : "先頭へ", key: "first", run: go(0), off: first },
      { text: topped ? "1つ上へ" : "1つ前へ", key: "up", run: step(-1), off: first },
      { text: topped ? "1つ下へ" : "1つ後ろへ", key: "down", run: step(1), off: last },
      { text: topped ? "一番下へ" : "最後へ", key: "last", run: go(cards.length), off: last },
      { text: pile.placing ? "選び中" : "位置を選ぶ", key: "place", run: () => ((this.pile = { ...this.pile!, placing: !pile.placing }), this.touch()), off: cards.length < 2, on: pile.placing },
      ...(f.portrait ? [{ text: "この前に入れる", key: "before", run: () => this.openShelf(this.destFor(ref, picked)) }] : []),
      { text: "別の場所へ", key: "move", run: () => this.openWin({ kind: "move", id }) },
      ...(canFaceDown(ref) ? [{ text: card.faceDown ? "表にする" : "裏にする", key: "flip", run: () => this.commit(updateCard(this.state, id, { faceDown: card.faceDown ? undefined : true })) }] : []),
      ...(canHold(ref) ? [{ text: card.commandHeld ? "立てる" : "ホールド", key: "hold", run: () => this.commit(updateCard(this.state, id, { commandHeld: card.commandHeld ? undefined : true })) }] : []),
      ...(canStack(ref) ? [{ text: `重ねる(${card.stackedCards?.length ?? 0})`, key: "stack", run: () => this.openPile({ hostId: id }) }] : []),
      { text: "1枚増やす", key: "copy", run: () => this.commit(copyCard(this.state, id)) },
      { text: "消す", key: "remove", run: () => ((this.pile = { ...this.pile!, picked: null, placing: false }), this.commit(removeCard(this.state, id)), this.touch()), danger: true },
    ];
    const { per, bh } = g;
    const bw = Math.floor((g.w - 6 * (per - 1)) / per);
    actions.forEach((a, i) =>
      pen.button({ x: g.x + (i % per) * (bw + 6), y: g.barY + 28 + Math.floor(i / per) * (bh + 6), w: bw, h: bh }, a.text, a.off ? "off" : a.danger ? "danger" : a.on ? "on" : "plain", `pileact:${a.key}`, a.run, 12),
    );
  }

  // ------------------------------------------------------------ a board card's menu

  private drawMenu(pen: Pen, f: Frame): void {
    const place = findCard(this.state, this.menu!);
    const anchor = pen.hits.find((h) => h.key === `card:${this.menu}`)?.rect;
    if (!place || !anchor || "hostId" in place.ref) {
      this.menu = null;
      return;
    }
    const { card, ref, index } = place;
    const zoneRef = ref as { player: PlayerId; zone: DraftZone };
    const id = card.instanceId;
    const cards = shownCards(this.state, ref);
    const field = zoneRef.zone === "battle" || zoneRef.zone === "rush";
    const vehicles = freeVehicles(this.state, id, this.defs);
    const close = (run: () => void) => () => ((this.menu = null), run(), this.touch());
    const actions: Action[] = [
      ...(canHold(ref) ? [{ text: card.commandHeld ? "立てる" : "ホールドにする", key: "hold", run: () => this.commit(updateCard(this.state, id, { commandHeld: card.commandHeld ? undefined : true })) }] : []),
      { text: "別の場所へ移す", key: "move", run: () => this.openWin({ kind: "move", id }) },
      { text: "‹ 左へ", key: "left", run: () => this.commit(shiftCard(this.state, id, -1)), off: index === 0 },
      { text: "右へ ›", key: "right", run: () => this.commit(shiftCard(this.state, id, 1)), off: index === cards.length - 1 },
      ...(field ? [{ text: card.stackedCards?.length ? `重ねたカード(${card.stackedCards.length})` : "下に重ねる", key: "stack", run: () => (this.openPile({ hostId: id }), this.portrait && !card.stackedCards?.length ? this.openShelf(this.destFor({ hostId: id })) : undefined) }] : []),
      ...(card.mountedOnInstanceId
        ? [{ text: "ビークルから降ろす", key: "off", run: () => this.commit(mount(this.state, id, null)) }]
        : field && this.defs[card.cardId]?.type === "unit"
          ? [{ text: "ビークルに乗せる", key: "ride", off: !vehicles.length, run: () => (vehicles.length === 1 ? this.commit(mount(this.state, id, vehicles[0]!.instanceId)) : this.openWin({ kind: "vehicle", id })) }]
          : []),
      ...(field ? [{ text: "BP・SPを変える", key: "values", run: () => this.openWin({ kind: "values", id }) }] : []),
      { text: "もう1枚増やす", key: "copy", run: () => this.commit(copyCard(this.state, id)) },
      { text: "消す", key: "remove", danger: true, run: close(() => this.commit(removeCard(this.state, id))) },
    ];
    const w = 268;
    const bh = f.portrait ? 40 : 34;
    const lines = Math.ceil(actions.length / 2);
    const h = 52 + lines * (bh + 6) + 6;
    // Beside the card: right of it if it fits, else left, else over the board's middle.
    let x = anchor.x + anchor.w + 8;
    if (x + w > f.width - 6) x = anchor.x - w - 8;
    if (x < 6) x = clamp(anchor.x + anchor.w + 8, 6, f.width - w - 6);
    const y = clamp(anchor.y - 40, f.top.h + 2, f.footer.y - h - 4);
    pen.shade(f, "shade:menuout", () => ((this.menu = null), this.touch()), false);
    // The other board cards stay pressable under an open menu (one tap moves it to them).
    const under = pen.hits.filter((hit) => hit.key.startsWith("card:") || (!f.portrait && hit.key.startsWith("shelf")));
    pen.hits.push(...under);
    const box = { x, y, w, h };
    pen.box(box, "menu");
    pen.hit({ rect: box, key: "shade:menu" });
    pen.text({ x: x + 12, y: y + 4, w: w - 24, h: 22 }, fitLine(this.name(card.cardId), { fontPx: 14, maxWidthPx: w - 24 }), "head", 14);
    const marks = [this.refName(ref), card.commandHeld ? "ホールド" : "", card.mountedOnInstanceId ? "ライド中" : "", card.stackedCards?.length ? `重ね${card.stackedCards.length}枚` : ""].filter(Boolean).join(" ・ ");
    pen.text({ x: x + 12, y: y + 25, w: w - 24, h: 20 }, marks, "dim", 12);
    const bw = Math.floor((w - 24 - 6) / 2);
    actions.forEach((a, i) =>
      pen.button({ x: x + 12 + (i % 2) * (bw + 6), y: y + 50 + Math.floor(i / 2) * (bh + 6), w: bw, h: bh }, a.text, a.off ? "off" : a.danger ? "danger" : "plain", `act:${a.key}`, a.run, 12),
    );
  }

  // ------------------------------------------------------------ windows

  private drawFilters(pen: Pen, f: Frame): void {
    const metrics: PanelMetrics = f.portrait
      ? { width: f.width, height: f.height, fontPx: 14, lineHeight: 24, top: f.top.h + 4, bottom: f.footer.y, left: 0, right: f.width }
      : { width: f.width, height: f.height, fontPx: 14, lineHeight: 24, top: f.board.y, bottom: f.footer.y - 6, left: f.board.x, right: f.board.x + f.board.w };
    const layout = layoutFilterPanel(metrics, this.filters);
    const scroll = clamp(this.filterScroll ?? 0, 0, maxScroll(layout));
    const v = filterPanelView(layout, metrics, this.selection, -1, scroll, this.shelfCards().length);
    const done = () => ((this.filterScroll = null), this.touch());
    pen.shade(f, "shade:filterout", done);
    pen.box(v.rect, "window");
    pen.hit({ rect: v.rect, key: "shade:filter", page: (d) => (this.filterScroll = clamp(scroll + d * layout.step * 2, 0, maxScroll(layout))) });
    pen.text(v.titleRect, v.title, "accent", 16);
    pen.text(v.noteRect, v.note, "dim", 12, "right");
    for (const label of v.labels) pen.text(label.rect, label.text, "blue", 14);
    for (const item of v.items) {
      pen.button(item.rect, item.text, item.kind === "close" ? "primary" : item.on ? "on" : "plain", `filter:${item.index}`, () => {
        if (item.kind === "close") done();
        else if (item.kind === "clear") for (const key of FILTER_KEYS) this.selection[key].clear();
        else toggleFilterOption(this.filters.find((x) => x.key === item.key)!, this.selection[item.key!], item.id!);
        this.shelfPage = 0;
        this.touch();
      });
      pen.hits[pen.hits.length - 1]!.page = (d) => (this.filterScroll = clamp(scroll + d * layout.step * 2, 0, maxScroll(layout)));
    }
    if (v.more.up) pen.text(v.moreRects.up, "▲", "blue", 12, "right");
    if (v.more.down) pen.text(v.moreRects.down, "▼", "blue", 12, "right");
    pen.text(v.hitRect, v.hit, "accent", 14);
  }

  private drawWindow(pen: Pen, f: Frame, win: Win, fields: EditorField[]): void {
    const w = Math.min(win.kind === "deckList" ? 640 : 420, f.width - 20);
    const inner = w - 32;
    const heights: Record<Win["kind"], number> = { timing: 296, decks: 214, deckList: 0, load: 176, move: 338, vehicle: 0, values: 226 };
    let h = heights[win.kind];
    const vehicles = win.kind === "vehicle" ? freeVehicles(this.state, win.id, this.defs) : [];
    if (win.kind === "vehicle") h = 60 + vehicles.length * 46 + 12;
    const deckRows = f.portrait ? Math.max(4, Math.floor((f.height - 190) / 48)) : 8;
    const deckCols = f.portrait ? 1 : 2;
    if (win.kind === "deckList") h = 58 + deckRows * 48 + 42;
    h = Math.min(h, f.height - 8);
    const box = { x: Math.round((f.width - w) / 2), y: Math.max(4, Math.round((f.height - h) / 2)), w, h };
    const done = () => ((this.win = null), this.touch());
    pen.shade(f, "shade:winout", done);
    pen.box(box, "window");
    pen.hit({ rect: box, key: "shade:win" });
    const x = box.x + 16;
    let y = box.y + 12;
    const title = (text: string) => {
      pen.text({ x, y, w: inner - 84, h: 30 }, fitLine(text, { fontPx: 16, maxWidthPx: inner - 88 }), "accent", 16);
      pen.button({ x: x + inner - 76, y, w: 76, h: 30 }, win.kind === "deckList" ? "‹ 戻る" : "閉じる", "plain", "win:close", win.kind === "deckList" ? () => this.openWin({ kind: "decks" }) : done);
      y += 40;
    };
    const line = (text: string, choices: { text: string; on: boolean; key: string; run: () => void }[], bh = 38) => {
      pen.text({ x, y, w: inner, h: 18 }, text, "dim", 12);
      y += 20;
      const bw = Math.floor((inner - 6 * (choices.length - 1)) / choices.length);
      choices.forEach((c, i) => pen.button({ x: x + i * (bw + 6), y, w: bw, h: bh }, c.text, c.on ? "on" : "plain", `win:${c.key}`, c.run, bw < 60 ? 12 : 14));
      y += bh + 8;
    };
    switch (win.kind) {
      case "timing": {
        title("ターンとフェイズ");
        const t = timingOf(this.state);
        const set = (patch: Parameters<typeof setTiming>[1]) => () => this.commit(setTiming(this.state, patch));
        pen.text({ x, y, w: 70, h: 38 }, "ターン", "dim", 12);
        pen.button({ x: x + inner - 190, y, w: 56, h: 38 }, "−", "plain", "win:turn-", set({ turn: t.turn - 1 }), 16);
        pen.text({ x: x + inner - 134, y, w: 78, h: 38 }, String(t.turn), "head", 16, "center");
        pen.button({ x: x + inner - 56, y, w: 56, h: 38 }, "＋", "plain", "win:turn+", set({ turn: t.turn + 1 }), 16);
        y += 44;
        line("手番", [HUMAN, CPU].map((p) => ({ text: `${WHO[p]}の番`, on: t.activePlayer === p, key: `active:${p}`, run: set({ activePlayer: p }) })), 34);
        line("フェイズ", PHASES.map(([p, text]) => ({ text, on: t.phase === p, key: `phase:${p}`, run: set({ phase: p }) })), 34);
        line("CPUの強さ", ([1, 2, 3, 4, 5, 6, 7] as CpuLevel[]).map((lv) => ({ text: `Lv${lv}`, on: this.cpuLevel === lv, key: `lv:${lv}`, run: () => ((this.cpuLevel = lv), this.touch()) })), 34);
        break;
      }
      case "decks": {
        title("デッキを変える");
        for (const player of [HUMAN, CPU]) {
          pen.button({ x, y, w: inner, h: 46 }, "", "plain", `win:deck:${player}`, () => this.openWin({ kind: "deckList", player, page: 0 }));
          pen.text({ x: x + 12, y, w: 60, h: 46 }, WHO[player], player === HUMAN ? "blue" : "cpu", 14);
          pen.text({ x: x + 60, y, w: inner - 72, h: 46 }, fitLine(`${this.deckName(player) || "選んでいません"} ›`, { fontPx: 14, maxWidthPx: inner - 76 }), "head", 14, "right");
          y += 52;
        }
        pen.text({ x, y, w: inner, h: 20 }, "選んだデッキの全部のカードが山札になります。", "dim", 12);
        pen.text({ x, y: y + 18, w: inner, h: 20 }, "もう置いてあるカードはそのまま残ります。", "dim", 12);
        break;
      }
      case "deckList": {
        title(`${WHO[win.player]}のデッキ`);
        const decks = this.decks.list();
        const per = deckRows * deckCols;
        const pages = Math.max(1, Math.ceil(decks.length / per));
        const page = clamp(win.page, 0, pages - 1);
        const turn = (d: number) => this.openWin({ ...win, page: clamp(page + d, 0, pages - 1) });
        const bw = Math.floor((inner - 6 * (deckCols - 1)) / deckCols);
        decks.slice(page * per, (page + 1) * per).forEach((deck, i) => {
          const rect = { x: x + (i % deckCols) * (bw + 6), y: y + Math.floor(i / deckCols) * 48, w: bw, h: 42 };
          pen.button(rect, fitLine(deck.name, { fontPx: 14, maxWidthPx: bw - 16 }), deck.id === this.deckIds[win.player] ? "on" : "plain", `deck:${deck.id}`, () => this.chooseDeck(win.player, deck.id));
          pen.hits[pen.hits.length - 1]!.page = turn;
        });
        const py = box.y + box.h - 42;
        pen.button({ x, y: py, w: 90, h: 32 }, "‹ 前へ", page > 0 ? "plain" : "off", "win:prev", () => turn(-1));
        pen.text({ x: x + 90, y: py, w: inner - 180, h: 32 }, `${page + 1} / ${pages}`, "dim", 14, "center");
        pen.button({ x: x + inner - 90, y: py, w: 90, h: 32 }, "次へ ›", page < pages - 1 ? "plain" : "off", "win:next", () => turn(1));
        break;
      }
      case "load": {
        title("盤面を読み込む");
        pen.text({ x, y, w: inner, h: 20 }, "共有URL（?s=…）を貼り付けてください", "body", 14);
        y += 26;
        fields.push({ id: "url", rect: { x, y, w: inner - 96, h: 36 }, text: this.url, placeholder: "https://…/?s=…", maxLength: 20000 });
        pen.box({ x, y, w: inner - 96, h: 36 }, "field");
        pen.button({ x: x + inner - 90, y, w: 90, h: 36 }, "読み込む", this.url.trim() ? "primary" : "off", "win:load", () => (this.request = { type: "loadUrl", text: this.url.trim() }));
        pen.text({ x, y: y + 44, w: inner, h: 20 }, "対戦中の盤面は、対戦画面の「設定」から開けます", "dim", 12);
        break;
      }
      case "move": {
        const card = findCard(this.state, win.id);
        title(card ? `${this.name(card.card.cardId)}を移す` : "移す");
        const targets: [string, DraftZone, "top" | "end"][] = [["バトル", "battle", "end"], ["ラッシュ", "rush", "end"], ["コマンド", "command", "end"], ["手札", "hand", "end"], ["パワー", "power", "end"], ["常駐", "operation", "end"], ["捨札", "discard", "top"], ["除外", "exile", "top"], ["山札の上", "deck", "top"], ["山札の下", "deck", "end"]];
        const col = Math.floor((inner - 12) / 2);
        [HUMAN, CPU].forEach((player, c) => {
          const cx = x + c * (col + 12);
          pen.text({ x: cx, y, w: col, h: 22 }, WHO[player], player === HUMAN ? "blue" : "cpu", 14);
          targets.forEach(([text, zone, at], i) => {
            const bw = Math.floor((col - 6) / 2);
            const ref = { player, zone };
            const here = !!card && sameList(card.ref, ref) && zone !== "deck";
            pen.button({ x: cx + (i % 2) * (bw + 6), y: y + 26 + Math.floor(i / 2) * 46, w: bw, h: 40 }, text, here ? "off" : "plain", `to:${player}:${zone}:${at}`, () => {
              const n = shownCards(this.state, ref).length;
              if (this.relocate(win.id, ref, at === "top" ? 0 : n)) {
                if (this.pile?.picked === win.id) this.pile = { ...this.pile, picked: null, placing: false };
                this.toast(`${this.name(card!.card.cardId)} → ${WHO[player]}の${text}`);
              }
              this.win = null;
              this.touch();
            }, 12);
          });
        });
        break;
      }
      case "vehicle": {
        title("どのビークルに乗せますか");
        for (const v of vehicles) {
          pen.button({ x, y, w: inner, h: 40 }, this.name(v.cardId), "plain", `ride:${v.instanceId}`, () => ((this.win = null), this.commit(mount(this.state, win.id, v.instanceId)), this.touch()));
          y += 46;
        }
        break;
      }
      case "values": {
        const place = findCard(this.state, win.id);
        if (!place) break;
        title(this.name(place.card.cardId));
        const player = listPlayer(this.state, place.ref) ?? HUMAN;
        const now = this.values(this.full(), player, place.card, true);
        const step = (key: "bpModifier" | "spModifier", by: number) => () => {
          const next = (place.card[key] ?? 0) + by;
          this.commit(updateCard(this.state, win.id, { [key]: next === 0 ? undefined : next }));
        };
        const row = (label: string, value: string, key: "bpModifier" | "spModifier", steps: number[]) => {
          pen.text({ x, y, w: 40, h: 38 }, label, "dim", 14);
          const bw = Math.floor((inner - 40 - 70 - 6 * steps.length) / steps.length);
          let bx = x + 40;
          steps.forEach((by, i) => {
            if (i === steps.length / 2) {
              pen.text({ x: bx, y, w: 70, h: 38 }, value, "head", 16, "center");
              bx += 76;
            }
            pen.button({ x: bx, y, w: bw, h: 38 }, `${by > 0 ? "＋" : "−"}${Math.abs(by)}`, "plain", `val:${key}:${by}`, step(key, by), 12);
            bx += bw + 6;
          });
          y += 46;
        };
        row("BP", now.bp === null ? "−" : String(now.bp), "bpModifier", [-1000, -500, 500, 1000]);
        row("SP", String(now.sp), "spModifier", [-1, 1]);
        pen.button({ x, y, w: 120, h: 34 }, "元に戻す", place.card.bpModifier || place.card.spModifier ? "plain" : "off", "val:reset", () => this.commit(updateCard(this.state, win.id, { bpModifier: undefined, spModifier: undefined })));
        pen.text({ x, y: y + 38, w: inner, h: 20 }, "変えた分はターンの終わりに消えます", "dim", 12);
        break;
      }
    }
  }

  private chooseDeck(player: PlayerId, id: string): void {
    const spec = this.decks.build(id);
    if (!spec) return this.toast("このデッキは開けませんでした");
    const board = newBoard(this.engine, { player1: spec, player2: spec }, this.seed++);
    this.commit(setDeck(this.state, player, board.players[player].deck.map((c) => c.cardId)), { ...this.deckIds, [player]: id });
    this.win = null;
    this.shelfPage = 0;
    this.toast(`${WHO[player]}の山札を「${this.deckName(player)}」にしました`);
  }
}

type Action = { text: string; key: string; run: () => void; off?: boolean; on?: boolean; danger?: boolean };

/** Collects what is drawn and what can be pressed. */
class Pen {
  constructor(
    readonly items: EditorItem[],
    readonly hits: Hit[],
    private readonly hot: string | null,
  ) {}

  box(rect: Rect, tone: EditorBoxTone): void {
    this.items.push({ kind: "box", rect, tone });
  }

  /** A frame around a card or a place, thick enough to see on a picture. */
  ring(rect: Rect, tone: "focus" | "pick" | "drop"): void {
    for (const by of [1, 2, 3]) this.box(grow(rect, by), tone);
  }

  text(rect: Rect, text: string, tone: EditorTextTone, px: 12 | 14 | 16, align: "left" | "center" | "right" = "left"): void {
    if (text) this.items.push({ kind: "text", rect, text, tone, px, align });
  }

  button(rect: Rect, text: string, tone: EditorButtonTone, key: string, run: () => void, px = 14): void {
    const fit = text ? Math.max(8, Math.min(px, fitButtonPx(text, rect.w - 6, px))) : px;
    this.items.push({ kind: "button", rect, text, tone, px: fit, hot: this.hot === key && tone !== "off" });
    this.hits.push({ rect, key, ...(tone === "off" ? {} : { run }) });
  }

  /** The button just drawn also takes a dropped card. */
  dropHere(drop: Hit["drop"]): void {
    this.hits[this.hits.length - 1]!.drop = drop;
  }

  card(rect: Rect, cardId: string, name: string, hidden: boolean, sideways: boolean): void {
    this.items.push({ kind: "card", rect, cardId, name, hidden, sideways });
  }

  badge(rect: Rect, text: string, tone: EditorBadgeTone, px: number): void {
    this.items.push({ kind: "badge", rect, text, tone, px });
  }

  hit(hit: Hit): void {
    this.hits.push(hit);
  }

  /** Darkens everything so far and takes every tap on it (`run` closes what is above). */
  shade(f: { width: number; height: number }, key: string, run: () => void, dark = true): void {
    const rect = { x: 0, y: 0, w: f.width, h: f.height };
    if (dark) this.box(rect, "shade");
    this.hits.push({ rect, key, run });
  }
}

function fitButtonPx(text: string, room: number, px: number): number {
  for (let size = px; size > 8; size--) if (measureText(text, size) <= room) return size;
  return 8;
}
