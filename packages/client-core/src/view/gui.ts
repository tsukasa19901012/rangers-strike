// Graphical board view model (card tiles in zone rows) and its fixed geometry.
// Renderers place every element at the rectangles computed here, and
// hitTestGui uses the same rectangles, so touch always matches what is drawn.
//
// Screen (480x272 logical, Vita draws it at 2x):
//   [detail 118] [board: CPU rush/battle, own battle/rush/command, hand] [phase + end button 50]
import type { CardInstance, EngineApi, GameAction, GameState, PlayerId } from "../engineApi";
import { CPU, HUMAN } from "../engineApi";
import { PHASE_LABELS, PLAYER_LABELS } from "../text/labels";
import { clipLine, fitLine, measureText, type WrapOptions } from "../text/wrap";
import type { Rect, Viewport } from "./layout";

export type GuiZone = "battle" | "rush" | "command" | "hand";

export type GuiRowKey = `${PlayerId}:${GuiZone}`;

export type GuiRowDef = { player: PlayerId; zone: GuiZone };

/** Rows from top to bottom. CPU command / power / operation and both piles are shown as counts in the strips. */
export const GUI_ROWS: readonly GuiRowDef[] = [
  { player: CPU, zone: "rush" },
  { player: CPU, zone: "battle" },
  { player: HUMAN, zone: "battle" },
  { player: HUMAN, zone: "rush" },
  { player: HUMAN, zone: "command" },
  { player: HUMAN, zone: "hand" },
];

export const PHASE_ORDER = ["start", "charge", "rush", "battle", "end"] as const;

export type GuiTileKind = "unit" | "command" | "operation" | "other" | "hidden";

export type GuiTile = {
  instanceId: string;
  cardId: string;
  /** Name clipped to the tile width (empty for hidden cards). */
  name: string;
  /** Second line: BP for units, a short type tag otherwise. */
  sub: string;
  kind: GuiTileKind;
  held: boolean;
  /** The human has at least one legal action that names this card. */
  actionable: boolean;
  /** Already picked in the pending effect choice. */
  selected: boolean;
  /** Board rows: the vehicle this unit rides (it is the tile just before; the two are drawn stacked). */
  ridingOn?: string;
  /** With ridingOn: the card under it is only a stacked card right now, not a ridden vehicle (engine rules/pausedRide.ts). */
  ridePaused?: boolean;
  /** Board rows (rush/battle): the cards stacked under this unit, when it has any. */
  stack?: GuiTileStack;
  /** Rush/battle units: the SP the unit has right now, only while it is 1 or more. */
  sp?: number;
};

/** Cards stacked under a board unit. topId is the card nearest the unit ("back" when it is face down). */
export type GuiTileStack = { count: number; hidden: number; topId: string };

export type GuiRow = {
  key: GuiRowKey;
  player: PlayerId;
  zone: GuiZone;
  tiles: GuiTile[];
};

export type GuiGeometry = {
  width: number;
  height: number;
  fontPx: number;
  lineHeight: number;
  topBar: Rect;
  footer: Rect;
  detail: Rect;
  board: Rect;
  side: Rect;
  /** One strip per player, CPU first. */
  strips: [Rect, Rect];
  rows: Rect[];
  /** Which zone each of `rows` shows; GUI_ROWS when absent. */
  rowDefs?: readonly GuiRowDef[];
  tileW: number;
  tileH: number;
  tileGap: number;
  tilesPerRow: number;
  /** Rows whose tiles differ from tileW / tileH / tilesPerRow (a phone's larger hand), by row index. */
  rowTiles?: readonly (RowTiles | undefined)[];
  phaseRects: Rect[];
  endButton: Rect;
  /** 「ラッシュ終了」 and 「バトル終了」, side by side or stacked inside `endButton` (view/phaseEnd.ts; the web layouts). */
  endSlots?: { rush: Rect; battle: Rect };
  detailLines: number;
  detailTextWidth: number;
  /** The strips spell their counts out and leave 山札・捨札・除外 to the pile column (the web layouts). */
  spelledStrip?: boolean;
  /** Cards too small for 12 px badges (a short phone screen): the shell draws `smallTileBadges`. */
  compact?: boolean;
  /** Card size in the selection window (tileW / tileH / tileGap when absent). */
  dialogTile?: { tileW: number; tileH: number; tileGap: number };
  /** Height of one pickable row in popups, lists and the selection window (lineHeight when absent; a phone uses a finger-sized row). */
  rowHeight?: number;
};

