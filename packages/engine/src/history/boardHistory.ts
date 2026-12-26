/**
 * 対戦のこれまでの流れ（価値ネットワークの入力用。2026-12-25 ユーザー「盤面を再現できるレベルの情報を持たせる」）。
 *
 * 効果の履歴（どのカードの、どのタイミングの何が、だれを対象に、どの順で起きたか）と、相手が公開したカード・使ったカードを、
 * 画面用の文章ではなくカード番号の並びとして残す。`GameState.boardHistory` があるときだけ、いちばん外側の applyAction のたびに
 * 書き足す（core/applyAction.ts）。ふだんの対戦では持たない（startBoardHistory で始めたときだけ）ので、費用もかからない。
 * CPU の探索の中でも同じ処理で書くので、本物の盤面と読みの先の盤面で中身の作り方が変わらない。
 *
 * - 1件（HistoryEvent）= 使ったカード・種類・フェイズ・手番・使った側・順番（step）と、対象のカード（選んだもの・動いたもの）。
 * - 残すのは今のターンと1つ前のターンの分だけ。それより前は「公開したカード」「使ったカード」の数だけを残す。
 * - 見えない情報: カードごとに、だれに見えたか（seenBy）を起きた時点で決めて残す。読む側（ai/boardTokens.ts）は、
 *   そのプレイヤーに見えなかったカードを「何か1枚」としてだけ渡す。
 */
import { turnPlayerOf } from "../core/helpers";
import { destroyedInThisAction } from "../log/destroyTracker";
import { recordedMovesOfAction, type RecordedMove } from "../log/effectScope";
import { revealNotices } from "../rules/revealNotice";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, Phase, PlayerId } from "../types/game";

/** 履歴で使うカードの場所。stack = 常駐やユニットに重ねたカード、resolving = 使用して解決中のオペレーション。 */
export const HISTORY_ZONES = [
  "none", "deck", "hand", "discard", "power", "command", "rush", "battle", "operation", "exile", "commander", "stack", "resolving",
] as const;
export type HistoryZone = (typeof HISTORY_ZONES)[number];

/** だれに見えたか（1 = player1、2 = player2、3 = 両方、0 = だれにも見えない）。 */
export type SeenBy = 0 | 1 | 2 | 3;

export type HistoryTarget = {
  /** chosen = 手で選んだ・指定したカード、moved = この操作で動いたカード。 */
  role: "chosen" | "moved";
  card: string;
  seenBy: SeenBy;
  /** 動く前（選んだだけなら今）の持ち主。 */
  owner: PlayerId;
  from: HistoryZone;
  /** 動いた先。選んだだけなら "none"。 */
  to: HistoryZone;
  toOwner: PlayerId;
  /** ウラ向きで置かれた（ダメージ等）。 */
  faceDown?: true;
  destroyed?: true;
  /** 効果ではなくルールの処理（バトルの撃破・BP 0 等）で動いた。 */
  rule?: true;
};

export type HistoryEvent = {
  /** 対戦の始めからの操作の番号（同じ操作で起きたことは同じ番号）。 */
  step: number;
  turn: number;
  phase: Phase;
  turnPlayer: PlayerId;
  /** 使った側。 */
  actor: PlayerId;
  /** 種類（rush・battle・number_combo・play_counter・resolve_effect_choice 等。ログの行・操作の種類と同じ名前）。 */
  kind: string;
  /** 効果の名前と、選んだ選択肢（効果の id。カードの ID は含めない）。 */
  effect: string;
  card: string | null;
  seenBy: SeenBy;
  targets: HistoryTarget[];
};

export type BoardHistory = {
  step: number;
  /** 今のターンと1つ前のターンの出来事（古い順）。 */
  events: HistoryEvent[];
  /** そのプレイヤーの手札にあると、相手に知られているカード（公開された・場から戻った等）。 */
  knownHand: Record<PlayerId, string[]>;
  /** そのプレイヤーのカードのうち、相手に同時に見えたことのある最大の枚数（カード番号ごと）。 */
  shown: Record<PlayerId, Record<string, number>>;
  /** そのプレイヤーがこれまでに使った・ラッシュした・効果を発動したカードと回数（公開されたものだけ）。 */
  used: Record<PlayerId, Record<string, number>>;
};

