// Graphical match screen, operated like a commercial card game:
// - pick a card with the D-pad (or tap it), ○ opens a small popup of what that
//   card can do next to it;
// - a move that needs a target (attack, operation target, vehicle...) switches
//   to targeting: valid targets light up and ○ picks one;
// - decisions the engine is waiting on (effect choices, payments, reactions)
//   open a selection window with the candidate cards and buttons;
// - R is the phase-end button; CPU moves show up as a toast in the top bar.
//
// Every choice offered comes from GameSession.humanOptions() (the engine's
// legal actions). The GUI only groups them, it never decides legality, and △
// always lists every option so nothing the engine allows is unreachable.
import type { EngineApi, GameAction, GameState } from "../engineApi";
import { NAME_DECLARE_EFFECTS, NAME_LIST_LIMIT, NAME_PICK_HINT, NAME_PICK_HINT_OWN, NAME_PICK_QUESTION, NAME_PICK_QUESTION_OWN, NAME_PICK_TOP, OWN_UNITS_FIRST_EFFECTS, SEEN_LIMIT, namePickEntries, type NamePickStage, type NamePickStyle } from "./namePick";
import { CPU, HUMAN } from "../engineApi";
import type { LogicalInput } from "../input/actions";
import { ListCursor } from "../input/actions";
import type { ActionOption, GameSession, StepResult } from "../session/session";
import { ACTION_LABELS, actionVerbLabel, choiceSeesDeckCard, choiceSeesHandCard, describeAction, indexInstances, isPantherClawLoopStop, PHASE_LABELS, revealDestination, revealSummary } from "../text/labels";
import { TYPE_LABELS, cardFieldLines, cardKindLabel, effectParagraphs } from "../view/cardFields";
import { clipLine, fitLine, fitLineKeepTail, measureText, wrapText, type WrapOptions } from "../text/wrap";
import { buildPendingView, viewedCardIds } from "../view/board";
import { reactionCards } from "../view/reactionView";
import { variantQuestion } from "../view/rushPick";
import { assistMove, DEFAULT_ASSIST, endTurnMove, type AssistSettings } from "./assist";
import {
  actionExtrasKey,
  actionInstanceIds,
  actionSubjectId,
  actionTargetId,
  buildGuiRows,
  cardTile,
  computeGuiGeometry,
  detailArtWidth,
  isWideDetail,
  locateInstance,
  menuRowHeight,
  PHASE_ORDER,
  playerStrip,
  rowFit,
  rowMaxOffset,
  rowTileRects,
  rowTiles,
  tileRect,
  topBarText,
  turnPlayer,
  zoneLabel,
  type GuiGeometry,
  type GuiRow,
  type GuiTile,
  fitStrip,
} from "../view/gui";
import type { Rect, Viewport } from "../view/layout";

export type PanelTone = "head" | "body" | "dim" | "accent";
export type PanelLine = { text: string; tone: PanelTone; rect: Rect };
export type MenuRowView = { text: string; selected: boolean; rect: Rect };

export type GuiTileView = GuiTile & {
  rect: Rect;
  focused: boolean;
  /** Valid pick for the current targeting / selection window. */
  targetable: boolean;
  /** Not a valid pick while targeting (drawn faded). */
  dimmed: boolean;
  /** Raised (focused card in the hand). */
  raised: boolean;
  /**
   * The field unit the open choice swaps out (モーフ・カメンライドの入れ替え元), so the board shows which unit the
   * picked card replaces (2026-11-30「モーフ元のエリアのユニットを対象にした処理ということが分かるように」).
   */
  swapFrom?: boolean;
};

export type GuiRowView = {
  key: string;
  zone: string;
  rect: Rect;
  active: boolean;
  tiles: GuiTileView[];
  moreLeft: number;
  moreRight: number;
};

/** A tappable "more above / below" mark of a window that shows only part of its cards or rows. */
export type ScrollMark = { text: string; rect: Rect; area: "cards" | "rows"; direction: 1 | -1 };

/** `info`: a card popup's lines under the title (stats, then the first line of the effect), so the card needs no detail look first. */
/**
 * `groups`: the every-action list grouped by card: one panel per line with the card name on its first line,
 * and `rows` are then the verb buttons inside those panels (drawn at their rects, not as full-width rows).
 */
export type GuiBox = { rect: Rect; title: string; titleRect: Rect; rows: MenuRowView[]; marks?: ScrollMark[]; info?: PanelLine[]; groups?: MenuGroupView[] };
/** One line of a grouped list: its panel, and the card name on the group's first line ("" on the lines after it). */
export type MenuGroupView = { text: string; rect: Rect; nameRect: Rect };

export type GuiDialogView = {
  rect: Rect;
  titleLines: PanelLine[];
  /** `note`: a caption that is not where the card is (「選択対象」 / 「対象外」, a revealed card's destination); the card can't be picked. */
  /** `order`: the number the card got in a deck-bottom order choice. `checked`: checked in a choose-any-number window. */
  /** `label`: the caption unclipped when it is not where the card is (「選択可能」「選択対象」), for a shell with room for it. */
  /** `pile`: an RS-580 pile drawn as one face-down card (`open`: its cards are shown, as `pileView`). */
  cards: (GuiTile & { rect: Rect; focused: boolean; caption: string; captionRect: Rect; note?: string; order?: number; checked?: boolean; label?: string; pile?: { index: 0 | 1; open: boolean } })[];
  buttons: MenuRowView[];
  /** Index of the first visible button among all buttons. */
  buttonOffset: number;
  moreLeft: number;
  moreRight: number;
  marks: ScrollMark[];
  /**
   * RS-580: the cards of the pile opened by a tap on its face-down card, for a shell to show enlarged like a pile zone
   * (`anchor`: that card). A shell without card art gets them in `cards` instead.
   */
  pileView?: { index: 0 | 1; title: string; cardIds: string[]; anchor: Rect };
};

export type GuiView = {
  geometry: GuiGeometry;
  topBar: string;
  /** topBar before it is fit to the Vita's bar (「ターン5 あなたのターン」): a shell with its own fitting uses this. */
  topBarFull: string;
  /** The turn is the person's (blue) or the other side's (red: screen edge, top bar badge, end button). */
  turnMine: boolean;
  toast: string;
  phases: { label: string; active: boolean; rect: Rect }[];
  /** `endsPhase`: a press ends the current phase (not 「進入を終える」, a draw…). */
  endButton: { lines: string[]; enabled: boolean; rect: Rect; endsPhase?: boolean };
  strips: [string, string];
  rows: GuiRowView[];
  detailLines: PanelLine[];
  /** Card image at the top of the detail panel (only with `cardArt`). */
  detailArt?: { cardId: string; hidden: boolean; rect: Rect };
  /** The detail panel cut the card's text: the whole of it, for a shell to show on request. */
  detailFull?: { name: string; fields: string[]; text: string };
  popup?: GuiBox;
  list?: GuiBox;
  dialog?: GuiDialogView;
  footer: string;
  footerAccent: boolean;
  /** Any overlay (popup / list / dialog / targeting) has the input. */
  menuOpen: boolean;
  /** The popup asks what the unit that just entered the battle area does: a tap on a lit enemy unit attacks it. */
  battleEntry: boolean;
  /** The popup lists the start phase's steps (opened on its own when the phase begins). */
  startPhase: boolean;
  /** The detail panel shows the log, not a card. */
  logShown: boolean;
};

/** `payWith`: after the move starts a command payment, hold this card for it (a コール unit chosen first). */
/**
 * `checkToggle`: checks / unchecks that card in a choose-any-number window (no move of its own until 確定).
 * `commit`: the moves a check window sends when a button is pressed (the checked picks, then the button's move).
 */
type MenuItem = { option: ActionOption; index: number; payWith?: string; checkToggle?: string; commit?: GameAction[]; variantToggle?: string; variantCancel?: boolean; namePickNav?: NamePickStage; namePickSelect?: string };

/**
 * 行の一覧のかわりに出す、カードを選ぶ窓（2026-12-17 試作）: 同じ操作の選び方が、選ぶカードだけ違うとき。
 * `items`: 選び方。`rest`: 窓の下に並べるほかのボタン（エンジンの窓の「やめる」など）。`cancel`: 「やめる」を付けるか。
 */
/** 手札のカウンターを使う手が一緒に決めている対象（かわりにバトルさせるユニットなど）。 */
function counterSubstitute(action: GameAction): string | undefined {
  return action.type === "play_counter" || (action.type === "initiate_command_payment" && action.kind === "category_use") ? action.substituteInstanceId : undefined;
}

type VariantPick = { title: string; items: MenuItem[]; rest: MenuItem[]; cancel: boolean };

const DESTINATION_NAMES: Record<string, string> = { discard: "捨札", command: "コマンドゾーン" };

/** Buttons of moves that pick no card in the window and differ in something else: where the materials go, or what the labels differ in. */
export function variantPlainLabels(items: MenuItem[], name: (instanceId: string) => string): string[] {
  const dest = (item: MenuItem): Array<[string, string]> => {
    const action = item.option.action as { zordMaterialInstanceId?: string; zordMaterialInstanceIds?: string[]; zordMaterialDestination?: string; zordMaterialDestinations?: string[] };
    if (action.zordMaterialDestinations && action.zordMaterialInstanceIds) return action.zordMaterialDestinations.map((d, i) => [action.zordMaterialInstanceIds![i] ?? "", DESTINATION_NAMES[d] ?? d]);
    if (action.zordMaterialDestination) return [[action.zordMaterialInstanceId ?? "", DESTINATION_NAMES[action.zordMaterialDestination] ?? action.zordMaterialDestination]];
    return [];
  };
  const keys = items.map((item) => dest(item).map(([, d]) => d).join("・"));
  if (keys.every((k) => k.length > 0) && new Set(keys).size === keys.length) {
    return items.map((item) => {
      const places = dest(item);
      if (places.length === 1) return `素材を${places[0]![1]}に送る`;
      return `${places.map(([id, d]) => `${id ? name(id) : "素材"}は${d}`).join("、")}に送る`;
    });
  }
  return variantLabels(items.map((item) => item.option.label));
}

/**
 * The button for the variant that picks no card in the window, named by what it leaves out (2026-12-17: it read
 * 「コマンドを支払って使う: 仮面ライダージョーカー（種類:カテゴリ）」, which did not say how it differs from the cards).
 */
export function variantNoneLabel(items: MenuItem[], none: MenuItem): string {
  const has = (item: MenuItem, key: string) => (item.option.action as unknown as Record<string, unknown>)[key] !== undefined;
  const missing = (key: string) => !has(none, key) && items.some((item) => item !== none && has(item, key));
  // オーラパワー 等: 対象を先に決めずに使うと、効果の解決時にその時の場から選ぶ。
  if (missing("targetInstanceId")) return "対象を先に選ばずに使う（効果のときに選ぶ）";
  // 仮面ライダージョーカー 等: ロストドライバー（コマンド）を使わずに出す。
  if (missing("driverCommandInstanceId")) return "ドライバーを使わずに出す";
  if (missing("zordMaterialInstanceId") || missing("zordMaterialInstanceIds")) return "素材を使わずに出す";
  return "カードを選ばずに使う";
}

/**
 * A choose-any-number window (「好きな枚数選び」: RK-080 超変身 等) the human is checking cards in. The picks are tried on
 * a copy of the state; the session gets them only when a button is pressed.
 * `open`: the choice is still open after the picks (false: the last pick ended it, as a pick up to the limit does).
 */
/**
 * `numbered`: the picks as the window shows them. In an order window (orderedPicks) that takes every card it offers, the engine
 * places the last card by itself once one is left (SK-004【凄まじき戦士】, RK-087): that card gets the last number, as in the
 * deck-bottom order window, so the window reads 「この順で確定（4枚）」 and not 3 (2026-12-16 report).
 */
type CheckDraft = { version: number; picks: string[]; numbered: string[]; actions: GameAction[]; state: GameState; open: boolean };

/**
 * The same effect choice, still asking for cards out of the ones it offered (a pick that opens another question is not).
 * 選び終えるための疑似 ID（"xg6_done" など）は、1枚選んだあとに候補に加わってもよい（XG6-004 フルブラスト・アクション等）。「2体選び」を
 * 2つの選択で聞く効果の2体目（continuesPick。XG1-058 等）も、1体目の窓の続き（2026-12-24）。
 */
function sameChoice(after: GameState, base: NonNullable<GameState["pendingEffectChoice"]>): boolean {
  const next = after.pendingEffectChoice;
  return (
    !!next &&
    next.playerId === base.playerId &&
    (next.effectId === base.effectId || next.continuesPick === base.effectId) &&
    next.sourceCardId === base.sourceCardId &&
    next.sourceInstanceId === base.sourceInstanceId &&
    !next.deckOrderMeta &&
    next.validInstanceIds.every((id) => base.validInstanceIds.includes(id) || !locateInstance(after, id))
  );
}

/** Where every card is (zone, held / face-down, stacked cards), ignoring order (a deck shuffle). */
function zonesPrint(state: GameState): string {
  const card = (c: unknown): string => {
    if (!c || typeof c !== "object") return String(c);
    const x = c as { instanceId?: string; commandHeld?: boolean; faceDown?: boolean; stackedCards?: Array<{ instanceId: string }> };
    return `${x.instanceId}${x.commandHeld ? "H" : ""}${x.faceDown ? "F" : ""}[${(x.stackedCards ?? []).map((s) => s.instanceId).sort().join(",")}]`;
  };
  return Object.entries(state.players)
    .map(([pid, p]) =>
      Object.entries(p as unknown as Record<string, unknown>)
        .filter(([, v]) => Array.isArray(v))
        .map(([zone, v]) => `${pid}.${zone}:${(v as unknown[]).map(card).sort().join(",")}`)
        .join("|"),
    )
    .join("#");
}

const ALL_LIST_TITLE = "すべての操作（カードごと）";
const CHECK_RESET = "選び直す（チェックをすべて外す）";
/** `callPick`: the verb opens the selection window to pick the card a コール unit pays the rush of. */
type Verb = { label: string; items: MenuItem[]; callPick?: string };
type Target = { id: string; row: number; index: number; items: MenuItem[] };

type Mode =
  | { kind: "board" }
  | {
      kind: "popup";
      title: string;
      anchor: Rect;
      verbs: Verb[];
      cursor: ListCursor;
      /** The unit that just entered the battle area: its attack / strike / pass, asked once (entryPopup). */
      entry?: string;
      /** The start phase's steps, asked once when the phase begins and assist leaves a choice (askStartPhase). */
      start?: boolean;
      /** The one card the popup is about: its stats and first effect line show under the title. */
      cardId?: string;
    }
  | { kind: "target"; prompt: string; targets: Target[]; cursor: number }
  | { kind: "list"; title: string; items: MenuItem[]; labels: string[]; cursor: ListCursor; grouped?: boolean };

/** 送り先の前に素材を選ぶ窓（unitFirstPicks）: 素材のカードごとの「送り先 → 素材」の組と、その代わりに隠すエンジンの手。 */
type UnitFirstPicks = { byCard: Map<string, MenuItem[]>; handled: Set<number> };

/** `pile`: RS-580 の束（0 = 束1, 1 = 束2）を裏向き1枚で表すカード。選ぶと、その束の中身の一覧を開く・閉じる。 */
type DialogItem =
  | { kind: "card"; id: string; items: MenuItem[]; pile?: 0 | 1 }
  /** `text`: the button's own words when it stands for several moves (its items keep their full labels for the list). */
  | { kind: "button"; items: MenuItem[]; text?: string };
const buttonText = (item: DialogItem): string => (item.kind === "button" ? item.text : undefined) ?? item.items[0]!.option.label;

/** Which RS-580 split a choice is (the first card of each pile). */
function pileKey(piles: [string[], string[]]): string {
  return `${piles[0][0]}|${piles[1][0]}`;
}

/** 「束1（5枚）」: the pile's name as the buttons give it. */
function pileName(index: 0 | 1, piles: [string[], string[]]): string {
  return `束${index + 1}（${piles[index].length}枚）`;
}

/** RS-013 シーロンの光のラッシュするか決める窓（engine rules/shironLight.ts）なら、選ばれたカードの instanceId。 */
function shironRushStep(state: GameState): string | null {
  const choice = state.pendingEffectChoice;
  return choice?.kind === "shiron_light" && choice.playerId === HUMAN && choice.shironLightMeta?.step === "rush" ? (choice.shironLightMeta.pickedInstanceId ?? null) : null;
}

const BOARD_MOVES = new Set(["battle", "strike", "pass_battle_entry", "move_to_battle", "end_phase", "charge_power", "rush"]);
const PASS_LIKE = /^(pass_|skip_|cancel_|end_phase$)/;
/** Drag and drop: the moves a card dropped on a zone (not on a card) can mean. */
const DROP_ZONES: Record<string, (action: GameAction) => boolean> = {
  // ゾードラッシュ（追加条件で素材を選ぶ L ユニット等）と手札・コマンドなどから出る「self_rush_from_zone」も
  // ラッシュエリアへのドロップで始める（2026-11-29、ダイタンケンのドラッグが「そこへは動かせません」になった件）。
  [`${HUMAN}:rush`]: (a) =>
    a.type === "rush" ||
    a.type === "begin_zord_setup" ||
    a.type === "pick_fusion_materials" ||
    a.type === "self_rush_from_zone" ||
    (a.type === "initiate_command_payment" && a.kind === "category_use"),
  // ライド: ビークルのカードに落とすほか、バトルエリアの帯に落としても始める（ビークルが複数なら一覧から選ぶ）。
  [`${HUMAN}:battle`]: (a) => a.type === "move_to_battle" || a.type === "mount_ride" || (a.type === "initiate_command_payment" && a.kind === "battle_entry"),
  [`${HUMAN}:command`]: (a) => a.type === "charge_command",
  [`${HUMAN}:power`]: (a) => a.type === "charge_power",
  // ウイング: 相手に落とすと、まずホールドする（相手のカードに落としたときはそのままそのカードへアタックする）。
  [`${CPU}:rush`]: (a) => a.type === "battle" || a.type === "strike" || a.type === "hold_for_wing",
  [`${CPU}:battle`]: (a) => a.type === "battle" || a.type === "strike" || a.type === "hold_for_wing",
  [`${CPU}:command`]: (a) => a.type === "strike",
};

/**
 * Whether dropping `action`'s card on `to` makes that move: on a card the action names (attack target,
 * vehicle...), else on a zone whose moves include it. dropCard prefers the card matches when there are any.
 */