/** Height of one pickable menu row. */
export function menuRowHeight(geometry: GuiGeometry): number {
  return geometry.rowHeight ?? geometry.lineHeight;
}

/** Tile size and how many fit, for one board row. */
export type RowTiles = {
  tileW: number;
  tileH: number;
  tilesPerRow: number;
  /** The space between this row's tiles, where it is not the geometry's `tileGap`. */
  gap?: number;
  /** How far the first tile sits from the row's left end (0 when absent). */
  inset?: number;
};

/** The space between the tiles of board row `row`. */
export function rowGap(geometry: GuiGeometry, row: number): number {
  return geometry.rowTiles?.[row]?.gap ?? geometry.tileGap;
}

/** The tiles of board row `row` (rowTiles where it has its own, else the geometry's). */
export function rowTiles(geometry: GuiGeometry, row: number): RowTiles {
  return geometry.rowTiles?.[row] ?? geometry;
}

/** A detail panel much wider than tall (phone portrait) shows its text beside the card image. */
export function isWideDetail(detail: Rect): boolean {
  return detail.w > detail.h * 1.6;
}

/** Card image width in a wide detail panel: the image fills the panel height. */
export function detailArtWidth(detail: Rect): number {
  return Math.round(((detail.h - 8) * 130) / 190);
}

const FONT_PX = 12;
const LINE_H = 15;
const TILE_H = 32;
const ROW_GAP = 2;

export function computeGuiGeometry(viewport: Viewport): GuiGeometry {
  const width = Math.max(400, Math.floor(viewport.width));
  const height = Math.max(240, Math.floor(viewport.height));
  const detailW = Math.round(width * 0.245);
  const sideW = Math.max(52, Math.round(width * 0.115));
  const topBar: Rect = { x: 0, y: 0, w: width, h: LINE_H };
  const footer: Rect = { x: 0, y: height - LINE_H, w: width, h: LINE_H };
  const board: Rect = { x: detailW + 2, y: topBar.h, w: width - detailW - sideW - 4, h: footer.y - topBar.h };
  const detail: Rect = { x: 0, y: topBar.h, w: detailW, h: footer.y - topBar.h };
  const side: Rect = { x: width - sideW, y: topBar.h, w: sideW, h: footer.y - topBar.h };
  const rows: Rect[] = [];
  let y = board.y;
  const strip = (): Rect => {
    const r = { x: board.x, y, w: board.w, h: LINE_H - 1 };
    y += LINE_H - 1;
    return r;
  };
  const cpuStrip = strip();
  let humanStrip = cpuStrip;
  for (const def of GUI_ROWS) {
    if (def.player === HUMAN && def.zone === "battle") {
      y += 2;
      humanStrip = strip();
    }
    rows.push({ x: board.x, y, w: board.w, h: TILE_H });
    y += TILE_H + ROW_GAP;
  }
  const tileGap = 2;
  const tilesPerRow = Math.max(3, Math.floor((board.w + tileGap) / (56 + tileGap)));
  const tileW = Math.floor((board.w + tileGap) / tilesPerRow) - tileGap;
  const phaseRects = PHASE_ORDER.map((_, i) => ({ x: side.x + 2, y: side.y + 2 + i * (LINE_H + 1), w: side.w - 4, h: LINE_H }));
  const endTop = phaseRects[phaseRects.length - 1]!.y + LINE_H + 8;
  const endButton: Rect = { x: side.x + 2, y: endTop, w: side.w - 4, h: LINE_H * 3 + 6 };
  return {
    width,
    height,
    fontPx: FONT_PX,
    lineHeight: LINE_H,
    topBar,
    footer,
    detail,
    board,
    side,
    strips: [cpuStrip, humanStrip],
    rows,
    tileW,
    tileH: TILE_H,
    tileGap,
    tilesPerRow,
    phaseRects,
    endButton,
    detailLines: Math.max(4, Math.floor((detail.h - 6) / LINE_H)),
    detailTextWidth: detail.w - 8,
  };
}

