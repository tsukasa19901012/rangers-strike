// Top-level client state machine: title (deck select) -> match -> result.
// Consumes logical input, schedules CPU moves on frame ticks and produces a
// renderer-agnostic ScreenView. A shell only maps input and draws the view.
import type { CpuLevel, DeckApi, DeckEntry, EngineApi, PlayerId } from "../engineApi";
import { CPU, HUMAN } from "../engineApi";
import { ListCursor, type LogicalInput } from "../input/actions";
import type { Platform } from "../platform/interfaces";
import { SettingsStore, type AutoplayRequest, type CustomDeck, type Settings } from "../platform/settings";
import { GameSession, rewoundTo } from "../session/session";
import { TurnCutIn, type TurnCutInView } from "./turnCutIn";
import { RemoteSession } from "../session/remoteSession";
import { opponentPayingDamage, ReplayPlayer, type ReplayView } from "../session/replay";
import { PLAYER_LABELS } from "../text/labels";
import { fitLine, wrapText, type WrapOptions } from "../text/wrap";
import { boardLines, buildBoardView, buildPendingView, pendingLines } from "../view/board";
import { computeLayout, type FontPx, type Layout, type Viewport } from "../view/layout";
import { GuiMatch, type GuiView } from "./guiMatch";
import { DEFAULT_ASSIST, startOrder, type AssistSettings } from "./assist";
import { DeckBuilder, type DeckBuilderView, type DeckGeometry, type DeckMenuWindow, type DeckShellRequest } from "./deckBuilder";
import { sameDeckEntries } from "./deckShare";
import type { GuiGeometry } from "../view/gui";
import { CUSTOM_DECK_PREFIX, FIRST_PLAYER_SETTINGS } from "../platform/settings";
import { buildSharePayload, sharedTurnStart, type SharePayload } from "./share";
import { BoardEditor, type BoardEditorView, type EditorRequest } from "./boardEditor";
import { buildGameRecord } from "./gameRecord";
import { drawDeck, playableRecipes, RANDOM_CUSTOM_DECK, RANDOM_DECK_LABELS, RANDOM_RECIPE_DECK, RANDOM_STARTER_DECK, RECIPE_DECK_PREFIX, recipeDeckName, type RecipeDeck } from "./recipeDecks";

export type Row = { text: string; selected: boolean };

export type ScreenView = {
  screen: "title" | "loading" | "match" | "result" | "deck" | "editor";
  layout: Layout;
  header: string;
  footer: string;
  tabs: string[];
  activeTab: number;
  infoLines: string[];
  promptLines: string[];
  rows: Row[];
  /** e.g. "3/12" for the action list position. */
  rowsCaption: string;
  busy: boolean;
  /** Increments on every visible change. */
  revision: number;
  /** Graphical match screen (card tiles + action menu) when the controller runs with `gui`. */
  gui?: GuiView;
  /** Deck builder screen (always graphical). */
  deck?: DeckBuilderView;
  /** The board editor (盤面を作る, a debugging tool; web). */
  editor?: BoardEditorView;
};

export type ControllerOptions = {
  platform: Platform;
  viewport: Viewport;
  fontPx?: FontPx;
  /** Frames between CPU moves so a person can follow the match (0 = every frame). */
  cpuDelayFrames?: number;
  /** Seed source for new matches (defaults to the clock). */
  seed?: () => number;
  defaults?: Partial<Settings>;
  /** Draw the match as card tiles with an action menu instead of the text list. */
  gui?: boolean;
  /** With `gui`: the shell draws card images (see GuiView.detailArt). */
  cardArt?: boolean;
  /** The shell shares decks, reads pasted card lists and draws a deck as card images (adds the deck builder's 共有する / テキストから取り込む / デッキ一覧 rows). */
  deckSharing?: boolean;
  /**
   * The shell plays the other side's moves back one by one (replayView): ラッシュ, NC, アタック, ストライク, カウンター…
   * A CPU match then waits for each step to finish before the CPU's next move.
   */
  replay?: boolean;
  /**
   * The shell shows a band 「CPUのターン」 / 「あなたのターン」 when the turn passes (turnCutInView), after the replay of
   * the moves before it. The CPU's first move waits until the band is gone.
   */
  turnCutIn?: boolean;
  /** Shell-specific screen geometry for the match and the deck builder (defaults: the Vita layout). */
  layouts?: {
    match?: (viewport: Viewport) => GuiGeometry;
    deck?: (viewport: Viewport) => DeckGeometry;
  };
};

/** A deck the title screen can pick (starter decks and the player's own). */
export type DeckChoice = { id: string; name: string; custom: boolean };

const MATCH_TABS = ["盤面:CPU", "盤面:自分", "ログ", "詳細"];
const TITLE_TABS = ["説明", "記録"];
const CPU_LEVEL_MAX = 7;
/** Frames before a move the GUI makes for the human, so it can still be seen. */
const AUTO_DELAY_FRAMES = 12;

/** The assist the match uses for the saved settings: 自動進行 switches all of it, スタートフェイズ自動 the start phase alone. */
function assistSettings(settings: Settings): AssistSettings {
  const on = settings.autoAssist ?? true;
  return on
    ? { ...DEFAULT_ASSIST, autoStart: settings.autoStart ?? true, startOrder: startOrder(settings.startOrder) }
    : { autoStep: false, autoStart: false, autoPay: false };
}

export class AppController {
  private readonly platform: Platform;
  private layout: Layout;
  private readonly fontPx?: FontPx;
  private readonly settingsStore: SettingsStore;
  private settings: Settings;
  private engine: EngineApi | null = null;
  private screen: ScreenView["screen"] = "title";
  session: GameSession | null = null;
  private readonly cursor = new ListCursor();
  private tab = 0;
  private message = "";
  private framesSinceCpu = 0;
  private readonly cpuDelayFrames: number;
  private readonly seed: () => number;
  private revision = 0;
  private cachedView: ScreenView | null = null;
  private deckIds: string[] = [];
  /** The collected recipes, once loaded (only for the CPU's ランダム). */
  private recipes: RecipeDeck[] | null = null;
  private recipesLoading: Promise<RecipeDeck[]> | null = null;
  /** The deck ランダム gave the CPU last (as in the records), so the next match brings another one. */
  private lastDrawn: string | null = null;
  /** Its cards when it was a recipe, for the match it was drawn for. */
  private drawnEntries: DeckEntry[] | null = null;
  /** Something outside the frame loop (a load) changed the screen: the next tick says so. */
  private loaded = false;
  private viewport: Viewport;
  private readonly guiEnabled: boolean;
  private readonly cardArt: boolean;
  private readonly deckSharing: boolean;
  private gui: GuiMatch | null = null;
  private builder: DeckBuilder | null = null;
  private readonly layouts: NonNullable<ControllerOptions["layouts"]>;
  private autoplay: AutoplayRequest | null = null;
  private autoplayWait = 0;
  /** The match continues a shared board: it is not added to the records. */
  private sharedMatch = false;
  /** 盤面を作るツール: kept while its board is played, so leaving that match comes back to it. */
  private editor: BoardEditor | null = null;
  /** The board as last written to the device. */
  private keptBoard: unknown = null;
  /** The match in progress was started from the editor. */
  private editorMatch = false;
  /** The other side's moves played back one by one (only with options.replay). */
  private readonly replay: ReplayPlayer | null;
  /** The turn-change band (only with options.turnCutIn). */
  private readonly turnCutIn: TurnCutIn | null;

