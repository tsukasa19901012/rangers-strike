// PocketJS web shell over @rangers-strike/client-core.
// - input: mouse / pen / touch arrive from the host page over the overlay
//   service channel. Title and result screens use focusable views (hover =
//   focus, click = onPress); the match and deck builder hit-test the raw
//   position against the core's rectangles. Keys arrive as console buttons.
// - view: one component per screen draws the core's view model.
// The game logic (legal moves, CPU, deck rules) all lives in client-core and
// the engine; this file only maps input and picks the screen.
import { createMemo, createSignal, Match, Show, Switch } from "solid-js";
import { onFrame } from "@pocketjs/framework/lifecycle";
import { View } from "@pocketjs/framework/solid/components";
import { BTN } from "@pocketjs/framework/input";
import { getOps } from "@pocketjs/framework/solid";
import { connectOverlay } from "@pocketjs/framework/overlay-host";
import {
  AppController,
  ButtonRepeater,
  computeWebDeckGeometry,
  computeWebGuiGeometry,
  rowGap,
  hitTestDeck,
  hitTestGui,
  input,
  isPortrait,
  portraitMinHeight,
  CPU,
  HUMAN,
  webPileRect,
  formatDeckText,
  parseDeckText,
  type DeckBuilderView,
  type DeckMenuWindow,
  type DeckTextField,
  type DragCard,
  type GuiView,
  type LogicalInput,
  type ScreenView,
  type PlayerId,
  END_PROTO,
  RemoteSession,
  type RemoteMatchView,
  type ReplayView,
  type TurnCutInView,
} from "@rangers-strike/client-core";
import { engine } from "./engine";
import { replayHoldsInput } from "./ReplayLayer";
import { Lobby } from "./lobby";
import { fetchTransport, inviteFromLocation, isOutdated, saveRoom, savedRoom, serverNow, type SavedRoom } from "./online";
import { PostGameRoom } from "./postGame";
import { vibrate, webPlatform } from "./platform";
import { pollCardArt } from "./cardArt";
import { CardSheet, MatchView, unitStackPeek, dialogPilePeek, matchButtons, endKind, endSlot, scrollPeek, scrollCardText, resetCardText, setOpponentName, peekLayout, peekMenuAnchor, pileHit, pileLayout, rowMarks, type DragView, type PilePeek, type PressView } from "./MatchView";
import { DeckView, deckButtons } from "./DeckView";
import { EditorView } from "./EditorView";
import { TitleView } from "./TitleView";
import { ChoiceStep, DeckListStep, PickerWindow, pickerListW, pickerPanelW } from "./DeckPicker";
import { ResultView } from "./ResultView";
import { inside } from "./ui";
import { boardModeFromLocation, shareBoard, sharedBoardFromLocation, sharedBoardFromText } from "./share";
import { applySettingsAction, SettingsPanel, settingsHit, settingsLayout } from "./SettingsPanel";
import { deckPanelHit, deckPanelLayout, DeckSharePanelView, isHostAction, PASTE_PLACEHOLDER, type DeckPanel, type HostActionId } from "./DeckSharePanel";
import { deckUrl, sharedDeckFromLocation } from "./deckShare";
import { qrBits } from "./qr";

/** A pointer event as host/host.js sends it (logical px). */
type PointerEvent = { kind: "move" | "down" | "up" | "wheel" | "leave"; x: number; y: number; button?: number; dy?: number };
/** Text typed into one of the host's inputs (deck builder search / deck name / the paste box / the board editor's share URL). */
type TextEvent = { kind: "text"; id: "search" | "name" | "paste" | "url"; text: string };
/** A button the host page pressed itself (copy, save the QR image) and how it went. */
type HostActionEvent = { kind: "hostAction"; id: HostActionId; result: "copied" | "saved" | "shared" | "cancelled" | "failed" };
/** A text input the host lays over the canvas (`multiline`: a textarea). */
type HostField = Omit<DeckTextField, "id"> & { id: TextEvent["id"]; multiline?: boolean };
/** A button the host page handles inside the click (the clipboard and the share sheet need the click itself). */
type HostAction = {
  id: HostActionId;
  rect: { x: number; y: number; w: number; h: number };
  copy?: string;
  qr?: { bits: string; size: number; caption: string; name: string; sub: string; url: string; file: string };
};
/** Commands to the host: the pointer cursor, where to show text inputs, and the buttons it presses itself. */
type HostCommand = { type: "rs.cursor"; pointer: boolean } | { type: "rs.fields"; fields: HostField[] } | { type: "rs.actions"; actions: HostAction[] } | { type: "rs.minHeight"; height: number };

/**
 * Keys (host/host.js maps them to these buttons): arrows move over cards,
 * Enter = confirm, Esc = back / pass, Space = end the phase, Tab = every
 * action, L = log, Delete = remove a copy (deck builder), D = the whole text
 * of the card in the detail panel (deck builder; FULL_TEXT below).
 */
const BINDINGS = [
  { mask: BTN.UP, input: input.prev, repeat: true },
  { mask: BTN.DOWN, input: input.next, repeat: true },
  { mask: BTN.LEFT, input: input.pagePrev, repeat: true },
  { mask: BTN.RIGHT, input: input.pageNext, repeat: true },
  { mask: BTN.CIRCLE, input: input.confirm },
  { mask: BTN.CROSS, input: input.cancel },
  { mask: BTN.LTRIGGER, input: input.toggleLog },
  { mask: BTN.RTRIGGER, input: input.menu },
  { mask: BTN.TRIANGLE, input: input.allActions },
  { mask: BTN.SQUARE, input: input.alt },
];
/** D: not one of the core's inputs, the full-text panel belongs to this file. */
const FULL_TEXT = BTN.SELECT;

function readViewport(): { width: number; height: number } {
  const vp = (getOps() as unknown as { __viewport?: { w: number; h: number } }).__viewport;
  return vp && vp.w > 0 && vp.h > 0 ? { width: vp.w, height: vp.h } : { width: 1280, height: 720 };
}

/** Hover on the match screen: highlight a menu row, or show a board card in the detail panel. */
function hoverMatch(view: GuiView, point: { x: number; y: number }): LogicalInput | null {
  const event = hitTestGui(view, point);
  if (event?.type === "select") return { ...event, confirm: false };
  // The battle-entry and start-phase popups keep the board readable: the hovered card still goes to the detail panel.
  if (event?.type === "focusTile" && (!view.menuOpen || view.battleEntry || view.startPhase)) return { ...event, open: false };
  return null;
}

/** A press held this many frames without moving shows the card under it whole (CardSheet). */
const LONG_PRESS_FRAMES = 27;
/** Frames a press is held before the card lifts (a tap is over by then, so taps never flicker). */
const LIFT_FRAMES = 6;
const LONG_PRESS_BUZZ_MS = 15;
/** Holding the turn badge (「ターン7 あなたのターン」) this long turns it into the 巻き戻し button (CPU games, 2026-12-16). */
const REWIND_HOLD_MS = 5000;
/** The hold bar shows only after this, so a tap or a short press on the badge shows nothing. */
const REWIND_HOLD_SHOW_MS = 400;
/** When the turn's start is not known (a board from a share made before 2026-12-16), nothing changes. */
const REWIND_MISSING = "このターンのはじめの盤面がないので、戻せません";
/** A swipe over a row released within this many ms is a flick: it pages the row at least a screenful. */
const FLICK_MS = 300;

/** The band of board row `index`, its label column included (drops and swipes over it count). */
function inRowBand(view: GuiView, index: number, p: { x: number; y: number }): boolean {
  const row = view.rows[index];
  return !!row && p.y >= row.rect.y && p.y < row.rect.y + row.rect.h && p.x >= view.geometry.board.x && p.x < row.rect.x + row.rect.w;
}

/** The board row under a point that keeps some of its cards out of view (a swipe or the wheel pages it), or -1. */
function scrollableRow(view: GuiView, p: { x: number; y: number }): number {
  const covered = [view.list?.rect, view.popup?.rect, view.dialog?.rect].some((r) => r && inside(r, p));
  if (covered) return -1;
  return view.rows.findIndex((row, i) => row.moreLeft + row.moreRight > 0 && inRowBand(view, i, p));
}

/** Where a dragged card was dropped: a card on the board, a board row, or the own pile column (power zone). */
function dropTarget(view: GuiView, p: { x: number; y: number }): { instanceId?: string; zone?: string } {
  for (const row of view.rows) {
    // Last first: a riding unit is drawn over its vehicle.
    const tile = [...row.tiles].reverse().find((t) => inside(t.rect, p));
    if (tile) return { instanceId: tile.instanceId, zone: row.key };
    // The row's band, label column included, takes drops between and beside its cards.
    if (inRowBand(view, view.rows.indexOf(row), p)) return { zone: row.key };
  }
  if (inside(webPileRect(view.geometry, HUMAN), p)) return { zone: `${HUMAN}:power` };
  return {};
}

