// The match screen: draws GuiView (client-core) at the rectangles of the web
// geometry (computeWebGuiGeometry). Every element sits where the core put it,
// so the core's hit test (hitTestGui) matches what is on screen. No game logic.
import { createSignal, Index, Show } from "solid-js";
import { Text, View } from "@pocketjs/framework/solid/components";
import {
  cardFieldLines,
  CPU,
  effectParagraphs,
  HUMAN,
  isPortrait,
  locateInstance,
  powerCount,
  powerNotes,
  webPileRect,
  END_PROTO,
  clipLine,
  fitLine,
  measureText,
  fitTextPx,
  rowGap,
  ridingLabel,
  smallTileBadges,
  stackLabel,
  wrapText,
  zoneLabel,
  type GameState,
  type GuiBox,
  type ScrollMark,
  type GuiGeometry,
  type GuiRowView,
  type GuiTile,
  type GuiView,
  type PanelTone,
  type PlayerId,
  type ReplayView,
  type TurnCutInView,
  type GuiTileStack,
  type TileBadge,
} from "@rangers-strike/client-core";
import { engine } from "./engine";
import { at, CardFace, inside, type Box } from "./ui";
import { ReplayLayer, replayHoldsInput, replayShake } from "./ReplayLayer";
import { TurnCutIn, TurnEdge } from "./TurnLayer";

/** What the other side is called on the board: 「CPU」, or 「相手」 in 対人戦 (app sets it every frame). */
let opponentName = "CPU";
export function setOpponentName(name: string): void {
  opponentName = name;
}

const ROW_LABELS: Record<string, [string, string]> = {
  [`${CPU}:command`]: ["", "コマンド"],
  [`${CPU}:rush`]: ["", "ラッシュ"],
  [`${CPU}:battle`]: ["", "バトル"],
  "player1:battle": ["自分", "バトル"],
  "player1:rush": ["自分", "ラッシュ"],
  "player1:command": ["自分", "コマンド"],
  "player1:hand": ["自分", "手札"],
};

// Class literals must be complete strings (PocketJS bakes them at build time).
const ROW_BG: Record<string, string> = {
  battle: "absolute rounded-[8] bg-gradient-to-r from-[#3b0d16] to-[#1a0a10] border border-[#7f1d1d]",
  rush: "absolute rounded-[8] bg-gradient-to-r from-[#0c1f4a] to-[#0a1024] border border-[#1e3a8a]",
  command: "absolute rounded-[8] bg-gradient-to-r from-[#073b2c] to-[#06161a] border border-[#065f46]",
  hand: "absolute rounded-[8] bg-gradient-to-r from-[#1e293b] to-[#0f172a] border border-[#334155]",
};
const ROW_LABEL_TEXT: Record<string, string> = {
  battle: "text-xs text-rose-300 font-bold",
  rush: "text-xs text-sky-300 font-bold",
  command: "text-xs text-emerald-300 font-bold",
  hand: "text-xs text-slate-300 font-bold",
};

export const TONE: Record<PanelTone, string> = {
  head: "text-sm text-white font-bold",
  body: "text-sm text-slate-200",
  dim: "text-sm text-slate-400",
  accent: "text-sm text-amber-300 font-bold",
};

/**
 * The turn line in the top bar, within maxPx: 16 px if it fits, else 14 px,
 * else 「あなた」 shortened to 「自分」, else 「自分の番」 (12 px if it takes that), else cut with 「…」.
 */
export function fitTopBar(text: string, maxPx: number): { text: string; px: 12 | 14 | 16 } {
  if (measureText(text, 16) <= maxPx) return { text, px: 16 };
  if (measureText(text, 14) <= maxPx) return { text, px: 14 };
  const short = text.replace("あなた", "自分");
  if (measureText(short, 14) <= maxPx) return { text: short, px: 14 };
  // The badge's colour already says whose turn it is: 「ターン5 自分の番」 on a narrow phone.
  const shorter = short.replace(/のターン$/, "の番");
  if (measureText(shorter, 14) > maxPx && measureText(shorter, 12) <= maxPx) return { text: shorter, px: 12 };
  return { text: fitLine(shorter, { fontPx: 14, maxWidthPx: maxPx }), px: 14 };
}

/** Where a phase's label goes: its box on a phone, its box past the current-phase bar on the PC. */
function phaseTextRect(r: Box, portrait: boolean): Box {
  return portrait ? r : { x: r.x + 12, y: r.y, w: r.w - 12, h: r.h };
}

/** The current phase's mark: an underline on a phone, a bar on the left on the PC. */
function phaseMarkRect(r: Box, portrait: boolean): Box {
  return portrait ? { x: r.x + 10, y: r.y + r.h - (r.h < 28 ? 1 : 3), w: r.w - 20, h: r.h < 28 ? 2 : 3 } : { x: r.x, y: r.y + 4, w: 4, h: r.h - 8 };
}

/** Narrow phones (logical width under 400): smaller top buttons leave room for the turn. */
function narrowTop(g: GuiGeometry): boolean {
  return g.width < 400;
}

/** PROTOTYPE: which of the two phase-end moves the big button is now (null: anything else it can say). */
export function endKind(view: GuiView): "rush" | "battle" | null {
  const b = view.endButton;
  if (!END_PROTO || !b.enabled || b.lines[1] !== "終了") return null;
  return b.lines[0] === "ラッシュ" ? "rush" : b.lines[0] === "バトル" ? "battle" : null;
}

/** PROTOTYPE ?end=b: the two fixed slots, side by side on a phone, one over the other on the PC. */
export function endSlot(g: GuiGeometry, kind: "rush" | "battle"): Box {
  const r = g.endButton;
  const i = kind === "rush" ? 0 : 1;
  if (isPortrait(g)) {
    const w = Math.floor((r.w - 6) / 2);
    return { x: r.x + i * (w + 6), y: r.y, w, h: r.h };
  }
  const h = Math.floor((r.h - 8) / 2);
  return { x: r.x, y: r.y + i * (h + 8), w: r.w, h };
}

/** Buttons beside the end-phase button (not part of GuiView; the app handles their clicks). */
export function matchButtons(g: GuiGeometry): { turn: Box; all: Box; log: Box; leave: Box; settings: Box; share: Box } {
  const e = g.endButton;
  if (isPortrait(g)) {
    const w = Math.floor((e.x - 8 - 8 - 12) / 3);
    const narrow = narrowTop(g);
    const leaveW = narrow ? 88 : 108;
    const smallW = narrow ? 48 : 64;
    const gap = narrow ? 6 : 8;
    const leaveX = g.width - 8 - leaveW;
    const topY = Math.floor((g.topBar.h - 28) / 2);
    return {
      leave: { x: leaveX, y: topY, w: leaveW, h: 28 },
      settings: { x: leaveX - gap - smallW, y: topY, w: smallW, h: 28 },
      share: { x: leaveX - (gap + smallW) * 2, y: topY, w: smallW, h: 28 },
      ...(END_PROTO === "b"
        ? { turn: { x: 8, y: e.y, w: 68, h: e.h }, all: { x: 82, y: e.y, w: 50, h: e.h }, log: { x: 138, y: e.y, w: 40, h: e.h } }
        : {
      turn: { x: 8, y: e.y, w, h: e.h },
      all: { x: 8 + w + 6, y: e.y, w, h: e.h },
      log: { x: 8 + (w + 6) * 2, y: e.y, w, h: e.h },
          }),
    };
  }
  return {
    leave: { x: g.width - 176, y: 7, w: 168, h: 30 },
    settings: { x: g.width - 176 - 10 - 96, y: 7, w: 96, h: 30 },
    share: { x: g.width - 176 - (10 + 96) * 2, y: 7, w: 96, h: 30 },
    turn: { x: e.x, y: e.y + e.h + 14, w: e.w, h: 36 },
    all: { x: e.x, y: e.y + e.h + 58, w: e.w, h: 36 },
    log: { x: e.x, y: e.y + e.h + 102, w: e.w, h: 36 },
  };
}

/** Where the end-turn button's question goes: above the phone's button row, or left of the PC's button. */
export function turnWarningRect(g: GuiGeometry): Box {
  const turn = matchButtons(g).turn;
  if (isPortrait(g)) return { x: 8, y: turn.y - 44, w: g.width - 16, h: 38 };
  // Over the board rows, short of the pile column.
  const row = g.rows[0]!;
  const w = Math.min(440, row.w - 16);
  return { x: row.x + row.w - w - 8, y: turn.y, w, h: turn.h };
}

/** A card a finger is held on (phone long press): `progress` 0→1 fills the ring, at 1 the card's sheet opens. */
export type PressView = { cardId: string; rect: Box; progress: number };

type ScreenSize = { width: number; height: number };

/** Dots of the long-press ring. */
const RING_DOTS = 16;

/** A card being dragged: drawn under the pointer. */
export type DragView = { cardId: string; x: number; y: number; w: number; h: number };

/**
 * The ‹n / n› marks of a board row that shows only some of its cards, with
 * the larger area a tap on them takes (the app pages the row by its cards).
 */
export function rowMarks(row: GuiRowView): { direction: -1 | 1; text: string; rect: Box; tap: Box }[] {
  const y = row.rect.y + row.rect.h / 2 - 12;
  const marks: { direction: -1 | 1; text: string; rect: Box; tap: Box }[] = [];
  if (row.moreLeft > 0) marks.push({ direction: -1, text: `‹${row.moreLeft}`, rect: { x: row.rect.x - 8, y, w: 34, h: 24 }, tap: { x: row.rect.x - 12, y: y - 10, w: 44, h: 44 } });
  if (row.moreRight > 0) {
    const x = row.rect.x + row.rect.w - 28;
    marks.push({ direction: 1, text: `${row.moreRight}›`, rect: { x, y, w: 34, h: 24 }, tap: { x: x - 6, y: y - 10, w: 44, h: 44 } });
  }
  return marks;
}

const CARD_RATIO = 190 / 130;

/** Cards stacked on an operation card (クロックアップ: face down, ミラーワールド: face up). */
type PileStack = { count: number; hidden: number; topId: string };
/** `peek`: an operation card shows itself and the cards stacked on it when hovered or tapped. */
export type PileCard = { cardId: string; hidden: boolean; rect: Box; stack?: PileStack; peek?: { title: string; cards: PeekCard[]; ids: string[] } };
/** A card in the enlarged view; a caption says what is stacked on what. */
export type PeekCard = { cardId: string; hidden: boolean; caption?: string };
/** `counted`: the title already says how many cards there are (the power zone), so the peek adds no （N枚）. */
type PileSection = { title: string; label: string; tone: string; labelRect: Box; cards: PileCard[]; all: PeekCard[]; count: number; ids: string[]; counted?: boolean };
export type PileLayout = { narrow: boolean; deck: Box | null; discard: PileCard | null; discardAll: { title: string; cards: PeekCard[] }; discardIds: string[]; discardTap: { rect: Box } | null; counts: { text: string; rect: Box }[]; sections: PileSection[] };
/** Cards shown enlarged together: a whole zone, so both cards of a tag operation are side by side. `ids`: the cards a tap can act on. */
/**
 * `scroll`: on a phone, keep the cards large (a few to a row) and scroll the rows that do not fit, rather than shrinking
 * every card to fit (RS-580's piles can hold 30 cards: 2026-12-17「スマホは大きいカードで縦スクロール」).
 */
export type PilePeek = { key: string; title: string; cards: PeekCard[]; anchor: Box; ids: string[]; scroll?: boolean };