  constructor(options: ControllerOptions) {
    this.platform = options.platform;
    this.layouts = options.layouts ?? {};
    this.viewport = options.viewport;
    this.guiEnabled = !!options.gui;
    this.cardArt = !!options.cardArt;
    this.deckSharing = !!options.deckSharing;
    this.fontPx = options.fontPx;
    this.layout = computeLayout(options.viewport, options.fontPx);
    this.cpuDelayFrames = options.cpuDelayFrames ?? 8;
    this.replay = options.replay ? new ReplayPlayer() : null;
    this.turnCutIn = options.turnCutIn ? new TurnCutIn() : null;
    this.seed = options.seed ?? (() => Math.floor(options.platform.clock()) % 1_000_000);
    this.settingsStore = new SettingsStore(options.platform.storage);
    this.settings = this.settingsStore.load({
      humanDeck: options.defaults?.humanDeck ?? "abarenoh",
      cpuDeck: options.defaults?.cpuDeck ?? "dekaranger",
      cpuLevel: options.defaults?.cpuLevel ?? 2,
      ...(options.defaults?.autoAssist !== undefined ? { autoAssist: options.defaults.autoAssist } : {}),
      ...(options.defaults?.autoStart !== undefined ? { autoStart: options.defaults.autoStart } : {}),
      ...(options.defaults?.startOrder ? { startOrder: options.defaults.startOrder } : {}),
      ...(options.defaults?.firstPlayer ? { firstPlayer: options.defaults.firstPlayer } : {}),
    });
    // Deck list comes from the engine; the title screen loads it eagerly.
    const loaded = this.platform.assets.loadMatchData({ decks: [] });
    if (isPromise(loaded)) {
      this.screen = "loading";
      loaded.then((engine) => {
        this.setEngine(engine);
        this.screen = "title";
        this.touch();
      });
    } else {
      this.setEngine(loaded);
    }
    // Read once at boot: storage reads can be slow on the device.
    this.autoplay = this.settingsStore.autoplay();
    this.resetCursor();
    // Ready before ゲーム開始 is pressed.
    if (this.settings.cpuDeck === RANDOM_RECIPE_DECK) this.prefetchRecipes();
  }

  private setEngine(engine: EngineApi): void {
    this.engine = engine;
    this.refreshDeckIds();
  }

  /** The CPU can be given this deck: a starter, one of the player's, or ランダム where the shell offers it. */
  private cpuDeckKnown(id: string): boolean {
    if (id === RANDOM_CUSTOM_DECK) return this.canDrawDecks && this.deckIds.some((d) => d.startsWith(CUSTOM_DECK_PREFIX));
    return this.deckIds.includes(id) || (id in RANDOM_DECK_LABELS && this.canDrawDecks);
  }

  private refreshDeckIds(): void {
    const custom = this.settingsStore.customDecks().map((d) => `${CUSTOM_DECK_PREFIX}${d.id}`);
    this.deckIds = [...custom, ...(this.engine?.ALL_STARTER_DECK_IDS ?? [])];
    if (!this.deckIds.includes(this.settings.humanDeck)) this.settings.humanDeck = this.deckIds[0] ?? "";
    if (!this.cpuDeckKnown(this.settings.cpuDeck)) this.settings.cpuDeck = this.deckIds[1] ?? "";
  }

  // ------------------------------------------------- CPU のデッキ「ランダム」

  /** The CPU's deck can be ランダム (from the recipes, the starters or the player's decks): on shells that have the recipes. */
  get canDrawDecks(): boolean {
    return !!this.platform.assets.loadRecipes;
  }

  /** How many recipes みんなのデッキからランダム draws from (null until they are loaded). */
  get recipeCount(): number | null {
    return this.recipes?.length ?? null;
  }

  /** Loads the recipes ahead of the match (the CPU's deck list is open, or ランダム is set). A failure is tried again when they are needed. */
  prefetchRecipes(): void {
    if (this.recipes || !this.canDrawDecks) return;
    this.loadRecipes().then(
      () => this.touchLoaded(),
      () => {},
    );
  }

  private loadRecipes(): Promise<RecipeDeck[]> {
    this.recipesLoading ??= this.platform.assets.loadRecipes!().then(
      (all) => {
        const decks = this.engine ? playableRecipes(all, this.engine.deckApi) : all;
        if (decks.length === 0) throw new Error("no recipes");
        this.recipes = decks;
        return decks;
      },
    ).finally(() => {
      this.recipesLoading = null;
    });
    return this.recipesLoading;
  }

  private touchLoaded(): void {
    this.loaded = true;
    this.touch();
  }

  /** The CPU's deck for a new match when it is ランダム: drawn from the recipes (already loaded), the starters, or the player's decks that hold the deck rules. */
  private drawCpuDeck(engine: EngineApi, from: string): { id: string; entries?: DeckEntry[] } | null {
    const pool =
      from === RANDOM_RECIPE_DECK
        ? (this.recipes ?? []).map((d) => ({ id: `${RECIPE_DECK_PREFIX}${d.id}`, entries: d.entries }))
        : from === RANDOM_STARTER_DECK
          ? engine.ALL_STARTER_DECK_IDS.map((id) => ({ id }))
          : this.settingsStore
              .customDecks()
              .filter((d) => engine.deckApi.validate(d.entries).ok)
              .map((d) => ({ id: `${CUSTOM_DECK_PREFIX}${d.id}` }));
    return drawDeck(pool, this.platform.random?.() ?? Math.random(), this.lastDrawn);
  }

  /** ゲーム開始 with みんなのデッキからランダム before the recipes are here: waits for them on the title, then starts (unless the player went elsewhere). */
  private startAfterRecipes(): void {
    this.screen = "loading";
    this.message = "デッキレシピを読み込み中…";
    this.loadRecipes().then(
      () => {
        if (this.screen !== "loading") return;
        this.screen = "title";
        this.message = "";
        this.startMatch();
        this.touchLoaded();
      },
      () => {
        if (this.screen !== "loading") return;
        this.screen = "title";
        this.message = "レシピを読み込めませんでした";
        this.touchLoaded();
      },
    );
  }

  /** What a finished match's decks are called in the records (a recipe has no name: みんなのデッキからランダム). */
  recordDeckNames(record: { humanDeck: string; cpuDeck: string }): { human: string; cpu: string } {
    return { human: this.deckName(record.humanDeck), cpu: this.deckName(record.cpuDeck) };
  }