function matchFooter(v: GuiView): string {
  if (isPortrait(v.geometry)) return touchFooter(v);
  if (v.startPhase) return "クリック: 決定 / マウスを乗せると詳細 / 長押し: 全文 / 右クリック・Esc: 閉じて盤面を見る";
  if (v.battleEntry) return "クリック: 決定 / 光っている敵ユニットをクリック: そのままアタック / 右クリック・Esc: 閉じて盤面を見る";
  if (v.list || v.popup) return "クリック: 決定 / 右クリック・Esc: 閉じる / ホイール・↑↓: 選ぶ";
  if (v.dialog) return "カードかボタンをクリックして選ぶ / 長押し: 全文 / L・枠の外をクリック: 盤面を見る / Tab: すべての操作";
  if (v.footer.startsWith("「可能なら出る」")) return `${v.footer} / 終了ボタン・Space: 出すユニットを選ぶ`;
  if (v.footerAccent) return `${v.footer.replace(/（[^）]*）$/, "")}（クリック: 決定 / 右クリック・Esc: やめる）`;
  if (v.footer.startsWith("盤面を確認中")) return "盤面を確認中（L・Esc・Space で選択ウィンドウに戻る）";
  if (v.footer.endsWith(" の手番")) return `${v.footer}です… / 長押し: カードの全文`;
  return "マウスを乗せると詳細 / 長押し: 全文 / クリック: 操作 / ドラッグ: ラッシュ・移動・アタック / Space: フェイズ終了 / Tab: すべての操作 / L: ログ";
}

/** Phone (portrait) hints: no mouse, no keyboard. */
function touchFooter(v: GuiView): string {
  if (v.startPhase) return "タップ: 決定 / 枠の外: 閉じて盤面を見る";
  if (v.battleEntry) return "タップ: 決定 / 光る敵をタップ: そのままアタック";
  if (v.list || v.popup) return "タップ: 決定 / 枠の外: 閉じる";
  if (v.dialog) return "タップ: 選ぶ / 長押し: 詳細 / 枠の外: 盤面を見る";
  if (v.footer.startsWith("「可能なら出る」")) return v.footer;
  if (v.footer.startsWith("盤面を確認中")) return "盤面を確認中（空いた所かログをタップで選択に戻る）";
  if (v.footerAccent) return v.footer.replace(/（[^）]*）$/, "");
  if (v.footer.endsWith(" の手番")) return `${v.footer}です… / 長押し: カードの詳細`;
  return "タップ: 操作 / 長押し: 詳細 / 左右スワイプ: 送る";
}

const DECK_TOUCH_FOOTER = "タップ: 選ぶ / もう一度タップか＋: 1枚入れる / －: 1枚抜く";
const DECK_FOOTER = "クリック: 1枚入れる / 右クリック: 1枚抜く / マウスを乗せると詳細 / ホイール: スクロール / /: 検索 / D: 全文 / Esc: メニュー";
const DECK_FULL_TEXT_FOOTER = "D・Esc・クリック: 全文を閉じる / ホイール・↑↓: スクロール";