export function dropOnCard(action: GameAction, to: { instanceId?: string }, fromId: string): boolean {
  return !!to.instanceId && to.instanceId !== fromId && actionInstanceIds(action).includes(to.instanceId);
}
export function dropOnZone(action: GameAction, zone: string | undefined): boolean {
  return !!DROP_ZONES[zone ?? ""]?.(action);
}
export { TYPE_LABELS };
const TARGET_PROMPTS: Record<string, string> = {
  battle: "アタックする相手を選ぶ",
  play_operation: "オペレーションの対象を選ぶ",
  mount_ride: "ライドするビークルを選ぶ",
  // 置き換えの常駐（RK-022 ライダーパス・RK-080 超変身・RK-082）: 置き換える場のユニットを先に選ぶ。
  activate_resident_operation: "置き換える場のユニットを選ぶ",
};
const CALL_VERB = "コール（ホールドしてラッシュするカードを選ぶ）";
const POPUP_ROWS = 6;
const LIST_ROWS = 12;
const DIALOG_BUTTONS = 5;
const TOAST_FRAMES = 150;

export class GuiMatch {
  geometry: GuiGeometry;
  private rows: GuiRow[] = [];
  private focusRow = 5;
  private focusIndex = 0;
  private readonly offsets = new Map<string, number>();
  private focusedId: string | null = null;
  private mode: Mode = { kind: "board" };
  private dialogCursor = 0;
  private dialogOffset = 0;
  private dialogHidden = false;
  private dialogVersion = -1;
  /** Buttons the selection window showed at once (a page for scrolling them). */
  private dialogButtonRows = DIALOG_BUTTONS;
  /** Seq of the last reveal notice (GameState.lastReveal) shown; a newer one opens the reveal window. */
  private revealSeen: number;
  /**
   * Reveal notices still to show, oldest first: the window shows the first. One move can turn up cards more than once
   * (both decks, or one effect after another; engine lastReveal.earlier), so each gets its own window in turn.
   */
  private revealQueue: Array<NonNullable<GameState["lastReveal"]>> = [];
  private get revealOpen(): NonNullable<GameState["lastReveal"]> | null {
    return this.revealQueue[0] ?? null;
  }
  /** A card the shell points at outside the board rows (a discard or power zone card): shown in the detail panel. */
  inspectCardId: string | null = null;
  private showLog = false;
  /** How many log lines the log view is scrolled back from the newest (0 = follows the newest). */
  private logBack = 0;
  /** The last drawn log: its wrapped line count and how many lines fit (for scrollLog's limits). */
  private logShape = { total: 0, fit: 0 };
  /** Wrapped log lines, kept while the log and the wrap width stay the same. */
  private logWrapCache: { width: string; first: number; wrapped: string[][]; lines: string[] } | null = null;
  private syncedVersion = -1;
  private toastText = "";
  private toastFrames = 0;
  /** Moves the GUI makes for the human on its own (assist.ts). */
  assist: AssistSettings = { ...DEFAULT_ASSIST };
  /** Turn number the "end turn" button was pressed on, while it is still ending phases. */
  private endTurnOn: number | null = null;
  /** Session version the battle-entry popup was opened on (it opens once per entry; closed, the board plays as before). */
  private entryAsked = -1;
  /**
   * The wing unit the human just held (hold_for_wing): its attack opens as a popup like a battle entry's, on the next sync
   * (2026-12-11「アタックと同じ挙動やUIにしたい」: before, nothing opened and the unit had to be tapped again).
   */
  private wingAsk: string | null = null;
  /** Session version the start-phase popup was opened on (it opens again after each step). */
  private startAsked = -1;

  constructor(
    private readonly engine: EngineApi,
    private readonly session: GameSession,
    viewport: Viewport,
    /** The shell can draw card images: the detail panel leaves room for one. */
    private readonly cardArt = false,
    /** Screen geometry for a viewport (the Vita layout unless a shell supplies its own). */
    private readonly layout: (viewport: Viewport) => GuiGeometry = computeGuiGeometry,
  ) {
    this.geometry = layout(viewport);
    this.revealSeen = session.state.lastReveal?.seq ?? 0;
  }

  /** A reveal window is open: the controller holds CPU and assist moves until it is closed. */
  get revealShown(): boolean {
    this.sync();
    return this.revealOpen !== null;
  }

  setViewport(viewport: Viewport): void {
    this.geometry = this.layout(viewport);
    this.syncedVersion = -1;
  }

  /** Shows a short notice (CPU moves, results) in the top bar. */
  set message(text: string) {
    this.toastText = text;
    this.toastFrames = text ? TOAST_FRAMES : 0;
  }

  get message(): string {
    return this.toastText;
  }

  /** Call once per frame (toast timer). Returns true when the view changed. */
  frame(): boolean {
    if (this.toastFrames <= 0) return false;
    this.toastFrames--;
    return this.toastFrames === 0;
  }

  // ------------------------------------------------------------ state sync

  private state(): GameState {
    return this.session.state;
  }

  private humanActive(): boolean {
    return this.session.turnOwner() === "human";
  }

  private options(): ActionOption[] {
    return this.humanActive() ? this.session.humanOptions() : [];
  }

  private allItems(): MenuItem[] {
    return this.options().map((option, index) => ({ option, index }));
  }

  private callRushCache: Map<string, MenuItem[]> | null = null;
  private checkCache: { version: number; on: boolean } | null = null;
  private draft: CheckDraft | null = null;
  /** The コール unit whose selection window (the cards it can pay the rush of) is open. */
  private callPick: string | null = null;
  /**
   * RS-580【全てを飲み込む飢餓】の窓で中身を開いている束（2026-12-17「裏向きのカードを2枚並べて、タップで山札一覧を
   * パワーゾーン等のように表示」）。`key` はその選択の束（違う選択になったら閉じている扱い）。
   */
  private pileOpen: { key: string; index: 0 | 1 } | null = null;
  /** カード名を宣言する窓（XG2-011・XG4-031）で見ている画面（app/namePick.ts）。`key` はその選択（違う選択になったら最初の画面）。 */
  private namePick: { key: string; stage: NamePickStage; selected: string | null } | null = null;
  private variantPick: VariantPick | null = null;
  private variantChecked: string[] = [];
  private autoVariantCache: { version: number; pick: VariantPick | null } | null = null;

  /**
   * コール（※コールMA 等）: units on the human's field that can be held to pay a rush, with the rushes they pay.
   * The rush itself is a move of the hand card, so a tap on the unit used to offer nothing, and the player could
   * not start from the unit to keep the command released (2026-10-31 report, データス / マジレッド).
   * Each rush is tried on a copy of the state: the units its payment window would list are the ones that pay it.
   */
  private callRushItems(): Map<string, MenuItem[]> {
    if (this.callRushCache) return this.callRushCache;
    const found = new Map<string, MenuItem[]>();
    this.callRushCache = found;
    const state = this.state();
    if (!this.humanActive() || state.phase !== "rush" || state.activePlayer !== HUMAN || state.pendingCommandPayment) return found;
    const field = new Set([...state.players[HUMAN].rush, ...state.players[HUMAN].battle].map((c) => c.instanceId));
    if (field.size === 0) return found;
    for (const item of this.allItems()) {
      const action = item.option.action;
      if (action.type !== "initiate_command_payment" || action.kind !== "category_use") continue;
      const subject = actionSubjectId(action);
      if (!subject || field.has(subject)) continue;
      const tried = this.engine.applyAction(state, action);
      const pending = tried.ok ? tried.state?.pendingCommandPayment : undefined;
      if (!pending || pending.totalNeeded !== 1) continue;
      for (const id of pending.validInstanceIds) {
        if (!field.has(id)) continue;
        found.set(id, [...(found.get(id) ?? []), { ...item, payWith: id }]);
      }
    }
    return found;
  }

  private sync(): void {
    if (this.syncedVersion === this.session.version) return;
    this.syncedVersion = this.session.version;
    this.callRushCache = null;
    this.callPick = null;
    this.variantPick = null;
    this.variantChecked = [];
    this.draft = null;
    this.rows = buildGuiRows(this.engine, this.state(), this.geometry, this.options().map((o) => o.action), this.callRushItems().keys());
    this.mode = { kind: "board" };
    const reveal = this.state().lastReveal;
    if (reveal && reveal.seq > this.revealSeen) {
      // 自分が選んでいる窓にもう出ているカードだけの公開（山札の上をオモテにしてから選ぶ窓。engine rules/deckSearchReveal.ts
      // の revealOpenedDeckCards）は、窓で見えているので重ねて出さない。相手の画面には公開の窓として出る。
      const pending = this.state().pendingEffectChoice;
      const inMyWindow = new Set(pending && pending.playerId === HUMAN ? [...pending.validInstanceIds, ...(pending.viewedInstanceIds ?? [])] : []);
      // RS-013 シーロンの光で相手が選んだカード: 次にラッシュするか決める窓が開くなら、通知はその窓にまとめる（2026-12-24）。
      const next = pending?.kind === "shiron_light" ? pending.shironLightMeta : undefined;
      if (next?.rushNext && next.ownerId === HUMAN && next.pickedInstanceId) inMyWindow.add(next.pickedInstanceId);
      const notices = [...(reveal.earlier ?? []), reveal].filter(
        // もう1人だけに見せる記録（RS-183 で CPU の手札から選ばれたカード。engine RevealNotice.onlyFor）は出さない。
        (n) => n.seq > this.revealSeen && (n.onlyFor === undefined || n.onlyFor === HUMAN) && !(n.cards.length > 0 && n.cards.every((c) => c.destination === "stay" && inMyWindow.has(c.instanceId))),
      );
      this.revealSeen = reveal.seq;
      this.revealQueue.push(...notices);
    }
    if (this.dialogVersion !== this.session.version) {
      this.dialogVersion = this.session.version;
      this.dialogCursor = 0;
      this.dialogOffset = 0;
      this.dialogHidden = false;
    }
    const kept = this.focusedId ? this.findTile(this.focusedId) : null;
    const firstActionable = this.firstActionable();
    if (kept && (kept.tile.actionable || !firstActionable)) this.setFocus(kept.row, kept.index);
    else if (firstActionable) this.setFocus(firstActionable.row, firstActionable.index);
    else if (!kept) {
      const fallback = this.nearestNonEmptyRow(this.focusRow);
      if (fallback >= 0) this.setFocus(fallback, Math.min(this.focusIndex, this.rows[fallback]!.tiles.length - 1));
      else this.focusedId = null;
    }
    // The end-turn button works for the turn it was pressed on only. Left over (the turn ended
    // while it ran), it kept the next turn's start-phase popup and battle-entry popups shut.
    if (this.endTurnOn !== null && this.state().turn !== this.endTurnOn) this.endTurnOn = null;
    this.askBattleEntry();
    this.askStartPhase();
  }

  /**
   * The human's start phase leaves a choice (start-phase abilities, the order battle units
   * return in, or every step with 自動進行 for the start phase off): its steps open as a popup
   * by the end button, without a tap on the button first, and again after each step; closed, the
   * board plays as before until the next step. Not while the end-turn button, a reveal or a selection window runs.
   */
  private askStartPhase(): void {
    const state = this.state();
    if (state.phase !== "start" || state.activePlayer !== HUMAN || this.startAsked === this.session.version) return;
    if (this.mode.kind !== "board" || this.endTurnOn !== null || this.revealOpen || !this.humanActive() || this.dialogActive()) return;
    const options = this.options();
    if (!options.some((o) => o.action.type !== "end_phase")) return;
    // The move assist makes on its own comes first; the popup waits for a real choice.
    if (assistMove(state, options, this.assist) !== null) return;
    this.startAsked = this.session.version;
    this.openStartPopup();
  }

  private openStartPopup(): void {
    const rank = (item: MenuItem) => (item.option.action.type === "end_phase" ? 1 : 0);
    const verbs = [...this.allItems()].sort((a, b) => rank(a) - rank(b)).map((item) => ({ label: item.option.label, items: [item] }));
    this.openPopup("スタートフェイズ", this.geometry.endButton, verbs);
    if (this.mode.kind === "popup") this.mode.start = true;
  }

  /**
   * A unit of the human's just entered the battle area: its one decision (attack, strike or
   * nothing) opens as a popup by the unit, without a tap on it first. Not while the end-turn
   * button or a reveal window runs, and not when passing is all there is (assist plays that).
   */
  private askBattleEntry(): void {
    const pending = this.state().pendingBattleEntry;
    if (!pending) {
      this.askWingAttack();
      return;
    }
    if (pending.playerId !== HUMAN || this.entryAsked === this.session.version) return;
    if (this.mode.kind !== "board" || this.endTurnOn !== null || this.revealOpen || !this.humanActive()) return;
    if (!this.options().some((o) => o.action.type !== "pass_battle_entry")) return;
    const at = this.findTile(pending.instanceId);
    if (!at) return;
    this.entryAsked = this.session.version;
    this.setFocus(at.row, at.index);
    this.openEntryPopup(pending.instanceId);
  }

  /**
   * Right after the human holds a unit for ウイング: its attack opens as a popup by the unit, as a battle entry's does
   * (「アタック（相手を選ぶ）」 first, a tap on a lit enemy attacks it at once). The hold can't be cancelled (R-KW-WING-04).
   * Once per hold; closed, the board plays as before (tapping the unit opens its moves).
   */
  private askWingAttack(): void {
    const id = this.wingAsk;
    if (id === null) return;
    if (this.mode.kind !== "board" || this.endTurnOn !== null || this.revealOpen || !this.humanActive() || this.dialogShown()) return;
    this.wingAsk = null;
    if (!this.allItems().some((item) => item.option.action.type === "battle" && item.option.action.attackerInstanceId === id)) return;
    const at = this.findTile(id);
    if (!at) return;
    this.entryAsked = this.session.version;
    this.setFocus(at.row, at.index);
    this.openEntryPopup(id, true);
  }

  private openEntryPopup(instanceId: string, wing = false): void {
    const name = this.instanceName(instanceId);
    const verbs = this.cardVerbs(instanceId).map((verb) => {
      const type = verb.items[0]!.option.action.type;
      if (type === "battle" && verb.items.length > 1) return { ...verb, label: "アタック（相手を選ぶ）" };
      return { ...verb, label: dropCardName(verb.label, name) };
    });
    const rank = (verb: Verb) => ["battle", "strike"].indexOf(verb.items[0]!.option.action.type) >>> 0;
    verbs.sort((a, b) => rank(a) - rank(b));
    const pass = this.allItems().find((item) => item.option.action.type === "pass_battle_entry");
    if (pass) verbs.push({ label: "何もしない", items: [pass] });
    this.openPopup(wing ? `${name}がウイングでアタック` : `${name}がバトルエリアへ`, this.focusedRect(), verbs);
    if (this.mode.kind === "popup") this.mode.entry = instanceId;
  }

  private findTile(instanceId: string): { row: number; index: number; tile: GuiTile } | null {
    for (let row = 0; row < this.rows.length; row++) {
      const index = this.rows[row]!.tiles.findIndex((t) => t.instanceId === instanceId);
      if (index >= 0) return { row, index, tile: this.rows[row]!.tiles[index]! };
    }
    return null;
  }

  private firstActionable(): { row: number; index: number } | null {
    for (let row = 0; row < this.rows.length; row++) {
      const index = this.rows[row]!.tiles.findIndex((t) => t.actionable);
      if (index >= 0) return { row, index };
    }
    return null;
  }

  private nearestNonEmptyRow(from: number): number {
    for (let d = 0; d < this.rows.length; d++) {
      for (const row of [from + d, from - d]) {
        if (row >= 0 && row < this.rows.length && this.rows[row]!.tiles.length > 0) return row;
      }
    }
    return -1;
  }

  private setFocus(row: number, index: number): void {
    const tiles = this.rows[row]?.tiles ?? [];
    if (tiles.length === 0) return;
    this.focusRow = row;
    this.focusIndex = Math.max(0, Math.min(index, tiles.length - 1));
    this.focusedId = tiles[this.focusIndex]!.instanceId;
    const key = this.rows[row]!.key;
    let offset = this.offsets.get(key) ?? 0;
    if (this.focusIndex < offset) offset = this.focusIndex;
    while (this.focusIndex >= offset + rowFit(this.geometry, row, tiles, offset)) offset++;
    offset = Math.max(0, Math.min(offset, rowMaxOffset(this.geometry, row, tiles)));
    this.offsets.set(key, offset);
  }

  /**
   * Shows the cards of board row `row` that are `delta` cards further right (left when negative):
   * a swipe over the row, or a tap on its ‹n / n› mark. A focus in the row stays on a shown card.
   */
  /** Scrolls the open log: positive goes back to older lines, negative toward the newest. False when it did not move. */
  scrollLog(delta: number): boolean {
    if (!this.showLog) return false;
    const max = Math.max(0, this.logShape.total - this.logShape.fit);
    const next = Math.max(0, Math.min(max, this.logBack + delta));
    if (next === this.logBack) return false;
    this.logBack = next;
    return true;
  }

  /** The whole log wrapped to the detail panel's width (cached per line: the log only grows at the end and drops from the front). */
  private wrappedLog(wrap: WrapOptions): string[] {
    const log = this.session.log;
    const width = `${wrap.fontPx}/${wrap.maxWidthPx}`;
    const first = this.session.logDropped;
    let cache = this.logWrapCache;
    if (!cache || cache.width !== width || first < cache.first || first > cache.first + cache.wrapped.length) {
      cache = { width, first, wrapped: [], lines: [] };
    }
    const drop = first - cache.first;
    const kept = cache.wrapped.slice(drop);
    if (drop === 0 && kept.length === log.length) return cache.lines;
    const wrapped = [...kept, ...log.slice(kept.length).map((l) => wrapText(l, wrap))];
    this.logWrapCache = { width, first, wrapped, lines: wrapped.flat() };
    return this.logWrapCache.lines;
  }

  scrollRow(row: number, delta: number): boolean {
    this.sync();
    const target = this.rows[row];
    if (!target) return false;
    const before = this.offsets.get(target.key) ?? 0;
    const offset = Math.max(0, Math.min(before + delta, rowMaxOffset(this.geometry, row, target.tiles)));
    if (offset === before) return false;
    this.offsets.set(target.key, offset);
    if (this.focusRow === row && target.tiles.length > 0) {
      this.focusIndex = Math.max(offset, Math.min(this.focusIndex, offset + rowFit(this.geometry, row, target.tiles, offset) - 1));
      this.focusedId = target.tiles[this.focusIndex]!.instanceId;
    }
    return true;
  }

  private focusedTile(): GuiTile | null {
    return this.rows[this.focusRow]?.tiles[this.focusIndex] ?? null;
  }

  private visibleIds(): Set<string> {
    return new Set(this.rows.flatMap((r) => r.tiles.map((t) => t.instanceId)));
  }

  // ------------------------------------------------------------ selection window