type ZoneCard = GameState["players"][PlayerId]["power"][number];

function pileStack(card: ZoneCard): PileStack | undefined {
  const stacked = card.stackedCards ?? [];
  if (stacked.length === 0) return undefined;
  const top = stacked[stacked.length - 1]!;
  return { count: stacked.length, hidden: stacked.filter((c) => c.faceDown).length, topId: top.faceDown ? "back" : top.cardId };
}

function operationPeek(state: GameState, who: string, card: ZoneCard): { title: string; cards: PeekCard[]; ids: string[] } {
  const name = state.definitions[card.cardId]?.name ?? card.cardId;
  const stacked = card.stackedCards?.length ?? 0;
  return { title: `${who}の常駐：${name}${stacked ? `（重ね${stacked}枚）` : ""}`, cards: peekCards([card]), ids: [card.instanceId] };
}

/**
 * A board unit with cards stacked under it, shown enlarged when it is tapped (the unit, then what is under it),
 * as a tapped 常駐 shows its stack. Null when nothing is stacked under it.
 */
export function unitStackPeek(state: GameState, player: PlayerId, zone: "battle" | "rush", instanceId: string, anchor: Box): PilePeek | null {
  const card = state.players[player][zone].find((c) => c.instanceId === instanceId);
  if (!card?.stackedCards?.length || card.faceDown) return null;
  const who = player === HUMAN ? "自分" : opponentName;
  const name = state.definitions[card.cardId]?.name ?? card.cardId;
  return { key: `u:${instanceId}`, title: `${who}の${zone === "battle" ? "バトル" : "ラッシュ"}：${name}（重ね${card.stackedCards.length}枚）`, cards: peekCards([card]), anchor, ids: [] };
}

/**
 * A zone's cards for the enlarged view. Cards stacked on an operation follow
 * it: face-up ones one by one, face-down ones as one back with their count
 * (nobody looks at them).
 */
function peekCards(cards: readonly ZoneCard[]): PeekCard[] {
  return cards.flatMap((card) => {
    const stacked = card.stackedCards ?? [];
    if (stacked.length === 0) return [{ cardId: card.cardId, hidden: !!card.faceDown }];
    const down = stacked.filter((c) => c.faceDown).length;
    return [
      { cardId: card.cardId, hidden: false, caption: `重ね ${stacked.length}枚` },
      ...stacked.filter((c) => !c.faceDown).map((c) => ({ cardId: c.cardId, hidden: false, caption: "↑表向きで重ね" })),
      ...(down > 0 ? [{ cardId: "back", hidden: true, caption: `↑裏向き ${down}枚` }] : []),
    ];
  });
}

/**
 * The pile column of one player: deck and top discard as cards, then the
 * power zone (face-down cards show their back) and the operation zone (常駐)
 * as small cards. The narrow column of a phone held upright has no room for
 * the deck image or a power fan: it shows counts and the operation cards
 * one under the other, never overlapping. Removed cards (除外) get a label
 * row while there are any. Hovering or tapping a zone shows
 * all of its cards enlarged (pileHit / PeekPanel).
 */
export function pileLayout(state: GameState, player: PlayerId, rect: Box): PileLayout {
  const p = state.players[player];
  const who = player === HUMAN ? "自分" : opponentName;
  const narrow = rect.w < 110;
  const x0 = rect.x + 6;
  const availW = rect.w - 12;
  const counts: { text: string; rect: Box }[] = [];
  // Power is not the zone's card count: the opponent's multi-category commands add to it.
  const power = powerCount(engine, state, player);
  const notes = powerNotes(power);
  const powerTitle = `${who}のパワー ${power.total}（パワーゾーン${power.zone}枚${power.multi ? `＋相手のマルチカテゴリ${power.multi}` : ""}${power.other ? `＋効果${power.other}` : ""}）`;
  const all = (cards: readonly ZoneCard[]) => peekCards(cards);
  const bottom = rect.y + rect.h - 6;
  const sections: PileSection[] = [];
  // The whole discard pile, newest first: hovering or tapping it shows every card, not just the top one.
  const discardAll = { title: `${who}の捨札（${p.discard.length}枚・新しい順）`, cards: [...p.discard].reverse().map((c) => ({ cardId: c.cardId, hidden: false })) };
  // Removed from the game (除外): a label row only while it holds cards; hovering or tapping it shows them all, newest first.
  const exile = p.exile ?? [];
  const exileSection = (labelRect: Box): PileSection => ({
    title: `${who}の除外`,
    label: `除外 ${exile.length}`,
    tone: "text-xs text-rose-300 font-bold",
    labelRect,
    cards: [],
    all: peekCards([...exile].reverse()),
    count: exile.length,
    ids: exile.map((c) => c.instanceId),
  });
  if (narrow) {
    let y = rect.y + 6;
    let discardRow: Box | null = null;
    for (const text of [`山札 ${p.deck.length}`, `捨札 ${p.discard.length}`]) {
      counts.push({ text, rect: { x: rect.x, y, w: rect.w, h: 18 } });
      discardRow = { x: rect.x, y, w: rect.w, h: 18 };
      y += 18;
    }
    // No room for the discard image: its count row takes the tap instead.
    const discardTap = p.discard.length > 0 && discardRow ? { rect: discardRow } : null;
    if (exile.length) {
      sections.push(exileSection({ x: rect.x, y, w: rect.w, h: 18 }));
      y += 18;
    }
    sections.push({ title: powerTitle, label: `パワー ${power.total}`, tone: "text-xs text-amber-300 font-bold", labelRect: { x: rect.x, y, w: rect.w, h: 18 }, cards: [], all: all(p.power), count: p.power.length, ids: p.power.map((c) => c.instanceId), counted: true });
    y += 22;
    if (p.operation.length) {
      const labelRect = { x: rect.x, y, w: rect.w, h: 18 };
      // The top card of a stack on the first 常駐 peeks 3 px above it: below the label, not over it.
      y += p.operation[0]!.stackedCards?.length ? 21 : 18;
      const n = p.operation.length;
      const w = Math.min(availW - 4, Math.floor((bottom - y - 4 * (n - 1)) / n / CARD_RATIO));
      const h = Math.round(w * CARD_RATIO);
      const cards = p.operation.map((c, i) => ({ cardId: c.cardId, hidden: false, rect: { x: rect.x + Math.round((rect.w - w) / 2), y: y + i * (h + 4), w, h }, stack: pileStack(c), peek: operationPeek(state, who, c) }));
      sections.push({ title: `${who}の常駐`, label: `常駐 ${n}`, tone: "text-xs text-violet-300 font-bold", labelRect, cards, all: all(p.operation), count: n, ids: p.operation.map((c) => c.instanceId) });
    }
    return { narrow, deck: null, discard: null, discardAll, discardIds: p.discard.map((c) => c.instanceId), discardTap, counts, sections };
  }
  const cardW = Math.min(64, Math.floor((rect.w - 18) / 2));
  const deckRect: Box = { x: x0, y: rect.y + 8, w: cardW, h: Math.round(cardW * CARD_RATIO) };
  const top = p.discard[p.discard.length - 1];
  const discardRect: Box = { ...deckRect, x: rect.x + rect.w - 6 - cardW };
  let y = deckRect.y + deckRect.h + 2;
  counts.push({ text: `山札 ${p.deck.length}`, rect: { ...deckRect, y, h: 20 } });
  counts.push({ text: `捨札 ${p.discard.length}`, rect: { ...discardRect, y, h: 20 } });
  y += 22;
  if (exile.length) {
    sections.push(exileSection({ x: rect.x, y, w: rect.w, h: 18 }));
    y += 18;
  }
  const zones = [
    { title: powerTitle, label: `パワー ${power.total}${notes ? `(${notes})` : ""}`, tone: "text-xs text-amber-300 font-bold", cards: p.power, operation: false, counted: true },
    ...(p.operation.length ? [{ title: `${who}の常駐`, label: `常駐 ${p.operation.length}`, tone: "text-xs text-violet-300 font-bold", cards: p.operation, operation: true, counted: false }] : []),
  ];
  const share = Math.floor((bottom - y) / zones.length);
  zones.forEach((zone, zi) => {
    const sy = y + zi * share;
    const labelRect: Box = { x: rect.x, y: sy, w: rect.w, h: 18 };
    const fanTop = sy + 18;
    const fanH = share - 22;
    const n = zone.cards.length;
    const cards: PileCard[] = [];
    if (n > 0 && fanH >= 20) {
      // Side by side while they fit (a tag operation's two cards), overlapping beyond that.
      const w = Math.min(60, Math.floor(fanH / CARD_RATIO));
      const h = Math.round(w * CARD_RATIO);
      const step = n > 1 ? Math.min(w + 4, Math.floor((availW - w) / (n - 1))) : 0;
      zone.cards.forEach((c, i) => cards.push({ cardId: c.cardId, hidden: !!c.faceDown, rect: { x: x0 + i * step, y: fanTop, w, h }, stack: pileStack(c), peek: zone.operation ? operationPeek(state, who, c) : undefined }));
    }
    sections.push({ title: zone.title, label: zone.label, tone: zone.tone, labelRect, cards, all: all(zone.cards), count: n, ids: zone.cards.map((c) => c.instanceId), counted: zone.counted });
  });
  return {
    narrow,
    deck: p.deck.length > 0 ? deckRect : null,
    discard: top ? { cardId: top.cardId, hidden: false, rect: discardRect } : null,
    discardAll,
    // A tap on the discard pile opens what its cards can do (self-rush from the discard, discard-paid commands).
    discardIds: p.discard.map((c) => c.instanceId),
    discardTap: null,
    counts,
    sections,
  };
}

/** The zone under a point (a pile card or a zone label), as the cards to show enlarged. */
export function pileHit(layouts: PileLayout[], point: { x: number; y: number }): PilePeek | null {
  for (const layout of layouts) {
    const discardHit = [layout.discardTap?.rect, layout.discard?.rect].find((r) => r && inside(r, point));
    if (discardHit) {
      const { title, cards } = layout.discardAll;
      return { key: `d:${discardHit.x}:${discardHit.y}:${cards.length}`, title, cards, anchor: discardHit, ids: layout.discardIds };
    }
    for (const section of layout.sections) {
      // The last card drawn is on top where cards overlap.
      const card = [...section.cards].reverse().find((c) => inside(c.rect, point));
      if (card?.peek) {
        return { key: `${card.peek.title}:${card.rect.x}:${card.rect.y}`, title: card.peek.title, cards: card.peek.cards, anchor: card.rect, ids: card.peek.ids };
      }
      const hit = inside(section.labelRect, point) ? section.labelRect : card?.rect;
      if (hit && section.all.length > 0) {
        return { key: `${section.title}:${section.all.map((c) => c.caption ?? c.cardId).join(",")}`, title: section.counted ? section.title : `${section.title}（${section.count}枚）`, cards: section.all, anchor: hit, ids: section.ids };
      }
    }
  }
  return null;
}