  setViewport(viewport: Viewport): void {
    this.viewport = viewport;
    this.layout = computeLayout(viewport, this.fontPx);
    this.gui?.setViewport(viewport);
    this.builder?.setViewport(viewport);
    this.editor?.setViewport(viewport);
    this.touch();
  }

  get currentScreen(): ScreenView["screen"] {
    return this.screen;
  }

  // ---------------------------------------------------------------- input

  /** Match: the "end turn" button (ends phases until the turn is over or a choice comes up). */
  endTurn(): void {
    if (!this.gui || this.screen !== "match") return;
    this.gui.requestEndTurn();
    this.touch();
  }

  /** What ending the turn now would skip (ask before ending), or null. */
  endTurnWarning(): string | null {
    return this.screen === "match" ? (this.gui?.endTurnWarning() ?? null) : null;
  }

  /** The end-turn button is still ending phases. */
  get endingTurn(): boolean {
    return this.gui?.endingTurn ?? false;
  }

  /** Match: show a card outside the board rows (discard pile, power zone) in the detail panel; null goes back to the focused card. */
  inspectCard(cardId: string | null): boolean {
    if (!this.gui || this.gui.inspectCardId === cardId) return false;
    this.gui.inspectCardId = cardId;
    this.touch();
    return true;
  }

  /** Match: shows other cards of a board row that does not fit them all (GuiMatch.scrollRow). */
  scrollRow(row: number, delta: number): boolean {
    if (!this.gui || this.screen !== "match" || !this.gui.scrollRow(row, delta)) return false;
    this.touch();
    return true;
  }

  /** Match: scrolls the open log; positive goes back to older lines (GuiMatch.scrollLog). */
  scrollLog(delta: number): boolean {
    if (!this.gui || this.screen !== "match" || !this.gui.scrollLog(delta)) return false;
    this.touch();
    return true;
  }

  /** Match: a card dragged onto a card or a zone (GuiMatch.dropCard). */
  dropCard(fromId: string, to: { instanceId?: string; zone?: string }): void {
    if (!this.gui || this.screen !== "match") return;
    if (this.gui.dropCard(fromId, to)) this.afterStateChange();
    this.touch();
  }

  dispatch(event: LogicalInput): void {
    if (this.editor && this.screen === "editor") {
      // Keys, as on the other screens: the arrows move, Enter presses, Esc closes what is open.
      if (event.type === "cancel") this.editor.back();
      else if (event.type === "confirm") this.editor.press();
      else if (event.type === "prev") this.editor.move(0, -1);
      else if (event.type === "next") this.editor.move(0, 1);
      else if (event.type === "pagePrev") this.editor.move(-1, 0);
      else if (event.type === "pageNext") this.editor.move(1, 0);
      this.touch();
      return;
    }
    if (this.builder && this.screen === "deck") {
      this.builder.dispatch(event);
      this.afterBuilder();
      this.touch();
      return;
    }
    if (this.gui && this.screen === "match") {
      if (this.gui.dispatch(event)) this.afterStateChange();
      this.touch();
      return;
    }
    switch (event.type) {
      case "prev":
        this.cursor.move(-1);
        break;
      case "next":
        this.cursor.move(1);
        break;
      case "pagePrev":
        if (this.screen === "title") this.adjustTitleRow(-1);
        else this.cursor.page(-1);
        break;
      case "pageNext":
        if (this.screen === "title") this.adjustTitleRow(1);
        else this.cursor.page(1);
        break;
      case "tabPrev":
        this.tab = (this.tab + this.tabs().length - 1) % this.tabs().length;
        break;
      case "tabNext":
      case "menu":
      case "allActions":
        this.tab = (this.tab + 1) % this.tabs().length;
        break;
      case "toggleLog":
        this.tab = (this.tab + this.tabs().length - 1) % this.tabs().length;
        break;
      case "selectTab":
        if (event.tab >= 0 && event.tab < this.tabs().length) this.tab = event.tab;
        break;
      case "select": {
        const index = this.cursor.rowToIndex(event.row);
        if (index < 0) return;
        this.cursor.index = index;
        if (event.confirm) this.confirm();
        break;
      }
      case "confirm":
        this.confirm();
        break;
      case "cancel":
        this.cancel();
        break;
    }
    this.touch();
  }

  private confirm(): void {
    if (this.screen === "title") {
      if (this.cursor.index === 3) this.startMatch();
      else if (this.cursor.index === 4) this.openDeckBuilder();
      else this.adjustTitleRow(1);
      return;
    }
    if (this.screen === "result" && this.backToEditor()) return;
    if (this.screen === "result") {
      this.screen = "title";
      this.session = null;
      this.message = "";
      this.tab = 0;
      this.resetCursor();
      return;
    }
    if (this.screen !== "match" || !this.session) return;
    if (this.session.turnOwner() !== "human") return;
    const result = this.session.chooseHuman(this.cursor.index);
    this.message = result.ok ? `あなた: ${result.label}` : `エラー: ${result.error}`;
    this.afterStateChange();
  }

  private cancel(): void {
    if (this.screen !== "match" || !this.session) return;
    // Jump the cursor to a "skip/pass/cancel" style option when present.
    const options = this.session.humanOptions();
    const passIndex = options.findIndex((o) => /^(pass_|skip_|cancel_)/.test(o.action.type));
    if (passIndex >= 0) {
      this.cursor.index = passIndex;
      this.cursor.resize(options.length, this.cursor.rows);
    }
  }

  private adjustTitleRow(direction: 1 | -1): void {
    const cycle = (list: string[], current: string) =>
      list[(list.indexOf(current) + direction + list.length) % list.length] ?? current;
    if (this.cursor.index === 0) this.settings.humanDeck = cycle(this.deckIds, this.settings.humanDeck);
    else if (this.cursor.index === 1) this.settings.cpuDeck = cycle(this.deckIds, this.settings.cpuDeck);
    else if (this.cursor.index === 2) {
      this.settings.cpuLevel = ((this.settings.cpuLevel - 1 + direction + CPU_LEVEL_MAX) % CPU_LEVEL_MAX) + 1;
    }
    this.settingsStore.save(this.settings);
  }

  // ------------------------------------------------- title screen (pointer shells)

  /** Decks the title screen can pick, the player's own first. */
  deckChoices(): DeckChoice[] {
    return this.deckIds.map((id) => ({ id, name: this.deckName(id), custom: id.startsWith(CUSTOM_DECK_PREFIX) }));
  }

  /** Current match settings (decks and CPU level). */
  /** This device's anonymous player id (shown small in the settings panel, so its owner can find their own records). */
  get playerId(): string {
    return this.settingsStore.playerId();
  }

  get matchSettings(): Readonly<Settings> {
    return this.settings;
  }