export default function App() {
  let viewport = readViewport();
  const controller = new AppController({
    platform: webPlatform,
    viewport,
    fontPx: 14,
    cpuDelayFrames: 30,
    gui: true,
    cardArt: true,
    layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry },
    deckSharing: true,
    replay: true,
    turnCutIn: true,
  });
  // The other side's move being played back over the board (a new value every frame while one plays).
  const [replay, setReplay] = createSignal<ReplayView | null>(null);
  // The turn-change band (a new value every frame while it shows).
  const [cutIn, setCutIn] = createSignal<TurnCutInView | null>(null);
  const [view, setView] = createSignal<ScreenView>(controller.view(), { equals: false });
  const [size, setSize] = createSignal(viewport);
  const [hot, setHot] = createSignal<string | null>(null);
  // A pile zone (power, operation, top discard) shown enlarged: hovered, or tapped on a phone.
  const [peek, setPeek] = createSignal<PilePeek | null>(null, { equals: (a, b) => a?.key === b?.key });
  // The detail panel's card text shown whole over the board (it was cut on a phone).
  const [fullText, setFullText] = createSignal(false);
  // "Leave the match" asks for a second click within LEAVE_FRAMES.
  const LEAVE_FRAMES = 180;
  let leaveFrames = 0;
  const [leaving, setLeaving] = createSignal(false);
  // "End turn" while moves are still open asks for a second press within LEAVE_FRAMES, saying what it would skip.
  // Any move made meanwhile (the board changed) drops the question.
  let turnFrames = 0;
  let turnVersion = -1;
  const [turnWarning, setTurnWarning] = createSignal<string | null>(null);
  const pressEndTurn = () => {
    const warning = turnWarning() ? null : controller.endTurnWarning();
    if (warning) {
      setTurnWarning(warning);
      turnFrames = LEAVE_FRAMES;
      turnVersion = controller.session?.version ?? -1;
      return;
    }
    setTurnWarning(null);
    controller.endTurn();
  };
  // The 共有 button: making the URL, then a notice for NOTICE_FRAMES.
  const NOTICE_FRAMES = 240;
  let noticeFrames = 0;
  const [sharing, setSharing] = createSignal(false);
  const [notice, setNotice] = createSignal<string | null>(null);
  const showNotice = (text: string) => {
    setNotice(text);
    noticeFrames = NOTICE_FRAMES;
  };
  const share = () => {
    if (controller.remoteSession) {
      showNotice("対人戦の盤面は共有できません");
      return;
    }
    const payload = controller.sharePayload();
    if (!payload || sharing()) return;
    setSharing(true);
    shareBoard(payload)
      .then((r) => showNotice(r.copied ? (r.short ? "この場面の URL をコピーしました" : "この場面の URL（長い形）をコピーしました") : "URL を表示しました"))
      .catch(() => showNotice("共有 URL を作れませんでした"))
      .finally(() => {
        setSharing(false);
        refresh();
      });
  };
  // The address has ?board: the page opens on 盤面を作る, and a match offers 「この盤面を編集」 (検証用: no button leads there).
  const boardMode = boardModeFromLocation();
  // 対人戦: the lobby (create a room / join from an invite URL ?m=<id>); a reload goes back to the room.
  const startRemote = (room: SavedRoom, first: RemoteMatchView) => {
    const session = new RemoteSession({ engine, transport: fetchTransport(room, first), first, now: () => Date.now() });
    controller.startRemoteMatch(session);
    refresh();
  };
  const lobby = new Lobby(startRemote);
  // After a 対人戦: the rematch and the deck reveal (the result screen's buttons).
  const postGame = new PostGameRoom(startRemote);
  let outdatedShown = false;
  const invite = inviteFromLocation();
  if (invite) lobby.openJoin(invite);
  else if (!boardMode) {
    const room = savedRoom();
    if (room) lobby.resume(room);
  }
  // The time left of whoever must act (対人戦), shown in the top bar.
  const [clock, setClock] = createSignal<string | null>(null);
  const clockText = (): string | null => {
    const remote = controller.remoteSession;
    const c = remote?.match.clock;
    if (!remote || !c || remote.over) return null;
    const left = Math.max(0, Math.ceil((c.deadline - serverNow()) / 1000));
    const who = c.actor === remote.you ? "あなた" : "相手";
    return `${who} 残り${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  };
  if (boardMode) {
    void Promise.resolve().then(() => {
      controller.openBoardEditor();
      refresh();
    });
  }
  // Opened from a shared URL: continue that board (with ?board: edit it).
  void sharedBoardFromLocation().then((shared) => {
    if (!shared) return;
    if (boardMode) {
      if (shared === "error") controller.boardEditor?.toast("この URL の盤面は開けませんでした");
      else controller.loadEditorBoard(shared);
      refresh();
      return;
    }
    if (shared === "error") controller.notify("共有された場面を開けませんでした（期限切れか、URL が壊れています）");
    else controller.startSharedMatch(shared);
    refresh();
  });
  // A card picked up by a drag (pointer down on a card the player can act with, then moved).
  const [drag, setDrag] = createSignal<DragView | null>(null);
  // The card a press is held on, lifted with a ring that fills until the long press opens it (shown after LIFT_FRAMES).
  const [press, setPress] = createSignal<PressView | null>(null);
  // A long-pressed card shown whole (MatchView's CardSheet); any tap closes it.
  const [sheet, setSheet] = createSignal<string | null>(null);
  // The press that may become a long press: the card under it and how long it has been held.
  let pressCard: PressView | null = null;
  let pressFrames = 0;
  let longPressed = false;
  // The board row a press started on, when it hides some cards: a sideways swipe over it moves its cards
  // with the finger (`swiping` once it has gone sideways), from the first card shown at the press.
  let swipeRow = -1;
  // 巻き戻し: a press on the turn badge (when it began, by the clock); held REWIND_HOLD_MS it turns the badge into
  // the button (`rewind`, armed after one press; the second press goes back). `turnHeld`: the hold took, its release does nothing.
  let turnHoldAt: number | null = null;
  let turnHeld = false;
  const [turnHold, setTurnHold] = createSignal<number | null>(null);
  const [rewind, setRewind] = createSignal<{ armed: boolean } | null>(null);
  const rewindView = () => {
    const r = rewind();
    const turn = r ? controller.rewindTurnNumber() : null;
    return r && turn !== null ? { turn, armed: r.armed } : null;
  };
  let swiping = false;
  let swipeStart = { offset: 0, at: 0 };
  /** A drag over the open log scrolls it: the lines it has moved so far (-1 = not scrolling the log). */
  let logDrag = -1;
  // The automatic-move settings panel, over the title or the match. `settingsHot`: the row under the pointer (-2: close).
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [settingsHot, setSettingsHot] = createSignal(-1);
  let settingsPressed: PointerEvent | null = null;
  const openSettings = () => {
    settingsPressed = null;
    setSettingsHot(-1);
    setSettingsOpen(true);
  };
  const panelLayout = () => (view(), settingsLayout(size().width, size().height, controller.matchSettings, boardMode && controller.canEditBoard()));
  /** Pointer input while the panel is open: it takes every event (the screen under it waits). */
  function onSettingsPointer(e: PointerEvent): boolean {
    const layout = panelLayout();
    const p = { x: e.x, y: e.y };
    if (e.kind === "move" || e.kind === "leave") {
      const row = e.kind === "leave" ? -1 : layout.rows.findIndex((r) => inside(r.rect, p));
      const hot = e.kind === "leave" ? -1 : inside(layout.close, p) ? -2 : layout.edit && inside(layout.edit, p) ? -3 : row;
      setCursor(hot !== -1);
      if (hot === settingsHot()) return false;
      setSettingsHot(hot);
      return true;
    }
    if (e.kind === "wheel") return false;
    if (e.kind === "down") {
      settingsPressed = e;
      return false;
    }
    const down = settingsPressed;
    settingsPressed = null;
    // A click that started before the panel opened (the press that opened it) does nothing here.
    if (!down || Math.abs(down.x - e.x) + Math.abs(down.y - e.y) > 12) return false;
    const action = settingsHit(layout, p);
    if (!action) return false;
    if (action.type === "close") setSettingsOpen(false);
    else if (action.type === "edit") {
      setSettingsOpen(false);
      setPeek(null);
      setRewind(null);
      controller.editMatchBoard();
    }
    else applySettingsAction(controller, action);
    return true;
  }
  // Deck sharing: the share panel, a deck opened from a URL, the paste box, the deck as card images (DeckSharePanel).
  const [deckPanel, setDeckPanel] = createSignal<DeckPanel | null>(null);
  /** The deck builder's 「自作デッキを元にする」: the title's deck-picker window over the start menu. */
  // The deck builder's menus show as the title's deck-picker window (the builder's own list box is not drawn).
  const builderMenuPick = (index: number) => {
    controller.pickBuilderMenu(index);
    refresh();
  };
  const builderMenuClose = () => {
    controller.cancelBuilderMenu();
    refresh();
  };
  // Compared as text, so the window (its focus and page) is built again only when the menu itself changes.
  const builderMenuKey = createMemo(() => {
    const menu = view().deck ? controller.builderMenu() : null;
    return menu ? JSON.stringify(menu) : null;
  });
  const [panelHot, setPanelHot] = createSignal<string | null>(null);
  const [panelNotice, setPanelNotice] = createSignal<string | null>(null);
  let panelNoticeFrames = 0;
  let panelPressed: PointerEvent | null = null;
  const showPanelNotice = (text: string) => {
    setPanelNotice(text);
    panelNoticeFrames = NOTICE_FRAMES;
  };
  const deckApi = controller.deckApi;
  const knownIds = new Set(deckApi?.cards.map((c) => c.id) ?? []);
  const cardNames = new Map(deckApi?.cards.map((c) => [c.id, c.name]) ?? []);
  const checkDeck = (entries: Parameters<NonNullable<typeof deckApi>["validate"]>[0]) => deckApi?.validate(entries) ?? { ok: false, total: 0, errors: [] };
  const deckPanelBox = () => {
    const panel = deckPanel();
    return panel ? deckPanelLayout(panel, size().width, size().height) : null;
  };
  /** Opens the share panel for the deck in the builder; the URL (and its QR code) follow when the server answers. */
  const openSharePanel = () => {
    const deck = controller.builderDeck();
    if (!deck) return;
    const text = formatDeckText(deck.name, deck.entries, (id) => cardNames.get(id));
    setPanelNotice(null);
    setDeckPanel({ kind: "share", name: deck.name, entries: deck.entries, text, url: null, qr: null });
    deckUrl(deck.name, deck.entries)
      .then(({ url }) => {
        const panel = deckPanel();
        if (panel?.kind === "share" && panel.text === text) setDeckPanel({ ...panel, url, qr: qrBits(url) });
      })
      .catch(() => showPanelNotice("URL を作れませんでした"));
  };
  const closePanel = () => {
    setDeckPanel(null);
    setPanelNotice(null);
    setPanelHot(null);
    panelPressed = null;
    refresh();
  };
  /** A button of the panel (the host's copy / save buttons arrive as host actions instead). */
  const runPanelAction = (id: string) => {
    const panel = deckPanel();
    if (!panel) return;
    if (id === "close" || id === "cancel" || id === "skip" || id === "outside") {
      // A click beside the box does not throw away pasted text or a deck from a URL.
      if (id !== "outside" || panel.kind === "share" || panel.kind === "list") closePanel();
      return;
    }
    if (panel.kind === "open" && (id === "edit" || id === "play")) {
      const saved = controller.saveSharedDeck(panel.deck.name, panel.deck.entries);
      closePanel();
      if (id === "edit") controller.editSavedDeck(saved.id);
      else controller.playSavedDeck(saved.id);
      refresh();
      return;
    }
    if (panel.kind === "list" && id === "save") {
      closePanel();
      controller.saveBuilderDeck();
      refresh();
      return;
    }
    if (panel.kind === "list" && id === "share") {
      openSharePanel();
      return;
    }
    if (panel.kind === "paste" && id === "import") {
      controller.importDeckToBuilder(panel.parsed.name || "取り込んだデッキ", panel.parsed.entries);
      closePanel();
    }
  };
  const HOST_RESULTS: Record<HostActionEvent["result"], string | null> = {
    copied: "コピーしました",
    saved: "QR画像を保存しました",
    shared: null,
    cancelled: null,
    failed: "できませんでした（ブラウザが許可していません）",
  };
  const onHostAction = (e: HostActionEvent) => {
    const text = e.result === "copied" ? (e.id === "copyUrl" ? "URLをコピーしました" : "テキストをコピーしました") : HOST_RESULTS[e.result];
    if (text) showPanelNotice(e.result === "failed" ? (e.id === "saveQr" ? `保存${text}` : `コピー${text}`) : text);
  };
  /** Pointer input while a deck panel is open: it takes every event. */
  function onPanelPointer(e: PointerEvent): boolean {
    const layout = deckPanelBox();
    if (!layout) return false;
    const p = { x: e.x, y: e.y };
    if (e.kind === "move" || e.kind === "leave") {
      const hit = e.kind === "leave" ? null : deckPanelHit(layout, p);
      const hot = hit && hit !== "outside" ? hit : null;
      setCursor(!!hot);
      if (hot === panelHot()) return false;
      setPanelHot(hot);
      return true;
    }
    if (e.kind === "wheel") return false;
    if (e.kind === "down") {
      panelPressed = e;
      return false;
    }
    const down = panelPressed;
    panelPressed = null;
    if (!down || Math.abs(down.x - e.x) + Math.abs(down.y - e.y) > 12) return false;
    const hit = e.button === 2 ? "close" : deckPanelHit(layout, p);
    // The host page pressed its own buttons already (copy, save).
    if (!hit || isHostAction(hit)) return false;
    runPanelAction(hit === "close" && deckPanel()?.kind === "open" ? "skip" : hit);
    return true;
  }
  // Opened from a shared deck's URL: show it over the title. A long URL opened in a tab that
  // already shows the app only changes the hash, so that is watched too.
  const openDeckFromLocation = () =>
    void sharedDeckFromLocation(knownIds).then((shared) => {
      if (!shared) return;
      if (shared === "error") controller.notify("共有されたデッキを開けませんでした（URL が壊れています）");
      else if (controller.currentScreen === "title") setDeckPanel({ kind: "open", deck: shared, check: checkDeck(shared.entries) });
      refresh();
    });
  openDeckFromLocation();
  (globalThis as unknown as { addEventListener?: (type: string, listener: () => void) => void }).addEventListener?.("hashchange", openDeckFromLocation);
  let dragFrom: { instanceId: string; cardId: string; w: number; h: number } | null = null;
  const refresh = () => setView(controller.view());
  // For browser tests and debugging from the console.
  (globalThis as unknown as { __rsApp?: unknown }).__rsApp = {
    controller,
    /** 対人戦のロビーと、結果画面の再戦・デッキ公開 (scripts/online-test.mjs). */
    lobby,
    postGame,
    /** The match screen's buttons (ターン終了, 投了 / 中断, 設定, 共有, …) in the core's coordinates. */
    buttons: () => {
      const gui = controller.view().gui;
      return gui ? matchButtons(gui.geometry) : null;
    },
    pile: (player: PlayerId) => {
      const gui = controller.view().gui;
      return gui && controller.session ? pileLayout(controller.session.state, player, webPileRect(gui.geometry, player)) : null;
    },
    /** The zone shown enlarged (hovered or tapped pile: discard, 除外, power, 常駐), or null. */
    peek: () => peek(),
    /** The detail panel's card is shown whole (D or a click on 「タップで全文」). */
    fullText: () => fullText(),
    /** The open deck panel's rectangles (share / open / paste). */
    deckPanel: () => deckPanelBox(),
    peekCards: () => {
      const gui = controller.view().gui;
      const shown = peek();
      return gui && shown ? peekLayout(gui.geometry, shown, gui.popup?.rect).cards : null;
    },
  };
  const repeater = new ButtonRepeater(BINDINGS);

  const pointerEvents: (PointerEvent | TextEvent | HostActionEvent)[] = [];
  const overlay = connectOverlay<PointerEvent | TextEvent | HostActionEvent, HostCommand>((event) => pointerEvents.push(event));
  // The host's text inputs follow the deck builder's fields (none while a menu or the settings panel is open),
  // or the paste box; its own buttons follow the share panel.
  let fieldsKey = "[]";
  let actionsKey = "[]";
  const syncFields = () => {
    const panel = deckPanel();
    const layout = deckPanelBox();
    const fields: HostField[] =
      panel?.kind === "paste" && layout?.textBox
        ? [{ id: "paste", rect: layout.textBox, text: panel.text, placeholder: PASTE_PLACEHOLDER, maxLength: 8000, multiline: true }]
        : settingsOpen() || panel
          ? []
          : (view().deck?.textFields ?? (sheet() ? [] : (view().editor?.fields ?? [])));
    const key = JSON.stringify(fields);
    if (key !== fieldsKey) {
      fieldsKey = key;
      overlay.send({ type: "rs.fields", fields });
    }
    const actions: HostAction[] = [];
    if (panel?.kind === "share" && layout) {
      for (const button of layout.buttons) {
        if (!button.enabled || !isHostAction(button.id)) continue;
        if (button.id === "copyText") actions.push({ id: button.id, rect: button.rect, copy: panel.text });
        else if (button.id === "copyUrl" && panel.url) actions.push({ id: button.id, rect: button.rect, copy: panel.url });
        else if (button.id === "saveQr" && panel.url && panel.qr) {
          const total = panel.entries.reduce((n, e) => n + e.count, 0);
          actions.push({
            id: button.id,
            rect: button.rect,
            qr: { ...panel.qr, caption: "レンジャーズストライク デッキ", name: panel.name, sub: `${total}枚・${panel.entries.length}種類`, url: panel.url, file: `${panel.name}.png` },
          });
        }
      }
    }
    const aKey = JSON.stringify(actions);
    if (aKey !== actionsKey) {
      actionsKey = aKey;
      overlay.send({ type: "rs.actions", actions });
    }
  };
  // A phone held upright: the least logical height of this screen; the host scales the page down below it.
  let minHeight = 0;
  const syncMinHeight = () => {
    const v = view();
    const height = portraitMinHeight(v.gui ? "match" : v.editor ? "editor" : "other");
    if (height === minHeight) return;
    minHeight = height;
    overlay.send({ type: "rs.minHeight", height });
  };
  let pressed: PointerEvent | null = null;
  let hoverKey = "";
  let pointerCursor = false;
  const setCursor = (pointer: boolean) => {
    if (pointer === pointerCursor) return;
    pointerCursor = pointer;
    overlay.send({ type: "rs.cursor", pointer });
  };

  // PROTOTYPE (?end=): a press just after the button's words changed does nothing (a, c); バトル終了 with attackers left asks once (c).
  const [endAsk, setEndAsk] = createSignal<string | null>(null);
  let endAskVersion = -1;
  let endAskFrames = 0;
  let endWord = "";
  let endWordAt = -1e9;
  const endGate = (): boolean => {
    const gui = controller.view().gui;
    const kind = gui ? endKind(gui) : null;
    if (!kind || gui!.menuOpen) return false;
    if (END_PROTO !== "b" && webPlatform.clock() - endWordAt < 500) return true;
    if (END_PROTO !== "c" || kind !== "battle" || endAsk()) return false;
    const warning = controller.endTurnWarning();
    if (!warning?.startsWith("アタック")) return false;
    setEndAsk(warning);
    endAskFrames = LEAVE_FRAMES;
    endAskVersion = controller.session?.version ?? -1;
    return true;
  };
  const dispatch = (event: LogicalInput | null) => {
    if (!event) return false;
    if (event.type === "menu" && endGate()) return true;
    setEndAsk(null);
    controller.dispatch(event);
    return true;
  };

  let peekPinned = false;
  // The detail panel shows a discard or power card the pointer is on (re-rendered here: a hover may change nothing else).
  const inspect = (cardId: string | null) => {
    if (controller.inspectCard(cardId)) refresh();
  };
  /** The enlarged cards' panel stretched over to the zone they came from. */
  function bridge(panel: { x: number; y: number; w: number; h: number }, anchor: { x: number; y: number; w: number; h: number }) {
    const x = Math.min(panel.x, anchor.x);
    const y = Math.min(panel.y, anchor.y);
    return { x, y, w: Math.max(panel.x + panel.w, anchor.x + anchor.w) - x, h: Math.max(panel.y + panel.h, anchor.y + anchor.h) - y };
  }
  /** Which part of an open window a point is on: its cards or its rows (buttons, menu rows). */
  function swipeArea(gui: GuiView, p: { x: number; y: number }): "cards" | "rows" | null {
    const box = gui.list ?? gui.popup;
    if (box) return inside(box.rect, p) ? "rows" : null;
    const d = gui.dialog;
    if (!d || !inside(d.rect, p)) return null;
    const cards = [...d.cards.map((c) => ({ ...c.rect, h: c.rect.h + 18 })), ...d.marks.filter((m) => m.area === "cards").map((m) => m.rect)];
    if (cards.length > 0) {
      const top = Math.min(...cards.map((r) => r.y));
      const bottom = Math.max(...cards.map((r) => r.y + r.h));
      if (p.y >= top && p.y < bottom) return "cards";
    }
    return "rows";
  }
  /** The face-up card a long press at `p` shows: in the selection window, the enlarged zone, the pile column or the board. */
  function cardUnder(gui: GuiView, p: { x: number; y: number }): PressView | null {
    const box = gui.list ?? gui.popup;
    if (box && inside(box.rect, p)) return null;
    const faceUp = (card: { cardId: string; hidden?: boolean; kind?: string; rect: { x: number; y: number; w: number; h: number } } | undefined) =>
      card && !card.hidden && card.kind !== "hidden" && card.cardId !== "back" ? { cardId: card.cardId, rect: card.rect, progress: 0 } : null;
    if (gui.dialog && inside(gui.dialog.rect, p)) return faceUp(gui.dialog.cards.find((c) => inside(c.rect, p)));
    // RS-580: a card of the pile shown enlarged beside the selection window.
    const pileShown = dialogPilePeek(gui);
    if (pileShown) {
      const layout = peekLayout(gui.geometry, pileShown.peek, pileShown.avoid);
      if (inside(layout.panel, p)) return faceUp(layout.cards.find((c) => inside(c.rect, p)));
    }
    const shown = peek();
    if (shown && !gui.dialog) {
      const layout = peekLayout(gui.geometry, shown, gui.popup?.rect);
      if (inside(layout.panel, p)) return faceUp(layout.cards.find((c) => inside(c.rect, p)));
    }
    const state = controller.session!.state;
    for (const player of [CPU, HUMAN]) {
      const layout = pileLayout(state, player, webPileRect(gui.geometry, player));
      const card = [layout.discard, ...layout.sections.flatMap((section) => section.cards)].filter((c) => c && inside(c.rect, p)).pop();
      if (card) return faceUp(card);
    }
    return faceUp([...gui.rows.flatMap((row) => row.tiles)].reverse().find((t) => inside(t.rect, p)));
  }
  /** The turn badge's part of the top bar (not the buttons on it, nor a window over it). */
  function onTurnBadge(gui: GuiView, p: { x: number; y: number }): boolean {
    if (!inside(gui.geometry.topBar, p)) return false;
    if (Object.values(matchButtons(gui.geometry)).some((b) => inside(b, p))) return false;
    return ![gui.list?.rect, gui.popup?.rect, gui.dialog?.rect].some((r) => r && inside(r, p));
  }
  /** Pointer input while a whole card is open over the match or the board editor. */
  function onWholeCard(e: PointerEvent): boolean {
    if (e.kind === "wheel") {
      scrollCardText((e.dy ?? 0) > 0 ? 3 : -3);
      return true;
    }
    if (e.kind === "down") pressed = e;
    if (e.kind !== "up") return false;
    const down = pressed;
    pressed = null;
    if (down && Math.abs(down.y - e.y) > 12) {
      scrollCardText(Math.round((down.y - e.y) / 22));
      return true;
    }
    setSheet(null);
    setFullText(false);
    return true;
  }
  /** PROTOTYPE: where the phase-end button takes a tap. */
  function endTap(gui: GuiView) {
    const kind = endKind(gui);
    return END_PROTO === "b" && kind ? endSlot(gui.geometry, kind) : gui.endButton.rect;
  }
  function onMatchPointer(e: PointerEvent, gui: GuiView): boolean {
    const p = { x: e.x, y: e.y };
    // The release of a long press only ends it; while the sheet is up, a tap closes it.
    if (e.kind === "up" && longPressed) {
      longPressed = false;
      pressed = null;
      return true;
    }
    // The release of the hold on the turn badge only ends it (a hold that showed its bar is not a tap either).
    if (e.kind === "up" && (turnHeld || (turnHoldAt !== null && webPlatform.clock() - turnHoldAt >= REWIND_HOLD_SHOW_MS))) {
      turnHeld = false;
      turnHoldAt = null;
      pressed = null;
      return true;
    }
    if (e.kind === "up" || e.kind === "leave") turnHoldAt = null;
    // An open whole card (the long-press sheet, or the full text): the wheel or a vertical swipe scrolls its text,
    // a tap closes it, and the pointer moving over the board behind it changes nothing.
    if (sheet() || fullText()) return onWholeCard(e);
    const buttons = matchButtons(gui.geometry);
    const state = controller.session!.state;
    const pileCard = () =>
      gui.menuOpen ? null : pileHit([CPU, HUMAN].map((player) => pileLayout(state, player, webPileRect(gui.geometry, player))), p);
    // A face-up card among the enlarged ones under the pointer (its text goes to the detail panel).
    // RS-580: the pile opened in the selection window is shown enlarged like a pile zone (no other zone is shown under a window).
    const pileShown = dialogPilePeek(gui);
    const shown = pileShown?.peek ?? peek();
    const shownLayout = shown ? peekLayout(gui.geometry, shown, pileShown?.avoid ?? gui.popup?.rect) : null;
    const peekCard = () => (shownLayout ? shownLayout.cards.find((c) => !c.hidden && inside(c.rect, p)) ?? null : null);
    // A tapped zone stays open (a touch ends with a leave) until another tap or hovering another zone.
    if (e.kind === "leave") {
      if (!peekPinned) {
        setPeek(null);
        inspect(null);
      }
    } else if (e.kind === "move") {
      const over = peekCard();
      const hit = pileCard();
      // On the way from the zone to its enlarged cards (and between them) the cards stay shown.
      const panel = shownLayout?.panel;
      const onPanel = !hit && !!panel && !!shown && inside(bridge(panel, shown.anchor), p);
      if (over) inspect(over.cardId);
      else if (!onPanel) {
        if (hit || !peekPinned) {
          setPeek(hit);
          peekPinned = false;
        }
        // Hovering a single zone card (a power card) shows it in the detail panel too,
        // and the discard pile its newest card.
        const first = hit?.cards[0];
        const single = hit && first && !first.hidden && (hit.cards.length === 1 || hit.key.startsWith("d:")) ? first.cardId : null;
        if (hit || !peekPinned) inspect(single);
      }
    }
    if (e.kind === "move" && pressed && Math.abs(pressed.x - e.x) + Math.abs(pressed.y - e.y) > 12) {
      pressCard = null;
      turnHoldAt = null;
    }
    // Up and down over the open log scrolls it, the lines following the finger (down = older lines).
    if (e.kind === "move" && pressed && logDrag >= 0) {
      const want = Math.round((e.y - pressed.y) / gui.geometry.lineHeight);
      if (want !== logDrag && Math.abs(e.y - pressed.y) > 12) {
        controller.scrollLog(want - logDrag);
        logDrag = want;
        dragFrom = null;
      }
      return true;
    }
    // Sideways along a row that hides cards is a swipe through them, not a drag: the cards follow the finger.
    if (e.kind === "move" && pressed && swipeRow >= 0 && !drag()) {
      const dx = pressed.x - e.x;
      if (!swiping && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(pressed.y - e.y) && inRowBand(gui, swipeRow, p)) {
        swiping = true;
        dragFrom = null;
      }
      if (swiping) {
        const row = gui.rows[swipeRow]!;
        const step = (row.tiles[0]?.rect.w ?? 60) + rowGap(gui.geometry, swipeRow);
        controller.scrollRow(swipeRow, swipeStart.offset + Math.round(dx / step) - row.moreLeft);
        return true;
      }
    }
    if (e.kind === "move" && dragFrom && pressed && Math.abs(pressed.x - e.x) + Math.abs(pressed.y - e.y) > 12) {
      setDrag({ cardId: dragFrom.cardId, x: e.x, y: e.y, w: dragFrom.w, h: dragFrom.h });
      setCursor(true);
      return true;
    }
    if (e.kind === "move" || e.kind === "leave") {
      const overlay = gui.list ?? gui.popup;
      const spot =
        e.kind === "leave" || (overlay && inside(overlay.rect, p))
          ? null
          : inside(endTap(gui), p)
            ? "end"
            : inside(buttons.turn, p)
              ? "turn"
              : inside(buttons.settings, p)
                ? "settings"
              : inside(buttons.share, p)
                ? "share"
              : inside(buttons.all, p)
              ? "all"
              : inside(buttons.log, p)
                ? "log"
                : inside(buttons.leave, p)
                  ? "leave"
                  : null;
      setHot(spot);
      if (e.kind === "leave") return true;
      const hover = hoverMatch(gui, p);
      setCursor(!!spot || !!hitTestGui(gui, p));
      const key = hover ? JSON.stringify(hover) : "";
      if (key === hoverKey) return !!spot;
      hoverKey = key;
      return dispatch(hover) || true;
    }
    if (e.kind === "wheel") {
      // Over the open log the wheel scrolls it (down = newer lines).
      if (gui.logShown && !gui.popup && !gui.list && inside(gui.geometry.detail, p)) {
        return controller.scrollLog((e.dy ?? 0) > 0 ? -3 : 3) || true;
      }
      // Over the RS-580 pile shown beside the window (a phone scrolls its rows), the wheel scrolls it.
      if (pileShown && shownLayout?.scroll && inside(shownLayout.panel, p)) {
        scrollPeek(gui.geometry, pileShown.peek, pileShown.avoid, (e.dy ?? 0) > 0 ? 1 : -1);
        return true;
      }
      // Over the selection window's cards the wheel moves through the cards, elsewhere through the rows.
      if (gui.dialog && !gui.popup && !gui.list && swipeArea(gui, p) === "cards") return dispatch((e.dy ?? 0) > 0 ? input.pageNext : input.pagePrev);
      if (gui.popup || gui.list || gui.dialog) return dispatch((e.dy ?? 0) > 0 ? input.next : input.prev);
      const row = scrollableRow(gui, p);
      return row >= 0 && controller.scrollRow(row, (e.dy ?? 0) > 0 ? 1 : -1);
    }
    if (e.kind === "down") {
      pressed = e;
      // A long press shows a card whole: on a phone (no detail panel, no hover) and on a PC too, where the detail
      // panel can cut a long text and moving the mouse to it passes over other cards.
      pressCard = e.button === 0 ? cardUnder(gui, p) : null;
      pressFrames = 0;
      turnHoldAt = e.button === 0 && controller.canRewind() && onTurnBadge(gui, p) ? webPlatform.clock() : null;
      swipeRow = scrollableRow(gui, p);
      swiping = false;
      logDrag = gui.logShown && !gui.popup && !gui.list && inside(gui.geometry.detail, p) ? 0 : -1;
      swipeStart = { offset: swipeRow >= 0 ? gui.rows[swipeRow]!.moreLeft : 0, at: webPlatform.clock() };
      let tile = !gui.menuOpen && !gui.dialog && e.button === 0 ? [...gui.rows.flatMap((row) => row.tiles)].reverse().find((t) => inside(t.rect, p)) : undefined;
      if (tile && !tile.actionable) tile = undefined;
      dragFrom = tile ? { instanceId: tile.instanceId, cardId: tile.cardId, w: tile.rect.w, h: tile.rect.h } : null;
      return false;
    }
    const down = pressed;
    pressed = null;
    pressCard = null;
    const from = dragFrom;
    dragFrom = null;
    if (drag()) setDrag(null);
    const row = swipeRow;
    swipeRow = -1;
    const draggedLog = logDrag;
    logDrag = -1;
    // A drag that scrolled the log ends there (a tap on the log still puts it away below).
    if (down && draggedLog !== -1 && Math.abs(down.y - e.y) > 12) return true;
    if (down && swiping) {
      swiping = false;
      // A quick flick goes on to the next screenful (all but one of the cards shown) in its direction.
      const dx = down.x - e.x;
      if (webPlatform.clock() - swipeStart.at <= FLICK_MS && Math.abs(dx) > 30) {
        const page = Math.max(1, gui.rows[row]!.tiles.length - 1);
        const moved = gui.rows[row]!.moreLeft - swipeStart.offset;
        const want = dx > 0 ? page : -page;
        if (Math.abs(moved) < page) controller.scrollRow(row, want - moved);
      }
      return true;
    }
    if (down && from && Math.abs(down.x - e.x) + Math.abs(down.y - e.y) > 12) {
      controller.dropCard(from.instanceId, dropTarget(gui, p));
      return true;
    }
    // A vertical swipe over the RS-580 pile's cards scrolls them: up shows the next rows (a card row is about 100 px).
    if (down && pileShown && shownLayout?.scroll && inside(shownLayout.panel, down) && Math.abs(down.y - e.y) > 12 && Math.abs(down.y - e.y) > Math.abs(down.x - e.x)) {
      const rows = Math.max(1, Math.round(Math.abs(down.y - e.y) / 80));
      scrollPeek(gui.geometry, pileShown.peek, pileShown.avoid, down.y > e.y ? rows : -rows);
      return true;
    }
    // A vertical swipe over a window pages through what it keeps out of view (a phone has no wheel).
    if (down && Math.abs(down.y - e.y) > 30 && Math.abs(down.y - e.y) > Math.abs(down.x - e.x)) {
      const area = swipeArea(gui, down);
      if (area) return dispatch(input.scroll(area, down.y > e.y ? 1 : -1));
    }
    if (!down || Math.abs(down.x - e.x) + Math.abs(down.y - e.y) > 12) return false;
    hoverKey = "";
    if (e.button === 2) return dispatch(input.cancel);
    if (e.button !== 0) return false;
    // The 巻き戻し button (the held turn badge): the first press arms it, the second goes back.
    // A tap anywhere else puts the badge back and does what it would have done.
    if (rewind()) {
      if (onTurnBadge(gui, p)) {
        if (!rewind()!.armed) setRewind({ armed: true });
        else {
          setRewind(null);
          if (controller.rewindTurnNumber() === null) showNotice(REWIND_MISSING);
          else {
            setPeek(null);
            setSheet(null);
            controller.rewindTurn();
          }
        }
        return true;
      }
      setRewind(null);
    }
    // Any tap closes the whole card text; a tap on a detail panel that cut its text opens it
    // (unless a popup or window drawn over the panel takes the tap).
    if (fullText()) {
      setFullText(false);
      return true;
    }
    const covering = [gui.list?.rect, gui.popup?.rect, gui.dialog?.rect].some((r) => r && inside(r, p));
    // A phone shows the log over the board: a tap on it, or anywhere off it, puts it away
    // (the ログ button toggles it below, so a tap there is left to it).
    if (isPortrait(gui.geometry) && gui.logShown && !covering && !inside(buttons.log, p)) return dispatch(input.toggleLog);
    if (!isPortrait(gui.geometry) && gui.detailFull && inside(gui.geometry.detail, p) && !covering) {
      resetCardText();
      setFullText(true);
      return true;
    }
    // A tap on one of the enlarged cards (the discard pile, the power zone) shows it in the detail panel.
    const tappedShown = !covering ? peekCard() : null;
    if (tappedShown) {
      // A phone has no detail panel: the card opens whole.
      if (isPortrait(gui.geometry)) { resetCardText(); setSheet(tappedShown.cardId); }
      else inspect(tappedShown.cardId);
      peekPinned = true;
      return true;
    }
    if (shownLayout && !covering && inside(shownLayout.panel, p)) return true;
    // A tap off the open pile's cards and off the window puts the pile away (a tap on its card in the window does too).
    if (pileShown && gui.dialog && !inside(gui.dialog.rect, p)) {
      const d = gui.dialog;
      const open = d.cards.findIndex((c) => c.pile?.open);
      if (open >= 0) return dispatch({ type: "select", row: d.moreLeft + open, confirm: true });
    }
    inspect(null);
    // A tap on a pile zone opens what its cards can do (self-rush from the power zone, 常駐 effects);
    // with nothing to do it shows them enlarged (phones have no hover). Any other tap hides them.
    const tapped = pileCard();
    if (tapped && tapped.ids.length > 0) {
      // On a phone the cards cover the board, so the menu goes just under them (not over the right-hand ones).
      dispatch(input.openCards(tapped.ids, tapped.key.startsWith("d:") ? "捨札" : tapped.title, peekMenuAnchor(gui.geometry, tapped)));
      if (controller.view().gui?.popup) {
        // The zone stays shown under its menu, so every card in it can be seen (and tapped) on a phone too.
        setPeek(tapped);
        peekPinned = true;
        return true;
      }
    }
    setPeek(tapped);
    peekPinned = !!tapped;
    if (tapped) return true;
    // An open popup can cover the buttons under the end button (全操作 / ログ): its rows come first.
    const overlay = gui.list ?? gui.popup;
    if (overlay && inside(overlay.rect, p)) return dispatch(hitTestGui(gui, p));
    // A tap on a row's ‹n / n› mark shows the next cards (as many as the row shows at once).
    if (!(gui.dialog && inside(gui.dialog.rect, p))) {
      for (let i = 0; i < gui.rows.length; i++) {
        const mark = rowMarks(gui.rows[i]!).find((m) => inside(m.tap, p));
        if (mark) return controller.scrollRow(i, mark.direction * Math.max(1, gui.rows[i]!.tiles.length - 1)) || true;
      }
    }
    if (inside(buttons.leave, p)) {
      // Back to 盤面を作る nothing is lost: no second press.
      if (leaving() || controller.fromEditor) {
        setLeaving(false);
        // 対人戦: the second press resigns (the result screen comes with the server's answer).
        const remote = controller.remoteSession;
        if (remote) remote.resign();
        else controller.leaveMatch();
      } else {
        setLeaving(true);
        leaveFrames = LEAVE_FRAMES;
      }
      return true;
    }
    if (inside(buttons.settings, p)) {
      openSettings();
      return true;
    }
    if (inside(buttons.share, p)) {
      share();
      return true;
    }
    if (inside(buttons.turn, p)) {
      pressEndTurn();
      return true;
    }
    if (inside(buttons.all, p)) return dispatch(input.allActions);
    if (inside(buttons.log, p)) return dispatch(input.toggleLog);
    // PROTOTYPE ?end=b: the slot of the other phase does nothing.
    if (!covering && !gui.dialog && inside(gui.endButton.rect, p) && !inside(endTap(gui), p)) return true;
    const hit = hitTestGui(gui, p);
    if (isPortrait(gui.geometry)) {
      // A tap outside the selection window puts it away to look at the board (CPU rows sit under it),
      // and a tap on empty space while it is away brings it back, as L does on the PC.
      if (gui.dialog && hit?.type === "toggleLog") return dispatch(hit);
      if (!gui.dialog && gui.footer.startsWith("盤面を確認中") && (hit === null || hit.type === "toggleLog")) return dispatch(input.toggleLog);
      // Otherwise only the ログ button opens the log: the core's hit test also opens it on a tap
      // over the top bar or the lower board (where the log is drawn), which there is empty space.
      if (hit?.type === "toggleLog") return false;
    }
    // A tapped unit with cards stacked under it shows them enlarged beside its menu, as a tapped 常駐 does;
    // with nothing to do (an opponent's unit), only the cards show. Not while a target or a pick is being chosen:
    // the tap picks there.
    const stackPeek = !covering && !picking(gui) ? tappedUnitStack(gui, p) : null;
    if (stackPeek) {
      const hadAll = gui.popup?.title === "全体の操作";
      const done = dispatch(hit);
      if (!hadAll && controller.view().gui?.popup?.title === "全体の操作") dispatch(input.cancel);
      setPeek(stackPeek);
      peekPinned = true;
      return done || true;
    }
    return dispatch(hit);
  }

  /** A target, a pick in the selection window or the attack of a unit that just entered is being chosen. */
  function picking(gui: GuiView): boolean {
    return !!gui.dialog || gui.battleEntry || gui.rows.some((row) => row.tiles.some((t) => t.targetable || t.dimmed));
  }

  /** The enlarged view of the board unit under the point, when cards are stacked under it. */
  function tappedUnitStack(gui: GuiView, p: { x: number; y: number }): PilePeek | null {
    const state = controller.session?.state;
    if (!state) return null;
    for (const row of gui.rows) {
      if (row.zone !== "battle" && row.zone !== "rush") continue;
      // A riding unit is drawn over its vehicle, so the last tile under the point is the one seen.
      const tile = [...row.tiles].reverse().find((t) => inside(t.rect, p));
      if (!tile) continue;
      return tile.stack ? unitStackPeek(state, row.key.split(":")[0] as PlayerId, row.zone as "battle" | "rush", tile.instanceId, tile.rect) : null;
    }
    return null;
  }

  // 盤面を作る (EditorView): the core says what is under the pointer, this file only tells a tap, a drag, a long
  // press and a swipe apart. `editorDrag`: the card a press may start dragging.
  let editorDrag: DragCard | null = null;
  function onEditorPointer(e: PointerEvent): boolean {
    const editor = controller.boardEditor!;
    const p = { x: e.x, y: e.y };
    if (e.kind === "up" && longPressed) {
      longPressed = false;
      pressed = null;
      return true;
    }
    if (sheet()) return onWholeCard(e);
    const moved = pressed ? Math.max(Math.abs(pressed.x - e.x), Math.abs(pressed.y - e.y)) : 0;
    if (e.kind === "leave") {
      setCursor(false);
      return editor.hover(null) && editorChanged();
    }
    if (e.kind === "move") {
      if (pressed && moved > 12) pressCard = null;
      if (pressed && editorDrag && (drag() || moved > 12)) {
        setDrag({ cardId: editorDrag.cardId, x: e.x, y: e.y, w: editorDrag.rect.w, h: editorDrag.rect.h });
        setCursor(true);
        editor.dragTo(p);
        return editorChanged();
      }
      setCursor(editor.pressable(p));
      return editor.hover(p) && editorChanged();
    }
    if (e.kind === "wheel") return editor.turn(p, (e.dy ?? 0) > 0 ? 1 : -1) && editorChanged();
    if (e.kind === "down") {
      pressed = e;
      const card = e.button === 0 ? editor.cardAt(p) : null;
      pressCard = card ? { ...card, progress: 0 } : null;
      pressFrames = 0;
      editorDrag = e.button === 0 ? editor.grab(p) : null;
      return false;
    }
    const down = pressed;
    const card = editorDrag;
    pressed = null;
    pressCard = null;
    editorDrag = null;
    if (drag()) {
      setDrag(null);
      if (card) editor.drop(card, p);
      return editorChanged();
    }
    if (!down) return false;
    if (moved > 12) {
      // A swipe up or to the left shows the next page.
      const dx = down.x - e.x;
      const dy = down.y - e.y;
      const by = Math.abs(dy) > Math.abs(dx) ? dy : dx;
      return Math.abs(by) > 30 && editor.turn(down, by > 0 ? 1 : -1) && editorChanged();
    }
    if (e.button === 2) editor.back();
    else if (e.button === 0) editor.tap(p);
    return editorChanged();
  }
  /** Passes the editor's change on to the controller and does what is left to the shell (the share URL, a pasted URL). */
  function editorChanged(): boolean {
    const request = controller.editorChanged();
    if (request?.type === "share") {
      const say = (text: string) => {
        controller.boardEditor?.toast(text);
        controller.editorChanged();
        refresh();
      };
      if (sharing()) return true;
      setSharing(true);
      shareBoard(request.payload)
        .then((r) => say(r.copied ? "この盤面の URL をコピーしました" : "URL を表示しました"))
        .catch(() => say("共有 URL を作れませんでした"))
        .finally(() => setSharing(false));
    } else if (request?.type === "loadUrl") {
      void sharedBoardFromText(request.text).then((payload) => {
        if (payload) controller.loadEditorBoard(payload);
        else {
          controller.boardEditor?.toast("この URL の盤面は開けませんでした");
          controller.editorChanged();
        }
        refresh();
      });
    }
    return true;
  }

  function onDeckPointer(e: PointerEvent, deck: DeckBuilderView): boolean {
    const p = { x: e.x, y: e.y };
    // The whole card's text open: the wheel or a vertical swipe scrolls it, a tap closes it.
    if (fullText()) {
      if (e.kind === "wheel") {
        scrollCardText((e.dy ?? 0) > 0 ? 3 : -3);
        return true;
      }
      if (e.kind === "down") pressed = e;
      if (e.kind !== "up") return false;
      const down = pressed;
      pressed = null;
      if (down && Math.abs(down.y - e.y) > 12) {
        scrollCardText(Math.round((down.y - e.y) / 22));
        return true;
      }
      setFullText(false);
      return true;
    }
    const g = deck.geometry;
    const b = deckButtons(g);
    const tileAt = () => {
      const i = deck.tiles.findIndex((t) => inside(t.rect, p));
      return i < 0 ? null : { row: Math.floor(i / g.cols), slot: i % g.cols };
    };
    if (e.kind === "move" || e.kind === "leave") {
      if (e.kind === "leave") {
        setHot(null);
        return true;
      }
      const chip = deck.chips.findIndex((c) => inside(c.rect, p));
      const panel = !deck.menu ? deck.filterPanel : undefined;
      const spot = deck.menu || panel ? null : inside(b.menu, p) ? "menu" : inside(b.prev, p) ? "prev" : inside(b.next, p) ? "next" : chip >= 0 ? `chip${chip}` : null;
      setHot(spot);
      let hover: LogicalInput | null = null;
      if (deck.menu) {
        const row = deck.menu.rows.findIndex((r) => inside(r.rect, p));
        if (row >= 0) hover = input.select(row, false);
      } else if (panel) {
        const item = panel.items.find((i) => inside(i.rect, p));
        if (item) hover = input.select(item.index, false);
      } else {
        const tile = tileAt();
        if (tile) hover = input.focusTile(tile.row, tile.slot, false);
      }
      setCursor(!!spot || !!hover);
      const key = hover ? JSON.stringify(hover) : "";
      if (key === hoverKey) return true;
      hoverKey = key;
      return dispatch(hover) || true;
    }
    if (e.kind === "wheel") {
      if (!deck.menu && deck.filterPanel) return dispatch(input.scroll("rows", (e.dy ?? 0) > 0 ? 1 : -1));
      if (deck.menu) return dispatch((e.dy ?? 0) > 0 ? input.next : input.prev);
      return dispatch((e.dy ?? 0) > 0 ? input.next : input.prev);
    }
    if (e.kind === "down") {
      pressed = e;
      return false;
    }
    const down = pressed;
    pressed = null;
    // A vertical swipe over a long menu (the start menu's starter decks) pages it: a phone has no wheel.
    const swipeArea = deck.menu?.rect ?? deck.filterPanel?.body;
    if (down && swipeArea && inside(swipeArea, down) && Math.abs(down.y - e.y) > 30 && Math.abs(down.y - e.y) > Math.abs(down.x - e.x)) {
      return dispatch(input.scroll("rows", down.y > e.y ? 1 : -1));
    }
    if (!down || Math.abs(down.x - e.x) + Math.abs(down.y - e.y) > 12) return false;
    hoverKey = "";
    if (deck.menu || deck.filterPanel) return dispatch(e.button === 2 ? input.cancel : hitTestDeck(deck, p));
    // Any tap closes the whole card text; a tap on a detail panel that left some out opens it.
    if (fullText()) {
      setFullText(false);
      return true;
    }
    const button = e.button === 0 ? deck.detailButtons.find((b) => inside(b.rect, p)) : undefined;
    if (button) return button.enabled && dispatch(button.id === "add" ? input.confirm : input.alt);
    if (e.button === 0 && deck.detailCut && inside(g.detail, p)) {
      resetCardText();
      setFullText(true);
      return true;
    }
    const tile = tileAt();
    if (e.button === 2) {
      if (!tile) return false;
      dispatch(input.focusTile(tile.row, tile.slot, false));
      return dispatch(input.alt);
    }
    if (e.button !== 0) return false;
    if (inside(b.menu, p)) return dispatch(input.cancel);
    if (inside(b.prev, p) || inside(b.next, p)) {
      const step = inside(b.prev, p) ? input.prev : input.next;
      for (let i = 0; i < g.rows; i++) controller.dispatch(step);
      return true;
    }
    if (tile) {
      // With ＋/－ buttons (a phone) the first tap only picks the card (its detail shows), a second tap adds it.
      if (deck.detailButtons.length) return dispatch(input.focusTile(tile.row, tile.slot, true));
      dispatch(input.focusTile(tile.row, tile.slot, false));
      return dispatch(input.confirm);
    }
    return dispatch(hitTestDeck(deck, p));
  }

  /**
   * Keys in the deck builder. D shows the whole text of the card in the detail panel: on the way to the panel's
   * 「タップで全文」 the mouse passes over other cards, which take the panel over (2026-12-25). While it is open the
   * keys belong to it: D / Esc close it, up and down scroll it, and nothing adds, removes or changes the card behind it.
   */
  function onDeckKeys(deck: DeckBuilderView, events: LogicalInput[], fullTextKey: boolean): boolean {
    if (fullText() && deck.detailFull) {
      if (fullTextKey || events.some((event) => event.type === "cancel")) setFullText(false);
      else for (const event of events) if (event.type === "next" || event.type === "prev") scrollCardText(event.type === "next" ? 1 : -1);
      return fullTextKey || events.length > 0;
    }
    for (const event of events) controller.dispatch(event);
    if (!fullTextKey || events.length > 0 || deck.menu || deck.filterPanel || !deck.detailFull) return events.length > 0;
    resetCardText();
    setFullText(true);
    return true;
  }

  let buttonsBefore = 0;
  onFrame((buttons) => {
    let changed = false;
    // Once per press, however long D is held.
    const fullTextKey = (buttons & ~buttonsBefore & FULL_TEXT) !== 0;
    buttonsBefore = buttons;
    const next = readViewport();
    if (next.width !== viewport.width || next.height !== viewport.height) {
      viewport = next;
      controller.setViewport(next);
      setSize(next);
      changed = true;
    }
    const current = controller.view();
    // Keys drive the match and the deck builder; on the title and result
    // screens the framework moves focus between buttons itself.
    if (deckPanel()) {
      // Keys belong to the panel: Esc / × closes it (a deck from a URL is then not taken).
      for (const event of repeater.frame(buttons)) if (event.type === "cancel") runPanelAction(deckPanel()?.kind === "open" ? "skip" : "close");
    } else if (controller.builderMenu()) {
      // The builder's menu window: its buttons take focus and presses from the framework; Esc / × is its 閉じる.
      for (const event of repeater.frame(buttons)) {
        if (event.type !== "cancel") continue;
        controller.cancelBuilderMenu();
        changed = true;
      }
    } else if (current.gui && replayHoldsInput(controller.replayView())) {
      repeater.frame(buttons);
    } else if (current.deck) {
      changed = onDeckKeys(current.deck, repeater.frame(buttons), fullTextKey) || changed;
    } else if (current.gui || current.editor) {
      for (const event of repeater.frame(buttons)) {
        // Esc closes an open whole card first (the editor's Esc would leave the screen behind it).
        if (current.editor && sheet()) {
          if (event.type === "cancel") setSheet(null);
        } else if (event.type === "menu" && current.gui && endGate()) changed = true;
        else controller.dispatch(event);
        if (current.editor) editorChanged();
        changed = true;
      }
    } else repeater.frame(buttons);
    for (const event of pointerEvents.splice(0)) {
      if (event.kind === "text") {
        const panel = deckPanel();
        if (event.id === "paste") {
          if (panel?.kind === "paste") setDeckPanel({ ...panel, text: event.text, parsed: parseDeckText(event.text, knownIds) });
        } else if (controller.boardEditor) {
          controller.boardEditor.setText(event.id, event.text);
          controller.editorChanged();
        } else if (event.id !== "url") controller.setDeckText(event.id, event.text);
        changed = true;
        continue;
      }
      if (event.kind === "hostAction") {
        onHostAction(event);
        continue;
      }
      const screen = controller.view();
      if (deckPanel()) changed = onPanelPointer(event) || changed;
      // The builder's menu window takes clicks through focus; the builder under it takes none.
      else if (controller.builderMenu()) continue;
      else if (settingsOpen()) changed = onSettingsPointer(event) || changed;
      // The other side's move is being shown: the board waits (a selection window opens once it has been seen).
      else if (screen.gui && replayHoldsInput(controller.replayView())) continue;
      else if (screen.gui) changed = onMatchPointer(event, screen.gui) || changed;
      else if (screen.deck) changed = onDeckPointer(event, screen.deck) || changed;
      else if (screen.editor) changed = onEditorPointer(event) || changed;
      else if (event.kind === "move") setCursor(false);
    }
    if (leaveFrames > 0 && --leaveFrames === 0) setLeaving(false);
    {
      const gui = controller.view().gui;
      const word = gui ? endKind(gui) ?? "" : "";
      if (word !== endWord) {
        endWord = word;
        endWordAt = webPlatform.clock();
      }
      if (endAsk() && (--endAskFrames <= 0 || controller.session?.version !== endAskVersion)) setEndAsk(null);
    }
    if (turnWarning() && (--turnFrames <= 0 || controller.session?.version !== turnVersion || !controller.view().gui)) {
      setTurnWarning(null);
      changed = true;
    }
    if (noticeFrames > 0 && --noticeFrames === 0) {
      setNotice(null);
      changed = true;
    }
    if (panelNoticeFrames > 0 && --panelNoticeFrames === 0) setPanelNotice(null);
    // The deck builder's 共有する / テキストから取り込む / デッキ一覧 rows.
    const request = controller.takeDeckRequest();
    if (request === "share") openSharePanel();
    else if (request === "list") {
      const deck = controller.builderDeck();
      setPanelNotice(null);
      if (deck) setDeckPanel({ kind: "list", name: deck.name, entries: deck.entries, check: checkDeck(deck.entries) });
    } else if (request === "paste") {
      setPanelNotice(null);
      setDeckPanel({ kind: "paste", text: "", parsed: { name: "", entries: [], unreadable: [] } });
    }
    // The share panel belongs to the deck builder, a deck from a URL to the title (a match may have started under it).
    const open = deckPanel();
    if (open && ((open.kind !== "open" && !controller.view().deck) || (open.kind === "open" && controller.view().screen !== "title"))) setDeckPanel(null);
    // A press held still on a card shows it whole (the drag it might have started is dropped).
    if (pressed && pressCard && !longPressed && ++pressFrames >= LONG_PRESS_FRAMES) {
      resetCardText();
      setSheet(pressCard.cardId);
      // A short buzz says the press took (phones with a vibration motor; iPhone Safari has none to call).
      vibrate(LONG_PRESS_BUZZ_MS);
      longPressed = true;
      pressCard = null;
      dragFrom = null;
      editorDrag = null;
      setDrag(null);
      changed = true;
    }
    // The turn badge held REWIND_HOLD_MS becomes the 巻き戻し button (or says why it cannot go back).
    if (turnHoldAt !== null && (!controller.view().gui || replayHoldsInput(controller.replayView()) || !controller.canRewind())) turnHoldAt = null;
    if (turnHoldAt !== null) {
      const held = webPlatform.clock() - turnHoldAt;
      if (held >= REWIND_HOLD_MS) {
        turnHoldAt = null;
        turnHeld = true;
        vibrate(LONG_PRESS_BUZZ_MS);
        if (controller.rewindTurnNumber() === null) showNotice(REWIND_MISSING);
        else setRewind({ armed: false });
        changed = true;
      }
      const progress = turnHoldAt !== null && held >= REWIND_HOLD_SHOW_MS ? Math.min(1, (held - REWIND_HOLD_SHOW_MS) / (REWIND_HOLD_MS - REWIND_HOLD_SHOW_MS)) : null;
      if (progress !== turnHold()) {
        setTurnHold(progress);
        changed = true;
      }
    } else if (turnHold() !== null) {
      setTurnHold(null);
      changed = true;
    }
    if (rewind() && !controller.canRewind()) {
      setRewind(null);
      changed = true;
    }
    // The held card lifts and its ring fills only once the press is clearly not a tap.
    const lifting = pressed && pressCard && !longPressed && pressFrames >= LIFT_FRAMES ? pressCard : null;
    const shown = press();
    if (lifting) {
      const progress = Math.min(1, (pressFrames - LIFT_FRAMES) / (LONG_PRESS_FRAMES - LIFT_FRAMES));
      if (!shown || shown.progress !== progress || shown.cardId !== lifting.cardId) {
        setPress({ ...lifting, progress });
        changed = true;
      }
    } else if (shown) {
      setPress(null);
      changed = true;
    }
    if (sheet() && !controller.view().gui && !controller.view().editor) setSheet(null);
    lobby.frame();
    if (controller.remoteSession && controller.view().screen === "result") {
      postGame.follow(savedRoom());
      postGame.frame();
    } else postGame.follow(null);
    if (isOutdated() && !outdatedShown) {
      outdatedShown = true;
      // The match keeps going after a reload (the room is saved), so the notice stays up long.
      showNotice("アプリが更新されました。ページを再読み込みしてください（対戦は再読み込みで続きから）");
      noticeFrames = NOTICE_FRAMES * 8;
      controller.notify("アプリが更新されました。ページを再読み込みしてください");
      changed = true;
    }
    setOpponentName(controller.remoteSession ? "相手" : "CPU");
    if (controller.tick()) changed = true;
    const step = controller.replayView();
    const replayShown = replay();
    if (step?.event || step?.waiting || replayShown?.event || replayShown?.waiting) {
      if (!step || step.event !== replayShown?.event || step.frame !== replayShown?.frame || step.waiting !== replayShown?.waiting) setReplay(step);
    }
    const cut = controller.turnCutInView();
    if (cut !== cutIn()) setCutIn(cut);
    const nextClock = clockText();
    if (nextClock !== clock()) setClock(nextClock);
    pollCardArt();
    if (changed) refresh();
    syncFields();
    syncMinHeight();
  });

  return (
    <>
    <Switch
      fallback={
        // The title's buttons take clicks through focus, so the title steps aside while the panel is open.
        <Show when={!settingsOpen() && !deckPanel()} fallback={<View class="w-full h-full bg-gradient-to-b from-[#0f1b33] to-[#04070d]" />}>
          <TitleView controller={controller} view={view} refresh={refresh} width={size().width} height={size().height} openSettings={openSettings} lobby={lobby} />
        </Show>
      }
    >
      <Match when={view().gui}>
        {(gui) => (
          <MatchView
            view={gui()}
            state={(gui(), controller.session!.state)}
            hot={hot()}
            footer={matchFooter(gui())}
            leaving={leaving()}
            peek={gui().dialog ? null : peek()}
            endingTurn={(gui(), controller.endingTurn)}
            turnWarning={turnWarning()}
            endAsk={endAsk()}
            fromEditor={(gui(), controller.fromEditor)}
            drag={drag()}
            press={press()}
            fullText={fullText()}
            sheet={sheet()}
            sharing={sharing()}
            notice={notice()}
            clock={controller.remoteSession ? clock() : undefined}
            replay={replay()}
            cutIn={cutIn()}
            turnHold={turnHold()}
            rewind={rewindView()}
          />
        )}
      </Match>
      <Match when={view().deck}>{(deck) => <DeckView view={{ ...deck(), menu: undefined }} hot={hot()} footer={isPortrait(deck().geometry) ? DECK_TOUCH_FOOTER : fullText() && deck().detailFull ? DECK_FULL_TEXT_FOOTER : DECK_FOOTER} fullText={fullText()} />}</Match>
      <Match when={view().editor}>
        {(editor) => (
          <>
            <EditorView view={editor()} drag={drag()} press={press()} />
            <Show when={sheet()}>{(cardId) => <CardSheet g={size()} state={controller.boardEditor!} cardId={cardId()} />}</Show>
          </>
        )}
      </Match>
      <Match when={view().screen === "result"}>
        <ResultView
          controller={controller}
          view={view}
          refresh={refresh}
          postGame={postGame}
          width={size().width}
          height={size().height}
          onBack={() => {
            if (controller.remoteSession) saveRoom(null);
            controller.backToTitle();
            refresh();
          }}
        />
      </Match>
    </Switch>
    <Show when={settingsOpen()}>
      <SettingsPanel layout={panelLayout()} width={size().width} height={size().height} hot={settingsHot()} playerId={controller.playerId} />
    </Show>
    <Show when={builderMenuKey()} keyed>
      {(key) => {
        const menu = JSON.parse(key) as DeckMenuWindow;
        return (
        <PickerWindow
          title={menu.title}
          width={menu.kind === "decks" ? pickerListW(size().width) : pickerPanelW(size().width)}
          screenW={size().width}
          screenH={size().height}
          onClose={builderMenuClose}
        >
          {menu.kind === "decks" ? (
            <DeckListStep
              heading={menu.heading}
              decks={menu.decks.map((d) => ({ id: String(d.index), name: d.name }))}
              width={pickerListW(size().width)}
              screenH={size().height}
              empty={menu.empty}
              onBack={builderMenuClose}
              onPick={(deck) => builderMenuPick(Number(deck.id))}
            />
          ) : (
            <ChoiceStep items={menu.items} width={pickerPanelW(size().width)} screenH={size().height} onPick={builderMenuPick} />
          )}
        </PickerWindow>
        );
      }}
    </Show>
        <Show when={deckPanel()}>
      {(panel) => <DeckSharePanelView panel={panel()} layout={deckPanelBox()!} width={size().width} height={size().height} hot={panelHot()} notice={panelNotice()} />}
    </Show>
    </>
  );
}