const PLAYERS = ["player1", "player2"] as const;
const bit = (id: PlayerId): SeenBy => (id === "player1" ? 1 : 2);
const other = (id: PlayerId): PlayerId => (id === "player1" ? "player2" : "player1");
const CARD_ZONES = ["deck", "hand", "discard", "power", "command", "rush", "battle", "operation", "exile", "commander"] as const;
const PUBLIC_ZONES: ReadonlySet<HistoryZone> = new Set(["discard", "power", "command", "rush", "battle", "operation", "exile", "commander", "stack", "resolving"]);
const FIELD: ReadonlySet<HistoryZone> = new Set(["rush", "battle"]);

export function emptyBoardHistory(): BoardHistory {
  return {
    step: 0,
    events: [],
    knownHand: { player1: [], player2: [] },
    shown: { player1: {}, player2: {} },
    used: { player1: {}, player2: {} },
  };
}

/** この盤面から流れを残し始める（もう残していればそのまま）。 */
export function startBoardHistory(state: GameState): GameState {
  return state.boardHistory ? state : { ...state, boardHistory: emptyBoardHistory() };
}

type Place = { owner: PlayerId; zone: HistoryZone; card: CardInstance };

function seenAt(place: Place | undefined): SeenBy {
  if (!place || place.card.faceDown) return 0;
  if (PUBLIC_ZONES.has(place.zone)) return 3;
  return place.zone === "hand" ? bit(place.owner) : 0;
}

function addCards(into: Map<string, Place>, owner: PlayerId, zone: HistoryZone, cards: readonly CardInstance[] | undefined): void {
  for (const card of cards ?? []) {
    into.set(card.instanceId, { owner, zone, card });
    if (card.stackedCards) addCards(into, owner, "stack", card.stackedCards);
  }
}

/** 前後で配列が変わったゾーンのカードだけを集める（変わっていないゾーンのカードは動いていない）。 */
function changedPlaces(before: GameState, after: GameState): { from: Map<string, Place>; to: Map<string, Place> } {
  const from = new Map<string, Place>();
  const to = new Map<string, Place>();
  for (const pid of PLAYERS) {
    const b = before.players[pid];
    const a = after.players[pid];
    if (a === b) continue;
    for (const zone of CARD_ZONES) {
      if (b[zone] === a[zone]) continue;
      addCards(from, pid, zone, b[zone]);
      addCards(to, pid, zone, a[zone]);
    }
  }
  if (before.resolvingOperations !== after.resolvingOperations) {
    for (const e of before.resolvingOperations ?? []) if (!from.has(e.card.instanceId)) from.set(e.card.instanceId, { owner: e.playerId, zone: "resolving", card: e.card });
    for (const e of after.resolvingOperations ?? []) if (!to.has(e.card.instanceId)) to.set(e.card.instanceId, { owner: e.playerId, zone: "resolving", card: e.card });
  }
  return { from, to };
}

function findPlace(state: GameState, instanceId: string): Place | undefined {
  for (const pid of PLAYERS) {
    for (const zone of CARD_ZONES) {
      for (const card of state.players[pid][zone] ?? []) {
        if (card.instanceId === instanceId) return { owner: pid, zone, card };
        for (const s of card.stackedCards ?? []) if (s.instanceId === instanceId) return { owner: pid, zone: "stack", card: s };
      }
    }
  }
  const e = state.resolvingOperations?.find((x) => x.card.instanceId === instanceId);
  return e && { owner: e.playerId, zone: "resolving", card: e.card };
}

/** この操作で新しく公開されたカードと、見えたプレイヤー。 */
function newlyShown(before: GameState, after: GameState): Map<string, SeenBy> {
  const shown = new Map<string, SeenBy>();
  if (before.lastReveal === after.lastReveal) return shown;
  const seq = before.lastReveal?.seq ?? 0;
  for (const n of revealNotices(after)) {
    if (n.seq <= seq) continue;
    const to = n.onlyFor ? bit(n.onlyFor) : 3;
    for (const c of n.cards) shown.set(c.instanceId, ((shown.get(c.instanceId) ?? 0) | to) as SeenBy);
  }
  return shown;
}