  /** Sets match settings directly (pointer shells pick from lists instead of cycling rows). */
  updateSettings(patch: Partial<Settings>): void {
    if (patch.humanDeck !== undefined && this.deckIds.includes(patch.humanDeck)) this.settings.humanDeck = patch.humanDeck;
    if (patch.cpuDeck !== undefined && this.cpuDeckKnown(patch.cpuDeck)) this.settings.cpuDeck = patch.cpuDeck;
    if (patch.cpuLevel !== undefined) this.settings.cpuLevel = Math.max(1, Math.min(CPU_LEVEL_MAX, Math.round(patch.cpuLevel)));
    if (patch.autoAssist !== undefined) this.settings.autoAssist = patch.autoAssist;
    if (patch.autoStart !== undefined) this.settings.autoStart = patch.autoStart;
    if (patch.firstPlayer !== undefined && FIRST_PLAYER_SETTINGS.includes(patch.firstPlayer)) this.settings.firstPlayer = patch.firstPlayer;
    if (patch.startOrder !== undefined) this.settings.startOrder = [...startOrder(patch.startOrder)];
    if (this.gui) this.gui.assist = assistSettings(this.settings);
    this.settingsStore.save(this.settings);
    this.touch();
  }

  /** Finished matches, newest first as stored. */
  matchRecords(): ReturnType<SettingsStore["records"]> {
    return this.settingsStore.records();
  }

  /** The last notice (deck saved, invalid deck...) for the title screen. */
  get notice(): string {
    return this.message;
  }

  /** Shows a notice from the shell (e.g. a shared board that could not be opened). */
  notify(text: string): void {
    this.message = text;
    this.touch();
  }

  /** Abandons the match in progress and returns to the title (no record is kept). */
  leaveMatch(): void {
    if (this.screen !== "match" || this.backToEditor()) return;
    this.session = null;
    this.gui = null;
    this.screen = "title";
    this.message = "";
    this.tab = 0;
    this.resetCursor();
    this.touch();
  }

  /** Leaves the result screen for the title (same as confirming it). */
  backToTitle(): void {
    if (this.screen !== "result") return;
    this.confirm();
    this.touch();
  }

  // ------------------------------------------------- 盤面を作るツール (web shell, a debugging aid)

  /** Opens the editor on the board last worked on (kept on the device), or on both chosen decks undealt. */
  openBoardEditor(): void {
    if (!this.engine) return;
    this.editor = this.makeEditor(this.settingsStore.boardDraft());
    this.screen = "editor";
    this.message = "";
    this.touch();
  }

  /** 「この盤面を編集」 is offered: a CPU game being played (a 対人戦 board hides the other side's cards). */
  canEditBoard(): boolean {
    return this.canRewind();
  }

  /** The board of the match in progress as one to edit. */
  editMatchBoard(): boolean {
    const payload = this.canEditBoard() ? this.sharePayload() : null;
    if (!payload || !this.engine) return false;
    // From the editor's own match, undo still goes back to the board it was started from.
    const editor = this.editor ?? this.makeEditor(this.settingsStore.boardDraft());
    editor.setViewport(this.viewport);
    editor.load(payload.state, payload.cpuLevel);
    this.editor = editor;
    this.toEditor();
    return true;
  }

  /** A board from a pasted URL. */
  loadEditorBoard(payload: SharePayload): void {
    if (!this.editor || this.screen !== "editor") return;
    this.editor.load(payload.state, payload.cpuLevel);
    this.keepEditor();
    this.touch();
  }

  /** The open editor, for the shell's pointer and text (editorChanged after using it). */
  get boardEditor(): BoardEditor | null {
    return this.screen === "editor" ? this.editor : null;
  }

  /** The shell passed something on to the editor: keeps the board, and does what the editor asks of the controller. Returns what is left to the shell. */
  editorChanged(): EditorRequest | null {
    const editor = this.boardEditor;
    if (!editor) return null;
    this.touch();
    // Every change is kept, so closing the page loses nothing.
    if (editor.board !== this.keptBoard) this.keepEditor();
    const request = editor.request;
    editor.request = null;
    if (request?.type === "play") {
      this.keepEditor();
      this.startMatch(request.payload, true);
      return null;
    }
    if (request?.type === "close") {
      this.keepEditor();
      this.editor = null;
      this.screen = "title";
      this.tab = 0;
      this.resetCursor();
      return null;
    }
    return request;
  }

  /** Saves the editor's board on the device. */
  private keepEditor(): void {
    if (!this.editor) return;
    this.settingsStore.saveBoardDraft(this.editor.save());
    this.keptBoard = this.editor.board;
  }

  private makeEditor(saved: unknown): BoardEditor {
    const engine = this.engine!;
    return new BoardEditor(
      engine,
      this.viewport,
      {
        list: () => this.deckChoices(),
        // The deck rules are not checked: a board for debugging may come from an unfinished deck.
        build: (id) => {
          if (!id.startsWith(CUSTOM_DECK_PREFIX)) return engine.starterDecks[id] ? { starter: id } : null;
          const deck = this.settingsStore.customDecks().find((d) => `${CUSTOM_DECK_PREFIX}${d.id}` === id);
          return deck ? { cards: engine.deckApi.build(deck.entries) } : null;
        },
      },
      {
        decks: {
          player1: this.settings.humanDeck,
          // ランダム has no deck until a match starts.
          player2: this.settings.cpuDeck in RANDOM_DECK_LABELS ? (engine.ALL_STARTER_DECK_IDS[1] ?? "") : this.settings.cpuDeck,
        },
        cpuLevel: this.settings.cpuLevel as CpuLevel,
        saved,
        seed: this.seed(),
      },
      this.platform.random ?? Math.random,
    );
  }

  /** The match in progress came from the editor (its 対戦をやめる goes back there). */
  get fromEditor(): boolean {
    return this.editorMatch && !!this.editor;
  }

  private toEditor(): void {
    this.session = null;
    this.gui = null;
    this.replay?.clear();
    this.editorMatch = false;
    this.screen = "editor";
    this.message = "";
    this.tab = 0;
    this.keepEditor();
    this.touch();
  }

  /** Leaving a match (or its result) that the editor started: back to the board as it was made. */
  private backToEditor(): boolean {
    if (!this.fromEditor) return false;
    this.editor!.setViewport(this.viewport);
    this.toEditor();
    return true;
  }

  openDeckBuilder(): void {
    if (!this.engine) return;
    this.builder = new DeckBuilder(this.engine, this.viewport, () => this.settingsStore.customDecks(), this.cardArt, this.layouts.deck, this.deckSharing);
    this.screen = "deck";
    this.message = "";
    this.touch();
  }

  // ------------------------------------------------- deck sharing (web shell)

  /** Deck rules and the card pool (null while the engine loads). */
  get deckApi(): DeckApi | null {
    return this.engine?.deckApi ?? null;
  }

  /** What the deck builder asked the shell to show (the share panel, the paste box); taking it clears it. */
  takeDeckRequest(): DeckShellRequest | null {
    if (!this.builder || this.screen !== "deck") return null;
    const request = this.builder.request;
    this.builder.request = null;
    return request;
  }