const SUBJECT_KEYS = [
  "instanceId",
  "attackerInstanceId",
  "riderInstanceId",
  "operationInstanceId",
  "unitInstanceId",
  "interceptInstanceId",
  "morphUnitInstanceId",
  "zordInstanceId",
  "sourceInstanceId",
  "battleInstanceId",
  "materialInstanceId",
];
const TARGET_KEYS = [
  "defenderInstanceId",
  "targetInstanceId",
  "vehicleInstanceId",
  "newVehicleInstanceId",
  "extraInstanceId",
  "substituteInstanceId",
];

/** Every card instance id a legal action names (instanceId, attackerInstanceId, selectedInstanceIds...). */
export function actionInstanceIds(action: GameAction): string[] {
  const ids: string[] = [];
  for (const [key, value] of Object.entries(action as unknown as Record<string, unknown>)) {
    if (!(/InstanceIds?$/.test(key) || key === "instanceId")) continue;
    if (Array.isArray(value)) for (const v of value) ids.push(String(v));
    else if (typeof value === "string") ids.push(value);
  }
  return ids;
}

/** The card that performs the action (the one you "pick up"), if any. */
export function actionSubjectId(action: GameAction): string | undefined {
  const record = action as unknown as Record<string, unknown>;
  for (const key of SUBJECT_KEYS) if (typeof record[key] === "string") return record[key] as string;
  return undefined;
}

/** The single card the action points at (attack defender, operation target, vehicle...), if any. */
export function actionTargetId(action: GameAction): string | undefined {
  const record = action as unknown as Record<string, unknown>;
  for (const key of TARGET_KEYS) if (typeof record[key] === "string") return record[key] as string;
  return undefined;
}

/** Fields other than type/player/subject/target, as a stable string (variants of the same move differ here). */
export function actionExtrasKey(action: GameAction): string {
  const record = action as unknown as Record<string, unknown>;
  // Only the subject and the target the menus already picked: a second card (extraInstanceId next to
  // targetInstanceId, RS-021 サイバースライダー) still tells the variants apart.
  const subject = SUBJECT_KEYS.find((k) => typeof record[k] === "string");
  const target = TARGET_KEYS.find((k) => typeof record[k] === "string");
  const skip = new Set(["type", "playerId", subject, target]);
  return Object.keys(record)
    .filter((k) => !skip.has(k) && record[k] !== undefined)
    .sort()
    .map((k) => `${k}=${JSON.stringify(record[k])}`)
    .join("&");
}

function zoneCards(state: GameState, player: PlayerId, zone: GuiZone): CardInstance[] {
  const p = state.players[player];
  return zone === "hand" ? p.hand : p[zone];
}

/** The card drawn under this unit: its vehicle, or the card its paused ride left stacked under it. */
const cardUnder = (c: CardInstance): string | undefined => c.mountedOnInstanceId ?? c.ridePausedOnInstanceId;

/** A row's cards with each vehicle placed just before the unit riding it (in the zone's own order otherwise). */
function ridingOrder(cards: readonly CardInstance[]): CardInstance[] {
  const ids = new Set(cards.map((c) => c.instanceId));
  const ridden = new Set(cards.flatMap((c) => (ids.has(cardUnder(c) ?? "") ? [cardUnder(c)!] : [])));
  const out: CardInstance[] = [];
  for (const card of cards) {
    if (ridden.has(card.instanceId)) continue;
    const under = cardUnder(card);
    const vehicle = under && ridden.has(under) ? cards.find((c) => c.instanceId === under) : undefined;
    if (vehicle && !out.includes(vehicle)) out.push(vehicle);
    out.push(card);
  }
  // A vehicle whose rider is listed twice or not at all keeps its place at the end.
  for (const card of cards) if (!out.includes(card)) out.push(card);
  return out;
}