  /** The engine waits on a decision (effect choice, payment, reaction) the human must answer. */
  private dialogActive(): boolean {
    if (!this.humanActive()) return false;
    if (this.callPick || this.variantPick) return true;
    const options = this.options();
    // RS-013 シーロンの光: rushing the picked unit or not is asked in the window, though its answers are rush moves.
    if (shironRushStep(this.state())) return options.length > 0;
    // The human's own battle entry is played on the board (attack targeting, strike, pass).
    if (options.some((o) => BOARD_MOVES.has(o.action.type))) return false;
    return this.pendingView() !== null && options.length > 0;
  }

  /**
   * What the selection window asks. Besides the engine's pending decisions, the
   * start-phase bonus draw is asked here: on the board it was only a menu behind
   * the end button and easy to miss (more so once the draw before it is automatic).
   */
  private pendingView(): { title: string; source?: string; detail?: string } | null {
    const variant = this.activeVariant();
    if (variant && (this.variantPick || variant.items.length > 0)) {
      const model = this.variantModel(variant.items);
      const most = model ? Math.max(...model.diff.map((d) => d.length)) : 0;
      // 選べる枚数: 決まっているなら「3枚」、少なくてもよいなら「2枚まで」（RS-021 サイバースライダー）。
      const count = model?.multi ? (model.diff.some((d) => d.length > 0 && d.length < most) ? `${most}枚まで` : `${most}枚`) : "";
      const noCards = !!model && model.diff.every((d) => d.length === 0);
      const sends = noCards && variant.items.some((item) => {
        const action = item.option.action as { zordMaterialDestination?: string; zordMaterialDestinations?: string[] };
        return action.zordMaterialDestination !== undefined || action.zordMaterialDestinations !== undefined;
      });
      const hint = model?.multi ? `カードを${count}選んで確定（${this.variantChecked.length}枚選択中）` : sends ? "素材の送り先を選ぶ" : noCards ? "どれにするか選ぶ" : "カードを選ぶ";
      if (this.variantPick) return variantQuestion(this.state(), variant.items.map((item) => item.option.action), variant.title, hint);
      const base = buildPendingView(this.engine, this.state());
      if (base) return { ...base, title: `${base.title}（${hint}）` };
    }
    if (this.callPick) {
      const unit = locateInstance(this.state(), this.callPick)?.card;
      const name = unit ? this.cardName(unit.cardId) : "";
      return { title: `コール: ${name}をホールドしてラッシュするカードを選ぶ`, source: name };
    }
    const state = this.state();
    const choice = state.pendingEffectChoice;
    // A check window counts the checked cards (the session has none picked yet).
    // A choice whose checks can already be confirmed (合体の素材: the set is complete) says so in its title.
    const draftChoice = choice && this.checkMode() ? this.checkDraft().state.pendingEffectChoice : undefined;
    const shown =
      choice && this.checkMode()
        ? {
            ...state,
            pendingEffectChoice: {
              ...choice,
              selectedInstanceIds: this.checkDraft().numbered,
              ...(draftChoice?.mayConfirm && sameChoice(this.checkDraft().state, choice) ? { mayConfirm: true } : {}),
            },
          }
        : state;
    const pending = buildPendingView(this.engine, shown);
    if (pending) return pending;
    if (this.options().some((o) => o.action.type === "bonus_draw")) {
      const p = this.state().players[HUMAN];
      return { title: `追加ドロー: 手札（${p.hand.length}枚）がダメージ（${p.damage}）より少ないので、もう1枚引けます` };
    }
    return null;
  }

  private dialogShown(): boolean {
    return this.dialogActive() && !this.dialogHidden && this.mode.kind === "board";
  }

  // ------------------------------------------------------------ check windows (choose any number of cards)

  /**
   * A choice the human answers by picking any number of the cards it offers, then 確定: each pick keeps the same choice open
   * (RK-080 超変身「好きな枚数選び」, 「N枚まで選び」…). Its window checks cards in place, like the deck-bottom order window,
   * instead of taking each pick away from the window at once (2026-11-05 request). Found by trying the first pick on a copy.
   */
  private checkMode(): boolean {
    const version = this.session.version;
    if (this.checkCache?.version !== version) this.checkCache = { version, on: this.detectCheck() };
    return this.checkCache.on;
  }

  private detectCheck(): boolean {
    if (!this.humanActive() || this.callPick || this.variantPick) return false;
    const state = this.state();
    const pending = state.pendingEffectChoice;
    if (!pending || pending.playerId !== HUMAN || pending.deckOrderMeta || (pending.kind === "confirm" && pending.mayConfirm) || pending.revealGate) return false;
    // RS-013 シーロンの光は1枚だけ選ぶ。選んだ後の「公開を確認」も同じ効果の窓なので、続けて選べる選択と取り違えない（2026-12-24）。
    if (pending.kind === "shiron_light") return false;
    if (pending.selectCount !== undefined && pending.selectCount < 2 && !pending.multiPick) return false;
    const picks = this.cardPicks(state);
    if (picks.length < 2) return false;
    // 順番を選ぶ窓（orderedPicks）は、1枚選ぶと残りの1枚で決まる2枚の窓でも番号を付ける（最後の1枚は自動で最後の番号。2026-12-16）。
    if (pending.orderedPicks) return true;
    // 最初の候補だけでは決まらない選択もある（RS-439 バトルシャーク: Lユニットを選ぶと1枚で終わり、L・Rナンバーなら2枚まで）。
    return picks.slice(0, 4).some((pick) => {
      const tried = this.engine.applyAction(state, pick);
      return tried.ok && !!tried.state && sameChoice(tried.state, pending);
    });
  }

  /** The card picks the human can make in a state (the window's cards). */
  private cardPicks(state: GameState): Extract<GameAction, { type: "resolve_effect_choice" }>[] {
    return this.engine
      .getLegalActions(state)
      .filter((a): a is Extract<GameAction, { type: "resolve_effect_choice" }> => a.type === "resolve_effect_choice" && a.playerId === HUMAN)
      .filter((a) => !!locateInstance(state, a.instanceId));
  }

  /** The checked cards, tried in order on a copy of the state (a pick that is no longer possible is dropped). */
  private checkDraft(): CheckDraft {
    if (this.draft?.version !== this.session.version) this.draft = this.buildDraft([]);
    return this.draft;
  }

  private buildDraft(picks: string[]): CheckDraft {
    const base = this.state().pendingEffectChoice!;
    let state = this.state();
    let open = true;
    const kept: string[] = [];
    const actions: GameAction[] = [];
    for (const id of picks) {
      if (!open) break;
      const action = this.cardPicks(state).find((a) => a.instanceId === id);
      const tried = action ? this.engine.applyAction(state, action) : null;
      if (!tried?.ok || !tried.state) continue;
      kept.push(id);
      actions.push(action!);
      state = tried.state;
      open = sameChoice(state, base);
    }
    // The last card of an order window gets its number by itself (as in the deck-bottom order window): the engine either places it
    // once one is left (SK-004【凄まじき戦士】, RK-087, RS-397, RS-284), or offers it as the only move (XG5-061): then it is tried here.
    let auto: string | undefined;
    if (base.orderedPicks && kept.length > 0) {
      const offered = [...new Set(this.cardPicks(this.state()).map((a) => a.instanceId))];
      const left = offered.filter((id) => !kept.includes(id));
      const takesAll = (base.multiPick?.limit ?? base.selectCount ?? offered.length) >= offered.length;
      if (!open && takesAll && left.length === 1) auto = left[0];
      if (open && left.length === 1) {
        const legal = this.engine.getLegalActions(state).filter((a) => (a as { playerId?: string }).playerId === HUMAN);
        const only = legal.length === 1 && legal[0]!.type === "resolve_effect_choice" ? legal[0] : undefined;
        const tried = only && (only as { instanceId: string }).instanceId === left[0] ? this.engine.applyAction(state, only) : null;
        if (tried?.ok && tried.state) {
          auto = left[0];
          actions.push(only!);
          state = tried.state;
          open = sameChoice(state, base);
        }
      }
    }
    return { version: this.session.version, picks: kept, numbered: auto ? [...kept, auto] : kept, actions, state, open };
  }

  private toggleCheck(id: string): void {
    const draft = this.checkDraft();
    // The card numbered by itself: taking its number back takes back the pick before it, so the last two are open again.
    if (!draft.picks.includes(id) && draft.numbered.includes(id)) {
      this.draft = this.buildDraft(draft.picks.slice(0, -1));
      return;
    }
    this.draft = this.buildDraft(draft.picks.includes(id) ? draft.picks.filter((p) => p !== id) : [...draft.picks, id]);
  }

  private checkItemsCache: { draft: CheckDraft; items: DialogItem[] } | null = null;

  /** The check window's cards and buttons (worked out once per set of checks: every frame draws them). */
  private checkItems(): DialogItem[] {
    const draft = this.checkDraft();
    if (this.checkItemsCache?.draft !== draft) this.checkItemsCache = { draft, items: this.buildCheckItems(draft) };
    return this.checkItemsCache.items;
  }

  private buildCheckItems(draft: CheckDraft): DialogItem[] {
    const state = this.state();
    const pickable = new Set(draft.open ? this.cardPicks(draft.state).map((a) => a.instanceId) : []);
    const toggle = (id: string, checked: boolean): MenuItem => ({
      option: { label: `${checked ? "チェックを外す" : "チェックする"}: ${this.instanceName(id)}`, action: { type: "check_toggle" } as unknown as GameAction },
      index: -1,
      checkToggle: id,
    });
    const ids = this.cardPicks(state).map((a) => a.instanceId);
    const cards: DialogItem[] = [...new Set(ids)].map((id) => {
      const checked = draft.numbered.includes(id);
      return { kind: "card", id, items: checked || pickable.has(id) ? [toggle(id, checked)] : [] };
    });
    const viewed = viewedCardIds(state)
      .filter((id) => !ids.includes(id))
      .map((id) => ({ kind: "card" as const, id, items: [] as MenuItem[] }));
    const picks = draft.actions;
    const buttons: DialogItem[] = [];
    const pass: DialogItem[] = [];
    const reset: MenuItem = { option: { label: CHECK_RESET, action: { type: "check_reset" } as unknown as GameAction }, index: -1, checkToggle: "" };
    if (!draft.open) {
      // The last pick ended the choice (the most cards it takes): 確定 sends the picks.
      const label = this.checkConfirmLabel(draft.numbered.length);
      buttons.push({ kind: "button", items: [{ option: { label, action: { type: "confirm_effect_choice" } as unknown as GameAction }, index: -1, commit: picks }] });
    } else {
      // The moves the choice offers after the picks (確定, 選ばない…), each sent after the picks.
      const index = indexInstances(draft.state);
      const legal = this.engine.getLegalActions(draft.state).filter((a) => (a as { playerId?: string }).playerId === HUMAN);
      const hasConfirm = legal.some((a) => a.type === "confirm_effect_choice");
      for (const action of legal) {
        if (action.type === "resolve_effect_choice" && locateInstance(draft.state, action.instanceId)) continue;
        // 選び終える疑似 ID（RS-612・SR-007・XG3-027 など）は「選択を確定」か「選ばない」と同じ結果。同じ結果のボタンは1つだけ（2026-12-24）。
        if (action.type === "resolve_effect_choice" && this.sameAsFinish(draft.state, action, legal)) continue;
        let label = describeAction(draft.state, action, index);
        if (action.type === "confirm_effect_choice" && draft.picks.length > 0) label = this.checkConfirmLabel(draft.picks.length);
        let pressLike = PASS_LIKE.test(action.type);
        // 「N枚まで」の選択の多くは、確定のかわりに「選ばない」で選び終える（RK-022 ライダーパス・XG2-070・XG3-027…）。チェックした
        // カードが残るなら、それは「選択を確定」（確定があればそちらだけ）。残らない選択（RS-042 ジャスティスフラッシャーなど
        // ちょうどN枚）の「選ばない」はそのまま（2026-11-21）。
        if (action.type === "skip_effect_choice" && draft.picks.length > 0 && this.skipKeepsPicks(draft, action)) {
          if (hasConfirm) continue;
          label = this.checkConfirmLabel(draft.picks.length);
          pressLike = false;
        }
        const item: DialogItem = { kind: "button", items: [{ option: { label, action }, index: -1, commit: [...picks, action] }] };
        (pressLike ? pass : buttons).push(item);
      }
    }
    if (draft.picks.length > 0) buttons.push({ kind: "button", items: [reset] });
    return [...cards, ...viewed, ...buttons, ...pass];
  }

  /** 「選択を確定（N枚）」, or 「この順で確定（N枚）」 when the order of the picks matters (orderedPicks). */
  private checkConfirmLabel(count: number): string {
    return `${this.state().pendingEffectChoice?.orderedPicks ? "この順で確定" : ACTION_LABELS.confirm_effect_choice}（${count}枚）`;
  }

  /** Whether a move that is not a card pick ends the choice just as 確定 or 「選ばない」 does (the same board after it). */
  private sameAsFinish(state: GameState, action: GameAction, legal: readonly GameAction[]): boolean {
    const board = (a: GameAction): string | null => {
      const r = this.engine.applyAction(state, a);
      return r.ok && r.state ? JSON.stringify({ ...r.state, log: undefined, definitions: undefined }) : null;
    };
    const finish = legal.find((a) => a.type === "confirm_effect_choice") ?? legal.find((a) => a.type === "skip_effect_choice");
    if (!finish) return false;
    const mine = board(action);
    return mine !== null && mine === board(finish);
  }

  /** Whether 「選ばない」 after the checked picks keeps them (the board differs from 「選ばない」 with nothing checked). */
  private skipKeepsPicks(draft: CheckDraft, skip: GameAction): boolean {
    const after = this.engine.applyAction(draft.state, skip);
    const none = this.engine.applyAction(this.state(), skip);
    if (!after.ok || !after.state) return false;
    if (!none.ok || !none.state) return true;
    return zonesPrint(after.state) !== zonesPrint(none.state);
  }

  /** Sends the checked picks and the pressed button's move to the session, one by one. */
  private commitChecks(steps: GameAction[]): StepResult | null {
    this.mode = { kind: "board" };
    const last = this.session.chooseHumanActions(steps);
    if (last) this.message = last.ok ? `あなた: ${steps.length > 1 ? `${steps.length - 1}枚を選んで確定` : last.label}` : `エラー: ${last.error}`;
    return last;
  }

  private unitFirstCache: { version: number; picks: UnitFirstPicks | null } | null = null;

  /**
   * 素材の送り先を選ぶ手順（ゾードラッシュの追加条件「コマンドゾーンに送るか捨札にする」「自軍ゾーンに送る」、XG1-013 の
   * ホールド、ライダーパス等の置き換えの素材）: エンジンは「送り先 → 素材」の順に聞くが、窓では素材のカードを先に選び、
   * そのあと送り先を選ぶ（2026-12-09 利用者「ユニットを選んでからゾーンを選ぶ順序にしたい」）。送り先と素材の組を
   * 状態の写しで試し、通る組だけを素材のカードの手にする。選ぶと両方の手を順にセッションに渡す。
   */
  private unitFirstPicks(): UnitFirstPicks | null {
    const version = this.session.version;
    if (this.unitFirstCache?.version === version) return this.unitFirstCache.picks;
    const picks = this.buildUnitFirstPicks();
    this.unitFirstCache = { version, picks };
    return picks;
  }

  private buildUnitFirstPicks(): UnitFirstPicks | null {
    const state = this.state();
    const setup = state.pendingZordSetup;
    const choice = state.pendingEffectChoice;
    const zordDest = setup?.playerId === HUMAN && setup.step === "destination";
    const riderDest = choice?.playerId === HUMAN && choice.effectId === "rider_pass_destination";
    // 効果ラッシュ（RS-605 異次元からの翼 等）の追加条件の送り先（engine rules/effectRush.ts）。母艦で払うボタンは残す。
    const effectDest = choice?.playerId === HUMAN && choice.effectId === "effect_rush_destination";
    if (!zordDest && !riderDest && !effectDest) return null;
    const isDest = (a: GameAction) =>
      zordDest
        ? a.type === "resolve_zord_setup" && a.destination !== undefined
        : a.type === "resolve_effect_choice" && (!effectDest || a.instanceId === "command" || a.instanceId === "discard");
    const isMaterial = (a: GameAction) =>
      zordDest ? a.type === "resolve_zord_setup" && a.materialInstanceId !== undefined && a.destination === undefined : false;
    const byCard = new Map<string, MenuItem[]>();
    const handled = new Set<number>();
    for (const item of this.allItems()) {
      const dest = item.option.action;
      if (isMaterial(dest)) handled.add(item.index);
      if (!isDest(dest)) continue;
      handled.add(item.index);
      const tried = this.engine.applyAction(state, dest);
      if (!tried.ok || !tried.state) continue;
      const after = tried.state as GameState;
      const materials = this.engine
        .getLegalActions(after)
        .filter((a) =>
          zordDest
            ? a.type === "resolve_zord_setup" && a.materialInstanceId !== undefined && after.pendingZordSetup?.step === "material"
            : a.type === "resolve_effect_choice" &&
              after.pendingEffectChoice?.effectId === (effectDest ? "effect_rush_material" : "rider_pass_material"),
        );
      for (const material of materials) {
        const id = material.type === "resolve_zord_setup" ? material.materialInstanceId! : (material as { instanceId: string }).instanceId;
        if (!locateInstance(state, id)) continue;
        const label = describeAction(state, dest);
        byCard.set(id, [...(byCard.get(id) ?? []), { option: { label, action: material }, index: -1, commit: [dest, material] }]);
      }
    }
    if (byCard.size === 0) return null;
    return { byCard, handled };
  }

  /** The RS-580 pile whose cards are shown (the choice it was opened in is still the open one). */
  private openPile(): 0 | 1 | null {
    const piles = this.state().pendingEffectChoice?.deckPiles;
    return piles && this.pileOpen && this.pileOpen.key === pileKey(piles) ? this.pileOpen.index : null;
  }