function PilePanel(props: { state: GameState; player: PlayerId; rect: Box }) {
  const layout = () => pileLayout(props.state, props.player, props.rect);
  return (
    <>
      <View class="absolute rounded-[8] bg-[#0b1220d0] border border-[#25324d]" style={at(props.rect)} />
      <Show when={layout().deck}>{(deck) => <CardFace cardId="back" hidden rect={deck()} />}</Show>
      <Show when={layout().discard}>{(top) => <CardFace cardId={top().cardId} rect={top().rect} />}</Show>
      <Index each={layout().counts}>
        {(count) => (
          <View class="absolute flex-row items-center justify-center" style={at(count().rect)}>
            <Text class="text-xs text-slate-300">{count().text}</Text>
          </View>
        )}
      </Index>
      <Index each={layout().sections}>
        {(section) => (
          <>
            <View class={layout().narrow ? "absolute flex-row items-center justify-center" : "absolute flex-row items-center px-[8]"} style={at(section().labelRect)}>
              <ScaledText cls={section().tone} text={section().label} px={layout().narrow ? fitTextPx(section().label, section().labelRect.w - 3) : 12} />
            </View>
            <Index each={section().cards}>{(card) => <PileCardFace card={card()} />}</Index>
          </>
        )}
      </Index>
    </>
  );
}

/** 12 px text drawn at `px` (12 or less): the baked fonts start at 12. It keeps its place, shrunk about its middle. */
export function ScaledText(props: { cls: string; text: string; px: number }) {
  return (
    <View style={{ scale: props.px / 12 }}>
      <Text class={props.cls}>{props.text}</Text>
    </View>
  );
}

/** A pile card; one with cards stacked on it shows the top of the stack behind it and their count. */
function PileCardFace(props: { card: PileCard }) {
  const r = () => props.card.rect;
  return (
    <>
      <Show when={props.card.stack}>
        {(stack) => <CardFace cardId={stack().topId} hidden={stack().topId === "back"} rect={{ x: r().x + 3, y: r().y - 3, w: r().w, h: r().h }} />}
      </Show>
      <CardFace cardId={props.card.cardId} hidden={props.card.hidden} rect={r()} />
      <Show when={props.card.stack}>
        {(stack) => (
          <View
            class={stack().hidden === stack().count ? "absolute flex-row items-center justify-center rounded-[3] bg-[#1e1b4bf0] border border-violet-400" : "absolute flex-row items-center justify-center rounded-[3] bg-[#422006f0] border border-amber-400"}
            style={at({ x: r().x + 1, y: r().y + r().h - 17, w: r().w - 2, h: 16 })}
          >
            <ScaledText cls="text-xs text-white font-bold" text={stackLabel(stack())} px={fitTextPx(stackLabel(stack()), r().w - 4, 7)} />
          </View>
        )}
      </Show>
    </>
  );
}

/** The card stacked nearest a unit peeks out above and right of it, as the 常駐 pile shows its top card. */
function StackUnder(props: { stack: GuiTileStack; rect: Box; dimmed: boolean }) {
  const r = (): Box => ({ x: props.rect.x + 4, y: props.rect.y - 4, w: props.rect.w, h: props.rect.h });
  return (
    <>
      <CardFace cardId={props.stack.topId} hidden={props.stack.topId === "back"} rect={r()} />
      <Show when={props.dimmed}>
        <View class="absolute rounded-[5] bg-[#020617b8]" style={at(r())} />
      </Show>
    </>
  );
}

/** How many cards are under a unit, in its top-right corner (under the 「ライド中」 band when it rides). */
function StackChip(props: { stack: GuiTileStack; rect: Box; riding: boolean }) {
  const w = () => Math.ceil(measureText(stackLabel(props.stack), 12)) + 8;
  return (
    <View
      class={props.stack.hidden === props.stack.count ? "absolute flex-row items-center justify-center rounded-[4] bg-[#1e1b4bf0] border border-violet-300" : "absolute flex-row items-center justify-center rounded-[4] bg-[#422006f0] border border-amber-300"}
      style={at({ x: props.rect.x + props.rect.w - w() - 2, y: props.rect.y + (props.riding ? 20 : 2), w: w(), h: 18 })}
    >
      <Text class="text-xs text-white font-bold">{stackLabel(props.stack)}</Text>
    </View>
  );
}

/** 「SP1」, or the number alone where the tile is too narrow to keep it clear of the stack chip (a short phone screen). */
function spLabel(sp: number, tileW: number): string {
  return tileW >= 50 ? `SP${sp}` : String(sp);
}

/** A unit's current SP, on top of the BP badge at its left end (the stack chip is on the right). `bottom` is the BP badge's top edge. */
function SpBadge(props: { sp: number; rect: Box; bottom: number }) {
  const label = () => spLabel(props.sp, props.rect.w);
  const w = () => Math.max(18, Math.ceil(measureText(label(), 12)) + 6);
  return (
    <View
      class="absolute flex-row items-center justify-center rounded-[4] bg-[#fbbf24] border border-amber-100"
      style={at({ x: props.rect.x + 2, y: props.bottom - 19, w: w(), h: 18 })}
    >
      <Text class="text-xs text-slate-950 font-bold">{label()}</Text>
    </View>
  );
}

/**
 * `covered`: a unit rides this vehicle and is drawn over all but its left edge.
 * `gap`: on a compact board (small cards), the space to the next card; the badges are then `smallTileBadges`.
 */
type TileState = { tile: GuiTile; rect: Box; focused: boolean; targetable: boolean; dimmed: boolean; actionable: boolean; covered?: boolean; swapFrom?: boolean; gap?: number };

/** 「入れ替え元」, or 「入替元」 when the tile is too narrow for it (text-xs = 12 px a letter). */
function swapLabel(width: number): string {
  return width >= 12 * 5 + 4 ? "入れ替え元" : "入替元";
}

/**
 * One badge. A component, not a helper called with the badge's value: a <Show> child runs once, so the helper kept the
 * first BP and the first place (2026-12-24: on a phone the badges stayed behind when the page's height changed).
 */
function SmallBadge(props: { badge: TileBadge; box: string; cls: string }) {
  return (
    <View class={props.box} style={at(props.badge.rect)}>
      <ScaledText cls={props.cls} text={props.badge.text} px={props.badge.px} />
    </View>
  );
}

/** The badges of a small card (client-core smallTileBadges): the same colours as on a larger one. */
function SmallBadges(props: { tile: GuiTile; rect: Box; gap: number; covered: boolean }) {
  const badges = () => smallTileBadges(props.tile, props.rect, props.gap, props.covered);
  return (
    <>
      <Show when={badges().stack}>
        {(stack) => (
          <View
            class={stack().hidden ? "absolute flex-row items-center justify-center rounded-[3] bg-[#1e1b4bf0] border border-violet-300" : "absolute flex-row items-center justify-center rounded-[3] bg-[#422006f0] border border-amber-300"}
            style={at(stack().rect)}
          >
            <ScaledText cls="text-xs text-white font-bold" text={stack().text} px={stack().px} />
          </View>
        )}
      </Show>
      <Show when={badges().ride}>{(ride) => <SmallBadge badge={ride()} box="absolute flex-row items-center justify-center bg-[#0e7490e0] rounded-[3]" cls="text-xs text-white font-bold" />}</Show>
      <Show when={badges().sub}>{(sub) => <SmallBadge badge={sub()} box="absolute flex-row items-center justify-center bg-[#000000c0] rounded-[3]" cls="text-xs text-white font-bold" />}</Show>
      <Show when={badges().sp}>{(sp) => <SmallBadge badge={sp()} box="absolute flex-row items-center justify-center rounded-[3] bg-[#fbbf24] border border-amber-100" cls="text-xs text-slate-950 font-bold" />}</Show>
    </>
  );
}

function Tile(props: TileState) {
  const small = () => props.gap !== undefined;
  const badgeH = 20;
  // A BP needs about 36 px (4 digits) or 44 px (5 digits, 「10000」); on narrow phones the badge may overhang the tile's edges a little.
  const badgeW = () => Math.max(props.rect.w - 4, Math.ceil(measureText(props.tile.sub, 12)) + 8);
  return (
    <>
      <Show when={props.tile.stack}>{(stack) => <StackUnder stack={stack()} rect={props.rect} dimmed={props.dimmed} />}</Show>
      <CardFace cardId={props.tile.cardId} hidden={props.tile.kind === "hidden"} name={props.tile.name} rect={props.rect} sideways={props.tile.held} />
      <Show when={small()}>
        <SmallBadges tile={props.tile} rect={props.rect} gap={props.gap ?? 0} covered={!!props.covered} />
      </Show>
      <Show when={!small() && props.tile.stack}>{(stack) => <StackChip stack={stack()} rect={props.rect} riding={!!props.tile.ridingOn} />}</Show>
      <Show when={!small() && props.tile.ridingOn}>
        <View
          class="absolute flex-row items-center justify-center bg-[#0e7490e0] rounded-[3]"
          style={{ insetL: props.rect.x + 2, insetT: props.rect.y + 2, width: props.rect.w - 4, height: 16 }}
        >
          <Text class="text-xs text-white font-bold">{ridingLabel(props.tile)}</Text>
        </View>
      </Show>
      <Show when={!small() && props.tile.kind !== "hidden" && props.tile.sub && !props.covered}>
        <View
          class="absolute flex-row items-center justify-center bg-[#000000c0] rounded-[3]"
          style={{ insetL: props.rect.x + Math.round((props.rect.w - badgeW()) / 2), insetT: props.rect.y + props.rect.h - badgeH - 2, width: badgeW(), height: badgeH }}
        >
          <Text class="text-xs text-white font-bold">{props.tile.sub}</Text>
        </View>
      </Show>
      <Show when={!small() && !props.covered && props.tile.sp}>
        {(sp) => <SpBadge sp={sp()} rect={props.rect} bottom={props.rect.y + props.rect.h - badgeH - 2} />}
      </Show>
      <Show when={props.dimmed}>
        <View class="absolute rounded-[5] bg-[#020617b8]" style={at(props.rect)} />
      </Show>
      <Show when={props.tile.selected}>
        <View class="absolute rounded-[6] border-[3] border-sky-400" style={at(props.rect)} />
      </Show>
      <Show when={props.focused}>
        <View class="absolute rounded-[7] border-[3] border-white" style={at({ x: props.rect.x - 3, y: props.rect.y - 3, w: props.rect.w + 6, h: props.rect.h + 6 })} />
      </Show>
      <Show when={!props.focused && props.targetable}>
        <View class="absolute rounded-[7] border-[3] border-rose-400" style={at({ x: props.rect.x - 3, y: props.rect.y - 3, w: props.rect.w + 6, h: props.rect.h + 6 })} />
      </Show>
      <Show when={!props.focused && !props.targetable && props.actionable && !props.dimmed && !props.swapFrom}>
        <View class="absolute rounded-[6] border-[2] border-amber-400" style={at({ x: props.rect.x - 2, y: props.rect.y - 2, w: props.rect.w + 4, h: props.rect.h + 4 })} />
      </Show>
      {/* モーフ・カメンライドの入れ替え元: 選択ウィンドウで選ぶカードと入れ替わるユニット。 */}
      <Show when={props.swapFrom}>
        <View class="absolute rounded-[7] border-[3] border-fuchsia-400" style={at({ x: props.rect.x - 3, y: props.rect.y - 3, w: props.rect.w + 6, h: props.rect.h + 6 })} />
        <View
          class="absolute flex-row items-center justify-center bg-fuchsia-500 rounded-[3]"
          style={{ insetL: props.rect.x - 3, insetT: props.rect.y + 2, width: props.rect.w + 6, height: 18 }}
        >
          <Text class="text-xs text-white font-bold">{swapLabel(props.rect.w + 6)}</Text>
        </View>
      </Show>
    </>
  );
}