/** locateInstance's zone suffix for a card stacked on another card. */
const STACK_SUFFIX = ":stack";

/** What a board unit's stacked cards show: how many, how many face down, and the one nearest the unit. */
export function unitStack(card: Pick<CardInstance, "stackedCards">): GuiTileStack | undefined {
  const stacked = card.stackedCards ?? [];
  const top = stacked[stacked.length - 1];
  if (!top) return undefined;
  return { count: stacked.length, hidden: stacked.filter((c: { faceDown?: boolean }) => c.faceDown).length, topId: top.faceDown ? "back" : top.cardId };
}

/** Tile for any card instance (board rows, dialogs). */
export function cardTile(
  engine: EngineApi,
  state: GameState,
  player: PlayerId,
  zone: string,
  card: CardInstance,
  /** `wholeSub`: the badge fits its text to the tile itself, so nothing is cut here (compact geometry). */
  fit: WrapOptions & { wholeSub?: boolean },
  actionable = false,
  selected = false,
): GuiTile {
  const def = state.definitions[card.cardId];
  // Face-down cards (ウラ向きのパワー, クロックアップで重ねたカード, ウラ向きの常駐カード) are looked at by nobody, not even their owner:
  // an effect that picks one picks it face down (「ウラ向きのカードはウラ向きのまま選ぶ」, XG5-068 ナイトサバイブ report 2026-12-08).
  const hidden = (player !== HUMAN && (zone === "hand" || zone === "deck")) || !!card.faceDown;
  let kind: GuiTileKind = hidden ? "hidden" : "other";
  let sub = "";
  let sp = 0;
  if (!hidden && def) {
    if (zone === "command") {
      kind = "command";
      sub = "コマンド";
    } else if (def.type === "unit") {
      kind = "unit";
      let bp: number | undefined = def.bp;
      if (zone === "battle" || zone === "rush") {
        try {
          bp = engine.effectiveBp(state, player, card);
        } catch {
          // keep printed BP
        }
        try {
          sp = engine.effectiveSp(state, player, card);
        } catch {
          // no SP badge
        }
      }
      // A held unit (sideways in the battle/rush area) keeps its BP too: the turned card already shows it is held.
      sub = bp !== undefined ? String(bp) : "";
    } else if (def.type === "operation") {
      kind = "operation";
      sub = "オペ";
    } else {
      sub = def.type === "vehicle" ? "ビークル" : "コマンダー";
    }
  }
  if (zone === "power") sub = card.faceDown ? "パワー裏" : "パワー";
  const stack = (zone === "battle" || zone === "rush") && !hidden ? unitStack(card) : undefined;
  return {
    ...(stack ? { stack } : {}),
    ...(sp >= 1 ? { sp } : {}),
    instanceId: card.instanceId,
    cardId: card.cardId,
    name: hidden ? "" : clipLine(def?.name ?? card.cardId, fit),
    // The sub badge may overhang a narrow tile so a BP stays whole: never clip a number (5-digit BP 「10000」 too).
    sub: fit.wholeSub || /^-?\d+$/.test(sub) ? sub : clipLine(sub, { ...fit, maxWidthPx: Math.max(fit.maxWidthPx, 36) }),
    kind,
    held: !!card.commandHeld,
    actionable,
    selected,
  };
}