const sameSpot = (a: { owner: PlayerId; zone: string }, b: { owner: PlayerId; zone: string }) => a.owner === b.owner && a.zone === b.zone;

/** そのカードの記録を、いまの場所からさかのぼってつなぐ（試しに解決して捨てた盤面の記録は、つながらないので外れる）。 */
function chainOf(list: readonly RecordedMove[], end: { owner: PlayerId; zone: string }): RecordedMove[] {
  const chain: RecordedMove[] = [];
  let at = end;
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i]!;
    if (!sameSpot(r.to, at)) continue;
    chain.unshift(r);
    at = r.from;
  }
  return chain;
}

function movedCards(before: GameState, after: GameState, shown: ReadonlyMap<string, SeenBy>): { targets: HistoryTarget[]; touched: Set<string> } {
  const { from, to } = changedPlaces(before, after);
  const touched = new Set<string>();
  const byCard = new Map<string, RecordedMove[]>();
  for (const r of recordedMovesOfAction()) {
    if (r.superseded) continue;
    const list = byCard.get(r.instanceId);
    if (list) list.push(r);
    else byCard.set(r.instanceId, [r]);
  }
  const destroyed = destroyedInThisAction();
  const found: { seq: number; target: HistoryTarget }[] = [];
  for (const id of new Set([...from.keys(), ...to.keys()])) {
    const was = from.get(id);
    const now = to.get(id);
    const flipped = !!was && !!now && sameSpot(was, now) && !was.card.faceDown !== !now.card.faceDown;
    const list = byCard.get(id);
    const net = !was || !now || !sameSpot(was, now);
    // 出てすぐ戻った（離れて同じ場所に戻った）カードは、記録がつながるときだけ残す。
    const linked = now && list ? chainOf(list, now) : [];
    const roundTrip = !net && was && linked.length > 1 && sameSpot(linked[0]!.from, was);
    if (!net && !flipped && !roundTrip) continue;
    const card = (now ?? was)!.card.cardId;
    touched.add(card);
    const seen = (seenAt(was) | seenAt(now) | (shown.get(id) ?? 0)) as SeenBy;
    const last = linked[linked.length - 1];
    const wasDestroyed = destroyed.has(id) || linked.some((r) => r.destroyed);
    const useChain = roundTrip || (linked.length > 1 && was && sameSpot(linked[0]!.from, was));
    const hops: { from: { owner: PlayerId; zone: HistoryZone }; to: { owner: PlayerId; zone: HistoryZone }; rule: boolean; seq: number }[] = useChain
      ? linked.map((r) => ({ from: r.from, to: r.to, rule: r.rule, seq: r.seq }))
      : [{
          from: was ?? { owner: now!.owner, zone: "none" as const },
          to: now ?? { owner: was!.owner, zone: "none" as const },
          rule: last?.rule ?? false,
          seq: last?.seq ?? Number.MAX_SAFE_INTEGER,
        }];
    hops.forEach((h, i) => {
      const isLast = i === hops.length - 1;
      // 途中で通っただけの公開ゾーンのカードは両方に見えた。
      const hopSeen = (seen | (useChain && (PUBLIC_ZONES.has(h.to.zone) && !isLast) ? 3 : 0)) as SeenBy;
      found.push({
        seq: h.seq,
        target: {
          role: "moved",
          card,
          seenBy: hopSeen,
          owner: h.from.owner,
          from: h.from.zone,
          to: h.to.zone,
          toOwner: h.to.owner,
          ...(isLast && now?.card.faceDown ? { faceDown: true as const } : {}),
          ...(wasDestroyed && FIELD.has(h.from.zone) && !FIELD.has(h.to.zone) ? { destroyed: true as const } : {}),
          ...(h.rule ? { rule: true as const } : {}),
        },
      });
    });
  }
  found.sort((a, b) => a.seq - b.seq);
  return { targets: found.map((f) => f.target), touched };
}