/** Popup next to a card, or the centred list (variants / every action). */
/** "▲ 前へ（3件）" / "▼ 次へ（5件）": what a window keeps out of view, tapped (or swiped) to page through it. */
function ScrollMarks(props: { marks: ScrollMark[] | undefined }) {
  return (
    <Index each={props.marks ?? []}>
      {(mark) => (
        <View
          class={mark().direction > 0 ? "absolute flex-row items-center justify-end px-[8] rounded-[6] bg-[#334155]" : "absolute flex-row items-center justify-start px-[8] rounded-[6] bg-[#334155]"}
          style={at({ x: mark().rect.x, y: mark().rect.y + 1, w: mark().rect.w, h: mark().rect.h - 2 })}
        >
          <Text class="text-sm text-amber-200 font-bold">{mark().text}</Text>
        </View>
      )}
    </Index>
  );
}

/** A finger-sized menu row (phone): drawn as a separate button with a gap to the next one. */
const tall = (rect: { h: number }) => rect.h > 32;

export function MenuBox(props: { box: GuiBox; accent: boolean }) {
  return (
    <>
      <View
        class={props.accent ? "absolute rounded-[10] bg-[#0b1220f2] border-[2] border-sky-400 shadow-lg" : "absolute rounded-[10] bg-[#0b1220f2] border-[2] border-slate-500 shadow-lg"}
        style={at({ x: props.box.rect.x - 6, y: props.box.rect.y - 6, w: props.box.rect.w + 20, h: props.box.rect.h + 12 })}
      />
      <View class="absolute flex-row items-center" style={at(props.box.titleRect)}>
        <Text class="text-sm text-sky-300 font-bold">{props.box.title}</Text>
      </View>
      <Index each={props.box.info ?? []}>
        {(line) => (
          <View class="absolute flex-row items-center" style={at(line().rect)}>
            <Text class={TONE[line().tone]}>{line().text}</Text>
          </View>
        )}
      </Index>
      <Index each={props.box.groups ?? []}>
        {(group) => (
          <>
            <View class="absolute rounded-[8] bg-[#1e293b] border border-[#334155]" style={at(group().rect)} />
            <View class="absolute flex-row items-center" style={at(group().nameRect)}>
              <Text class="text-sm text-slate-100 font-bold">{group().text}</Text>
            </View>
          </>
        )}
      </Index>
      <Show when={props.box.groups}>
        <Index each={props.box.rows}>
          {(row) => (
            <View
              class={row().selected ? "absolute flex-row items-center justify-center rounded-[6] bg-gradient-to-r from-sky-600 to-blue-700" : "absolute flex-row items-center justify-center rounded-[6] bg-[#334155]"}
              style={at(row().rect)}
            >
              <Text class={row().selected ? "text-sm text-white font-bold" : "text-sm text-slate-100"}>{row().text}</Text>
            </View>
          )}
        </Index>
      </Show>
      <Index each={props.box.groups ? [] : props.box.rows}>
        {(row) => (
          <View
            class={
              row().selected
                ? "absolute flex-row items-center px-[8] rounded-[6] bg-gradient-to-r from-sky-600 to-blue-700"
                : tall(row().rect)
                  ? "absolute flex-row items-center px-[8] rounded-[6] bg-[#1e293b] border border-[#334155]"
                  : "absolute flex-row items-center px-[4] rounded-[5]"
            }
            style={at(tall(row().rect) ? { x: row().rect.x - 2, y: row().rect.y + 3, w: row().rect.w + 12, h: row().rect.h - 6 } : { x: row().rect.x - 2, y: row().rect.y, w: row().rect.w + 12, h: row().rect.h })}
          >
            <Text class={row().selected ? "text-sm text-white font-bold" : "text-sm text-slate-100"}>{row().text}</Text>
          </View>
        )}
      </Index>
      <ScrollMarks marks={props.box.marks} />
    </>
  );
}

/**
 * A held card lifted a little above its place, with a ring of dots over it that lights clockwise
 * from the top as the press goes on: the player sees the long press coming and can let go first.
 */
export function PressRing(props: { press: PressView }) {
  const r = () => props.press.rect;
  const lift = 8;
  const center = () => ({ x: r().x + r().w / 2, y: r().y - lift + r().h / 2 });
  // Around the card's middle, wider than the card so the dots stand out beside it as well as over it.
  const radius = () => Math.max(20, r().w / 2 + 6);
  const dots = Array.from({ length: RING_DOTS }, (_, i) => i);
  return (
    <>
      <View class="absolute rounded-[8] border-[2] border-sky-300 shadow-lg" style={at({ x: r().x - 2, y: r().y - lift - 2, w: r().w + 4, h: r().h + 4 })}>
        <CardFace cardId={props.press.cardId} rect={{ x: 2, y: 2, w: r().w, h: r().h }} />
      </View>
      <Index each={dots}>
        {(i) => {
          const angle = () => (i() / RING_DOTS) * Math.PI * 2 - Math.PI / 2;
          const lit = () => i() < Math.round(props.press.progress * RING_DOTS);
          return (
            <View
              class={lit() ? "absolute w-[8] h-[8] rounded-full bg-sky-300 border border-[#0f172a]" : "absolute w-[8] h-[8] rounded-full bg-[#334155] border border-[#0f172a]"}
              style={at({ x: center().x + Math.cos(angle()) * radius() - 4, y: center().y + Math.sin(angle()) * radius() - 4, w: 8, h: 8 })}
            />
          );
        }}
      </Index>
    </>
  );
}

/**
 * Where the enlarged cards of a pile zone go (also used to hit-test a card in it).
 * `avoid`: the zone's menu (its popup) when one is open: the cards are laid out beside it, never under it,
 * so every card of the zone can still be seen (a phone's menu used to cover the right-hand cards).
 */