  /** The deck open in the builder, for the share panel. */
  builderDeck(): { name: string; entries: DeckEntry[] } | null {
    return this.builder && this.screen === "deck" ? this.builder.currentDeck() : null;
  }

  /** Saves the builder's deck and goes back to the title, like the menu's 保存して戻る (the デッキ一覧 panel). */
  saveBuilderDeck(): void {
    if (!this.builder || this.screen !== "deck") return;
    this.builder.save();
    this.afterBuilder();
    this.touch();
  }

  /** The builder's open menu as a window for the shell to draw (web), or null (no menu, or not the builder). */
  builderMenu(): DeckMenuWindow | null {
    return this.builder && this.screen === "deck" ? this.builder.menuWindow() : null;
  }

  /** A row of the builder's menu window was pressed (it may save and leave the builder). */
  pickBuilderMenu(index: number): void {
    if (!this.builder || this.screen !== "deck") return;
    this.builder.pickMenu(index);
    this.afterBuilder();
    this.touch();
  }

  /** The builder's menu window was closed (閉じる / ‹ 戻る / Esc), like × on the menu. */
  cancelBuilderMenu(): void {
    if (!this.builder || this.screen !== "deck") return;
    this.builder.cancelMenu();
    this.afterBuilder();
    this.touch();
  }

  /** A pasted card list becomes the builder's deck (new and unsaved). */
  importDeckToBuilder(name: string, entries: readonly DeckEntry[]): void {
    if (!this.builder || this.screen !== "deck") return;
    this.builder.importDeck(name, entries);
    this.touch();
  }