  private dialogItems(): DialogItem[] {
    if (this.callPick) return this.callPickItems();
    const namePick = this.namePickPlan();
    if (namePick) return namePick.items;
    const variant = this.activeVariant();
    if (variant) return this.variantItems(variant);
    if (this.checkMode()) return this.checkItems();
    const shiron = shironRushStep(this.state());
    if (shiron) {
      const all = this.allItems();
      return [
        { kind: "card", id: shiron, items: [] },
        { kind: "button", items: all.filter((i) => i.option.action.type !== "skip_effect_choice"), text: "ラッシュする" },
        { kind: "button", items: all.filter((i) => i.option.action.type === "skip_effect_choice"), text: "ラッシュしない" },
      ];
    }
    const cards = new Map<string, MenuItem[]>();
    const buttons: DialogItem[] = [];
    const pass: DialogItem[] = [];
    const unitFirst = this.unitFirstPicks();
    if (unitFirst) for (const [id, items] of unitFirst.byCard) cards.set(id, [...items]);
    for (const item of this.allItems()) {
      if (unitFirst?.handled.has(item.index)) continue;
      // 対象も決める手札のカウンター（PR-012 隠流忍術・RK-008 メカニック忍者）は、対象でなくカウンターのカードで並べる（2027-01-01）。
      // 対象のユニットが並ぶと、何を使うのかが窓から分からなかった。対象はそのあとの窓で選ぶ（runItems）。
      const id = (counterSubstitute(item.option.action) ? undefined : actionTargetId(item.option.action)) ?? actionSubjectId(item.option.action) ?? actionInstanceIds(item.option.action)[0];
      if (id && locateInstance(this.state(), id) && !isPantherClawLoopStop(this.state(), item.option.action)) {
        const list = cards.get(id) ?? [];
        list.push(item);
        cards.set(id, list);
      } else {
        // 同じ言葉のボタンは1つだけ（「〜してもよい」の確認で、確定と効果の言葉1つの手がどちらも「発動する」になる。RS-384 など）。
        const list = PASS_LIKE.test(item.option.action.type) ? pass : buttons;
        if (![...buttons, ...pass].some((b) => b.kind === "button" && b.items[0]!.option.label === item.option.label)) list.push({ kind: "button", items: [item] });
      }
    }
    // Deck cards the choice is about ("山札の上から1枚を見る"), only to look at: after the cards that
    // can be picked, so a search of the whole deck (XG3-061【キャストオフ】) opens on a card that can be picked.
    // カウンターの窓では、何に対する反応かのカード（ラッシュされたユニットなど。view/reactionView.ts）も同じように後ろに並べる。
    const viewed = [...new Set([...viewedCardIds(this.state()), ...reactionCards(this.state()).map((c) => c.id)])]
      .filter((id) => !cards.has(id))
      .map((id) => ({ kind: "card" as const, id, items: [] as MenuItem[] }));
    // RS-580: the two piles are one face-down card each (a tap shows the pile's cards). A shell without card art (Vita) has no
    // enlarged view, so the open pile's cards follow the two piles in the window itself.
    const piles = this.state().pendingEffectChoice?.deckPiles;
    const open = this.openPile();
    const shownViewed: DialogItem[] = piles
      ? [
          { kind: "card", id: piles[0][0]!, items: [], pile: 0 },
          { kind: "card", id: piles[1][0]!, items: [], pile: 1 },
          ...(open !== null && !this.cardArt ? piles[open].map((id) => ({ kind: "card" as const, id, items: [] as MenuItem[] })) : []),
        ]
      : viewed;
    const items: DialogItem[] = [...[...cards].map(([id, items]) => ({ kind: "card" as const, id, items })), ...shownViewed];
    // Choosing the order to put cards on the deck bottom: the cards keep their places as they get numbers.
    const orderIds = this.state().pendingEffectChoice?.deckOrderMeta?.ids;
    if (orderIds) items.sort((a, b) => orderIds.indexOf((a as { id: string }).id) - orderIds.indexOf((b as { id: string }).id));
    return [...items, ...buttons, ...pass];
  }

  // ------------------------------------------------------------ card-name declaration (XG2-011, 2026-12-22)

  /** カード名を宣言する窓なら、その選択を表す鍵。ほかの窓は null。 */
  private namePickKey(): string | null {
    const pending = this.state().pendingEffectChoice;
    if (!pending || pending.playerId !== HUMAN || !NAME_DECLARE_EFFECTS.has(pending.effectId) || !this.humanActive()) return null;
    return `${pending.effectId}:${pending.sourceInstanceId ?? ""}:${this.state().turn}:${pending.validInstanceIds.length}`;
  }

  /** カード名を宣言する窓で見ている画面と選んでいる名前（最初は相手が見せたカードと、かなの行の画面）。 */
  private namePickState(): { key: string; stage: NamePickStage; selected: string | null } | null {
    const key = this.namePickKey();
    if (!key) return null;
    if (this.namePick?.key !== key) this.namePick = { key, stage: NAME_PICK_TOP, selected: null };
    return this.namePick;
  }

  /**
   * カード名を宣言する窓の中身と配置（2026-12-22 のモック「案C 改」に合わせる）。見出しの行と、ボタン（名前・かな・文字は小さなボタンを横に、
   * 一覧と入口は窓の幅、下の「〜を宣言」「宣言しない」は半分ずつ）。候補の一覧は窓に入る件数まで（入らない分は「次へ」）。
   * ボタンの番号は上から順（タップは hitTestGui が rect で見る）。
   */
  private namePickPlan(): {
    items: DialogItem[];
    questionLines: string[];
    lines: PanelLine[];
    rows: { text: string; rect: Rect }[];
    bottom: number;
  } | null {
    const pick = this.namePickState();
    if (!pick) return null;
    const state = this.state();
    const pending = state.pendingEffectChoice!;
    const g = this.geometry;
    const base = this.dialogRect();
    const byName = new Map<string, MenuItem[]>();
    const pass: MenuItem[] = [];
    for (const item of this.allItems()) {
      const action = item.option.action;
      if (action.type === "resolve_effect_choice") {
        const list = byName.get(action.instanceId) ?? [];
        list.push(item);
        byName.set(action.instanceId, list);
      } else if (PASS_LIKE.test(action.type)) pass.push(item);
    }
    const view = this.pendingView();
    const label = view?.detail?.match(/^【[^】]+】/)?.[0] ?? "";
    const source = view?.source ?? "";
    const ownFirst = OWN_UNITS_FIRST_EFFECTS.has(pending.effectId);
    const wrap: WrapOptions = { fontPx: g.fontPx, maxWidthPx: base.w - 8 };
    const questionLines = [...wrapText(`${source}${label}`, wrap), ...wrapText(ownFirst ? NAME_PICK_QUESTION_OWN : NAME_PICK_QUESTION, wrap)];
    const rowH = menuRowHeight(g);
    const gap = 4;
    const x = base.x + 4;
    const w = base.w - 8;
    const limitY = g.board.y + g.board.h - 8;
    const plan = (listLimit: number, withHint: boolean, seenLimit: number) => {
      const entries = namePickEntries(this.engine, state, HUMAN, pending.validInstanceIds, pick.stage, { selected: pick.selected, listLimit, seenLimit, lead: ownFirst ? "own" : "enemy" });
      const items: DialogItem[] = [];
      const lines: PanelLine[] = [];
      const rows: { text: string; rect: Rect }[] = [];
      let y = base.y + 4;
      for (const text of questionLines) {
        lines.push({ text, tone: "accent", rect: { x, y, w, h: g.lineHeight } });
        y += g.lineHeight;
      }
      if (withHint) {
        lines.push({ text: fitLine(ownFirst ? NAME_PICK_HINT_OWN : NAME_PICK_HINT, wrap), tone: "dim", rect: { x, y, w, h: g.lineHeight } });
        y += g.lineHeight;
      }
      y += 2;
      let cx = x;
      let inChips = false;
      const endChips = () => {
        if (inChips) y += rowH + gap;
        inChips = false;
      };
      const button = (item: DialogItem, text: string, style: NamePickStyle, width?: number, at?: number) => {
        items.push(item);
        if (style === "chip") {
          const kw = Math.min(w, Math.max(Math.round(rowH * 1.6), Math.ceil(measureText(text, g.fontPx)) + 20));
          if (!inChips) {
            cx = x;
            inChips = true;
          } else if (cx + kw > x + w) {
            cx = x;
            y += rowH + gap;
          }
          rows.push({ text: clipLine(text, { fontPx: g.fontPx, maxWidthPx: kw - 8 }), rect: { x: cx, y, w: kw, h: rowH } });
          cx += kw + gap;
          return;
        }
        endChips();
        rows.push({ text: fitLineKeepTail(text, { fontPx: g.fontPx, maxWidthPx: (width ?? w) - 8 }), rect: { x: at ?? x, y, w: width ?? w, h: rowH } });
      };
      const bottom: { item: DialogItem; text: string }[] = [];
      for (const entry of entries) {
        if (entry.kind === "heading") {
          endChips();
          lines.push({ text: fitLineKeepTail(entry.text, wrap), tone: entry.tone, rect: { x, y, w, h: g.lineHeight } });
          y += g.lineHeight;
          continue;
        }
        if (entry.kind === "declare") {
          const found = byName.get(entry.name);
          if (found) bottom.push({ item: { kind: "button", items: found.map((i) => ({ ...i, option: { ...i.option, label: entry.label } })) }, text: entry.label });
          continue;
        }
        const menu: MenuItem =
          entry.kind === "name"
            ? { option: { label: entry.label, action: { type: "name_pick_select" } as unknown as GameAction }, index: -1, namePickSelect: entry.name }
            : { option: { label: entry.label, action: { type: "name_pick_nav" } as unknown as GameAction }, index: -1, namePickNav: entry.next };
        button({ kind: "button", items: [menu] }, entry.label, entry.style);
        if (entry.style === "row") y += rowH + 2;
      }
      endChips();
      if (pass.length > 0) bottom.push({ item: { kind: "button", items: pass.map((i) => ({ ...i, option: { ...i.option, label: "宣言しない" } })) }, text: "宣言しない" });
      y += 2;
      const half = bottom.length > 1 ? Math.floor((w - gap) / 2) : w;
      bottom.forEach((b, i) => button(b.item, b.text, "half", half, x + i * (half + gap)));
      if (bottom.length > 0) y += rowH;
      return { items, lines, rows, bottom: y + 4 };
    };
    // 窓に入るように（狭い画面）: 候補の一覧を減らす → 説明の行を外す → 相手が見せたカードを減らす（最初の画面は多い順に入るだけ残し、
    // ほかの画面では外す）。
    const top = pick.stage.stage === "kana" && !pick.stage.prefix && !pick.stage.row;
    const seenSteps = top ? [SEEN_LIMIT, 6, 3, 2, 1, 0] : [SEEN_LIMIT, 6, 0];
    for (const seenLimit of seenSteps) {
      for (const withHint of [true, false]) {
        for (let limit = NAME_LIST_LIMIT; limit >= 1; limit--) {
          const p = plan(limit, withHint, seenLimit);
          if (p.bottom <= limitY) return { ...p, questionLines };
        }
      }
    }
    return { ...plan(1, false, seenSteps[seenSteps.length - 1]!), questionLines };
  }

  // ------------------------------------------------------------ popups

  /** What the focused card can do, grouped into verbs. `only`: the moves a drop left (dropCard), without the コール of the card. */
  private cardVerbs(instanceId: string, only?: (item: MenuItem) => boolean): Verb[] {
    const groups = new Map<string, Verb>();
    for (const item of this.allItems()) {
      if (only && !only(item)) continue;
      const action = item.option.action;
      const ids = actionInstanceIds(action);
      if (!ids.includes(instanceId)) continue;
      const asSubject = actionSubjectId(action) === instanceId;
      const base = actionVerbLabel(action);
      const key = `${action.type}|${base}|${asSubject ? "s" : "t"}`;
      const verb = groups.get(key) ?? { label: asSubject ? base : `${base}（このカードへ）`, items: [] };
      verb.items.push(item);
      groups.set(key, verb);
    }
    // A verb with a single move is labelled with its full description.
    const verbs = [...groups.values()].map((verb) =>
      verb.items.length === 1 ? { label: verb.items[0]!.option.label, items: verb.items } : verb,
    );
    return only ? verbs : [...verbs, ...this.callRushVerbs(instanceId)];
  }

  /** On a コール unit: 「コール」, which opens the selection window with the cards it can pay the rush of. */
  private callRushVerbs(instanceId: string): Verb[] {
    const items = this.callRushItems().get(instanceId) ?? [];
    return items.length > 0 ? [{ label: CALL_VERB, items, callPick: instanceId }] : [];
  }

  private openCallPick(instanceId: string): void {
    this.mode = { kind: "board" };
    this.callPick = instanceId;
    this.dialogCursor = 0;
    this.dialogOffset = 0;
    this.dialogHidden = false;
  }

  /** The selection window of 「コール」: one card per hand card the unit pays the rush of, then 「コールをやめる」. */
  private callPickItems(): DialogItem[] {
    const byCard = new Map<string, MenuItem[]>();
    for (const item of this.callRushItems().get(this.callPick!) ?? []) {
      const subject = actionSubjectId(item.option.action)!;
      byCard.set(subject, [...(byCard.get(subject) ?? []), item]);
    }
    const cancel: MenuItem = { option: { label: "コールをやめる", action: { type: "cancel_call_pick" } as unknown as GameAction }, index: -1 };
    return [...[...byCard].map(([id, items]) => ({ kind: "card" as const, id, items })), { kind: "button", items: [cancel] }];
  }

  private globalVerbs(): Verb[] {
    const visible = this.visibleIds();
    return this.allItems()
      .filter((item) => !actionInstanceIds(item.option.action).some((id) => visible.has(id)))
      .map((item) => ({ label: item.option.label, items: [item] }));
  }

  private openPopup(title: string, anchor: Rect, verbs: Verb[], preferPass = false, cardId?: string): void {
    if (verbs.length === 0) {
      this.message = this.humanActive() ? "できる操作はありません" : `${this.session.waitingText()}です`;
      return;
    }
    const cursor = new ListCursor();
    cursor.reset(verbs.length, POPUP_ROWS);
    if (preferPass) {
      const pass = verbs.findIndex((v) => v.items.some((i) => PASS_LIKE.test(i.option.action.type)));
      if (pass >= 0) {
        cursor.index = pass;
        cursor.move(0);
      }
    }
    this.mode = { kind: "popup", title, anchor, verbs, cursor, ...(cardId ? { cardId } : {}) };
  }

  /** `variants`: the moves of one verb; rows drop the start they share, so a narrow screen still shows what differs. */
  private openList(title: string, items: MenuItem[], variants = false): void {
    if (items.length === 0) return;
    const cursor = new ListCursor();
    cursor.reset(items.length, this.listRows());
    const labels = items.map((i) => i.option.label);
    this.mode = { kind: "list", title, items, labels: this.placeDuplicates(items, labels, variants ? variantLabels(labels) : labels), cursor };
  }

  /**
   * 「すべての操作」: every move, the moves of one card next to each other (in the order the card first
   * comes), shown as a line per card with its verbs as buttons. The cursor still steps move by move.
   */
  private openAllList(): void {
    const all = this.allItems();
    if (all.length === 0) return;
    const order: (string | null)[] = [];
    const byCard = new Map<string | null, MenuItem[]>();
    for (const item of all) {
      const key = actionSubjectId(item.option.action) ?? null;
      if (!byCard.has(key)) order.push(key);
      byCard.set(key, [...(byCard.get(key) ?? []), item]);
    }
    // Moves of no card (フェイズ終了 and the like) come last, one line each.
    const sorted = [...order.filter((k) => k !== null), ...order.filter((k) => k === null)].flatMap((k) => byCard.get(k)!);
    const cursor = new ListCursor();
    cursor.reset(sorted.length, this.listRows());
    const labels = sorted.map((i) => i.option.label);
    this.mode = { kind: "list", title: ALL_LIST_TITLE, items: sorted, labels: this.placeDuplicates(sorted, labels, labels), cursor, grouped: true };
  }

  /**
   * The visible moves of a grouped list laid out from y = 0: a line per card (name on the left, verb buttons
   * to its right, wrapping onto more lines of the same card), a whole-width button for a move of no card.
   */
  private groupedLayout(mode: Extract<Mode, { kind: "list" }>, x: number, w: number): { rows: MenuRowView[]; groups: MenuGroupView[]; lines: number } {
    const g = this.geometry;
    const rowH = menuRowHeight(g);
    // Finger-sized rows get padded buttons; a PC's short rows keep the buttons nearly row-high.
    const pad = rowH >= 36 ? 4 : 1;
    const gap = rowH >= 36 ? 6 : 4;
    const visible: { index: number; key: string | null; name: string; verb: string }[] = [];
    for (let r = 0; r < mode.cursor.rows; r++) {
      const index = mode.cursor.rowToIndex(r);
      if (index < 0) break;
      const key = actionSubjectId(mode.items[index]!.option.action) ?? null;
      const name = key ? this.instanceName(key) : "";
      visible.push({ index, key, name, verb: key ? dropCardName(mode.labels[index]!, name) : mode.labels[index]! });
    }
    // Two copies of a card tell their places apart (placeDuplicates: 「（自手札1）」): that goes with the name.
    for (let i = 0; i < visible.length; ) {
      let j = i;
      while (j < visible.length && visible[j]!.key === visible[i]!.key) j++;
      const place = visible[i]!.verb.match(/（[^（）]+）$/)?.[0];
      if (visible[i]!.key !== null && place && visible.slice(i, j).every((v) => v.verb.endsWith(place) && v.verb.length > place.length)) {
        for (const v of visible.slice(i, j)) {
          v.verb = v.verb.slice(0, -place.length).trim();
          v.name = `${v.name}${place}`;
        }
      }
      i = j;
    }
    const natural = (verb: string) => Math.max(64, Math.ceil(measureText(verb, g.fontPx)) + 24);
    // The name column takes up to 42% of the menu, or more when every card's first verb still fits beside it.
    const firstVerbs = visible.filter((v, i) => v.key !== null && visible[i - 1]?.key !== v.key).map((v) => natural(v.verb));
    const nameCap = Math.max(Math.floor(w * 0.42), Math.min(Math.floor(w * 0.6), w - pad - Math.max(0, ...firstVerbs)));
    const nameW = Math.min(nameCap, Math.ceil(Math.max(0, ...visible.map((v) => measureText(v.name, g.fontPx)))) + 16);
    // A card whose verbs would wrap onto a second line gets them shortened to what differs (dropSharedEnd).
    for (let i = 0; i < visible.length; ) {
      let j = i;
      while (j < visible.length && visible[j]!.key === visible[i]!.key) j++;
      const run = visible.slice(i, j);
      const room = w - nameW - pad;
      if (run[0]!.key !== null && run.reduce((sum, v) => sum + natural(v.verb) + gap, -gap) > room) {
        dropSharedEnd(run.map((v) => v.verb)).forEach((verb, k) => (run[k]!.verb = verb));
      }
      i = j;
    }
    const rows: MenuRowView[] = [];
    const groups: MenuGroupView[] = [];
    let line = -1;
    let cx = 0;
    let lastKey: string | null | undefined;
    const newLine = (text: string) => {
      line++;
      const rect = { x, y: line * rowH + 1, w, h: rowH - 2 };
      // A name longer than its column is cut to it, keeping a short 「（…）」 tail.
      groups.push({ text: fitLineKeepTail(text, { fontPx: g.fontPx, maxWidthPx: nameW - 12 }), rect, nameRect: { x: x + 8, y: rect.y, w: nameW - 8, h: rect.h } });
      cx = x + nameW;
    };
    for (const v of visible) {
      if (v.key === null) {
        newLine("");
        rows.push({ text: fitLineKeepTail(v.verb, { fontPx: g.fontPx, maxWidthPx: w - 20 }), selected: v.index === mode.cursor.index, rect: { x: x + pad, y: line * rowH + 1 + pad, w: w - pad * 2, h: rowH - 2 - pad * 2 } });
        lastKey = undefined;
        continue;
      }
      const want = natural(v.verb);
      if (v.key !== lastKey) newLine(v.name);
      else if (cx + want > x + w - pad) newLine("");
      const bw = Math.min(x + w - pad - cx, want);
      rows.push({
        text: fitLineKeepTail(v.verb, { fontPx: g.fontPx, maxWidthPx: bw - 12 }),
        selected: v.index === mode.cursor.index,
        rect: { x: cx, y: line * rowH + 1 + pad, w: bw, h: rowH - 2 - pad * 2 },
      });
      cx += bw + gap;
      lastKey = v.key;
    }
    return { rows, groups, lines: line + 1 };
  }