export function peekLayout(g: GuiGeometry, peek: PilePeek, avoid?: Box | null) {
  const portrait = isPortrait(g);
  const top = portrait ? g.board.y + 8 : g.board.y;
  const bottom = g.board.y + g.board.h;
  const full = placePeek(g, peek, top, g.board.h - 8, bottom);
  if (!avoid || !overlaps(full.panel, avoid)) return full;
  // The larger free band above or below the menu.
  const above = { top, bottom: avoid.y - 6 };
  const below = { top: avoid.y + avoid.h + 6, bottom };
  const band = above.bottom - above.top >= below.bottom - below.top ? above : below;
  return placePeek(g, peek, band.top, band.bottom - band.top, band.bottom);
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Where a phone's zone menu goes when a tap opens one over the enlarged cards: just under them, not over them.
 * The anchor is the cards' panel itself: it starts at the top of the board, and client-core puts a popup
 * under an anchor that starts in the upper half (kept above the footer; peekLayout then fits the cards above it).
 */
export function peekMenuAnchor(g: GuiGeometry, peek: PilePeek): Box {
  return isPortrait(g) ? peekLayout(g, peek).panel : peek.anchor;
}

/** The first row shown of a scrolled enlarged zone (`PilePeek.scroll`), for the zone with `key`; another zone starts at the top. */
const [peekScroll, setPeekScroll] = createSignal<{ key: string; row: number }>({ key: "", row: 0 });
/** Columns of a scrolled zone on a phone: cards about as large as a hand card. */
const SCROLL_PEEK_COLS = 5;
/** Room right of the cards for the scroll bar. */
const SCROLL_PEEK_BAR = 10;

/** Moves a scrolled enlarged zone by `rows` (down when positive). False when it cannot move. */
export function scrollPeek(g: GuiGeometry, peek: PilePeek, avoid: Box | null | undefined, rows: number): boolean {
  const scroll = peekLayout(g, peek, avoid).scroll;
  if (!scroll) return false;
  const row = Math.max(0, Math.min(scroll.total - scroll.shown, scroll.first + rows));
  if (row === scroll.first) return false;
  setPeekScroll({ key: peek.key, row });
  return true;
}

/** The enlarged cards from `top`, at most `maxH` tall and ending by `bottom` (as many columns as it takes for all of them to fit). */
function placePeek(g: GuiGeometry, peek: PilePeek, top: number, maxH: number, bottom: number) {
  const n = peek.cards.length;
  const portrait = isPortrait(g);
  if (peek.scroll && portrait && n > SCROLL_PEEK_COLS) return placeScrolledPeek(g, peek, top, maxH);
  const pile = webPileRect(g, HUMAN);
  const captionH = peek.cards.some((c) => c.caption) ? 18 : 0;
  const narrowW = portrait ? g.board.w - 16 : 420;
  const wideW = portrait ? g.board.w - 16 : Math.max(narrowW, pile.x - g.board.x - 20);
  // The title (「自分のパワー 3（パワーゾーン2枚＋相手のマルチカテゴリ1）」) widens the panel up to narrowW,
  // and wraps past that: one card's width is far too narrow for it on a phone.
  const titleLines = wrapText(peek.title, { fontPx: PEEK_TITLE_PX, maxWidthPx: narrowW - 20 });
  const headH = 12 + titleLines.length * PEEK_TITLE_LINE_H;
  // A few cards stay large; many (a long discard pile) take a wider panel and smaller cards so all fit.
  const fit = (maxW: number, cols: number) => {
    const gap = cols > 6 ? 4 : 8;
    const cardW = Math.min(portrait ? 130 : 150, Math.floor((maxW - 16 - gap * (cols - 1)) / cols));
    const rows = Math.ceil(n / cols);
    const rowH = Math.round(cardW * CARD_RATIO) + captionH + gap;
    return { cols, gap, cardW, rowH, fits: headH + rows * rowH + 4 <= maxH };
  };
  let best = fit(narrowW, Math.min(n, portrait ? 3 : 4));
  for (let cols = best.cols + 1; !best.fits && cols <= n; cols++) best = fit(cols > 4 ? wideW : narrowW, cols);
  // Still too tall (one or two cards beside a long menu on a small phone): smaller cards, by height.
  if (!best.fits) {
    const rows = Math.ceil(n / best.cols);
    const cardW = Math.max(16, Math.floor(((maxH - headH - 4) / rows - captionH - best.gap) / CARD_RATIO));
    if (cardW < best.cardW) best = { ...best, cardW, rowH: Math.round(cardW * CARD_RATIO) + captionH + best.gap };
  }
  const { cols, gap, cardW, rowH } = best;
  const cardH = Math.round(cardW * CARD_RATIO);
  const rows = Math.ceil(n / cols);
  const cardsW = cols * cardW + gap * (cols - 1) + 16;
  const titleW = Math.max(...titleLines.map((line) => measureText(line, PEEK_TITLE_PX))) + 20;
  const w = Math.max(cardsW, Math.min(narrowW, Math.ceil(titleW)));
  const h = headH + rows * rowH + 4;
  const x = portrait ? Math.round((g.width - w) / 2) : pile.x - w - 12;
  const y = portrait ? top : Math.max(top, Math.min(peek.anchor.y - 40, bottom - h));
  const left = x + Math.round((w - cardsW) / 2) + 8;
  const cards = peek.cards.map((card, i) => ({
    ...card,
    rect: { x: left + (i % cols) * (cardW + gap), y: y + headH + Math.floor(i / cols) * rowH, w: cardW, h: cardH },
  }));
  const title = titleLines.map((text, i) => ({ text, rect: { x: x + 10, y: y + 6 + i * PEEK_TITLE_LINE_H, w: w - 20, h: PEEK_TITLE_LINE_H } }));
  return { panel: { x, y, w, h }, title, cards, scroll: undefined };
}

/** A phone's scrolled zone (`PilePeek.scroll`): SCROLL_PEEK_COLS large cards to a row, the rows that fit, and a scroll bar. */
function placeScrolledPeek(g: GuiGeometry, peek: PilePeek, top: number, maxH: number) {
  const n = peek.cards.length;
  const w = g.board.w - 16;
  const captionH = peek.cards.some((c) => c.caption) ? 18 : 0;
  const titleLines = wrapText(peek.title, { fontPx: PEEK_TITLE_PX, maxWidthPx: w - 20 });
  const headH = 12 + titleLines.length * PEEK_TITLE_LINE_H;
  const cols = SCROLL_PEEK_COLS;
  const gap = 8;
  const cardW = Math.min(130, Math.floor((w - 16 - SCROLL_PEEK_BAR - gap * (cols - 1)) / cols));
  const cardH = Math.round(cardW * CARD_RATIO);
  const rowH = cardH + captionH + gap;
  const total = Math.ceil(n / cols);
  const shown = Math.max(1, Math.min(total, Math.floor((maxH - headH - 4) / rowH)));
  const saved = peekScroll();
  const first = Math.max(0, Math.min(total - shown, saved.key === peek.key ? saved.row : 0));
  const h = headH + shown * rowH + 4;
  const x = Math.round((g.width - w) / 2);
  const y = top;
  const left = x + 8;
  const cards = peek.cards
    .map((card, i) => ({ card, i, row: Math.floor(i / cols) }))
    .filter(({ row }) => row >= first && row < first + shown)
    .map(({ card, i, row }) => ({
      ...card,
      rect: { x: left + (i % cols) * (cardW + gap), y: y + headH + (row - first) * rowH, w: cardW, h: cardH },
    }));
  const title = titleLines.map((text, i) => ({ text, rect: { x: x + 10, y: y + 6 + i * PEEK_TITLE_LINE_H, w: w - 20, h: PEEK_TITLE_LINE_H } }));
  const track = { x: x + w - SCROLL_PEEK_BAR, y: y + headH, w: 5, h: shown * rowH - gap };
  const scroll = total > shown ? { first, shown, total, bar: scrollBar(track, first, shown, total) } : undefined;
  return { panel: { x, y, w, h }, title, cards, scroll };
}

/**
 * RS-580【全てを飲み込む飢餓】: the pile opened by a tap on its face-down card in the selection window, enlarged like a
 * pile zone (2026-12-17「タップで山札一覧をパワーゾーン等のように表示」). `avoid`: the window, so the cards go above or
 * below it and its piles and buttons can still be tapped.
 */
export function dialogPilePeek(view: GuiView): { peek: PilePeek; avoid: Box } | null {
  const d = view.dialog;
  const pile = d?.pileView;
  if (!d || !pile) return null;
  return {
    peek: { key: `pile:${pile.index}:${pile.cardIds.join(",")}`, title: pile.title, cards: pile.cardIds.map((cardId) => ({ cardId, hidden: false })), anchor: pile.anchor, ids: [], scroll: true },
    avoid: { x: d.rect.x - 6, y: d.rect.y - 6, w: d.rect.w + 12, h: d.rect.h + 12 },
  };
}

/** The enlarged zone's title: text-sm, bold. */
const PEEK_TITLE_PX = 14;
const PEEK_TITLE_LINE_H = 18;

/** A zone's cards enlarged in a row (wrapping): beside the pile column, or over the board on a phone. */
function PeekPanel(props: { g: GuiGeometry; peek: PilePeek; avoid?: Box | null }) {
  const layout = () => peekLayout(props.g, props.peek, props.avoid);
  return (
    <>
      <View class="absolute rounded-[12] bg-[#0b1220f5] border-[2] border-amber-300 shadow-lg" style={at(layout().panel)} />
      <Index each={layout().title}>
        {(line) => (
          <View class="absolute flex-row items-center" style={at(line().rect)}>
            <Text class="text-sm text-amber-200 font-bold">{line().text}</Text>
          </View>
        )}
      </Index>
      <Index each={layout().cards}>
        {(card) => (
          <>
            <CardFace cardId={card().cardId} hidden={card().hidden} rect={card().rect} />
            <Show when={card().caption}>
              <View class="absolute flex-row items-center justify-center" style={at({ x: card().rect.x - 4, y: card().rect.y + card().rect.h + 1, w: card().rect.w + 8, h: 16 })}>
                <Text class="text-xs text-violet-200">{card().caption}</Text>
              </View>
            </Show>
          </>
        )}
      </Index>
      <ScrollBar bar={layout().scroll?.bar ?? null} />
    </>
  );
}

/** The whole card in the detail panel (attributes and text), over `area`, when the panel left some out (a phone). */
/**
 * How far the open whole-card text (FullTextPanel, CardSheet) is scrolled, in text lines, and the most it can be
 * (set by the open panel's layout). The wheel or a vertical swipe moves it; opening a card starts it at the top.
 */
const [textScroll, setTextScroll] = createSignal(0);
let textScrollMax = 0;
export function scrollCardText(lines: number): void {
  setTextScroll((s) => Math.max(0, Math.min(textScrollMax, s + lines)));
}
export function resetCardText(): void {
  setTextScroll(0);
}

/** A scroll bar beside `box` for `shown` of `total` lines from `first`. */
function scrollBar(box: Box, first: number, shown: number, total: number): { track: Box; thumb: Box } | null {
  if (total <= shown || box.h <= 0) return null;
  const thumbH = Math.max(16, Math.round((box.h * shown) / total));
  const y = box.y + Math.round(((box.h - thumbH) * first) / Math.max(1, total - shown));
  return { track: box, thumb: { x: box.x, y, w: box.w, h: thumbH } };
}

function ScrollBar(props: { bar: { track: Box; thumb: Box } | null }) {
  return (
    <Show when={props.bar}>
      {(bar) => (
        <>
          <View class="absolute rounded-[3] bg-slate-700" style={at(bar().track)} />
          <View class="absolute rounded-[3] bg-sky-400" style={at(bar().thumb)} />
        </>
      )}
    </Show>
  );
}

/** The bottom line of an open card: where it is in a long text, and that a tap closes it. */
function textHint(first: number, shown: number, total: number): string {
  return total > shown ? `スクロールで続き（${first + shown}/${total}行）・タップで閉じる` : "タップで閉じる";
}

/**
 * The whole card over `area`, when the detail panel left some out: the name, the attributes in two
 * columns (one on a narrow screen), and the text, which scrolls when it is longer than the room left.
 */
export function FullTextPanel(props: { area: Box; full: { name: string; fields: string[]; text: string } }) {
  const layout = () => {
    const area = props.area;
    const w = Math.min(area.w - 16, 560);
    const x = area.x + Math.round((area.w - w) / 2);
    const y = area.y + 4;
    const lineH = 20;
    const inner = w - 24 - 10;
    const twoCols = inner >= 300;
    const colW = twoCols ? Math.floor((inner - 12) / 2) : inner;
    const rows: { text: string; cls: string; rect: Box }[] = [];
    let top = y + 10;
    for (const text of wrapText(props.full.name, { fontPx: 14, maxWidthPx: inner })) {
      rows.push({ text, cls: "text-base text-amber-200 font-bold", rect: { x: x + 12, y: top, w: inner, h: lineH } });
      top += lineH;
    }
    const fieldWrap = { fontPx: 13, maxWidthPx: colW };
    const fields = props.full.fields;
    for (let i = 0; i < fields.length; i += twoCols ? 2 : 1) {
      const left = wrapText(fields[i]!, fieldWrap);
      const right = twoCols && fields[i + 1] !== undefined ? wrapText(fields[i + 1]!, fieldWrap) : [];
      left.forEach((text, j) => rows.push({ text, cls: "text-sm text-sky-200", rect: { x: x + 12, y: top + j * lineH, w: colW, h: lineH } }));
      right.forEach((text, j) => rows.push({ text, cls: "text-sm text-sky-200", rect: { x: x + 12 + colW + 12, y: top + j * lineH, w: colW, h: lineH } }));
      top += Math.max(left.length, right.length) * lineH;
    }
    top += 6;
    const text = wrapText(props.full.text, { fontPx: 14, maxWidthPx: inner });
    const footerH = 26;
    const room = Math.max(1, Math.floor((area.y + area.h - 4 - footerH - 6 - top) / lineH));
    textScrollMax = Math.max(0, text.length - room);
    const first = Math.min(textScroll(), textScrollMax);
    const shown = text.slice(first, first + room);
    shown.forEach((t, i) => rows.push({ text: t, cls: "text-sm text-slate-100", rect: { x: x + 12, y: top + i * lineH, w: inner, h: lineH } }));
    const textBox = { x: x + w - 14, y: top, w: 5, h: shown.length * lineH };
    const bottom = top + shown.length * lineH + 4;
    rows.push({ text: textHint(first, shown.length, text.length), cls: "text-xs text-slate-400", rect: { x: x + 12, y: bottom, w: inner, h: 20 } });
    return { panel: { x, y, w, h: bottom + footerH - y }, lines: rows, bar: scrollBar(textBox, first, shown.length, text.length) };
  };
  return (
    <>
      <View class="absolute rounded-[12] bg-[#0b1220f8] border-[2] border-sky-400 shadow-lg" style={at(layout().panel)} />
      <Index each={layout().lines}>
        {(line) => (
          <View class="absolute flex-row items-center" style={at(line().rect)}>
            <Text class={line().cls}>{line().text}</Text>
          </View>
        )}
      </Index>
      <ScrollBar bar={layout().bar} />
    </>
  );
}

/** The highest a long-pressed card's sheet may reach (it grows up from the bottom of the screen to fit the card). */
function cardSheetTop(g: ScreenSize): number {
  return Math.round(g.height * (isPortrait(g) ? 0.2 : 0.12));
}

/**
 * A long-pressed card shown whole: a large image with its name and the
 * wiki-style attributes beside it, the effect text under it. A tap closes it.
 */
export function CardSheet(props: { g: ScreenSize; state: Pick<GameState, "definitions">; cardId: string }) {
  const layout = () => {
    const g = props.g;
    const w = isPortrait(g) ? g.width : Math.min(720, g.width - 40);
    const x = Math.round((g.width - w) / 2);
    const def = props.state.definitions[props.cardId];
    const artW = Math.min(220, Math.round(w * 0.4));
    const sideX = x + 16 + artW + 12;
    const sideW = x + w - 16 - sideX;
    // Laid out from y = 0, then moved so the sheet ends at the bottom of the screen.
    const lines: { text: string; cls: string; rect: Box }[] = [];
    let y = 24;
    const push = (texts: string[], cls: string, lx: number, lw: number, lineH: number) => {
      for (const text of texts) {
        lines.push({ text, cls, rect: { x: lx, y, w: lw, h: lineH } });
        y += lineH;
      }
    };
    push(wrapText(def?.name ?? props.cardId, { fontPx: 18, maxWidthPx: sideW, maxLines: 3 }), "text-lg text-white font-bold", sideX, sideW, 26);
    y += 4;
    if (def) push([def.id, ...cardFieldLines(def)].flatMap((f) => wrapText(f, { fontPx: 14, maxWidthPx: sideW })), "text-sm text-slate-300", sideX, sideW, 21);
    // The text goes under the image (or under the attributes, if they run longer).
    const artH = Math.round(artW * CARD_RATIO);
    y = Math.max(y, 24 + artH) + 12;
    const textW = w - 32;
    const text = wrapText(effectParagraphs(def?.text ?? ""), { fontPx: 16, maxWidthPx: textW });
    const room = Math.max(1, Math.floor((g.height - cardSheetTop(g) - y - 36) / 24));
    textScrollMax = Math.max(0, text.length - room);
    const first = Math.min(textScroll(), textScrollMax);
    const shown = text.slice(first, first + room);
    const textTop = y;
    push(shown, "text-base text-slate-100", x + 16, textW - 10, 24);
    const h = y + 36;
    const top = g.height - h;
    const move = (r: Box) => ({ ...r, y: r.y + top });
    return {
      sheet: { x, y: top, w, h: h + 20 },
      grip: { x: x + w / 2 - 22, y: top + 8, w: 44, h: 5 },
      art: { x: x + 16, y: top + 24, w: artW, h: artH },
      lines: lines.map((l) => ({ ...l, rect: move(l.rect) })),
      hint: { x, y: g.height - 28, w, h: 22 },
      hintText: textHint(first, shown.length, text.length),
      bar: scrollBar(move({ x: x + w - 14, y: textTop, w: 5, h: shown.length * 24 }), first, shown.length, text.length),
    };
  };
  return (
    <>
      <View class="absolute bg-[#020617b0]" style={at({ x: 0, y: 0, w: props.g.width, h: props.g.height })} />
      <View class="absolute rounded-[18] bg-[#111a2e] border-[2] border-sky-400 shadow-lg" style={at(layout().sheet)} />
      <View class="absolute rounded-[3] bg-slate-500" style={at(layout().grip)} />
      <CardFace cardId={props.cardId} rect={layout().art} />
      <Index each={layout().lines}>
        {(line) => (
          <View class="absolute flex-row items-center" style={at(line().rect)}>
            <Text class={line().cls}>{line().text}</Text>
          </View>
        )}
      </Index>
      <View class="absolute flex-row items-center justify-center" style={at(layout().hint)}>
        <Text class="text-xs text-slate-400">{layout().hintText}</Text>
      </View>
      <ScrollBar bar={layout().bar} />
    </>
  );
}

/** PROTOTYPE: ラッシュ終了 in the rush row's blue with ▶, バトル終了 in orange-red with ■, square-cornered. */
function EndFace(props: { rect: Box; kind: "rush" | "battle"; live: boolean; hot: boolean; portrait: boolean; ask: boolean }) {
  const slot = () => END_PROTO === "b";
  const word = () => (props.kind === "rush" ? "ラッシュ終了" : "バトル終了");
  const mark = () => (props.kind === "rush" ? "▶" : "■");
  // The mark goes when the words need the room; a slot too narrow for one line takes two.
  const px = () => (slot() && props.portrait ? 14 : 16);
  const withMark = () => measureText(word(), px()) + measureText(mark(), 14) + 6 <= props.rect.w - 10;
  const two = () => measureText(word(), px()) > props.rect.w - 6;
  const textClass = () => (px() === 14 ? (props.live ? "text-sm text-white font-bold" : "text-sm text-slate-500") : props.live ? "text-base text-white font-bold" : "text-sm text-slate-500");
  return (
    <View
      class={
        !props.live
          ? props.kind === "rush"
            ? "absolute flex-col items-center justify-center rounded-[14] bg-[#0b1220] border border-[#1e3a8a]"
            : "absolute flex-col items-center justify-center rounded-[4] bg-[#0b1220] border border-[#7c2d12]"
          : props.kind === "rush"
            ? props.hot
              ? "absolute flex-col items-center justify-center rounded-[14] bg-gradient-to-b from-sky-400 to-blue-600 border-[2] border-white shadow-lg"
              : "absolute flex-col items-center justify-center rounded-[14] bg-gradient-to-b from-sky-500 to-blue-700 border-[2] border-sky-300 shadow-lg"
            : props.hot
              ? "absolute flex-col items-center justify-center rounded-[4] bg-gradient-to-b from-orange-400 to-red-600 border-[2] border-white shadow-lg"
              : "absolute flex-col items-center justify-center rounded-[4] bg-gradient-to-b from-orange-500 to-red-700 border-[2] border-amber-200 shadow-lg"
      }
      style={at(props.rect)}
    >
      <Show
        when={!props.ask}
        fallback={
          <>
            <Text class="text-sm text-white font-bold">もう一度で</Text>
            <Text class="text-sm text-white font-bold">バトル終了</Text>
          </>
        }
      >
        <Show
          when={!two()}
          fallback={
            <>
              <Text class={textClass()}>{props.kind === "rush" ? "ラッシュ" : "バトル"}</Text>
              <Text class={textClass()}>終了</Text>
            </>
          }
        >
          <View class="flex-row items-center">
            <Show when={props.live && props.kind === "battle" && withMark()}>
              <Text class="text-sm text-white font-bold">■ </Text>
            </Show>
            <Text class={textClass()}>{word()}</Text>
            <Show when={props.live && props.kind === "rush" && withMark()}>
              <Text class="text-sm text-white font-bold"> ▶</Text>
            </Show>
          </View>
        </Show>
      </Show>
      <Show when={props.live && !props.portrait && !props.ask && !slot()}>
        <Text class={props.kind === "rush" ? "text-xs text-sky-100" : "text-xs text-amber-100"}>Space</Text>
      </Show>
    </View>
  );
}

export function MatchView(props: {
  view: GuiView;
  state: GameState;
  hot: string | null;
  footer: string;
  leaving: boolean;
  peek: PilePeek | null;
  /** The end-turn button is still ending phases. */
  endingTurn: boolean;
  /** The end-turn button was pressed once while moves are open: what it would skip (a second press ends the turn). */
  turnWarning: string | null;
  /** PROTOTYPE ?end=c: バトル終了 was pressed with attackers left. */
  endAsk: string | null;
  drag: DragView | null;
  /** The match came from 盤面を作る: leaving it goes back there. */
  fromEditor?: boolean;
  press: PressView | null;
  fullText: boolean;
  /** A long-pressed card shown whole from the bottom of the screen (CardSheet). */
  sheet: string | null;
  /** The 共有 button is making the URL. */
  sharing: boolean;
  /** A short message under the top bar (the share result). */
  notice: string | null;
  /** 対人戦: the time left of whoever must act (「あなた 残り2:41」); null in a CPU match. */
  clock?: string | null;
  /** The other side's move being played back (ReplayLayer). */
  replay?: ReplayView | null;
  /** The turn-change band 「CPUのターン」 / 「あなたのターン」 (TurnLayer). */
  cutIn?: TurnCutInView | null;
  /** The turn badge held down to bring up 巻き戻し: how far the hold has gone (0..1), shown as a bar under it. */
  turnHold?: number | null;
  /** The turn badge turned into the 巻き戻し button (held 5 s, CPU games): `armed` after its first press. */
  rewind?: { turn: number; armed: boolean } | null;
}) {
  const v = () => props.view;
  // Where a selection-window card is ("自コマンド"), unclipped: the 12px caption fits the tile.
  const caption = (instanceId: string) => {
    const where = locateInstance(props.state, instanceId);
    return where ? `${where.player === HUMAN ? "自" : "敵"}${zoneLabel(where.zone)}` : undefined;
  };
  type DialogCard = NonNullable<GuiView["dialog"]>["cards"][number];
  const tileCaption = (card: DialogCard) => card.note ?? card.label ?? caption(card.instanceId) ?? card.caption ?? "";
  const captionPx = (card: DialogCard) => fitTextPx(tileCaption(card), card.captionRect.w);
  const g = () => props.view.geometry;
  // A phone's hint line is read at arm's length: 14 (≈13 CSS px) when it fits the width, 12 for a long prompt.
  const bigFooter = () => portrait() && measureText(props.footer, 14) <= g().footer.w - 32;
  const portrait = () => isPortrait(g());
  // Several moves and none on a visible card (start phase: release commands or
  // draw): the button opens the list of moves, so it must look pressable.
  const choose = () =>
    !v().endButton.enabled && !v().dialog && v().endButton.lines.includes("×:操作") && !v().rows.some((row) => row.tiles.some((tile) => tile.actionable));
  // 「CPUの番」 reads 「CPUのターン中…」 here (the button turns red on the other side's turn).
  // In the person's own turn the other side only answers (picks the power to flip, passes a counter): 「CPUが選択中…」 (2026-12-25).
  const endLines = () =>
    choose() ? ["操作を選ぶ"] : v().endButton.lines.filter((line) => line && line !== "R" && line !== "×:操作").map((line) => (line === "の番" ? (v().turnMine ? "が選択中…" : "のターン中…") : line));
  // The PC button: the core wraps at 14 px, the button draws 16 px, so a line that would run out is wrapped again.
  const pcEndLines = () => {
    const room = v().endButton.rect.w - 12;
    const lines = endLines();
    return lines.every((line) => measureText(line, 16) <= room) ? lines : wrapText(lines.join(""), { fontPx: 16, maxWidthPx: room, maxLines: 2 });
  };
  // A phone's wide button: one 16 px line when the move fits (「チャージ終了」), else two 14 px lines
  // (「バトルエリアへ進入:アバレッド」 ran past both ends on one line).
  const phoneEndLines = () => {
    const text = endLines().join("");
    const room = v().endButton.rect.w - 16;
    return measureText(text, 16) <= room ? [text] : wrapText(text, { fontPx: 14, maxWidthPx: room, maxLines: 2 });
  };
  const endLive = () => v().endButton.enabled || choose();
  // PROTOTYPE ?end=b: in the person's own rush and battle phases the two slots stay, both dark while a choice is open.
  const slots = (): "rush" | "battle" | "none" | null =>
    endKind(v()) ??
    (END_PROTO === "b" && v().turnMine && !endLive() && endLines().join("") === "" && v().phases.some((p) => p.active && (p.label === "ラッシュ" || p.label === "バトル")) ? "none" : null);
  const buttons = () => matchButtons(g());
  const activePhase = () => v().phases.findIndex((phase) => phase.active);
  const online = () => props.clock !== undefined;
  // A phone has no room for both 「相手の番」 and the clock: the clock already says whose time it is.
  const topBarText = () =>
    !props.clock ? v().topBarFull : portrait() ? `${v().topBarFull.replace(/\s*\S+のターン$/, "")}　${props.clock.replace(" 残り", " ")}` : `${v().topBarFull}　${props.clock}`;
  // The badge (a dot and its padding) takes 34 px of the bar.
  const topBarRoom = () => (portrait() ? buttons().share.x - 10 - (narrowTop(g()) ? 3 : 8) : g().width) - 34;
  // The 巻き戻し button's words: the longest that fits the bar (a phone has room for about nine letters).
  const rewindText = () => {
    const r = props.rewind;
    if (!r) return null;
    const words = r.armed
      ? [`もう一度押すとターン${r.turn}に戻します`, "もう一度押すと戻ります", "もう一度押すと戻る", "もう一度で戻す"]
      : [`ターン${r.turn}のスタートフェイズに戻す`, "スタートフェイズに戻す", `ターン${r.turn}のはじめに戻す`, `ターン${r.turn}に戻す`];
    return words.find((w) => measureText(w, 14) <= topBarRoom()) ?? words[words.length - 1]!;
  };
  const topBarFit = () => fitTopBar(rewindText() ?? topBarText(), topBarRoom());
  // The hold bar runs under the badge: its width is the badge's (text, dot and padding).
  const holdBar = () => {
    const hold = props.turnHold;
    if (hold === null || hold === undefined) return null;
    const bar = g().topBar;
    const badge = measureText(topBarFit().text, topBarFit().px) + 41;
    return { x: bar.x + (portrait() ? 10 : 16), y: bar.y + bar.h - 5, w: Math.max(2, Math.round(badge * hold)), h: 4 };
  };
  const turnTwoLines = () => portrait() && measureText("ターン終了", 14) > buttons().turn.w - 8;
  return (
    <View class="w-full h-full bg-gradient-to-b from-[#0b1426] to-[#04070d]" style={{ translateX: replayShake(props.replay ?? null), translateY: replayShake(props.replay ?? null) * 0.5 }}>
      {/* top bar: turn */}
      <View class={portrait() ? "absolute flex-row items-center px-[10] bg-[#0f172acc] border border-[#1e293b]" : "absolute flex-row items-center px-[16] bg-[#0f172acc] border border-[#1e293b]"} style={at(g().topBar)}>
        {/* the turn's badge: red on the other side's turn, blue on the person's */}
        <View
          class={
            props.rewind
              ? props.rewind.armed
                ? "flex-row items-center px-[12] py-[3] rounded-[999] bg-gradient-to-r from-rose-500 to-rose-700 border border-rose-200"
                : "flex-row items-center px-[12] py-[3] rounded-[999] bg-gradient-to-r from-amber-500 to-amber-700 border border-amber-200"
              : v().turnMine
                ? "flex-row items-center px-[12] py-[3] rounded-[999] bg-gradient-to-r from-sky-600 to-blue-800 border border-sky-300"
                : "flex-row items-center px-[12] py-[3] rounded-[999] bg-gradient-to-r from-red-600 to-red-800 border border-rose-300"
          }
        >
          <View class="w-[7] h-[7] mr-[6] rounded-[999] bg-white" />
          <Text class={topBarFit().px === 16 ? "text-base text-white font-bold" : topBarFit().px === 12 ? "text-xs text-white font-bold" : "text-sm text-white font-bold"}>{topBarFit().text}</Text>
        </View>
      </View>
      {/* the hold that turns the badge into 巻き戻し fills a bar under it */}
      <Show when={holdBar()}>{(bar: () => Box) => <View class="absolute rounded-[2] bg-amber-300" style={at(bar())} />}</Show>

      <View
        class={
          props.leaving
            ? "absolute flex-row items-center justify-center rounded-[8] bg-rose-700 border border-rose-400"
            : props.hot === "leave"
              ? "absolute flex-row items-center justify-center rounded-[8] bg-slate-600 border border-slate-400"
              : "absolute flex-row items-center justify-center rounded-[8] bg-[#1e293b] border border-[#334155]"
        }
        style={at(buttons().leave)}
      >
        <Text class={props.leaving ? "text-xs text-white font-bold" : "text-xs text-slate-300"}>{props.leaving
            ? online()
              ? portrait()
                ? "もう一度で投了"
                : "もう一度押すと投了"
              : portrait()
                ? "もう一度で退出"
                : "もう一度押すと退出"
            : online()
              ? "投了する"
              : props.fromEditor
                ? "編集に戻る"
                : "対戦をやめる"}</Text>
      </View>

      <View
        class={props.hot === "settings" ? "absolute flex-row items-center justify-center rounded-[8] bg-slate-600 border border-slate-400" : "absolute flex-row items-center justify-center rounded-[8] bg-[#1e293b] border border-[#334155]"}
        style={at(buttons().settings)}
      >
        <Text class="text-xs text-slate-300">設定</Text>
      </View>

      <View
        class={props.hot === "share" ? "absolute flex-row items-center justify-center rounded-[8] bg-slate-600 border border-slate-400" : "absolute flex-row items-center justify-center rounded-[8] bg-[#1e293b] border border-[#334155]"}
        style={at(buttons().share)}
      >
        <Text class="text-xs text-slate-300">{props.sharing ? "作成中…" : "共有"}</Text>
      </View>



      {/* board */}
      <Index each={v().rows}>
        {(row, rowIndex) => {
          // On a compact board the zone name would show in slices between the cards of a full row: left out there.
          const labelFree = () => {
            const last = row().tiles[row().tiles.length - 1];
            return !g().compact || !last || last.rect.x + last.rect.w <= row().rect.x + row().rect.w - 52;
          };
          const label = (): [string, string] => {
            if (!labelFree()) return ["", ""];
            const l = ROW_LABELS[row().key] ?? ["", ""];
            return row().key.startsWith(`${CPU}:`) ? [opponentName, l[1]] : l;
          };
          // Portrait rows have no label column: the zone name sits at the
          // right end of the row, under the cards when the row is full.
          const panel = () =>
            portrait()
              ? { x: row().rect.x - 3, y: row().rect.y - 2, w: row().rect.w + 6, h: row().rect.h + 4 }
              : { x: row().rect.x - 70, y: row().rect.y - 3, w: row().rect.w + 76, h: row().rect.h + 6 };
          return (
            <>
              <View class={ROW_BG[row().zone] ?? ROW_BG.hand!} style={at(panel())} />
              <Show
                when={portrait()}
                fallback={
                  <View class="absolute flex-col justify-center" style={at({ x: panel().x + 10, y: panel().y, w: 56, h: panel().h })}>
                    <Text class="text-xs text-slate-400">{label()[0]}</Text>
                    <Text class={ROW_LABEL_TEXT[row().zone] ?? ROW_LABEL_TEXT.hand!}>{label()[1]}</Text>
                  </View>
                }
              >
                <View class="absolute flex-col items-end justify-end px-[6]" style={at({ x: panel().x, y: panel().y, w: panel().w, h: panel().h - 4 })}>
                  <Text class="text-xs text-slate-500">{label()[0]}</Text>
                  <Text class={ROW_LABEL_TEXT[row().zone] ?? ROW_LABEL_TEXT.hand!}>{label()[1]}</Text>
                </View>
              </Show>
              <Index each={row().tiles}>
                {(tile, i) => (
                  <Tile
                    covered={row().tiles[i + 1]?.ridingOn === tile().instanceId}
                    tile={tile()}
                    rect={tile().rect}
                    focused={tile().focused}
                    targetable={tile().targetable}
                    dimmed={tile().dimmed}
                    actionable={tile().actionable}
                    swapFrom={tile().swapFrom}
                    gap={g().compact ? rowGap(g(), rowIndex) : undefined}
                  />
                )}
              </Index>
              <Index each={rowMarks(row())}>
                {(mark) => (
                  <View class="absolute flex-row items-center justify-center rounded-[10] bg-amber-500" style={at(mark().rect)}>
                    <Text class="text-xs text-slate-950 font-bold">{mark().text}</Text>
                  </View>
                )}
              </Index>
            </>
          );
        }}
      </Index>
      <PilePanel state={props.state} player={CPU} rect={webPileRect(g(), CPU)} />
      <PilePanel state={props.state} player={HUMAN} rect={webPileRect(g(), HUMAN)} />
      <View class="absolute flex-row items-center px-[12] rounded-[6] bg-[#2a0b12d0]" style={at(g().strips[0])}>
        <Text class="text-sm text-rose-200 font-bold">{v().strips[0]}</Text>
      </View>
      <View class="absolute flex-row items-center px-[12] rounded-[6] bg-[#0b1d3ad0]" style={at(g().strips[1])}>
        <Text class="text-sm text-sky-200 font-bold">{v().strips[1]}</Text>
      </View>

      {/* right: phases, phase end, every action, log */}

      <Show when={!portrait()}>
        <View class="absolute flex-row items-center" style={at({ x: g().side.x, y: g().side.y, w: g().side.w, h: 24 })}>
          <Text class="text-xs text-slate-400 font-bold">フェイズ</Text>
        </View>
      </Show>
      {/* Phases are a read-only step display, not tabs: no boxes, 「›」 between them on a phone, the current one in orange. */}
      <Index each={v().phases}>
        {(phase, i) => (
          <>
            <View class={portrait() ? "absolute flex-col items-center justify-center" : "absolute flex-row items-center gap-2"} style={at(phaseTextRect(phase().rect, portrait()))}>
              <Show when={!portrait()}>
                <Text class={phase().active ? "text-xs text-orange-400 font-bold" : "text-xs text-slate-600"}>{String(i + 1)}</Text>
              </Show>
              <Text class={phase().active ? "text-sm text-orange-400 font-bold" : i < activePhase() ? "text-sm text-slate-600" : "text-sm text-slate-400"}>{phase().label}</Text>
            </View>
            <Show when={phase().active}>
              <View class="absolute rounded-[2] bg-orange-400" style={at(phaseMarkRect(phase().rect, portrait()))} />
            </Show>
            <Show when={portrait() && i < v().phases.length - 1}>
              <View class="absolute flex-row items-center justify-center" style={at({ x: phase().rect.x + phase().rect.w - 4, y: phase().rect.y, w: 12, h: phase().rect.h })}>
                <Text class="text-sm text-slate-600">›</Text>
              </View>
            </Show>
          </>
        )}
      </Index>
      <Show when={slots()} fallback={
      <View
        class={
          END_PROTO === "b" && endLive()
            ? props.hot === "end"
              ? "absolute flex-col items-center justify-center rounded-[14] bg-gradient-to-b from-emerald-500 to-emerald-700 border-[2] border-white shadow-lg"
              : "absolute flex-col items-center justify-center rounded-[14] bg-gradient-to-b from-emerald-600 to-emerald-800 border-[2] border-emerald-300 shadow-lg"
          : v().endButton.enabled
            ? props.hot === "end"
              ? "absolute flex-col items-center justify-center rounded-[14] bg-gradient-to-b from-sky-400 to-blue-600 border-[2] border-white shadow-lg"
              : "absolute flex-col items-center justify-center rounded-[14] bg-gradient-to-b from-sky-500 to-blue-700 border-[2] border-sky-300 shadow-lg"
            : choose()
              ? props.hot === "end"
                ? "absolute flex-col items-center justify-center rounded-[14] bg-gradient-to-b from-amber-400 to-orange-600 border-[2] border-white shadow-lg"
                : "absolute flex-col items-center justify-center rounded-[14] bg-gradient-to-b from-amber-500 to-orange-700 border-[2] border-amber-300 shadow-lg"
            : !v().turnMine
              ? "absolute flex-col items-center justify-center rounded-[14] bg-[#450a0a] border-[2] border-rose-500"
              : "absolute flex-col items-center justify-center rounded-[14] bg-[#111827] border border-[#1f2937]"
        }
        style={at(v().endButton.rect)}
      >
        <Show
          when={portrait()}
          fallback={
            <>
              <Index each={pcEndLines()}>
                {(text) => <Text class={endLive() ? "text-base text-white font-bold" : !v().turnMine ? "text-base text-rose-200 font-bold" : "text-sm text-slate-500"}>{text()}</Text>}
              </Index>
              <Show when={endLive()}>
                <Text class="text-xs text-sky-100">Space</Text>
              </Show>
            </>
          }
        >
          <Index each={phoneEndLines()}>
            {(text) => <Text class={endLive() ? (phoneEndLines().length > 1 ? "text-sm text-white font-bold" : "text-base text-white font-bold") : !v().turnMine ? "text-base text-rose-200 font-bold" : "text-sm text-slate-500"}>{text()}</Text>}
          </Index>
        </Show>
      </View>
      }>
        {(kind) => (
          <Show when={END_PROTO === "b"} fallback={<EndFace rect={v().endButton.rect} kind={kind() as "rush"} live hot={props.hot === "end"} portrait={portrait()} ask={!!props.endAsk} />}>
            <EndFace rect={endSlot(g(), "rush")} kind="rush" live={kind() === "rush"} hot={props.hot === "end"} portrait={portrait()} ask={false} />
            <EndFace rect={endSlot(g(), "battle")} kind="battle" live={kind() === "battle"} hot={props.hot === "end"} portrait={portrait()} ask={false} />
          </Show>
        )}
      </Show>
      <Show when={props.endAsk}>
        {(text) => (
          <View class="absolute flex-row items-center justify-center rounded-[8] bg-[#7c2d12] border border-orange-300" style={at(isPortrait(g()) ? turnWarningRect(g()) : { ...turnWarningRect(g()), y: g().endButton.y + 30 })}>
            <Text class="text-sm text-white font-bold">{text()}</Text>
          </View>
        )}
      </Show>
      <Show when={props.turnWarning}>
        {(text) => (
          <View class="absolute flex-row items-center justify-center rounded-[8] bg-[#0c4a6e] border border-sky-400" style={at(turnWarningRect(g()))}>
            <Text class="text-sm text-white font-bold">{text()}</Text>
          </View>
        )}
      </Show>
      <View
        class={
          props.endingTurn
            ? "absolute flex-row items-center justify-center rounded-[8] bg-amber-700 border border-amber-400"
            : props.turnWarning
              ? "absolute flex-row items-center justify-center rounded-[8] bg-rose-700 border border-rose-400"
              : props.hot === "turn"
              ? "absolute flex-row items-center justify-center rounded-[8] bg-slate-600 border border-slate-400"
              : "absolute flex-row items-center justify-center rounded-[8] bg-[#1e293b] border border-[#334155]"
        }
        style={at(buttons().turn)}
      >
        <Show
          when={props.turnWarning && portrait()}
          fallback={
            <Show
              when={turnTwoLines() && !props.endingTurn}
              fallback={
                <Text class={props.endingTurn || props.turnWarning ? "text-sm text-white font-bold" : "text-sm text-slate-100"}>
                  {props.endingTurn ? "終了中…" : props.turnWarning ? "もう一度押すと終了" : "ターン終了"}
                </Text>
              }
            >
              <View class="flex-col items-center">
                <Text class="text-sm text-slate-100">ターン</Text>
                <Text class="text-sm text-slate-100">終了</Text>
              </View>
            </Show>
          }
        >
          <View class="flex-col items-center">
            <Text class="text-xs text-white font-bold">もう一度で</Text>
            <Text class="text-xs text-white font-bold">ターン終了</Text>
          </View>
        </Show>
      </View>
      <View
        class={props.hot === "all" ? "absolute flex-row items-center justify-center rounded-[8] bg-slate-600 border border-slate-400" : "absolute flex-row items-center justify-center rounded-[8] bg-[#1e293b] border border-[#334155]"}
        style={at(buttons().all)}
      >
        <Text class="text-sm text-slate-100">{portrait() ? "全操作" : "すべての操作"}</Text>
      </View>
      <View
        class={props.hot === "log" ? "absolute flex-row items-center justify-center rounded-[8] bg-slate-600 border border-slate-400" : "absolute flex-row items-center justify-center rounded-[8] bg-[#1e293b] border border-[#334155]"}
        style={at(buttons().log)}
      >
        <Text class="text-sm text-slate-100">{portrait() ? "ログ" : "ログ / 詳細"}</Text>
      </View>

      {/* card detail / log: on the left, or (a phone) the log over the board's lower half */}
      <Show when={!portrait() || v().logShown}>
        <View class={portrait() ? "absolute rounded-[10] bg-[#0b1220f5] border-[2] border-slate-500 shadow-lg" : "absolute rounded-[10] bg-[#0b1220e0] border border-[#1e293b]"} style={at(g().detail)} />
        <Show when={v().detailArt}>{(art) => <CardFace cardId={art().cardId} hidden={art().hidden} rect={art().rect} />}</Show>
        <Index each={v().detailLines}>
          {(line) => (
            <View class="absolute flex-row items-center" style={at(line().rect)}>
              <Text class={TONE[line().tone]}>{line().text}</Text>
            </View>
          )}
        </Index>
      </Show>

      {/* a pile zone enlarged: hovered, or tapped on a phone */}
      <Show when={props.peek}>{(peek) => <PeekPanel g={g()} peek={peek()} avoid={v().popup?.rect} />}</Show>
      <Show when={props.fullText && v().detailFull}>{(full) => <FullTextPanel area={g().board} full={full()} />}</Show>

      {/* the other side's moves, one by one */}
      <ReplayLayer view={v()} replay={props.replay ?? null} />
      {/* whose turn: the screen's edge, and a band when the turn passes */}
      <TurnEdge view={v()} />
      <TurnCutIn view={v()} cutIn={props.cutIn ?? null} />
      {/* toast: over the top bar short of its buttons (they stay visible), or over the phase pills on a phone */}
      <Show when={v().toast}>
        <View
          class="absolute flex-row items-center px-[14] rounded-[16] bg-gradient-to-r from-amber-600 to-orange-700 shadow-md"
          style={at(
            portrait()
              ? { x: 8, y: g().phaseRects[0]!.y, w: g().width - 16, h: g().phaseRects[0]!.h }
              : { x: Math.round(g().width * 0.3), y: 8, w: buttons().share.x - 12 - Math.round(g().width * 0.3), h: 28 },
          )}
        >
          <Text class="text-sm text-white font-bold">{v().toast}</Text>
        </View>
      </Show>

      {/* selection window */}
      <Show when={!replayHoldsInput(props.replay ?? null) && v().dialog}>
        {(dialog) => (
          <>
            <View class="absolute rounded-[10] bg-[#020617a0]" style={at(g().board)} />
            {/* モーフ・カメンライドの入れ替え元: 盤面のそのユニットは暗くせず、印を上に出す（2026-11-30）。 */}
            <Index each={v().rows.flatMap((row) => row.tiles.filter((tile) => tile.swapFrom))}>
              {(tile) => <Tile tile={tile()} rect={tile().rect} focused={false} targetable={false} dimmed={false} actionable={false} swapFrom gap={g().compact ? g().tileGap : undefined} />}
            </Index>
            <View
              class="absolute rounded-[12] bg-[#0b1220f5] border-[2] border-amber-400 shadow-lg"
              style={at({ x: dialog().rect.x - 6, y: dialog().rect.y - 6, w: dialog().rect.w + 12, h: dialog().rect.h + 12 })}
            />
            <Index each={dialog().titleLines}>
              {(line) => (
                <View class="absolute flex-row items-center" style={at(line().rect)}>
                  <Text class={line().tone === "accent" ? "text-sm text-amber-300 font-bold" : TONE[line().tone]}>{line().text}</Text>
                </View>
              )}
            </Index>
            <Index each={dialog().cards}>
              {(card) => (
                <>
                  <Tile tile={card()} rect={card().rect} focused={card().focused} targetable={!card().focused && !card().note} dimmed={false} actionable={false} gap={g().compact ? g().dialogTile?.tileGap : undefined} />
                  <Show when={card().pile?.open}>
                    {/* RS-580: the pile whose cards are shown enlarged */}
                    <View class="absolute rounded-[8] border-[3] border-amber-300" style={at({ x: card().rect.x - 2, y: card().rect.y - 2, w: card().rect.w + 4, h: card().rect.h + 4 })} />
                  </Show>
                  <Show when={card().order}>
                    {(n) => (
                      <View
                        class="absolute w-[30] h-[30] items-center justify-center rounded-full bg-amber-400 border-[2] border-[#0b1220]"
                        style={at({ x: card().rect.x + card().rect.w / 2 - 15, y: card().rect.y + card().rect.h / 2 - 15, w: 30, h: 30 })}
                      >
                        <Text class="text-base text-[#0b1220] font-bold">{n()}</Text>
                      </View>
                    )}
                  </Show>
                  <Show when={card().checked}>
                    {/* checked in a choose-any-number window (sent with 「選択を確定」) */}
                    <View class="absolute rounded-[8] border-[3] border-emerald-400" style={at({ x: card().rect.x - 2, y: card().rect.y - 2, w: card().rect.w + 4, h: card().rect.h + 4 })} />
                    <View
                      class="absolute w-[30] h-[30] items-center justify-center rounded-full bg-emerald-400 border-[2] border-[#0b1220]"
                      style={at({ x: card().rect.x + card().rect.w / 2 - 15, y: card().rect.y + card().rect.h / 2 - 15, w: 30, h: 30 })}
                    >
                      <Text class="text-base text-[#0b1220] font-bold">✓</Text>
                    </View>
                  </Show>
                  <View class="absolute flex-row justify-center overflow-hidden" style={at(card().captionRect)}>
                    {/* text-xs = 12 px; 「ストライク」 under a phone's small tile is drawn down to 9 px, and what is still too long is cut, not run into the next one */}
                    <ScaledText
                      cls={card().note ? "text-xs text-amber-200" : "text-xs text-slate-400"}
                      text={clipLine(tileCaption(card()), { fontPx: captionPx(card()), maxWidthPx: card().captionRect.w })}
                      px={captionPx(card())}
                    />
                  </View>
                </>
              )}
            </Index>
            <Index each={dialog().buttons}>
              {(row) => (
                <View
                  class={row().selected ? "absolute flex-row items-center px-[10] rounded-[6] bg-gradient-to-r from-sky-600 to-blue-700" : "absolute flex-row items-center px-[10] rounded-[6] bg-[#1e293b]"}
                  style={at({ x: row().rect.x, y: row().rect.y + 1, w: row().rect.w, h: row().rect.h - 2 })}
                >
                  <Text class={row().selected ? "text-sm text-white font-bold" : "text-sm text-slate-100"}>{row().text}</Text>
                </View>
              )}
            </Index>
            <ScrollMarks marks={dialog().marks} />
          </>
        )}
      </Show>
      <Show when={dialogPilePeek(v())}>{(shown) => <PeekPanel g={g()} peek={shown().peek} avoid={shown().avoid} />}</Show>

      <Show when={props.drag}>
        {(drag) => (
          <View class="absolute rounded-[8] border-[2] border-amber-300 shadow-lg" style={at({ x: drag().x - drag().w / 2 - 2, y: drag().y - drag().h / 2 - 2, w: drag().w + 4, h: drag().h + 4 })}>
            <CardFace cardId={drag().cardId} rect={{ x: 2, y: 2, w: drag().w, h: drag().h }} />
          </View>
        )}
      </Show>

      <Show when={props.press}>{(press) => <PressRing press={press()} />}</Show>

      <Show when={!replayHoldsInput(props.replay ?? null) && v().popup}>{(box) => <MenuBox box={box()} accent={false} />}</Show>
      <Show when={!replayHoldsInput(props.replay ?? null) && v().list}>{(box) => <MenuBox box={box()} accent />}</Show>

      <View class={v().footerAccent ? "absolute flex-row items-center px-[16] bg-[#451a03e0]" : "absolute flex-row items-center px-[16] bg-[#0f172acc]"} style={at(g().footer)}>
        <Text
          class={
            bigFooter()
              ? v().footerAccent
                ? "text-sm text-amber-200"
                : "text-sm text-slate-300"
              : v().footerAccent
                ? "text-xs text-amber-200"
                : "text-xs text-slate-300"
          }
        >
          {props.footer}
        </Text>
      </View>
      <Show when={props.sheet}>{(cardId) => <CardSheet g={g()} state={props.state} cardId={cardId()} />}</Show>
      <Show when={props.notice}>
        <View
          class="absolute flex-row items-center justify-center rounded-[8] bg-[#0c4a6e] border border-sky-400"
          style={at({ x: Math.max(8, g().width / 2 - 200), y: g().topBar.h + 6, w: Math.min(400, g().width - 16), h: 30 })}
        >
          <Text class="text-xs text-white font-bold">{props.notice}</Text>
        </View>
      </Show>
    </View>
  );
}