export function buildGuiRows(
  engine: EngineApi,
  state: GameState,
  geometry: GuiGeometry,
  humanActions: readonly GameAction[],
  /** Cards that can be used without an action of their own naming them (a コール unit that pays a rush). */
  extraActionable: Iterable<string> = [],
): GuiRow[] {
  const actionable = new Set([...humanActions.flatMap(actionInstanceIds), ...extraActionable]);
  const selected = new Set(state.pendingEffectChoice?.selectedInstanceIds ?? []);
  const fit = { fontPx: geometry.fontPx, maxWidthPx: geometry.tileW - 4, wholeSub: geometry.compact };
  return (geometry.rowDefs ?? GUI_ROWS).map((def) => ({
    key: `${def.player}:${def.zone}` as GuiRowKey,
    player: def.player,
    zone: def.zone,
    tiles: ridingOrder(zoneCards(state, def.player, def.zone)).map((card, i, cards) => {
      const tile = cardTile(engine, state, def.player, def.zone, card, fit, actionable.has(card.instanceId), selected.has(card.instanceId));
      const under = cardUnder(card);
      if (!under || cards[i - 1]?.instanceId !== under) return tile;
      return { ...tile, ridingOn: under, ...(card.mountedOnInstanceId ? {} : { ridePaused: true }) };
    }),
  }));
}

/** Where a card instance currently is (any zone of either player). */
export function locateInstance(
  state: GameState,
  instanceId: string,
): { player: PlayerId; zone: string; card: CardInstance } | null {
  for (const player of [HUMAN, CPU] as PlayerId[]) {
    const p = state.players[player] as unknown as Record<string, unknown>;
    for (const [zone, cards] of Object.entries(p)) {
      if (!Array.isArray(cards)) continue;
      // Only card zones: other arrays (modifiers: 「このターンラッシュした」等) also carry an instanceId but no cardId, and drawing
      // one as a tile threw every frame (RK-080 超変身 swapping the same two cards back and forth froze the board).
      const card = (cards as CardInstance[]).find((c) => c && typeof c === "object" && c.instanceId === instanceId && typeof c.cardId === "string");
      if (card) return { player, zone, card };
    }
  }
  // A card stacked on a resident operation or under a unit (XG6-048【鏡像の戦士】 picks one): zone "operation:stack".
  for (const player of [HUMAN, CPU] as PlayerId[]) {
    const p = state.players[player] as unknown as Record<string, unknown>;
    for (const [zone, cards] of Object.entries(p)) {
      if (!Array.isArray(cards)) continue;
      for (const host of cards as CardInstance[]) {
        const card = host && typeof host === "object" ? host.stackedCards?.find((c) => c.instanceId === instanceId) : undefined;
        if (card) return { player, zone: `${zone}${STACK_SUFFIX}`, card };
      }
    }
  }
  return null;
}


const ZONE_LABELS: Record<string, string> = {
  hand: "手札",
  deck: "山札",
  discard: "捨札",
  power: "パワー",
  command: "コマンド",
  rush: "ラッシュ",
  battle: "バトル",
  operation: "常駐",
  exile: "除外",
  commander: "コマンダー",
};

export function zoneLabel(zone: string): string {
  // Short enough for a Vita tile caption ("自重ね").
  if (zone.endsWith(STACK_SUFFIX)) return "重ね";
  return ZONE_LABELS[zone] ?? zone;
}

export type PowerCount = {
  /** The power rush and costs check against. */
  total: number;
  /** Cards in the power zone, and how many of them are face down. */
  zone: number;
  faceDown: number;
  /** Multi-category cards in the opponent's command zone (each counts as 1 power; R-POW-01). */
  multi: number;
  /** Anything else an effect adds. */
  other: number;
};

/**
 * A player's power. It is not the power zone's card count: every multi-category card in the
 * opponent's command zone adds 1 (atwiki page-110, page-1559), and some effects add more.
 */
export function powerCount(engine: EngineApi, state: GameState, player: PlayerId): PowerCount {
  const p = state.players[player];
  const zone = p.power.length;
  const faceDown = p.power.filter((c) => c.faceDown).length;
  const multi = engine.countOpponentMultiCategoryCommands(state, player);
  const total = engine.countAvailablePower(state, player);
  return { total, zone, faceDown, multi, other: total - zone - multi };
}