const ID_IN_TEXT = /[A-Za-z]{1,4}\d?-\d{3}(?:[-~:]\d+)?/g;
/** 効果の id だけを取り出す（「deck_top_order:1:デカピンク」→「deck_top_order」。カード名・カードの ID は入れない）。 */
function effectName(detail: string | undefined): string {
  const head = (detail ?? "").replace(ID_IN_TEXT, "").split(/[:|]/)[0]!;
  return /^[a-z][a-z0-9_]*$/i.test(head) ? head : "";
}

const CHOICE_ACTIONS = new Set(["resolve_effect_choice", "confirm_effect_choice", "skip_effect_choice"]);
const ACTOR_KEYS = [
  "instanceId", "unitInstanceId", "attackerInstanceId", "operationInstanceId", "sourceInstanceId", "riderInstanceId", "zordInstanceId",
  "battleInstanceId", "morphUnitInstanceId", "interceptInstanceId", "newVehicleInstanceId", "materialInstanceId",
] as const;
/** 使ったカードに数えない行の種類（パワー・コマンドに置いただけ）。 */
const NOT_USED_KINDS = new Set(["charge_power", "charge_command", "skip_effect_choice", "rule_destroy", "reveal", "deck_search_reveal"]);

/** 操作の中の instanceId（playerId・種類の名前などは盤面のカードに無いので外れる）。 */
function actionIds(action: GameAction): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(action)) {
    if (!/instanceIds?$/i.test(key)) continue;
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) for (const v of value) if (typeof v === "string") out.push(v);
  }
  return out;
}

function without(list: readonly string[], card: string): string[] {
  const i = list.indexOf(card);
  return i < 0 ? [...list] : [...list.slice(0, i), ...list.slice(i + 1)];
}

const countOf = (list: readonly string[], card: string) => list.reduce((n, c) => (c === card ? n + 1 : n), 0);

/** `owner` の `card` が、いま相手に何枚見えているか（公開のゾーンのオモテ向き＋知られている手札）。 */
export function visibleCopies(state: GameState, history: Pick<BoardHistory, "knownHand">, owner: PlayerId, card: string): number {
  const p = state.players[owner];
  let n = countOf(history.knownHand[owner], card);
  for (const zone of CARD_ZONES) {
    if (zone === "deck" || zone === "hand") continue;
    for (const c of p[zone] ?? []) {
      if (c.cardId === card && !c.faceDown) n++;
      for (const s of c.stackedCards ?? []) if (s.cardId === card && !s.faceDown) n++;
    }
  }
  for (const e of state.resolvingOperations ?? []) if (e.playerId === owner && e.card.cardId === card) n++;
  return n;
}