  /**
   * Saves a deck opened from a shared URL as the player's own. A saved deck with
   * the same cards and name is reused, so opening a URL twice adds one deck.
   */
  saveSharedDeck(name: string, entries: readonly DeckEntry[]): CustomDeck {
    const saved = this.settingsStore.customDecks();
    const base = name.trim() || "共有されたデッキ";
    const same = saved.find((d) => d.name === base && sameDeckEntries(d.entries, entries));
    if (same) return same;
    const names = new Set(saved.map((d) => d.name));
    let unique = base;
    for (let n = 2; names.has(unique); n++) unique = `${base}${n}`;
    const deck: CustomDeck = {
      id: `d${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
      name: unique,
      entries: entries.filter((e) => e.count > 0).map((e) => ({ ...e })),
      updatedAt: Date.now(),
    };
    this.settingsStore.saveCustomDeck(deck);
    this.refreshDeckIds();
    this.touch();
    return deck;
  }

  /** Opens a saved deck in the builder. */
  editSavedDeck(id: string): void {
    const deck = this.settingsStore.customDecks().find((d) => d.id === id);
    this.openDeckBuilder();
    if (deck && this.builder) this.builder.open(deck);
    this.touch();
  }

  /** Starts a match with a saved deck as the player's deck (the CPU's deck and level as set). */
  playSavedDeck(id: string): void {
    this.updateSettings({ humanDeck: `${CUSTOM_DECK_PREFIX}${id}` });
    this.message = "";
    this.startMatch();
    this.touch();
  }

  /** Deck builder: text typed into the shell's search or deck-name field. */
  setDeckText(id: "search" | "name", text: string): void {
    if (!this.builder || this.screen !== "deck") return;
    this.builder.setText(id, text);
    this.touch();
  }

  private afterBuilder(): void {
    const result = this.builder?.result;
    if (!result) return;
    if (result.kind === "saved") {
      this.settingsStore.saveCustomDeck(result.deck);
      this.settings.humanDeck = `${CUSTOM_DECK_PREFIX}${result.deck.id}`;
      this.message = `保存しました: ${result.deck.name}`;
    } else if (result.kind === "deleted") {
      this.settingsStore.deleteCustomDeck(result.id);
      this.message = "デッキを削除しました";
    }
    this.builder = null;
    this.screen = "title";
    this.refreshDeckIds();
    this.settingsStore.save(this.settings);
    this.resetCursor();
  }

  /** Card list for a custom deck id, or undefined for a starter id. */
  private customCards(engine: EngineApi, deckId: string): { cards?: GameSession["state"]["definitions"][string][]; name?: string; error?: string } {
    if (!deckId.startsWith(CUSTOM_DECK_PREFIX)) return {};
    const deck = this.settingsStore.customDecks().find((d) => `${CUSTOM_DECK_PREFIX}${d.id}` === deckId);
    if (!deck) return { error: "デッキが見つかりません" };
    const check = engine.deckApi.validate(deck.entries);
    if (!check.ok) return { error: `${deck.name}: ${check.errors[0] ?? "デッキが不正です"}` };
    return { cards: engine.deckApi.build(deck.entries), name: deck.name };
  }

  /** The board of the match in progress, for the share button (null outside a match). */
  sharePayload(): SharePayload | null {
    // A 対人戦 board is one player's view (the other side's cards hidden): it cannot be played on as a CPU match.
    if (this.session instanceof RemoteSession) return null;
    return this.screen === "match" && this.session ? buildSharePayload(this.session) : null;
  }

  /**
   * 巻き戻し (CPU games only, a debugging aid): the turn number it would go back to, or null when it cannot
   * (対人戦, autoplay, outside a match, the match over). See GameSession.rewindTarget.
   */
  rewindTurnNumber(): number | null {
    if (!this.canRewind()) return null;
    return this.session!.rewindTarget()?.turn ?? null;
  }

  /**
   * 巻き戻し is offered at all: a CPU game being played (not 対人戦, autoplay or the result). rewindTurnNumber is
   * still null when the turn's start is not known (a board from an older share): the app says so and does nothing.
   */
  canRewind(): boolean {
    const session = this.session;
    return this.screen === "match" && !!session && !(session instanceof RemoteSession) && !session.options.humanLevel && !session.state.winner;
  }

  /**
   * Goes back to the start phase of the turn (rewindTurnNumber): the same deck order and random state, and the
   * match is no longer recorded. The selection window, the replay and the turn band start over.
   */
  rewindTurn(): boolean {
    const session = this.session;
    if (this.rewindTurnNumber() === null || !session) return false;
    const turn = session.rewindTurn();
    if (turn === null) return false;
    this.gui = this.guiEnabled ? new GuiMatch(session.engine, session, this.viewport, this.cardArt, this.layouts.match) : null;
    if (this.gui) this.gui.assist = assistSettings(this.settings);
    this.replay?.clear();
    this.turnCutIn?.reset();
    this.framesSinceCpu = 0;
    this.tab = 1;
    this.message = `${rewoundTo(session.state)}に戻しました`;
    this.afterStateChange();
    return true;
  }

  /**
   * Starts a match from a shared board: the same state, with the CPU on the
   * other side at the sharer's level. The decks on the title screen are not used.
   */
  startSharedMatch(shared: SharePayload): void {
    this.startMatch(shared);
  }

  /**
   * 対人戦: the deck chosen as 「あなたのデッキ」, as the room API takes it (a starter by id, a deck of one's own
   * as its card ids, one per copy). The deck rules are not checked (仕様: 自作も可・検査なし).
   */
  onlineDeck(): { starter: string } | { cards: string[]; name: string } | { error: string } {
    const id = this.settings.humanDeck;
    if (!id.startsWith(CUSTOM_DECK_PREFIX)) return { starter: id };
    const deck = this.settingsStore.customDecks().find((d) => `${CUSTOM_DECK_PREFIX}${d.id}` === id);
    if (!deck) return { error: "デッキが見つかりません" };
    const cards = deck.entries.flatMap((e) => Array.from({ length: e.count }, () => e.cardId));
    if (cards.length === 0) return { error: `${deck.name}: カードがありません` };
    return { cards, name: deck.name };
  }

  /**
   * Starts showing a 対人戦 match (the shell made the session from the server's first view). The engine is the
   * session's: legal moves come from the server.
   */
  startRemoteMatch(session: RemoteSession): void {
    this.session = session;
    this.sharedMatch = false;
    this.editorMatch = false;
    this.editor = null;
    this.gui = this.guiEnabled ? new GuiMatch(session.engine, session, this.viewport, this.cardArt, this.layouts.match) : null;
    if (this.gui) this.gui.assist = assistSettings(this.settings);
    this.screen = "match";
    this.tab = 1;
    this.message = "対戦開始";
    this.framesSinceCpu = 0;
    this.turnCutIn?.reset();
    this.afterStateChange();
  }

  /** The 対人戦 session in progress (null in a CPU match or outside a match). */
  get remoteSession(): RemoteSession | null {
    return this.session instanceof RemoteSession ? this.session : null;
  }

  /** Who goes first in a new CPU match, from the 先攻・後攻 setting (default: a coin toss). */
  private firstPlayer(): PlayerId {
    const setting = this.settings.firstPlayer ?? "random";
    if (setting === "human") return HUMAN;
    if (setting === "cpu") return CPU;
    return (this.platform.random?.() ?? Math.random()) < 0.5 ? HUMAN : CPU;
  }

  startMatch(shared?: SharePayload, fromEditor = false): void {
    // Still waiting for the recipes of an earlier press.
    if (this.screen === "loading" && !shared) return;
    let drawn: ReturnType<AppController["drawCpuDeck"]> = null;
    if (!shared && this.engine && this.settings.cpuDeck in RANDOM_DECK_LABELS) {
      if (this.settings.cpuDeck === RANDOM_RECIPE_DECK && !this.recipes) {
        this.startAfterRecipes();
        return;
      }
      drawn = this.drawCpuDeck(this.engine, this.settings.cpuDeck);
      if (!drawn) {
        this.message = "対戦に使える自作デッキがありません";
        this.touch();
        return;
      }
      this.lastDrawn = drawn.id;
    }
    this.drawnEntries = drawn?.entries ?? null;
    // A shared board brings its own cards: the session is created from starter decks and then replaced.
    const starters = this.engine?.ALL_STARTER_DECK_IDS ?? [];
    const humanDeck = shared ? (starters[0] ?? this.settings.humanDeck) : this.settings.humanDeck;
    const cpuDeck = shared ? (starters[1] ?? starters[0] ?? this.settings.cpuDeck) : (drawn?.id ?? this.settings.cpuDeck);
    const loaded = this.platform.assets.loadMatchData({
      decks: [humanDeck, cpuDeck],
    });
    const begin = (engine: EngineApi) => {
      this.engine = engine;
      const human = this.customCards(engine, humanDeck);
      const cpu = drawn?.entries ? { cards: engine.deckApi.build(drawn.entries), name: undefined, error: undefined } : this.customCards(engine, cpuDeck);
      if (human.error || cpu.error) {
        this.screen = "title";
        this.message = human.error ?? cpu.error ?? "";
        return;
      }
      this.session = new GameSession({
        engine,
        humanDeck,
        cpuDeck,
        humanCards: human.cards,
        cpuCards: cpu.cards,
        ...(human.name ? { humanDeckName: human.name } : {}),
        ...(cpu.name ? { cpuDeckName: cpu.name } : {}),
        seed: this.seed(),
        // Autoplay (measurement) keeps the human side first, as the measurements so far were taken.
        ...(shared || this.autoplay ? {} : { firstPlayer: this.firstPlayer() }),
        cpuLevel: (shared?.cpuLevel ?? this.autoplay?.cpuLevel ?? this.settings.cpuLevel) as CpuLevel,
        humanLevel: this.autoplay && !shared ? ((this.autoplay.humanLevel ?? 2) as CpuLevel) : undefined,
        clock: this.platform.clock,
        memory: this.platform.memory,
        log: this.platform.log,
      });
      this.sharedMatch = !!shared;
      this.editorMatch = fromEditor;
      if (!fromEditor) this.editor = null;
      if (shared) {
        const definitions = this.session.state.definitions;
        const start = sharedTurnStart(shared);
        this.session.loadState(
          { ...shared.state, definitions } as GameSession["state"],
          start ? ({ ...start, definitions } as GameSession["state"]) : undefined,
        );
      }
      this.gui = this.guiEnabled ? new GuiMatch(engine, this.session, this.viewport, this.cardArt, this.layouts.match) : null;
      if (this.gui) this.gui.assist = assistSettings(this.settings);
      this.screen = "match";
      this.tab = 1;
      this.message = fromEditor ? "作った盤面から開始" : shared ? "共有された場面から再開" : "対戦開始";
      this.framesSinceCpu = 0;
      this.turnCutIn?.reset();
      this.afterStateChange();
    };
    if (isPromise(loaded)) {
      this.screen = "loading";
      loaded.then((engine) => {
        begin(engine);
        this.touch();
      });
    } else {
      begin(loaded);
    }
  }

  /** Call once per frame. Runs at most one CPU move per call. Returns true if the view changed. */
  tick(): boolean {
    if (this.loaded) {
      this.loaded = false;
      return true;
    }
    if (this.screen === "title" || this.screen === "result") {
      // Autoplay (measurement): start the next CPU-vs-CPU match on its own.
      if (this.autoplay && this.engine && ++this.autoplayWait > 60) {
        this.autoplayWait = 0;
        this.startMatch();
        return true;
      }
    }
    if (this.editor && this.screen === "editor") {
      const changed = this.editor.frame();
      if (changed) this.touch();
      return changed;
    }
    if (this.builder && this.screen === "deck") {
      const changed = this.builder.frame();
      if (changed) this.touch();
      return changed;
    }
    const session = this.session;
    if (this.screen !== "match" || !session) {
      this.replay?.clear();
      return false;
    }
    let remoteChanged = false;
    if (session instanceof RemoteSession) {
      // 対人戦: take in what the server sent, send the next move, poll.
      remoteChanged = session.frame();
      const notice = session.takeNotice();
      if (notice) {
        this.message = notice;
        if (this.gui) this.gui.message = notice;
        remoteChanged = true;
      }
      if (remoteChanged) this.afterStateChange();
    }
    if (session.over) {
      this.finishMatch();
      return true;
    }
    const replaying = this.stepReplay(session);
    // Autoplay (CPU vs CPU measurement) never waits for the screen.
    const cutIn = !session.options.humanLevel && (this.turnCutIn?.frame(session.state, session.labels, replaying) ?? false);
    const toastChanged = (this.gui?.frame() ?? false) || remoteChanged;
    if (toastChanged) this.touch();
    // Cards an effect turned face up stay on screen until the human closes them.
    if (this.gui?.revealShown) return toastChanged;
    if (this.gui && session.turnOwner() === "human" && this.gui.hasAutoMove()) {
      // A move the GUI makes for the human (assist, end-turn button): paced faster than a CPU move.
      if (++this.framesSinceCpu < Math.min(this.cpuDelayFrames, AUTO_DELAY_FRAMES)) return toastChanged;
      this.framesSinceCpu = 0;
      this.gui.autoMove();
      this.afterStateChange();
      return true;
    }
    if (session.turnOwner() !== "cpu") return toastChanged;
    // The CPU's next move waits until the last one has been shown.
    if (replaying) return toastChanged;
    // …and its first move of a turn until the turn-change band is gone.
    if (cutIn) return toastChanged;
    this.framesSinceCpu++;
    if (this.framesSinceCpu < this.cpuDelayFrames) return false;
    this.framesSinceCpu = 0;
    const result = session.cpuStep();
    this.message = result.ok ? result.label : `CPUエラー: ${result.error}`;
    if (this.gui) this.gui.message = this.message;
    // Its replay starts in this same frame, so a choice it opens for the human (power to flip after a strike) is
    // never drawn before the move itself.
    this.collectReplay(session);
    this.afterStateChange();
    return true;
  }

  /** The turn-change band showing now (null without options.turnCutIn, outside a match or between turn changes). */
  turnCutInView(): TurnCutInView | null {
    return this.turnCutIn && this.screen === "match" ? this.turnCutIn.view() : null;
  }

  /** The step of the other side's moves being played back (null without options.replay or outside a match). */
  replayView(): ReplayView | null {
    return this.replay && this.screen === "match" ? this.replay.view() : null;
  }

  /** Takes in the session's new replay steps and advances the one playing. Returns true while one plays. */
  /** Moves the session's new replay steps into the queue (autoplay, which never waits for the screen, drops them). */
  private collectReplay(session: GameSession): void {
    const events = session.takeReplay();
    if (this.replay && !session.options.humanLevel) this.replay.push(events);
  }

  private stepReplay(session: GameSession): boolean {
    const replay = this.replay;
    if (!replay) return false;
    this.collectReplay(session);
    if (session.options.humanLevel) return false;
    replay.waiting = session instanceof RemoteSession && opponentPayingDamage(session.state) ? `${session.labels.player2}が裏返すパワーを選んでいます…` : null;
    replay.frame();
    return replay.busy;
  }

  private finishMatch(): void {
    const session = this.session;
    if (!session || this.screen !== "match") return;
    this.screen = "result";
    if (session instanceof RemoteSession) {
      // 対人戦の結果はサーバーが持つ（このデバイスの CPU 戦の記録には入れない）。
      this.tab = 1;
      this.resetCursor();
      this.touch();
      return;
    }
    // A match that used 巻き戻し is not recorded on this device or sent (2026-12-16).
    if (!this.sharedMatch && !session.rewound) this.settingsStore.addRecord({
      humanDeck: session.options.humanDeck,
      cpuDeck: session.options.cpuDeck,
      winner: session.winner,
      turns: session.state.turn,
      cpuMoves: session.metrics.moves,
      avgThinkMs: Math.round(session.metrics.avgThinkMs * 10) / 10,
      maxThinkMs: Math.round(session.metrics.maxThinkMs),
      cpuLevel: session.options.cpuLevel,
      ...(session.options.humanLevel ? { autoLevel: session.options.humanLevel } : {}),
    });
    if (!this.sharedMatch && !session.rewound && this.platform.sendGameRecord) {
      const record = buildGameRecord(session, Date.now(), this.settingsStore.playerId());
      if (record) this.platform.sendGameRecord(record);
    }
    if (session.options.humanLevel) {
      const request = this.settingsStore.autoplay();
      if (request) this.settingsStore.saveAutoplay({ ...request, games: request.games - 1 });
      this.autoplay = this.settingsStore.autoplay();
    }
    this.tab = 1;
    this.resetCursor();
    this.touch();
  }

  private afterStateChange(): void {
    if (this.session?.over) {
      this.finishMatch();
      return;
    }
    this.resetCursor();
    this.touch();
  }

  private resetCursor(): void {
    this.cursor.reset(this.rowItems().length, this.visibleRows(this.promptLines().length));
  }

  private touch(): void {
    this.revision++;
    this.cachedView = null;
  }

  // ---------------------------------------------------------------- view

  private tabs(): string[] {
    return this.screen === "match" || this.screen === "result" ? MATCH_TABS : TITLE_TABS;
  }

  private wrapInfo(): WrapOptions {
    return { fontPx: this.layout.fontPx, maxWidthPx: this.layout.infoTextWidth };
  }

  private wrapSide(): WrapOptions {
    return { fontPx: this.layout.fontPx, maxWidthPx: this.layout.sideTextWidth };
  }

  /**
   * The recipe the CPU played, once the match is over (null before, and for any other deck: a starter or an own deck
   * can be looked up already). `savedAs`: the player's deck with the same cards, if there is one.
   */
  get playedRecipe(): { entries: readonly DeckEntry[]; savedAs: string | null } | null {
    const entries = this.drawnEntries;
    if (!entries || this.screen !== "result" || !this.session || this.session instanceof RemoteSession) return null;
    return { entries, savedAs: this.settingsStore.customDecks().find((d) => sameDeckEntries(d.entries, entries))?.name ?? null };
  }

  /** The recipe the CPU played becomes one of the player's decks (once: a deck with the same cards is not added again). */
  savePlayedRecipe(): void {
    const recipe = this.playedRecipe;
    if (!recipe || recipe.savedAs !== null || !this.engine) return;
    const names = new Map(this.engine.deckApi.cards.map((c) => [c.id, c.name]));
    this.saveSharedDeck(recipeDeckName(recipe.entries, (id) => names.get(id) ?? id), recipe.entries);
  }

  private deckName(id: string): string {
    const random = RANDOM_DECK_LABELS[id];
    if (random) return random;
    if (id.startsWith(RECIPE_DECK_PREFIX)) return RANDOM_DECK_LABELS[RANDOM_RECIPE_DECK]!;
    if (id.startsWith(CUSTOM_DECK_PREFIX)) {
      const deck = this.settingsStore.customDecks().find((d) => `${CUSTOM_DECK_PREFIX}${d.id}` === id);
      return deck ? `自作: ${deck.name}` : id;
    }
    return this.engine?.starterDecks[id]?.name ?? id;
  }

  private rowItems(): string[] {
    if (this.screen === "title") {
      return [
        `あなた: ${this.deckName(this.settings.humanDeck)}`,
        `CPU: ${this.deckName(this.settings.cpuDeck)}`,
        `CPUレベル: Lv${this.settings.cpuLevel}`,
        "▶ 対戦開始",
        "デッキ構築（全カード）",
      ];
    }
    if (this.screen === "result") return ["タイトルへ戻る"];
    if (this.screen === "match" && this.session?.turnOwner() === "human") {
      return this.session.humanOptions().map((o) => o.label);
    }
    return [];
  }

  private promptLines(): string[] {
    const wrap = this.wrapSide();
    const lines: string[] = [];
    if (this.message) lines.push(...wrapText(this.message, { ...wrap, maxLines: 2 }));
    if (this.screen === "match" && this.session && this.engine) {
      const pending = buildPendingView(this.engine, this.session.state);
      lines.push(...pendingLines(pending, wrap, 2));
      if (this.session.turnOwner() === "cpu") lines.push("CPU 思考中…");
      if (this.session.lastError) lines.push(...wrapText(`! ${this.session.lastError}`, wrap));
    }
    if (this.screen === "title") lines.push("デッキとレベルを選んで開始");
    if (this.screen === "result" && this.session) {
      lines.push(`勝者: ${this.session.winner ? PLAYER_LABELS[this.session.winner] : "-"}`);
    }
    // Keep at least 3 rows for the action list.
    const maxPrompt = Math.max(1, this.layout.sideLines - 4);
    return lines.slice(0, maxPrompt);
  }

  private visibleRows(promptCount: number): number {
    return Math.max(1, this.layout.sideLines - promptCount - 1);
  }

  private infoLines(): string[] {
    const wrap = this.wrapInfo();
    // Line 0 of the info pane is the tab bar.
    const max = Math.max(1, this.layout.infoLines - 1);
    if (this.screen === "title" || this.screen === "loading") {
      if (this.tab === 1) {
        const records = this.settingsStore.records();
        const lines = records.length
          ? records.map((r) => {
              const names = this.recordDeckNames(r);
              return `${r.winner ? PLAYER_LABELS[r.winner as "player1"] : "-"}勝 ${names.human} vs ${names.cpu} T${r.turns}`;
            })
          : ["記録なし"];
        if (!this.settingsStore.persistent) lines.push("（この端末では記録は終了時に消えます）");
        return lines.flatMap((l) => wrapText(l, wrap)).slice(0, max);
      }
      const help = [
        "レンジャーズストライク テキスト版",
        "上下: 選択 / 左右: 値の変更・ページ送り",
        "決定: 実行 / キャンセル: パス系へ移動",
        "L・R: 表示切替（盤面・ログ・詳細）",
        `カードデータ: ${this.platform.assets.chunks().map((c) => `${c.id}(${c.cardIds.length}枚)`).join(", ")}`,
      ];
      return help.flatMap((l) => wrapText(l, wrap)).slice(0, max);
    }
    const session = this.session;
    if (!session || !this.engine) return ["読み込み中…"];
    const board = buildBoardView(this.engine, session.state);
    switch (this.tab) {
      case 0:
      case 1: {
        const player = board.players[this.tab]!;
        return boardLines({ header: board.header, players: [player] }, wrap).slice(0, max);
      }
      case 2: {
        const lines = session.log.slice(-max * 2).flatMap((l) => wrapText(l, wrap));
        return lines.slice(-max);
      }
      default: {
        const detail = this.selectedCardDetail();
        return detail.flatMap((l) => wrapText(l, wrap)).slice(0, max);
      }
    }
  }

  /** Card text for the card referenced by the highlighted action (or pending source). */
  private selectedCardDetail(): string[] {
    const session = this.session;
    if (!session) return [];
    const state = session.state;
    const option = session.humanOptions()[this.cursor.index];
    const record = (option?.action ?? {}) as Record<string, unknown>;
    const instanceId =
      (record.instanceId as string | undefined) ??
      (record.attackerInstanceId as string | undefined) ??
      (record.sourceInstanceId as string | undefined);
    let cardId = instanceId?.replace(/-\d+$/, "");
    cardId ??= state.pendingEffectChoice?.sourceCardId ?? state.pendingCommandPayment?.sourceCardId;
    const def = cardId ? state.definitions[cardId] : undefined;
    if (!def) return ["選択中の操作にカードがありません"];
    const stats = [
      def.type,
      def.powerCost !== undefined ? `P${def.powerCost}` : "",
      def.bp !== undefined ? `BP${def.bp}` : "",
      def.size ? `${def.size}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return [`${def.name}（${def.id}）`, stats, def.text ?? ""];
  }

  private footer(): string {
    const m = this.session?.metrics;
    if (!m) return `保存: ${this.settingsStore.persistent ? "有効" : "メモリのみ"}`;
    const mem = m.memory ? m.memory.label : "-";
    return `CPU思考 ${m.lastThinkMs.toFixed(0)}ms 平均${m.avgThinkMs.toFixed(1)} 最大${m.maxThinkMs.toFixed(0)} 手数${m.moves} | ${mem}`;
  }

  private header(): string {
    if (this.screen === "title") return "レンジャーズストライク (Vita試作)";
    if (this.screen === "loading") return "読み込み中…";
    if (!this.session || !this.engine) return "";
    const board = buildBoardView(this.engine, this.session.state);
    const me = this.session.state.players[HUMAN];
    return `${board.header} | 自分 D${me.damage} 手${me.hand.length}`;
  }

  view(): ScreenView {
    if (this.cachedView) return this.cachedView;
    const wrapLine = { fontPx: this.layout.fontPx, maxWidthPx: this.layout.header.w - this.layout.padding * 2 };
    const sideLine = this.wrapSide();
    const promptLines = this.promptLines();
    const items = this.rowItems();
    this.cursor.resize(items.length, this.visibleRows(promptLines.length));
    const rows: Row[] = [];
    for (let r = 0; r < this.cursor.rows; r++) {
      const index = this.cursor.rowToIndex(r);
      if (index < 0) break;
      rows.push({ text: fitLine(items[index]!, sideLine), selected: index === this.cursor.index });
    }
    this.cachedView = {
      screen: this.screen,
      layout: this.layout,
      header: fitLine(this.header(), wrapLine),
      footer: fitLine(this.footer(), wrapLine),
      tabs: this.tabs(),
      activeTab: this.tab,
      infoLines: this.infoLines(),
      promptLines,
      rows,
      rowsCaption: items.length ? `${this.cursor.index + 1}/${items.length}` : "",
      busy: this.session?.turnOwner() === "cpu",
      revision: this.revision,
      gui: this.gui && this.screen === "match" ? this.gui.view() : undefined,
      deck: this.builder && this.screen === "deck" ? this.builder.view() : undefined,
      editor: this.boardEditor?.view(),
    };
    return this.cachedView;
  }
}

function isPromise<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof (value as { then?: unknown })?.then === "function";
}