/** "裏1・マルチ+1": what a bare power number leaves out (empty when nothing). */
export function powerNotes(count: PowerCount): string {
  return [
    count.faceDown ? `裏${count.faceDown}` : "",
    count.multi ? `マルチ+${count.multi}` : "",
    count.other ? `効果${count.other > 0 ? "+" : ""}${count.other}` : "",
  ]
    .filter(Boolean)
    .join("・");
}

/** "CPU ダメージ2/7 手5 山30 捨3 除1 P5(裏1・マルチ+1) C3" — the zones not drawn as rows (除 only while cards are removed). */
/**
 * The line above a player's rows. `spelled` (the web layouts, whose pile column already shows 山札・捨札・除外)
 * writes the rest out in words instead of one-letter abbreviations.
 */
export function playerStrip(
  engine: EngineApi,
  state: GameState,
  player: PlayerId,
  spelled = false,
  labels: Readonly<Record<PlayerId, string>> = PLAYER_LABELS,
): string {
  const p = state.players[player];
  const power = powerCount(engine, state, player);
  const notes = powerNotes(power);
  if (spelled) {
    return [
      `${labels[player]} ダメージ${p.damage}/${engine.WIN_DAMAGE}`,
      player === HUMAN ? "" : `手札${p.hand.length}`,
      `パワー${power.total}${notes ? `(${notes})` : ""}`,
      player === HUMAN ? "" : `コマンド${p.command.length}`,
      p.operation.length ? `常駐${p.operation.length}` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }
  const parts = [
    `${labels[player]} ダメージ${p.damage}/${engine.WIN_DAMAGE}`,
    player === HUMAN ? "" : `手${p.hand.length}`,
    `山${p.deck.length}`,
    `捨${p.discard.length}`,
    p.exile?.length ? `除${p.exile.length}` : "",
    `P${power.total}${notes ? `(${notes})` : ""}`,
    player === HUMAN ? "" : `C${p.command.length}`,
    p.operation.length ? `常${p.operation.length}` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

/**
 * A player's strip within `width`. A spelled-out strip that is too long (a phone) first drops what the pile column
 * beside the rows shows as well (常駐, then the power's breakdown, which the enlarged power zone spells out), so
 * コマンド is not cut to 「コマン…」.
 */
export function fitStrip(strip: string, geometry: Pick<GuiGeometry, "fontPx" | "spelledStrip">, width: number): string {
  const fits = (text: string, room: number) => measureText(text, geometry.fontPx) <= room;
  if (fits(strip, width - 8)) return strip;
  // The strip's text starts 12 px in; keep as much clear on the right.
  const room = geometry.spelledStrip ? width - 24 : width - 8;
  if (geometry.spelledStrip) {
    const noResident = strip.replace(/ 常駐\d+$/, "");
    const noNotes = noResident.replace(/(パワー-?\d+)\([^)]*\)/, "$1");
    for (const shorter of [noResident, noNotes]) if (fits(shorter, room)) return shorter;
    return fitLine(noNotes, { fontPx: geometry.fontPx, maxWidthPx: room });
  }
  return fitLine(strip, { fontPx: geometry.fontPx, maxWidthPx: room });
}

export function topBarText(state: GameState, labels: Readonly<Record<PlayerId, string>> = PLAYER_LABELS): string {
  if (state.winner) return `決着: ${labels[state.winner]}の勝利`;
  return `ターン${state.turn} ${labels[turnPlayer(state)]}のターン`;
}

/**
 * Whose turn it is. activePlayer is whoever must act, which is the other
 * player while they answer an attack, a rush or an effect; the open
 * window's phasePlayerId names the turn's player.
 */
export function turnPlayer(state: GameState): PlayerId {
  // ストライクの窓（pendingStrike）はフェイズのプレイヤーを battlePhasePlayer に持つ。これを見ないと、「ストライクしたとき」の
  // 効果の後に開いたストライクの窓で相手が応答する間、相手のターンになったように見えていた
  // （「CPUのターン／あなたのターンは終わりました」の帯が出て、続きで「あなたのターン」がもう一度出る。2026-12-11 報告）。
  if (state.pendingStrike?.battlePhasePlayer) return state.pendingStrike.battlePhasePlayer;
  for (const [key, value] of Object.entries(state)) {
    if (!key.startsWith("pending") || !value || typeof value !== "object") continue;
    const phasePlayer = (value as { phasePlayerId?: PlayerId }).phasePlayerId;
    if (phasePlayer) return phasePlayer;
  }
  // ダメージでウラ返すパワーを選ぶ窓（pendingDamagePayment）は、選び終えたあとに戻す側（resume）がターンのプレイヤー。これを見ないと、
  // 効果のダメージで相手がパワーを選ぶ間、相手のターンになったように見えていた（2026-12-25 報告: グレートタイタン【タイタンノバ】）。
  const damage = state.pendingDamagePayment?.resume;
  if (damage) return damage.kind === "strike" ? damage.pending.battlePhasePlayer : damage.activePlayer;
  return state.activePlayer;
}

/** How far a riding unit's tile sits right of its vehicle's (the vehicle shows on its left). */
export function ridingStep(geometry: GuiGeometry, row: number): number {
  return Math.round(rowTiles(geometry, row).tileW * 0.42);
}

/** A held command lies sideways, so its slot is this much wider than an upright card's. */
export const HELD_SLOT_SCALE = 1.3;

type RowTileFields = Pick<GuiTile, "ridingOn" | "instanceId" | "held">;

/**
 * Tile rectangles of the visible window of a row: one slot per card, except that a riding unit is
 * stacked on its vehicle (shifted right by `ridingStep`), so the pair takes about one and a half slots,
 * and a held command gets a wider slot (`HELD_SLOT_SCALE`) to lie in sideways.
 */
export function rowTileRects(geometry: GuiGeometry, row: number, tiles: readonly RowTileFields[]): Rect[] {
  const base = tileRect(geometry, row, 0);
  let x = base.x;
  let prevW = base.w;
  return tiles.map((tile, slot) => {
    if (slot > 0) x += tile.ridingOn && tiles[slot - 1]!.instanceId === tile.ridingOn ? ridingStep(geometry, row) : prevW + rowGap(geometry, row);
    const w = tile.held ? Math.round(base.w * HELD_SLOT_SCALE) : base.w;
    prevW = w;
    return { ...base, x, w };
  });
}

/** How many of `tiles`, from `offset` on, fit across row `row` (at least one). */
export function rowFit(geometry: GuiGeometry, row: number, tiles: readonly RowTileFields[], offset: number): number {
  const per = rowTiles(geometry, row).tilesPerRow;
  const window = tiles.slice(offset, offset + per);
  if (!window.some((t) => t.held)) return window.length;
  const right = geometry.rows[row]!.x + geometry.rows[row]!.w;
  const rects = rowTileRects(geometry, row, window);
  let n = 1;
  while (n < rects.length && rects[n]!.x + rects[n]!.w <= right + 1) n++;
  return n;
}

/** The largest offset that still fills row `row` up to its last card. */
export function rowMaxOffset(geometry: GuiGeometry, row: number, tiles: readonly RowTileFields[]): number {
  let offset = Math.max(0, tiles.length - rowTiles(geometry, row).tilesPerRow);
  while (offset < tiles.length - 1 && offset + rowFit(geometry, row, tiles, offset) < tiles.length) offset++;
  return offset;
}

/** Tile rectangle for slot `slot` (0-based within the visible window) of row `row`. */
export function tileRect(geometry: GuiGeometry, row: number, slot: number): Rect {
  const r = geometry.rows[row]!;
  const { tileW, tileH } = rowTiles(geometry, row);
  return {
    x: r.x + (geometry.rowTiles?.[row]?.inset ?? 0) + slot * (tileW + rowGap(geometry, row)),
    y: r.y,
    w: tileW,
    h: tileH,
  };
}