  /** Rows the "every action" list shows at once: LIST_ROWS, or fewer when finger-sized rows would overflow the board. */
  private listRows(): number {
    const g = this.geometry;
    const rowH = menuRowHeight(g);
    return Math.max(3, Math.min(LIST_ROWS, Math.floor((g.board.h - g.lineHeight - rowH - 10) / rowH)));
  }

  private focusedRect(): Rect {
    const row = this.rows[this.focusRow];
    const offset = row ? (this.offsets.get(row.key) ?? 0) : 0;
    if (!row) return tileRect(this.geometry, this.focusRow, 0);
    const visible = row.tiles.slice(offset, offset + rowFit(this.geometry, this.focusRow, row.tiles, offset));
    return rowTileRects(this.geometry, this.focusRow, visible)[this.focusIndex - offset] ?? tileRect(this.geometry, this.focusRow, this.focusIndex - offset);
  }

  private openCardPopup(): void {
    const tile = this.focusedTile();
    const pending = this.state().pendingBattleEntry;
    if (tile && pending?.playerId === HUMAN && tile.instanceId === pending.instanceId && this.humanActive()) {
      this.openEntryPopup(tile.instanceId);
      return;
    }
    const verbs = tile ? this.cardVerbs(tile.instanceId) : [];
    if (tile && verbs.length > 0) {
      // The popup title already names the card, so drop it from each row.
      const name = this.cardName(tile.cardId);
      const short = verbs.map((verb) => ({ ...verb, label: dropCardName(verb.label, name) }));
      this.openPopup(name, this.focusedRect(), short, false, tile.kind === "hidden" ? undefined : tile.cardId);
    } else {
      this.openPopup("全体の操作", this.geometry.endButton, this.globalVerbs());
    }
  }

  /** Runs a verb: one move applies, moves that differ only by target start targeting, others list variants. */
  /**
   * Rows that read the same (two copies of a card, オーラパワー on one of several CS-S1) get where
   * the card they differ by is: "（自ラッシュ2）".
   */
  private placeDuplicates(items: MenuItem[], labels: string[], shown: string[]): string[] {
    const state = this.state();
    const groups = new Map<string, number[]>();
    labels.forEach((label, i) => groups.set(label, [...(groups.get(label) ?? []), i]));
    const where = (id: string) => {
      const at = locateInstance(state, id);
      if (!at) return null;
      const zone = (state.players[at.player] as unknown as Record<string, { instanceId: string }[]>)[at.zone] ?? [];
      // The deck's order is not something the player knows (対人戦 does not even send it): no number there.
      const position = at.zone === "deck" ? 0 : zone.findIndex((c) => c.instanceId === id) + 1;
      return { place: `${at.player === HUMAN ? "自" : "敵"}${zoneLabel(at.zone)}`, position };
    };
    return labels.map((label, i) => {
      const group = groups.get(label)!;
      if (group.length < 2) return shown[i]!;
      // The cards this row names and not every row of the group does (ゴードム: 2 of 3 戦闘員 → 「自ラッシュ2・3」).
      const idSets = group.map((j) => new Set(actionInstanceIds(items[j]!.option.action)));
      const own = actionInstanceIds(items[i]!.option.action).filter((id) => !idSets.every((set) => set.has(id)));
      const places = own.map(where).filter((w): w is { place: string; position: number } => w !== null);
      if (places.length === 0) return shown[i]!;
      const samePlace = places.every((w) => w.place === places[0]!.place);
      const text = samePlace
        ? `${places[0]!.place}${places.map((w) => w.position || "").filter(Boolean).join("・")}`
        : places.map((w) => `${w.place}${w.position || ""}`).join("・");
      return `${shown[i]}（${text}）`;
    });
  }

  private runVerb(verb: Verb): StepResult | null {
    if (verb.callPick) {
      this.openCallPick(verb.callPick);
      return null;
    }
    if (verb.items.length === 1) return this.execute(verb.items[0]!);
    // Moves that differ by their target pick it on the board. On the target's own popup
    // ("アタック（このカードへ）" with several attackers) they differ by their subject instead.
    // 手札を2枚まで選ぶ（RS-021 サイバースライダー）: 1枚目を盤面で選んでから2枚目を選ぶのではなく、最初の窓で2枚までチェックする。
    if (verb.items.some((item) => typeof (item.option.action as { extraInstanceId?: unknown }).extraInstanceId === "string") && this.openVariantPick(verb.label, verb.items)) return null;
    const type = verb.items[0]!.option.action.type;
    const byTarget = this.boardTargets(verb.items, actionTargetId);
    const bySubject = byTarget && byTarget.length === 1 ? this.boardTargets(verb.items, actionSubjectId) : null;
    const targets = bySubject && bySubject.length > 1 ? bySubject : byTarget;
    if (targets && targets.length > 0 && !(targets.length === 1 && targets[0]!.items.length > 1)) {
      targets.sort((a, b) => a.row - b.row || a.index - b.index);
      const prompt = targets === bySubject ? `${verb.label}: 使うカードを選ぶ` : (TARGET_PROMPTS[type] ?? `${verb.label}: 対象を選ぶ`);
      this.mode = { kind: "target", prompt, targets, cursor: 0 };
      this.setFocus(targets[0]!.row, targets[0]!.index);
      return null;
    }
    if (this.openVariantPick(verb.label, verb.items)) return null;
    this.openList(verb.label, verb.items, true);
    return null;
  }

  /** Items grouped by the board card `key` names, or null when one has no such card on the board. */
  private boardTargets(items: MenuItem[], key: (action: GameAction) => string | undefined): Target[] | null {
    const byId = new Map<string, MenuItem[]>();
    for (const item of items) {
      const id = key(item.option.action);
      if (!id) return null;
      const list = byId.get(id) ?? [];
      list.push(item);
      byId.set(id, list);
    }
    const targets: Target[] = [];
    for (const [id, grouped] of byId) {
      const at = this.findTile(id);
      if (!at) return null;
      targets.push({ id, row: at.row, index: at.index, items: grouped });
    }
    return targets;
  }

  private runItems(items: MenuItem[], title: string): StepResult | null {
    const first = items[0];
    if (first?.namePickNav || first?.namePickSelect) {
      const pick = this.namePickState();
      if (pick) {
        if (first.namePickNav) this.namePick = { ...pick, stage: first.namePickNav };
        else this.namePick = { ...pick, selected: pick.selected === first.namePickSelect ? null : first.namePickSelect! };
      }
      // 名前を選んだら「〜を宣言」に、画面を移ったら先頭に。
      const items = this.namePickPlan()?.items ?? [];
      const declareAt = first.namePickSelect ? items.findIndex((i) => i.kind === "button" && i.items[0]?.option.action.type === "resolve_effect_choice") : -1;
      this.dialogCursor = Math.max(0, declareAt);
      this.dialogOffset = 0;
      return null;
    }
    if (first?.checkToggle !== undefined) {
      if (first.checkToggle === "") this.draft = this.buildDraft([]);
      else this.toggleCheck(first.checkToggle);
      return null;
    }
    if (first?.commit && items.length === 1) return this.commitChecks(first.commit);
    if (first?.commit) {
      this.openList(this.unitFirstPicks() ? `「${title}」の送り先を選ぶ` : title, items);
      return null;
    }
    if (first?.variantToggle !== undefined) {
      if (first.variantToggle === "") this.variantChecked = [];
      else this.variantChecked = this.variantChecked.includes(first.variantToggle) ? this.variantChecked.filter((id) => id !== first.variantToggle) : [...this.variantChecked, first.variantToggle];
      return null;
    }
    if (first?.variantCancel) {
      this.variantPick = null;
      this.variantChecked = [];
      return null;
    }
    if (items[0]?.index === -1) {
      // 「コールをやめる」 (the only move that is not the engine's).
      this.callPick = null;
      return null;
    }
    if (items.length === 1) return this.execute(items[0]!);
    // 対象が2つ以上あるカウンターは、使うカードを選んだあとに対象を選ぶ窓を開く。
    const substitutes = new Set(items.map((i) => counterSubstitute(i.option.action)));
    if (substitutes.size > 1 && !substitutes.has(undefined) && !this.variantPick && this.openVariantPick(items[0]!.option.label, items)) return null;
    // Variants that differ only in extra fields (material, substitute...) are listed by their full labels.
    const distinct = new Set(items.map((i) => actionExtrasKey(i.option.action)));
    if (distinct.size <= 1) return this.execute(items[0]!);
    if (this.openVariantPick(title, items)) return null;
    this.openList(title, items, true);
    return null;
  }

  // ------------------------------------------------------------ variant windows (rows → window, 2026-12-17)

  /** Per item, the cards it names that not every item names (what the player picks), or null when one is not on the field. */
  private variantModel(items: MenuItem[]): { diff: string[][]; multi: boolean } | null {
    if (items.length < 2) return null;
    const sets = items.map((i) => [...new Set(actionInstanceIds(i.option.action))]);
    const common = sets[0]!.filter((id) => sets.every((set) => set.includes(id)));
    const diff = sets.map((set) => set.filter((id) => !common.includes(id)));
    const state = this.state();
    if (diff.some((d) => d.some((id) => !locateInstance(state, id)))) return null;
    return { diff, multi: diff.some((d) => d.length >= 2) };
  }

  /** Opens the card window in place of the rows; false when the variants are not told apart by cards on the field. */
  private openVariantPick(title: string, items: MenuItem[]): boolean {
    if (!this.variantModel(items)) return false;
    this.mode = { kind: "board" };
    this.variantPick = { title, items, rest: [], cancel: true };
    this.variantChecked = [];
    this.dialogCursor = 0;
    this.dialogOffset = 0;
    this.dialogHidden = false;
    return true;
  }

  /** The variant window open now: one the player opened, or the engine's payment window whose combos pick several cards. */
  private activeVariant(): VariantPick | null {
    if (this.variantPick) return this.variantPick;
    if (!this.humanActive() || this.callPick) return null;
    const version = this.session.version;
    if (this.autoVariantCache?.version !== version) this.autoVariantCache = { version, pick: this.detectAutoVariant() };
    return this.autoVariantCache.pick;
  }

  /** 選択の窓の中で、同じ種類の手が複数枚の組み合わせで違う（コマンド2つのホールドなど）: 組み合わせを窓で選ぶ。 */
  private detectAutoVariant(): VariantPick | null {
    const state = this.state();
    const payment = state.pendingCommandPayment;
    if (!payment || this.options().length === 0) return null;
    const all = this.allItems();
    const byType = new Map<string, MenuItem[]>();
    for (const item of all) byType.set(item.option.action.type, [...(byType.get(item.option.action.type) ?? []), item]);
    for (const [, group] of byType) {
      const model = this.variantModel(group);
      if (!model?.multi) continue;
      return { title: "", items: group, rest: all.filter((i) => !group.includes(i)), cancel: false };
    }
    return null;
  }

  private variantItems(pick: VariantPick): DialogItem[] {
    const model = this.variantModel(pick.items)!;
    const order: string[] = [];
    for (const d of model.diff) for (const id of d) if (!order.includes(id)) order.push(id);
    const name = (id: string) => this.instanceName(id);
    const cards: DialogItem[] = [];
    const buttons: DialogItem[] = [];
    if (!model.multi) {
      for (const id of order) cards.push({ kind: "card", id, items: pick.items.filter((_, k) => model.diff[k]![0] === id) });
    } else {
      const checked = this.variantChecked;
      for (const id of order) {
        const on = checked.includes(id);
        const fits = on || model.diff.some((d) => [...checked, id].every((x) => d.includes(x)));
        const toggle: MenuItem = { option: { label: `${on ? "チェックを外す" : "チェックする"}: ${name(id)}`, action: { type: "variant_toggle" } as unknown as GameAction }, index: -1, variantToggle: id };
        cards.push({ kind: "card", id, items: fits ? [toggle] : [] });
      }
      const matches = checked.length === 0 ? [] : pick.items.filter((_, k) => model.diff[k]!.length === checked.length && checked.every((x) => model.diff[k]!.includes(x)));
      if (matches.length > 0) buttons.push({ kind: "button", items: matches.map((m) => ({ ...m, option: { ...m.option, label: `この組み合わせで確定（${checked.length}枚）` } })) });
      if (checked.length > 0) buttons.push({ kind: "button", items: [{ option: { label: CHECK_RESET, action: { type: "variant_reset" } as unknown as GameAction }, index: -1, variantToggle: "" }] });
    }
    const seen = new Set<string>();
    const plain: MenuItem[] = [];
    pick.items.forEach((item, k) => {
      if (model.diff[k]!.length > 0 || seen.has(item.option.label)) return;
      seen.add(item.option.label);
      plain.push(item);
    });
    // One move without a card: named by what it leaves out. Several (the same card sent to the 捨札 or the コマンドゾーン):
    // named by what tells them apart.
    const plainLabels = plain.length === 1 ? [variantNoneLabel(pick.items, plain[0]!)] : variantPlainLabels(plain, name);
    plain.forEach((item, k) => buttons.push({ kind: "button", items: [{ ...item, option: { ...item.option, label: plainLabels[k]! } }] }));
    for (const item of pick.rest) buttons.push({ kind: "button", items: [item] });
    if (pick.cancel) buttons.push({ kind: "button", items: [{ option: { label: "やめる（盤面に戻る）", action: { type: "cancel_variant_pick" } as unknown as GameAction }, index: -1, variantCancel: true }] });
    return [...cards, ...buttons];
  }

  private execute(item: MenuItem): StepResult {
    if (item.commit) return this.commitChecks(item.commit) ?? { ok: false, error: "選択できませんでした" };
    this.mode = { kind: "board" };
    const result = this.session.chooseHuman(item.index);
    this.message = result.ok ? `あなた: ${result.label}` : `エラー: ${result.error}`;
    const action = item.option.action;
    this.wingAsk = result.ok && action.type === "hold_for_wing" ? action.instanceId : null;
    if (result.ok && item.payWith) {
      // The rush opened its payment window: hold the コール unit the player started from.
      const options = this.session.humanOptions();
      const pay = options.findIndex((o) => {
        const a = o.action;
        return a.type === "resolve_command_payment" && a.commandInstanceIds.length === 1 && a.commandInstanceIds[0] === item.payWith;
      });
      if (pay >= 0) {
        const paid = this.session.chooseHuman(pay);
        this.message = paid.ok ? `あなた: ${result.label}（コールでホールド）` : `エラー: ${paid.error}`;
        return paid.ok ? paid : result;
      }
    }
    return result;
  }

  /** What the R button does: end the phase or the battle entry, or the only move there is (the draw). */
  private primaryItem(): MenuItem | undefined {
    const items = this.allItems();
    return (
      items.find((item) => item.option.action.type === "end_phase") ??
      items.find((item) => item.option.action.type === "pass_battle_entry") ??
      (items.length === 1 ? items[0] : undefined)
    );
  }

  /**
   * バトルフェイズを終えられないのは「可能ならバトルエリアに出る」ユニット（RS-022 アースの力・RS-041 等）がまだ出ていないから:
   * その出す手（ホールドして出すなら支払いの開始）。エンジンは公式裁定どおり出すまで end_phase を出さないが、画面に理由がなく
   * 止まって見えた（2026-10-26 の見直し）。終えられるときや、ほかの選択の途中は空。
   */
  private mandatoryEntryItems(): MenuItem[] {
    const state = this.state();
    if (!this.humanActive() || state.phase !== "battle" || state.activePlayer !== HUMAN || state.pendingBattleEntry) return [];
    const items = this.allItems();
    if (items.some((item) => item.option.action.type === "end_phase")) return [];
    return items.filter((item) => {
      const a = item.option.action;
      return a.type === "move_to_battle" || (a.type === "initiate_command_payment" && a.kind === "battle_entry");
    });
  }

  private mandatoryEntryNames(): string[] {
    const names = this.mandatoryEntryItems().map((item) => {
      const id = actionSubjectId(item.option.action);
      const found = id ? locateInstance(this.state(), id) : null;
      return found ? (this.state().definitions[found.card.cardId]?.name ?? found.card.cardId) : "";
    });
    return [...new Set(names.filter((n) => n))];
  }

  private endPhase(): StepResult | null {
    const primary = this.primaryItem();
    if (primary) return this.execute(primary);
    const entries = this.mandatoryEntryItems();
    if (entries.length > 0) {
      this.message = `「可能ならバトルエリアに出る」ユニットを出すまでバトルフェイズを終えられません`;
      this.openPopup("バトルエリアに出す", this.geometry.endButton, entries.map((item) => ({ label: item.option.label, items: [item] })));
      return null;
    }
    this.openPopup("全体の操作", this.geometry.endButton, this.globalVerbs(), true);
    return null;
  }

  // ------------------------------------------------------------ automatic moves

  /** The "end turn" button: ends phases and passes battle entries until the turn is over or a choice comes up. */
  requestEndTurn(): void {
    if (!this.humanActive() || this.state().activePlayer !== HUMAN) {
      this.message = "自分のターンではありません";
      return;
    }
    this.mode = { kind: "board" };
    this.endTurnOn = this.state().turn;
  }

  /**
   * What the "end turn" button would skip, to ask before it does, or null when ending the turn skips
   * nothing (only end/pass moves are open) and needs no second press.
   */
  endTurnWarning(): string | null {
    this.sync();
    if (!this.humanActive() || this.state().activePlayer !== HUMAN || this.state().winner) return null;
    const moves = this.options().filter((o) => !PASS_LIKE.test(o.action.type));
    if (moves.length === 0) return null;
    const attackers = new Set(
      moves.flatMap((o) => (o.action.type === "battle" ? [o.action.attackerInstanceId] : o.action.type === "strike" ? [o.action.instanceId] : [])),
    );
    if (attackers.size > 0) return `アタック・ストライクできるユニットが ${attackers.size} 体あります`;
    const types = new Set(moves.map((o) => o.action.type));
    if (types.has("charge_power") || types.has("charge_command")) return "まだチャージしていません";
    if (types.has("rush") || types.has("play_operation")) return "まだ出せるカードがあります";
    return `まだできる操作が ${moves.length} 件あります`;
  }