/** いちばん外側の操作1つ分を書き足す。`boardHistory` を持たない盤面はそのまま返す。 */
export function noteBoardHistory(before: GameState, after: GameState, action: GameAction): GameState {
  const history = before.boardHistory;
  if (!history) return after;
  const shown = newlyShown(before, after);
  const { targets: moved, touched } = movedCards(before, after, shown);
  const actor: PlayerId = (action as { playerId?: PlayerId }).playerId ?? before.activePlayer;
  const base = { step: history.step + 1, turn: before.turn, phase: before.phase, turnPlayer: turnPlayerOf(before) };
  const events: HistoryEvent[] = [];
  let primary = -1;

  const pending = CHOICE_ACTIONS.has(action.type) ? before.pendingEffectChoice : undefined;
  const places = new Map<string, Place>();
  const ids = actionIds(action);
  for (const id of ids) {
    const at = findPlace(before, id);
    if (at) places.set(id, at);
  }
  const actorId = pending ? undefined : ACTOR_KEYS.map((k) => (action as unknown as Record<string, unknown>)[k]).find((v): v is string => typeof v === "string" && places.has(v));
  if (pending) {
    const option = ids.filter((id) => !places.has(id)).map(effectName).filter(Boolean).join("+");
    events.push({ ...base, actor, kind: action.type, effect: [effectName(pending.effectId), option].filter(Boolean).join("/"), card: pending.sourceCardId, seenBy: 3, targets: [] });
    primary = 0;
  }
  const start = before.log.length;
  for (let i = start; i < after.log.length; i++) {
    const [who, kind = "", card = "", , detail] = after.log[i]!.split("|");
    if ((who !== "player1" && who !== "player2") || !after.definitions[card]) continue;
    // 選択の行は上で書いた。「choice:」は選択を開いただけの行。
    if ((pending && CHOICE_ACTIONS.has(kind)) || detail?.startsWith("choice:")) continue;
    // 対象を書くのは、操作そのものの行（無ければ、動かしたカードの最初の行）。
    if (actorId && places.get(actorId)!.card.cardId === card && (primary < 0 || (kind === action.type && events[primary]!.kind !== action.type))) primary = events.length;
    events.push({ ...base, actor: who, kind, effect: effectName(detail), card, seenBy: 3, targets: [] });
  }
  if (events.length === 0 && moved.length > 0) {
    const at = actorId ? places.get(actorId) : undefined;
    events.push({ ...base, actor, kind: action.type, effect: "", card: at?.card.cardId ?? null, seenBy: at ? ((seenAt(at) | (shown.get(at.card.instanceId) ?? 0)) as SeenBy) : 0, targets: [] });
  }
  if (events.length > 0) {
    const viewed = new Set([...(pending?.viewedInstanceIds ?? []), ...(pending?.deckLookInstanceIds ?? [])]);
    const chosen: HistoryTarget[] = [];
    for (const [id, at] of places) {
      if (id === actorId) continue;
      // 選んだ本人は、見て選んだカード・自分の山札から選んだカードを知っている。それ以外の見えないカードは「何か」のまま。
      const knows = !at.card.faceDown && (viewed.has(id) || (at.zone === "deck" && at.owner === actor)) ? bit(actor) : 0;
      chosen.push({ role: "chosen", card: at.card.cardId, seenBy: (seenAt(at) | knows | (shown.get(id) ?? 0)) as SeenBy, owner: at.owner, from: at.zone, to: "none", toOwner: at.owner });
    }
    const target = events[Math.max(0, primary)]!;
    target.targets = [...chosen, ...moved];
  }

  // 相手に知られている手札・公開したカード・使ったカード。
  let knownHand = history.knownHand;
  let shownCount = history.shown;
  let used = history.used;
  const setKnown = (pid: PlayerId, list: string[]) => {
    knownHand = { ...knownHand, [pid]: list };
  };
  for (const t of moved) {
    if (t.from === "hand" && t.owner !== undefined && knownHand[t.owner].length > 0) {
      // 見えないまま手札を離れたら、知られていたカードがまだ手札にあるかは分からなくなる。
      setKnown(t.owner, t.seenBy & bit(other(t.owner)) ? without(knownHand[t.owner], t.card) : []);
    }
    if (t.to === "hand" && t.seenBy & bit(other(t.toOwner))) setKnown(t.toOwner, [...knownHand[t.toOwner], t.card]);
  }
  if (shown.size > 0) {
    for (const pid of PLAYERS) {
      const inHand = after.players[pid].hand.filter((c) => (shown.get(c.instanceId) ?? 0) & bit(other(pid))).map((c) => c.cardId);
      for (const card of new Set(inHand)) {
        const lack = countOf(inHand, card) - countOf(knownHand[pid], card);
        if (lack > 0) setKnown(pid, [...knownHand[pid], ...new Array<string>(lack).fill(card)]);
        touched.add(card);
      }
    }
  }
  for (const card of touched) {
    for (const pid of PLAYERS) {
      const n = visibleCopies(after, { knownHand }, pid, card);
      if (n > (shownCount[pid][card] ?? 0)) shownCount = { ...shownCount, [pid]: { ...shownCount[pid], [card]: n } };
    }
  }
  for (const e of events) {
    if (!e.card || e.seenBy !== 3 || NOT_USED_KINDS.has(e.kind)) continue;
    used = { ...used, [e.actor]: { ...used[e.actor], [e.card]: (used[e.actor][e.card] ?? 0) + 1 } };
  }

  const oldest = after.turn - 1;
  const kept = history.events.length > 0 && history.events[0]!.turn < oldest ? history.events.filter((e) => e.turn >= oldest) : history.events;
  return {
    ...after,
    boardHistory: { step: base.step, events: events.length > 0 ? [...kept, ...events] : kept, knownHand, shown: shownCount, used },
  };
}