  /** The "end turn" button is still working. */
  get endingTurn(): boolean {
    return this.endTurnOn !== null;
  }

  /**
   * The move the GUI would make for the human now (assist settings, the end-turn
   * button), or null. Nothing happens while a popup, list or targeting is open.
   */
  private autoItem(): { item: MenuItem; endTurn: boolean } | null {
    if (!this.humanActive() || this.mode.kind !== "board" || this.callPick || this.variantPick) return null;
    const options = this.options();
    if (this.endTurnOn !== null) {
      const index = this.state().turn === this.endTurnOn ? endTurnMove(this.state(), options) : null;
      if (index !== null) return { item: { option: options[index]!, index }, endTurn: true };
      if (this.state().turn === this.endTurnOn) this.message = "ターン終了を止めました: 選ぶ操作があります";
      this.endTurnOn = null;
      // The choice it stopped on opens as it would have without the button.
      this.askBattleEntry();
      this.askStartPhase();
      if (this.mode.kind !== "board") return null;
    }
    const index = assistMove(this.state(), options, this.assist);
    return index === null ? null : { item: { option: options[index]!, index }, endTurn: false };
  }

  /** There is a move the GUI will make on its own (the controller paces it like a CPU move). */
  hasAutoMove(): boolean {
    this.sync();
    return this.autoItem() !== null;
  }

  /** Makes that move. */
  autoMove(): StepResult | null {
    this.sync();
    const auto = this.autoItem();
    if (!auto) return null;
    const before = this.state().phase;
    const result = this.execute(auto.item);
    if (!result.ok) this.endTurnOn = null;
    else if (!auto.endTurn && auto.item.option.action.type === "end_phase" && (before === "rush" || before === "battle")) {
      // The only legal move was ending the phase (e.g. nothing left to rush after an effect): say why, and keep it up longer.
      const phase = before === "rush" ? "ラッシュ" : "バトル";
      this.message = `できる行動がないので${phase}終了`;
      this.session.note(`（できる行動がないので${phase}フェイズを自動で終了）`);
      this.toastFrames = TOAST_FRAMES * 2;
    } else this.message = `自動: ${result.label}`;
    return result;
  }

  /**
   * Drag and drop: `fromId` (a card the human can act with) dropped on a card
   * (`to.instanceId`) or a zone (`to.zone`: a row key such as "player1:battle",
   * or "player1:power"). The moves of that card that fit the drop run as if
   * picked from its popup; several of them open the list to pick from.
   */
  dropCard(fromId: string, to: { instanceId?: string; zone?: string }): StepResult | null {
    this.sync();
    if (!this.humanActive() || this.dialogShown()) return null;
    this.mode = { kind: "board" };
    const own = this.allItems().filter((item) => actionSubjectId(item.option.action) === fromId);
    const onCard = own.filter((item) => dropOnCard(item.option.action, to, fromId));
    // A hand card dropped on a コール unit (or the unit dropped on the hand card): rush it holding that unit.
    const calls = this.callRushItems();
    const viaCall = to.instanceId
      ? [
          ...(calls.get(to.instanceId) ?? []).filter((item) => actionSubjectId(item.option.action) === fromId),
          ...(calls.get(fromId) ?? []).filter((item) => actionSubjectId(item.option.action) === to.instanceId),
        ]
      : [];
    const items = viaCall.length > 0 ? viaCall : onCard.length > 0 ? onCard : own.filter((item) => dropOnZone(item.option.action, to.zone));
    if (items.length === 0) {
      if (own.length > 0 || calls.has(fromId)) this.message = "そこへは動かせません";
      return null;
    }
    const at = this.findTile(fromId);
    if (at) this.setFocus(at.row, at.index);
    if (items.length === 1) {
      const result = this.execute(items[0]!);
      // ウイングのホールドを相手のカードに落としたとき: ホールドの後、そのカードへのアタックが1通りならそのまま続ける。
      if (result.ok && items[0]!.option.action.type === "hold_for_wing" && to.instanceId) {
        // Dropped on the enemy: attack it now. The wing popup opens only when that attack is not the one move.
        const ask = this.wingAsk;
        this.wingAsk = null;
        this.sync();
        const attack = this.allItems().filter(
          (item) => item.option.action.type === "battle" && actionSubjectId(item.option.action) === fromId && dropOnCard(item.option.action, to, fromId),
        );
        if (attack.length === 1 && this.mode.kind === "board" && !this.dialogShown()) return this.execute(attack[0]!);
        this.wingAsk = ask;
        this.askBattleEntry();
      }
      return result;
    }
    // ラッシュエリアに落としたとき（ラッシュ・追加条件・オペレーション）は、タップで開くのと同じ窓にする（2026-12-31 利用者
    // 「タップでラッシュする時とドラッグでラッシュする時の窓が違うので統一したい」。それまでドラッグだけ行の一覧だった）。
    if (viaCall.length > 0) return this.runItems(items, this.instanceName(fromId));
    if (items.every((item) => dropOnZone(item.option.action, `${HUMAN}:rush`))) {
      const picked = new Set(items.map((item) => item.index));
      const verbs = this.cardVerbs(fromId, (item) => picked.has(item.index));
      if (verbs.length === 1) return this.runVerb(verbs[0]!);
      const name = this.instanceName(fromId);
      this.openPopup(name, this.focusedRect(), verbs.map((verb) => ({ ...verb, label: dropCardName(verb.label, name) })), false, this.instanceCardId(fromId));
      return null;
    }
    this.openList(this.instanceName(fromId), items, true);
    return null;
  }

  // ------------------------------------------------------------ input

  /** Handles one input. Returns the step result when an action was applied. */
  dispatch(event: LogicalInput): StepResult | null {
    this.sync();
    switch (this.mode.kind) {
      case "popup":
        return this.dispatchPopup(this.mode, event);
      case "list":
        return this.dispatchList(this.mode, event);
      case "target":
        return this.dispatchTarget(this.mode, event);
      default:
        break;
    }
    if (this.revealOpen) return this.dispatchReveal(event);
    if (this.dialogShown()) return this.dispatchDialog(event);
    return this.dispatchBoard(event);
  }

  /** The reveal window closes on a tap, ○ or ×; other input waits until it does. */
  private dispatchReveal(event: LogicalInput): StepResult | null {
    if (event.type === "confirm" || event.type === "cancel" || event.type === "select") {
      this.revealQueue.shift();
      if (this.revealOpen) return null;
      this.askBattleEntry();
      this.askStartPhase();
    }
    return null;
  }

  private dispatchBoard(event: LogicalInput): StepResult | null {
    switch (event.type) {
      case "prev":
        this.moveRow(-1);
        break;
      case "next":
        this.moveRow(1);
        break;
      case "pagePrev":
        this.setFocus(this.focusRow, this.focusIndex - 1);
        break;
      case "pageNext":
        this.setFocus(this.focusRow, this.focusIndex + 1);
        break;
      case "confirm":
        this.openCardPopup();
        break;
      case "cancel":
        if (this.dialogActive()) this.dialogHidden = false;
        else this.openPopup("全体の操作", this.geometry.endButton, this.globalVerbs(), true);
        break;
      case "menu":
        if (this.dialogActive()) this.dialogHidden = false;
        else return this.endPhase();
        break;
      case "allActions":
        this.openAllList();
        break;
      case "toggleLog":
      case "tabNext":
      case "tabPrev":
        if (this.dialogActive()) this.dialogHidden = false;
        else {
          this.showLog = !this.showLog;
          this.logBack = 0;
        }
        break;
      case "focusTile": {
        const row = this.rows[event.row];
        if (!row) break;
        const index = (this.offsets.get(row.key) ?? 0) + event.slot;
        if (index >= row.tiles.length) break;
        this.setFocus(event.row, index);
        if (event.open) this.openCardPopup();
        break;
      }
      case "openCards": {
        const verbs = event.instanceIds.flatMap((id) => {
          const name = this.instanceName(id);
          const own = this.cardVerbs(id);
          // One card: the title names it; several: each row keeps its card name.
          return event.instanceIds.length === 1 ? own.map((verb) => ({ ...verb, label: dropCardName(verb.label, name) })) : own;
        });
        const only = event.instanceIds.length === 1 ? this.instanceCardId(event.instanceIds[0]!) : undefined;
        if (verbs.length > 0) this.openPopup(event.title, event.anchor, verbs, false, only);
        break;
      }
      case "select":
      case "selectTab":
        break;
    }
    return null;
  }

  private dispatchDialog(event: LogicalInput): StepResult | null {
    const items = this.dialogItems();
    const cards = items.filter((i) => i.kind === "card").length;
    const clamp = (i: number) => Math.max(0, Math.min(items.length - 1, i));
    const onCards = this.dialogCursor < cards;
    switch (event.type) {
      case "pagePrev":
        if (onCards) this.dialogCursor = clamp(this.dialogCursor - 1);
        break;
      case "pageNext":
        if (onCards && this.dialogCursor + 1 < cards) this.dialogCursor++;
        break;
      case "prev":
        // From the first button back up to the card row; otherwise one button up.
        if (!onCards) this.dialogCursor = this.dialogCursor === cards ? Math.max(0, cards > 0 ? this.dialogOffset : 0) : this.dialogCursor - 1;
        break;
      case "next":
        if (onCards) {
          if (cards < items.length) this.dialogCursor = cards;
        } else this.dialogCursor = clamp(this.dialogCursor + 1);
        break;
      case "scroll":
        if (event.area === "cards" && cards > 0) {
          // A page of cards: the first card of the next (previous) page gets the cursor.
          const page = this.dialogVisibleCards(cards);
          const from = onCards ? this.dialogOffset : 0;
          this.dialogCursor = Math.max(0, Math.min(cards - 1, from + event.direction * page));
          this.dialogOffset = Math.max(0, Math.min(this.dialogCursor, Math.max(0, cards - page)));
          if (event.direction < 0) this.dialogCursor = this.dialogOffset;
          return null;
        }
        if (event.area === "rows" && items.length > cards) {
          const button = onCards ? 0 : this.dialogCursor - cards;
          this.dialogCursor = cards + Math.max(0, Math.min(items.length - cards - 1, button + event.direction * this.dialogButtonRows));
        }
        break;
      case "confirm":
        return this.pickDialog(items[this.dialogCursor]);
      case "select":
        this.dialogCursor = clamp(event.row);
        return event.confirm ? this.pickDialog(items[this.dialogCursor]) : null;
      case "cancel": {
        const pass = items.findIndex((i) => i.kind === "button" && PASS_LIKE.test(i.items[0]!.option.action.type));
        if (pass >= 0) this.dialogCursor = pass;
        break;
      }
      case "toggleLog":
      case "tabNext":
      case "tabPrev":
        this.dialogHidden = true;
        break;
      case "allActions":
        this.openAllList();
        break;
      default:
        break;
    }
    // Keep the focused card inside the visible window of the card rows.
    const per = this.dialogVisibleCards(cards);
    if (this.dialogCursor < cards) {
      if (this.dialogCursor < this.dialogOffset) this.dialogOffset = this.dialogCursor;
      if (this.dialogCursor >= this.dialogOffset + per) this.dialogOffset = this.dialogCursor - per + 1;
    }
    return null;
  }

  private pickDialog(item: DialogItem | undefined): StepResult | null {
    // An RS-580 pile: open its cards (or close them when it is the open one).
    if (item?.kind === "card" && item.pile !== undefined) {
      const piles = this.state().pendingEffectChoice?.deckPiles;
      if (piles) this.pileOpen = this.openPile() === item.pile ? null : { key: pileKey(piles), index: item.pile };
      return null;
    }
    if (!item || item.items.length === 0) return null;
    const title = item.kind === "card" ? this.instanceName(item.id) : buttonText(item);
    return this.runItems(item.items, title);
  }

  private dispatchPopup(mode: Extract<Mode, { kind: "popup" }>, event: LogicalInput): StepResult | null {
    switch (event.type) {
      case "prev":
        mode.cursor.move(-1);
        return null;
      case "next":
        mode.cursor.move(1);
        return null;
      case "scroll":
        mode.cursor.page(event.direction);
        return null;
      case "confirm":
        return this.runVerb(mode.verbs[mode.cursor.index]!);
      case "select": {
        const index = mode.cursor.rowToIndex(event.row);
        if (index < 0) return null;
        mode.cursor.index = index;
        return event.confirm ? this.runVerb(mode.verbs[index]!) : null;
      }
      case "cancel":
        this.mode = { kind: "board" };
        return null;
      case "menu":
        this.mode = { kind: "board" };
        return this.endPhase();
      case "allActions":
        this.openAllList();
        return null;
      case "focusTile": {
        // The battle-entry popup leaves the attack targets lit on the board: a tap on one attacks it.
        const row = this.rows[event.row];
        const id = row?.tiles[(this.offsets.get(row.key) ?? 0) + event.slot]?.instanceId;
        // Pointing at a card (mouse hover) shows it in the detail panel and keeps the popup.
        if ((mode.entry || mode.start) && !event.open) {
          if (id) this.setFocus(event.row, (this.offsets.get(row!.key) ?? 0) + event.slot);
          return null;
        }
        const attacks = mode.entry && id ? this.attackItems(mode.entry, id) : [];
        if (attacks.length > 0) return this.runItems(attacks, this.instanceName(id!));
        this.mode = { kind: "board" };
        return this.dispatchBoard(event);
      }
      default:
        return null;
    }
  }

  private attackItems(attackerId: string, defenderId: string): MenuItem[] {
    return this.allItems().filter((item) => {
      const a = item.option.action;
      return a.type === "battle" && a.attackerInstanceId === attackerId && a.defenderInstanceId === defenderId;
    });
  }

  private dispatchList(mode: Extract<Mode, { kind: "list" }>, event: LogicalInput): StepResult | null {
    switch (event.type) {
      case "prev":
        mode.cursor.move(-1);
        return null;
      case "next":
        mode.cursor.move(1);
        return null;
      case "pagePrev":
        mode.cursor.page(-1);
        return null;
      case "pageNext":
        mode.cursor.page(1);
        return null;
      case "scroll":
        mode.cursor.page(event.direction);
        return null;
      case "confirm":
        return this.execute(mode.items[mode.cursor.index]!);
      case "select": {
        const index = mode.cursor.rowToIndex(event.row);
        if (index < 0) return null;
        mode.cursor.index = index;
        return event.confirm ? this.execute(mode.items[index]!) : null;
      }
      case "cancel":
        this.mode = { kind: "board" };
        return null;
      default:
        return null;
    }
  }

  private dispatchTarget(mode: Extract<Mode, { kind: "target" }>, event: LogicalInput): StepResult | null {
    const step = (delta: number) => {
      mode.cursor = (mode.cursor + delta + mode.targets.length) % mode.targets.length;
      const t = mode.targets[mode.cursor]!;
      this.setFocus(t.row, t.index);
    };
    switch (event.type) {
      case "prev":
      case "pagePrev":
        step(-1);
        return null;
      case "next":
      case "pageNext":
        step(1);
        return null;
      case "confirm": {
        const t = mode.targets[mode.cursor]!;
        return this.runItems(t.items, this.instanceName(t.id));
      }
      case "focusTile": {
        const row = this.rows[event.row];
        if (!row) return null;
        const id = row.tiles[(this.offsets.get(row.key) ?? 0) + event.slot]?.instanceId;
        const t = mode.targets.find((x) => x.id === id);
        if (!t) {
          this.mode = { kind: "board" };
          return null;
        }
        return this.runItems(t.items, this.instanceName(t.id));
      }
      case "cancel":
        this.mode = { kind: "board" };
        return null;
      default:
        return null;
    }
  }

  private moveRow(direction: 1 | -1): void {
    const slot = this.focusIndex - (this.offsets.get(this.rows[this.focusRow]?.key ?? "") ?? 0);
    for (let row = this.focusRow + direction; row >= 0 && row < this.rows.length; row += direction) {
      const target = this.rows[row]!;
      if (target.tiles.length === 0) continue;
      const offset = this.offsets.get(target.key) ?? 0;
      this.setFocus(row, offset + slot);
      return;
    }
  }

  // ------------------------------------------------------------ view helpers

  private cardName(cardId: string): string {
    return this.state().definitions[cardId]?.name ?? cardId;
  }

  /** The card id of an instance on the board, for a popup about it (undefined when not found). */
  private instanceCardId(id: string): string | undefined {
    return locateInstance(this.state(), id)?.card.cardId;
  }

  private instanceName(id: string): string {
    const at = locateInstance(this.state(), id);
    return at ? this.cardName(at.card.cardId) : id;
  }

  private dialogRect(): Rect {
    const b = this.geometry.board;
    return { x: b.x + 4, y: b.y + 18, w: b.w - 8, h: 0 };
  }

  /** Card size in the selection window. */
  private dialogTile(): { tileW: number; tileH: number; tileGap: number } {
    return this.geometry.dialogTile ?? this.geometry;
  }

  /** Cards the selection window shows at once: rows of cards while the board has room (a phone shows few per row). */
  private dialogVisibleCards(count: number): number {
    const per = this.dialogCardsPerRow();
    const g = this.geometry;
    const rowH = this.dialogTile().tileH + g.lineHeight + 2;
    // 問いが3行以上に折り返すとき（「…」で切らない。2026-12-02）は、その分カードの段を減らす。
    const extra = Math.max(0, this.dialogQuestionLines(this.pendingView()).length - 2);
    const room = g.board.y + g.board.h - this.dialogRect().y - g.lineHeight * (6 + extra + this.dialogEffectLines());
    const rows = Math.max(1, Math.min(3, Math.ceil(count / per), Math.floor(room / rowH)));
    return per * rows;
  }

  /**
   * The selection window's question, wrapped to its width. Never cut with 「…」: a cut title lost what it asked
   * (「（最後の番号が一番下）」 after the deck owner note, 2026-12-02), so it takes three or more lines when it needs them.
   */
  private dialogQuestionLines(pending: { title: string } | null): string[] {
    if (!pending) return ["選択"];
    return wrapText(pending.title, { fontPx: this.geometry.fontPx, maxWidthPx: this.dialogRect().w - 8 });
  }

  /** Lines of effect text the selection window shows: a few on the Vita, more where the board is tall. */
  private dialogEffectLines(): number {
    const g = this.geometry;
    return Math.max(2, Math.min(6, Math.floor(g.board.h / g.lineHeight / 5)));
  }

  private dialogCardsPerRow(): number {
    return Math.max(1, Math.floor((this.dialogRect().w - 8 + this.dialogTile().tileGap) / (this.dialogTile().tileW + this.dialogTile().tileGap)));
  }

  /** Name, one-line stats, text, and the wiki-style attribute lines (cardFieldLines). */
  private detailFor(cardId: string | null, hidden = false): { name: string; stats: string; text: string; fields: string[] } {
    const empty = { name: "", stats: "", text: "", fields: [] as string[] };
    if (hidden) return { ...empty, name: "裏向きのカード" };
    if (!cardId) return empty;
    const def = this.state().definitions[cardId];
    if (!def) return { ...empty, name: cardId };
    // The kind as printed (Sユニット, Mビークル, オペレーション) carries the size.
    const stats = [
      cardKindLabel(def),
      def.powerCost !== undefined ? `P${def.powerCost}` : "",
      def.bp !== undefined ? `BP${def.bp}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return { name: def.name, stats: `${def.id} ${stats}`, text: effectParagraphs(def.text ?? ""), fields: cardFieldLines(def) };
  }

  private boxRows(cursor: ListCursor, labels: string[], top: number, x: number, w: number, wrap: WrapOptions): MenuRowView[] {
    const rowH = menuRowHeight(this.geometry);
    const rows: MenuRowView[] = [];
    for (let r = 0; r < cursor.rows; r++) {
      const index = cursor.rowToIndex(r);
      if (index < 0) break;
      rows.push({
        text: fitLineKeepTail(labels[index]!, wrap),
        selected: index === cursor.index,
        rect: { x, y: top + r * rowH, w, h: rowH },
      });
    }
    return rows;
  }

  // ------------------------------------------------------------ view

  view(): GuiView {
    this.sync();
    const g = this.geometry;
    const state = this.state();
    const mode = this.mode;
    const reveal = this.revealOpen;
    const dialogShown = this.dialogShown() && !reveal;
    const dialogItems = this.dialogActive() ? this.dialogItems() : [];
    const targetIds = new Set<string>(
      mode.kind === "target"
        ? mode.targets.map((t) => t.id)
        : dialogItems.flatMap((i) => (i.kind === "card" ? [i.id] : [])),
    );
    const targeting = mode.kind === "target";
    const swapFromId = swapSourceInstanceId(state);

    const rows: GuiRowView[] = this.rows.map((row, r) => {
      const offset = this.offsets.get(row.key) ?? 0;
      const visible = row.tiles.slice(offset, offset + rowFit(g, r, row.tiles, offset));
      const rects = rowTileRects(g, r, visible);
      return {
        key: row.key,
        zone: row.zone,
        rect: g.rows[r]!,
        active: r === this.focusRow && !dialogShown,
        tiles: visible.map((tile, slot) => {
          const focused = !dialogShown && r === this.focusRow && offset + slot === this.focusIndex;
          const rect = rects[slot]!;
          const raised = focused && row.zone === "hand";
          return {
            ...tile,
            rect: raised ? { ...rect, y: rect.y - 3 } : rect,
            focused,
            targetable: targetIds.has(tile.instanceId),
            dimmed: targeting && !targetIds.has(tile.instanceId),
            raised,
            ...(swapFromId && tile.instanceId === swapFromId ? { swapFrom: true } : {}),
          };
        }),
        moreLeft: offset,
        moreRight: Math.max(0, row.tiles.length - offset - visible.length),
      };
    });

    const wrapDetail: WrapOptions = { fontPx: g.fontPx, maxWidthPx: g.detailTextWidth };

    // --- selection window
    let dialog: GuiDialogView | undefined;
    const focused = this.focusedTile();
    let detailCard: { cardId: string | null; hidden: boolean } = {
      cardId: focused?.cardId ?? null,
      hidden: focused?.kind === "hidden",
    };
    const pickPlan = dialogShown ? this.namePickPlan() : null;
    if (pickPlan) {
      // カード名を宣言する窓（XG2-011・XG4-031）: 見出しとボタンを namePickPlan の配置で。
      const base = this.dialogRect();
      this.dialogButtonRows = pickPlan.items.length;
      dialog = {
        rect: { ...base, h: pickPlan.bottom - base.y },
        titleLines: pickPlan.lines,
        cards: [],
        buttons: pickPlan.rows.map((row, i) => ({ ...row, selected: i === this.dialogCursor })),
        buttonOffset: 0,
        moreLeft: 0,
        moreRight: 0,
        marks: [],
      };
      detailCard = { cardId: state.pendingEffectChoice?.sourceCardId ?? null, hidden: false };
    } else if (dialogShown) {
      const base = this.dialogRect();
      const pending = this.pendingView();
      const wrap: WrapOptions = { fontPx: g.fontPx, maxWidthPx: base.w - 8 };
      // Every line of the (wrapped) question is accent; only the source card line is dim.
      const questionLines = this.dialogQuestionLines(pending);
      const titleTexts = [...questionLines, ...(pending?.source ? [fitLine(`カード: ${pending.source}`, wrap)] : [])];
      // What the effect does, so a lone 「使う / 選ばない」 says what it asks (the side panel is off on a phone).
      const effectTexts = pending?.detail ? wrapText(pending.detail, { ...wrap, maxLines: this.dialogEffectLines() }) : [];
      let y = base.y + 4;
      const titleLines: PanelLine[] = [
        ...titleTexts.map((text, i) => ({ text, tone: (i < questionLines.length ? "accent" : "dim") as PanelTone })),
        ...effectTexts.map((text) => ({ text, tone: "body" as PanelTone })),
      ].map((line) => {
        const placed = { ...line, rect: { x: base.x + 4, y, w: base.w - 8, h: g.lineHeight } };
        y += g.lineHeight;
        return placed;
      });
      const cardItems = dialogItems.filter((i): i is Extract<DialogItem, { kind: "card" }> => i.kind === "card");
      const buttonItems = dialogItems.filter((i) => i.kind === "button");
      const per = this.dialogCardsPerRow();
      const visible = this.dialogVisibleCards(cardItems.length);
      const cards: GuiDialogView["cards"] = [];
      const marks: ScrollMark[] = [];
      const t = this.dialogTile();
      const fitTile = { fontPx: g.fontPx, maxWidthPx: t.tileW - 4, wholeSub: g.compact };
      const orderChoice = state.pendingEffectChoice?.deckOrderMeta ? state.pendingEffectChoice : undefined;
      // 選んだ順で結果が変わる選択（orderedPicks: RS-108 出す順番など）のチェックは、チェックのかわりに選んだ順の番号（2026-11-21）。
      const orderedChecks = this.checkMode() && state.pendingEffectChoice?.orderedPicks ? this.checkDraft().numbered : null;
      const orderOf = (id: string) => (orderedChecks ?? orderChoice?.selectedInstanceIds ?? []).indexOf(id) + 1;
      const checked = new Set(this.activeVariant() ? this.variantChecked : this.checkMode() && !orderedChecks ? this.checkDraft().picks : []);
      // 選べるカードと一緒に出る、見るだけのカード（「自軍山札を見て…」の山札の残りなど）は「対象外」。選べるカードが
      // ない窓のうち、山札の上の1枚を見て上か下かを選ぶ窓では、見ているカードが「選択対象」。「自軍山札を見て…を選び」で
      // 選べるカードがない窓（engine rules/deckLook.ts、XG3-063 ドレイクMF【キャストオフ】でドレイクRFがない）は山札が
      // 見えるだけなので、全部「対象外」。答えが「選ばない」だけの窓（RS-667 ジャン・ボエールで炎神のMユニットがない。
      // 山札は viewedInstanceIds で見せる）も同じ。
      const deckLook = new Set(state.pendingEffectChoice?.deckLookInstanceIds ?? []);
      const anyPickable = cardItems.some((i) => i.items.length > 0);
      const noAnswer = !buttonItems.some((b) => b.items.some((i) => !PASS_LIKE.test(i.option.action.type)));
      const viewNoteOf = (id: string) => (anyPickable || noAnswer || deckLook.has(id) ? "対象外" : "選択対象");
      // 選べるカードの下: 山札から選ぶ窓（「自軍山札を見て…を選び」）は「選択可能」、山札に戻す順番の窓は「選択対象」、
      // ほかはカードのある場所（自バトル など）。
      // デンジ犬アイシーで山札から補う素材（engine rules/legend1/icyLastResort.ts。手続きの間だけラッシュエリアに置いてある）は「自山札」。
      const pickCaption = (at: { player: string; zone: string; card: { icyPhantomDeckIndex?: number } }) =>
        at.card.icyPhantomDeckIndex !== undefined ? "自山札" : orderChoice ? "選択対象" : at.zone === "deck" ? "選択可能" : `${at.player === HUMAN ? "自" : "敵"}${zoneLabel(at.zone)}`;
      // 自軍と敵軍の山札のカードが1つの窓に並ぶとき（RS-387 の山札の下に戻す順番など）は、山札のカードの下に「自山札」「敵山札」
      // （2026-12-02 XG2-048 の横展開）。片方だけなら窓の題が「（敵軍山札のカード）」などと言う。
      const deckSides = new Set(cardItems.map((i) => locateInstance(state, i.id)).filter((at) => at?.zone === "deck").map((at) => at!.player));
      const sideCaption = (at: { player: string; zone: string }) => (deckSides.size > 1 && at.zone === "deck" ? `${at.player === HUMAN ? "自" : "敵"}山札` : undefined);
      // RS-580【全てを飲み込む飢餓】: 2つの束を見て選ぶ窓では、カードの下にどちらの束か（束1・束2。ボタンと同じ呼び名）。
      const piles = state.pendingEffectChoice?.deckPiles;
      const pileCaption = (id: string) => (piles ? (piles[0].includes(id) ? "束1" : piles[1].includes(id) ? "束2" : undefined) : undefined);
      const openPile = this.openPile();
      const reactionCaption = new Map(reactionCards(state).map((c) => [c.id, c.caption]));
      let pileView: GuiDialogView["pileView"];
      if (cardItems.length > 0) {
        y += 2;
        const shown = cardItems.slice(this.dialogOffset, this.dialogOffset + visible);
        shown.forEach((item, slot) => {
          const at = locateInstance(state, item.id)!;
          const index = this.dialogOffset + slot;
          const rect = { x: base.x + 4 + (slot % per) * (t.tileW + t.tileGap), y: y + Math.floor(slot / per) * (t.tileH + g.lineHeight + 2), w: t.tileW, h: t.tileH };
          if (item.pile !== undefined && piles) {
            // One face-down card for the pile, captioned with its name and size (the buttons' 「束1（5枚）」).
            const name = pileName(item.pile, piles);
            // Under the card, 「束1 30枚」: 「束1（30枚）」 is wider than a tile and was cut (2026-12-17).
            const short = `束${item.pile + 1} ${piles[item.pile].length}枚`;
            const tile = cardTile(this.engine, state, CPU, "deck", at.card, fitTile);
            const isOpen = openPile === item.pile;
            cards.push({
              ...tile,
              rect,
              focused: index === this.dialogCursor,
              caption: clipLine(short, fitTile),
              label: short,
              pile: { index: item.pile, open: isOpen },
              captionRect: { x: rect.x, y: rect.y + rect.h, w: rect.w, h: g.lineHeight },
            });
            if (isOpen) pileView = { index: item.pile, title: `${name}の中身`, cardIds: piles[item.pile].map((id) => locateInstance(state, id)?.card.cardId ?? id), anchor: rect };
            if (index === this.dialogCursor) detailCard = { cardId: null, hidden: true };
            return;
          }
          const viewing = item.items.length === 0;
          const viewNote = reactionCaption.get(item.id) ?? pileCaption(item.id) ?? sideCaption(at) ?? viewNoteOf(item.id);
          // A card the human is looking at is face up to them, even from the enemy deck. So is a card of the enemy hand that the
          // choice lets them look at and pick (RS-185 カーナビック's counters: they were drawn face down, 2026-12-16 report).
          const pendingChoice = state.pendingEffectChoice;
          const seesHand = !!pendingChoice && pendingChoice.playerId === HUMAN && choiceSeesHandCard(state, pendingChoice, item.id);
          // So is an enemy deck card the choice offers, orders or shows (RS-293 ウォンタイガー's order window drew them face down,
          // 2026-12-20), and any deck card the human can pick in their own window (the window lists it from their legal moves).
          // ウラ向きのカード stays face down (cardTile), and nothing shows before 「オモテにしてもよい」 is answered (revealGate).
          const seesDeck =
            !!pendingChoice &&
            pendingChoice.playerId === HUMAN &&
            (choiceSeesDeckCard(state, pendingChoice, item.id) || (!viewing && at.zone === "deck" && !pendingChoice.revealGate));
          // 見ないで選ぶ相手の手札は、選べる枚数に達して選べなくなった残りも裏向きのまま（RS-594 ガンパード。2026-12-24）。
          const blindHand = !!pendingChoice && at.zone === "hand" && at.player !== HUMAN && !seesHand && !reactionCaption.has(item.id);
          // 場にある相手のカード（反応しているユニット）は、持ち主の側で今の BP・SP を出す（2027-01-01。自分の側で数えると元の数字になった）。
          const onField = at.zone === "battle" || at.zone === "rush";
          const tile = cardTile(this.engine, state, !onField && ((viewing && !blindHand) || seesHand || seesDeck) ? HUMAN : at.player, at.zone, at.card, fitTile, !viewing, false);
          cards.push({
            ...tile,
            rect,
            focused: index === this.dialogCursor,
            caption: clipLine(viewing ? viewNote : (sideCaption(at) ?? pickCaption(at)), fitTile),
            ...(viewing || at.zone === "deck" || orderChoice || at.card.icyPhantomDeckIndex !== undefined ? { label: viewing ? viewNote : (sideCaption(at) ?? pickCaption(at)) } : {}),
            ...(viewing ? { note: viewNote } : {}),
            // The number a card got in a deck-bottom order choice (1 = upper, the last = the very bottom).
            ...(orderOf(item.id) > 0 ? { order: orderOf(item.id), note: clipLine(`${orderOf(item.id)}番目`, fitTile) } : {}),
            // A card checked in a choose-any-number window (sent when 確定 is pressed).
            ...(checked.has(item.id) ? { checked: true, note: clipLine("✓選択中", fitTile) } : {}),
            captionRect: { x: rect.x, y: rect.y + rect.h, w: rect.w, h: g.lineHeight },
          });
          if (index === this.dialogCursor) detailCard = { cardId: tile.kind === "hidden" ? null : at.card.cardId, hidden: tile.kind === "hidden" };
        });
        y += Math.ceil(shown.length / per) * (t.tileH + g.lineHeight + 2);
        const moreRight = Math.max(0, cardItems.length - this.dialogOffset - visible);
        if (this.dialogOffset > 0 || moreRight > 0) {
          marks.push(...scrollMarks("cards", this.dialogOffset, moreRight, "枚", { x: base.x + 4, y, w: base.w - 8, h: g.lineHeight }));
          y += g.lineHeight + 2;
        }
      }
      const cursor = new ListCursor();
      // As many buttons as the board has room for (a number choice can offer 0〜9 and 選ばない), at least DIALOG_BUTTONS.
      const board = this.geometry.board;
      const rowH = menuRowHeight(g);
      // Never past the bottom of the screen (2026-12-24: on an iPhone SE in Safari, the third button under a long text was cut off).
      const onScreen = Math.max(1, Math.floor((g.height - y - g.lineHeight - 4) / rowH));
      const room = Math.min(onScreen, Math.max(DIALOG_BUTTONS, Math.floor((board.y + board.h - y - 8) / rowH)));
      // A line for the ▲▼ marks when the buttons don't all fit.
      cursor.reset(buttonItems.length, buttonItems.length > room ? room - 1 : room);
      this.dialogButtonRows = cursor.rows;
      const buttonCursor = this.dialogCursor - cardItems.length;
      if (buttonCursor >= 0) {
        cursor.index = buttonCursor;
        cursor.move(0);
      }
      const buttons = this.boxRows(cursor, buttonItems.map(buttonText), y, base.x + 4, base.w - 8, wrap).map(
        (row) => ({ ...row, selected: row.selected && buttonCursor >= 0 }),
      );
      y += buttons.length * rowH;
      const below = Math.max(0, buttonItems.length - cursor.offset - cursor.rows);
      if (cursor.offset > 0 || below > 0) {
        marks.push(...scrollMarks("rows", cursor.offset, below, "件", { x: base.x + 4, y, w: base.w - 8, h: g.lineHeight }));
        y += g.lineHeight;
      }
      y += 4;
      if (buttonCursor >= 0 || cardItems.length === 0) {
        const sourceId =
          (this.callPick ? locateInstance(state, this.callPick)?.card.cardId : undefined) ??
          state.pendingEffectChoice?.sourceCardId ??
          state.pendingCommandPayment?.sourceCardId ??
          null;
        detailCard = { cardId: sourceId, hidden: false };
      }
      dialog = {
        rect: { ...base, h: y - base.y },
        titleLines,
        cards,
        buttons,
        buttonOffset: cursor.offset,
        moreLeft: this.dialogOffset,
        moreRight: Math.max(0, cardItems.length - this.dialogOffset - visible),
        marks,
        ...(pileView ? { pileView } : {}),
      };
    }

    // --- reveal window: cards an effect turned face up, for both players to see
    if (reveal) {
      const base = this.dialogRect();
      const wrap: WrapOptions = { fontPx: g.fontPx, maxWidthPx: base.w - 8 };
      let y = base.y + 4;
      const titleLines: PanelLine[] = wrapText(revealSummary(state, reveal, this.session.labels), { ...wrap, maxLines: 2 }).map((text, i) => {
        const line = { text, tone: (i === 0 ? "accent" : "dim") as PanelTone, rect: { x: base.x + 4, y, w: base.w - 8, h: g.lineHeight } };
        y += g.lineHeight;
        return line;
      });
      const per = this.dialogCardsPerRow();
      const shown = reveal.cards.slice(0, this.dialogVisibleCards(reveal.cards.length));
      const t = this.dialogTile();
      const fitTile = { fontPx: g.fontPx, maxWidthPx: t.tileW - 4, wholeSub: g.compact };
      y += 2;
      const cards: GuiDialogView["cards"] = shown.map((card, slot) => {
        const tile = cardTile(this.engine, state, HUMAN, "revealed", { instanceId: card.instanceId, cardId: card.cardId } as never, fitTile, false, false);
        const rect = { x: base.x + 4 + (slot % per) * (t.tileW + t.tileGap), y: y + Math.floor(slot / per) * (t.tileH + g.lineHeight + 2), w: t.tileW, h: t.tileH };
        const note = revealDestination(card.destination);
        return { ...tile, rect, focused: slot === 0, caption: clipLine(note, fitTile), note, captionRect: { x: rect.x, y: rect.y + rect.h, w: rect.w, h: g.lineHeight } };
      });
      if (shown[0]) detailCard = { cardId: shown[0].cardId, hidden: false };
      y += Math.ceil(shown.length / per) * (t.tileH + g.lineHeight + 2);
      const buttons: MenuRowView[] = [{ text: "閉じる", selected: true, rect: { x: base.x + 4, y, w: base.w - 8, h: g.lineHeight } }];
      y += g.lineHeight + 4;
      dialog = { rect: { ...base, h: y - base.y }, titleLines, cards, buttons, buttonOffset: 0, moreLeft: 0, moreRight: Math.max(0, reveal.cards.length - shown.length), marks: [] };
    }

    if (this.inspectCardId && !reveal && !dialogShown) detailCard = { cardId: this.inspectCardId, hidden: false };

    // --- detail panel (left)
    const detailLines: PanelLine[] = [];
    let detailArt: GuiView["detailArt"];
    let lineY = g.detail.y + 3;
    let textX = g.detail.x + 4;
    let textW = g.detail.w - 6;
    const detailBottom = g.detail.y + g.detail.h - 2;
    let detailClipped = false;
    const pushDetail = (tone: PanelTone, texts: string[]) => {
      for (const text of texts) {
        if (lineY + g.lineHeight > detailBottom) {
          detailClipped = true;
          return;
        }
        detailLines.push({ text, tone, rect: { x: textX, y: lineY, w: textW, h: g.lineHeight } });
        lineY += g.lineHeight;
      }
    };
    let detailFull: GuiView["detailFull"];
    if (this.showLog && !dialogShown) {
      const lines = this.wrappedLog(wrapDetail);
      // One line for the heading, the rest for the log; scrolled back by logBack lines from the newest.
      const fit = Math.max(1, Math.min(g.detailLines, Math.floor((detailBottom - lineY) / g.lineHeight)) - 1);
      this.logBack = Math.max(0, Math.min(this.logBack, lines.length - fit));
      this.logShape = { total: lines.length, fit };
      const end = lines.length - this.logBack;
      const start = Math.max(0, end - fit);
      const marks = [start > 0 ? `▲${start}行` : "", this.logBack > 0 ? `▼${this.logBack}行` : ""].filter(Boolean).join(" ");
      pushDetail("dim", [marks ? `── ログ ${marks} ──` : "── ログ ──"]);
      // The turn banners (「━━ ターン5：CPUのターン ━━」) stand out from the rest.
      for (const line of lines.slice(start, end)) pushDetail(line.startsWith("━━") ? "accent" : "body", [line]);
    } else {
      const { name, stats, text, fields } = this.detailFor(detailCard.cardId, detailCard.hidden);
      const def = detailCard.cardId && !detailCard.hidden ? this.state().definitions[detailCard.cardId] : undefined;
      detailClipped = false;
      let beside = false;
      if (this.cardArt && (detailCard.cardId || detailCard.hidden)) {
        // Card image on the left, its stats one per line beside it. A wide,
        // short panel (phone portrait) puts all of the text beside the image.
        beside = isWideDetail(g.detail);
        const artW = beside ? detailArtWidth(g.detail) : Math.round(g.detail.w * 0.5);
        const rect = { x: g.detail.x + 4, y: g.detail.y + 4, w: artW, h: Math.round((artW * 190) / 130) };
        detailArt = { cardId: detailCard.cardId ?? "", hidden: detailCard.hidden, rect };
        const sideX = rect.x + rect.w + 4;
        const sideW = g.detail.x + g.detail.w - sideX - 2;
        if (beside) {
          textX = sideX;
          textW = sideW;
          lineY = rect.y;
          const wrapSide: WrapOptions = { ...wrapDetail, maxWidthPx: sideW };
          if (name) pushDetail("head", wrapText(name, { ...wrapSide, maxLines: 1 }));
          if (stats) pushDetail("dim", wrapText(stats, { ...wrapSide, maxLines: 1 }));
          if (text) pushDetail("body", wrapText(text, wrapSide));
        } else {
          // Beside the image: the number; under it the name, the wiki-style attributes (the kind, Sユニット,
          // Mビークル, オペレーション, first, above the categories) and the text.
          const tokens = def ? [def.id] : stats ? stats.split(" ") : [];
          tokens.slice(0, Math.floor(rect.h / g.lineHeight)).forEach((token, i) => {
            detailLines.push({
              text: fitLine(token, { fontPx: g.fontPx, maxWidthPx: sideW }),
              tone: i === 0 ? "dim" : "body",
              rect: { x: sideX, y: rect.y + i * g.lineHeight, w: sideW, h: g.lineHeight },
            });
          });
          lineY = rect.y + rect.h + 3;
          if (name) pushDetail("head", wrapText(name, { ...wrapDetail, maxLines: 2 }));
          for (const field of fields) pushDetail("dim", wrapText(field, wrapDetail));
          if (text) pushDetail("body", wrapText(text, wrapDetail));
        }
      } else {
        if (name) pushDetail("head", wrapText(name, { ...wrapDetail, maxLines: 2 }));
        if (stats) pushDetail("dim", wrapText(stats, { ...wrapDetail, maxLines: 2 }));
        if (text) pushDetail("body", wrapText(text, wrapDetail));
      }
      // A phone's short panel leaves out the attributes, and a long text may not fit: the last
      // line says the whole card can be opened (the shell shows `detailFull`).
      if (this.cardArt && def && (detailClipped || beside)) {
        const hint = detailClipped ? "▼ タップで全文" : "▼ タップで詳細";
        if (!detailClipped) pushDetail("accent", [hint]);
        const last = detailLines[detailLines.length - 1];
        if (last && last.text !== hint) detailLines[detailLines.length - 1] = { ...last, text: hint, tone: "accent" };
        detailFull = { name, fields, text };
      }
    }

    // --- popup / list
    let popup: GuiBox | undefined;
    let list: GuiBox | undefined;
    if (mode.kind === "popup") {
      // Fit the widest row, between a small card-sized popup and the whole board.
      const info = mode.cardId ? popupCardInfo(state.definitions[mode.cardId]) : [];
      const widest = Math.max(...[mode.title, ...info.slice(0, 1), ...mode.verbs.map((v) => v.label)].map((t) => measureText(t, g.fontPx)));
      const w = Math.min(g.board.w, Math.max(info.length > 0 ? 200 : 110, Math.ceil(widest) + 12));
      const rowsShown = Math.min(mode.verbs.length, POPUP_ROWS);
      const more = mode.verbs.length > POPUP_ROWS ? 1 : 0;
      const rowH = menuRowHeight(g);
      const infoH = info.length * g.lineHeight;
      const h = g.lineHeight + infoH + (rowsShown + more) * rowH + 4;
      const a = mode.anchor;
      const below = a.y + a.h + 2;
      const above = a.y - h - 2;
      const y = a.y < g.board.y + g.board.h / 2 || mode.entry ? Math.min(below, g.footer.y - h) : Math.max(g.board.y, above);
      // Inside the screen too (the web frame reaches 14 px past the rect): a phone's side column can reach past its right edge.
      const x = Math.max(g.board.x, Math.min(a.x, g.side.x + g.side.w - w - 2, g.width - w - 16));
      const wrap: WrapOptions = { fontPx: g.fontPx, maxWidthPx: w - 8 };
      popup = {
        rect: { x, y, w, h },
        title: fitLine(mode.title, wrap),
        titleRect: { x: x + 4, y: y + 2, w: w - 8, h: g.lineHeight },
        rows: this.boxRows(mode.cursor, mode.verbs.map((v) => v.label), y + 2 + g.lineHeight + infoH, x + 4, w - 8, wrap),
        marks: boxMarks(mode.cursor, { x: x + 4, y: y + 2 + g.lineHeight + infoH + rowsShown * rowH, w: w - 8, h: rowH }),
        ...(info.length > 0
          ? {
              info: info.map((text, i) => ({
                text: fitLine(text, wrap),
                tone: (i === 0 ? "body" : "dim") as PanelTone,
                rect: { x: x + 4, y: y + 2 + g.lineHeight * (i + 1), w: w - 8, h: g.lineHeight },
              })),
            }
          : {}),
      };
    } else if (mode.kind === "list" && mode.grouped) {
      const b = g.board;
      const x = b.x + 4;
      const w = b.w - 8;
      const laid = this.groupedLayout(mode, x + 4, w - 8);
      const more = mode.items.length > mode.cursor.rows ? 1 : 0;
      const rowH = menuRowHeight(g);
      const h = g.lineHeight + (laid.lines + more) * rowH + 6;
      const rect = { x, y: Math.max(b.y + 2, b.y + Math.floor((b.h - h) / 2)), w, h };
      const top = rect.y + 3 + g.lineHeight;
      const down = (r: Rect): Rect => ({ ...r, y: r.y + top });
      list = {
        rect,
        title: fitLine(`${mode.title} ${mode.cursor.index + 1}/${mode.items.length}`, { fontPx: g.fontPx, maxWidthPx: w - 8 }),
        titleRect: { x: x + 4, y: rect.y + 3, w: w - 8, h: g.lineHeight },
        rows: laid.rows.map((row) => ({ ...row, rect: down(row.rect) })),
        groups: laid.groups.map((group) => ({ ...group, rect: down(group.rect), nameRect: down(group.nameRect) })),
        marks: boxMarks(mode.cursor, { x: x + 4, y: top + laid.lines * rowH, w: w - 8, h: rowH }),
      };
    } else if (mode.kind === "list") {
      const b = g.board;
      const rowsShown = Math.min(mode.items.length, mode.cursor.rows);
      const more = mode.items.length > mode.cursor.rows ? 1 : 0;
      const rowH = menuRowHeight(g);
      const h = g.lineHeight + (rowsShown + more) * rowH + 6;
      const rect = { x: b.x + 4, y: Math.max(b.y + 2, b.y + Math.floor((b.h - h) / 2)), w: b.w - 8, h };
      const wrap: WrapOptions = { fontPx: g.fontPx, maxWidthPx: rect.w - 8 };
      list = {
        rect,
        title: fitLine(`${mode.title} ${mode.cursor.index + 1}/${mode.items.length}`, wrap),
        titleRect: { x: rect.x + 4, y: rect.y + 3, w: rect.w - 8, h: g.lineHeight },
        rows: this.boxRows(mode.cursor, mode.labels, rect.y + 3 + g.lineHeight, rect.x + 4, rect.w - 8, wrap),
        marks: boxMarks(mode.cursor, { x: rect.x + 4, y: rect.y + 3 + g.lineHeight + rowsShown * rowH, w: rect.w - 8, h: rowH }),
      };
    }

    // --- side column and hints
    const primary = this.primaryItem();
    const endEnabled = primary !== undefined;
    const endsPhase = primary?.option.action.type === "end_phase";
    const phaseLabel = PHASE_LABELS[state.phase] ?? state.phase;
    const mustEnter = mode.kind === "board" && !dialogShown ? this.mandatoryEntryNames() : [];
    const footer =
      mode.kind === "target"
        ? `${mode.prompt}（十字:切替 ○:決定 ×:やめる）`
        : mode.kind === "popup" || mode.kind === "list"
          ? "↑↓:選ぶ ○:決定 ×:閉じる"
          : dialogShown
            ? "十字:選ぶ ○:決定 ×:パスへ L:盤面を見る △:全操作"
            : this.dialogActive()
              ? "盤面を確認中（L / × / R で選択ウィンドウに戻る）"
              : !this.humanActive()
                ? this.session.waitingText()
                : mustEnter.length > 0
                  ? `「可能なら出る」ユニットを出すまで終われません: ${mustEnter.join("・")}`
                  : "十字:カード ○:操作 R:フェイズ終了 ×:全体 L:ログ △:全操作";

    return {
      geometry: g,
      topBar: fitLine(topBarText(state, this.session.labels), { fontPx: g.fontPx, maxWidthPx: g.width * 0.4 }),
      topBarFull: topBarText(state, this.session.labels),
      turnMine: turnPlayer(state) === HUMAN,
      toast: this.toastFrames > 0 ? fitLine(this.toastText, { fontPx: g.fontPx, maxWidthPx: g.width * 0.58 }) : "",
      phases: PHASE_ORDER.map((phase, i) => ({ label: PHASE_LABELS[phase] ?? phase, active: phase === state.phase, rect: g.phaseRects[i]! })),
      endButton: {
        lines: endEnabled
          ? endsPhase
            ? [clipLine(phaseLabel, { fontPx: g.fontPx, maxWidthPx: g.endButton.w - 2 }), "終了", "R"]
            : [...wrapText(primary!.option.label, { fontPx: g.fontPx, maxWidthPx: g.endButton.w - 2 }).slice(0, 2), "R"]
          : state.activePlayer === CPU
            ? [this.session.labels[CPU], "の番", ""]
            : mustEnter.length > 0
              ? ["出す", "ユニット", "R"]
              : ["", "×:操作", ""],
        enabled: endEnabled || mustEnter.length > 0,
        rect: g.endButton,
        ...(endsPhase ? { endsPhase } : {}),
      },
      strips: [
        fitStrip(playerStrip(this.engine, state, CPU, g.spelledStrip, this.session.labels), g, g.strips[0].w),
        fitStrip(playerStrip(this.engine, state, HUMAN, g.spelledStrip, this.session.labels), g, g.strips[1].w),
      ],
      rows,
      detailLines,
      detailArt,
      detailFull,
      popup,
      list,
      dialog,
      footer: fitLine(footer, { fontPx: g.fontPx, maxWidthPx: g.footer.w - 8 }),
      footerAccent: mode.kind === "target" || dialogShown || mustEnter.length > 0,
      menuOpen: mode.kind !== "board" || dialogShown || !!reveal,
      battleEntry: mode.kind === "popup" && !!mode.entry,
      startPhase: mode.kind === "popup" && !!mode.start,
      logShown: this.showLog && !dialogShown,
    };
  }
}

/** "▲ 前へ（3件）" on the left and "▼ 次へ（5件）" on the right of one line, for what is hidden above and below. */
function scrollMarks(area: ScrollMark["area"], above: number, below: number, unit: string, line: Rect): ScrollMark[] {
  const half = Math.floor(line.w / 2);
  const marks: ScrollMark[] = [];
  if (above > 0) marks.push({ text: `▲ 前へ（${above}${unit}）`, rect: { ...line, w: half - 2 }, area, direction: -1 });
  if (below > 0) marks.push({ text: `▼ 次へ（${below}${unit}）`, rect: { ...line, x: line.x + half + 2, w: line.w - half - 2 }, area, direction: 1 });
  return marks;
}

/** The ▲▼ marks under a menu's rows, for the rows its cursor keeps out of view (tapped, they page it). */
export function boxMarks(cursor: ListCursor, line: Rect): ScrollMark[] {
  return scrollMarks("rows", cursor.offset, Math.max(0, cursor.count - cursor.offset - cursor.rows), "件", line);
}

/**
 * Labels of a verb's variants without the start they all share (card name,
 * verb), cut at the last bracket or separator inside it:
 * "コマンドを支払って使う: A / B（種類:カテゴリ・捨札）" → "（種類:カテゴリ・捨札）".
 */
export function variantLabels(labels: string[]): string[] {
  if (labels.length < 2) return labels;
  let common = labels[0]!;
  for (const label of labels) {
    let n = 0;
    while (n < common.length && n < label.length && common[n] === label[n]) n++;
    common = common.slice(0, n);
  }
  const at = (sep: string, skip: number) => {
    const i = common.lastIndexOf(sep);
    return i < 0 ? -1 : i + skip;
  };
  const cut = Math.max(at("（", 0), at(": ", 1), at(" / ", 2));
  if (cut <= 0) return labels;
  const short = labels.map((label) => label.slice(cut).trim());
  // Rows that still read the same get their cards' places added (placeDuplicates).
  return short.some((label) => label.length === 0) || new Set(short).size < new Set(labels).size ? labels : short;
}

/**
 * What a card's popup shows under its name: 「必要パワー0 ・ BP1000 ・ S ・ WB」, then the first line of its effect.
 * Only the parts a card has; nothing for an unknown card.
 */
/**
 * One card's verb buttons when they don't fit on its line: the end they all share goes, with the particle
 * before it (「パワーにチャージ」「コマンドにチャージ」 → 「パワー」「コマンド」). Unchanged when nothing
 * sensible is shared or two would then read the same.
 */
export function dropSharedEnd(verbs: string[]): string[] {
  if (verbs.length < 2) return verbs;
  let n = 0;
  const shortest = Math.min(...verbs.map((v) => v.length));
  while (n < shortest && verbs.every((v) => v[v.length - 1 - n] === verbs[0]![verbs[0]!.length - 1 - n])) n++;
  if (n < 2) return verbs;
  const short = verbs.map((v) => v.slice(0, v.length - n).replace(/[にへをで]$/, "").trim());
  return short.some((v) => v.length < 2) || new Set(short).size < new Set(verbs).size ? verbs : short;
}

export function popupCardInfo(def: GameState["definitions"][string] | undefined): string[] {
  if (!def) return [];
  const categories = ([] as string[]).concat(def.category ?? []);
  const stats = [
    cardKindLabel(def),
    def.powerCost !== undefined && def.powerCost !== null ? `必要パワー${def.powerCost}` : "",
    def.bp !== undefined && def.bp !== null ? `BP${def.bp}` : "",
    categories.join("/"),
  ].filter(Boolean);
  const effect = effectParagraphs(def.text ?? "").split("\n")[0]?.trim() ?? "";
  return [stats.join(" ・ "), effect].filter(Boolean);
}

/**
 * A popup row without the card name its title already shows. Only the whole
 * name goes: "ラッシュ: アバレッドAM / アバレッド" on アバレッド's popup stays as is.
 */
export function dropCardName(label: string, name: string): string {
  const at = label.indexOf(`: ${name}`);
  if (at < 0) return label;
  const end = at + 2 + name.length;
  if (end < label.length && !/[\s（(→/]/.test(label[end]!)) return label;
  return (label.slice(0, at) + label.slice(end)).trim() || label;
}

/** The field unit an open morph / kamen ride choice swaps out (the card picked in the window takes its place). */
export function swapSourceInstanceId(state: GameState): string | undefined {
  const choice = state.pendingEffectChoice;
  if (!choice) return undefined;
  if (choice.effectId === "morph_replacement") return state.pendingMorph?.activeMorphUnitInstanceId ?? choice.sourceInstanceId;
  if (choice.effectId === "kamen_ride_morph") return choice.sourceInstanceId;
  return undefined;
}
