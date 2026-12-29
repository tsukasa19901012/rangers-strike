import type { CardInstance, GameState, PlayerId } from "../types/game";

/**
 * 1つのアクションの前後を比べて、カードがゾーンに「置かれた」「離れた」・バトルエリアに「出た」を数えるための共通の判定。
 *
 * 前後の instanceId だけを比べると、同じ処理の中で「離れて戻った」カードはずっとそこにあったように、「置かれてすぐ離れた」カードは
 * 一度も置かれなかったように見える。2026-12-23 報告: RS-173 ゴーゴーミキサーで山札に戻したオーズがまたコマンドゾーンに置かれ、
 * RS-363 バルパンサー【パンサークロー】で選べなかった。同じ日の横展開で、ほかのゾーンとバトルエリアも同じにした。
 *
 * 途中で通ることがある処理の側が note〜 で印を付け、比べる側は arrivedCards・leftCards・enteredBattleCards を使う。
 * 印（GameState.zoneTransits）は core/applyAction.ts の後処理の最後に消える。印の付け忘れは、全カード別テストの見張り
 * （testing/applyAudit.setup.ts）で見つける。
 */
export type TransitZone = "command" | "discard" | "power";
type LeftCard = Pick<CardInstance, "instanceId" | "cardId">;
export type ZoneTransit =
  | { kind: "left"; zone: TransitZone; ownerId: PlayerId; card: CardInstance }
  | { kind: "entered_battle"; ownerId: PlayerId; card: CardInstance }
  | { kind: "left_battle"; ownerId: PlayerId; card: CardInstance }
  | { kind: "power_count"; ownerId: PlayerId; count: number }
  | { kind: "enter_effects" | "enter_destroy" | "return_effects" | "return_dance"; ownerId: PlayerId; card: LeftCard };

function note(state: GameState, added: ZoneTransit[]): GameState {
  return added.length === 0 ? state : { ...state, zoneTransits: [...(state.zoneTransits ?? []), ...added] };
}

/** ownerId の zone から cards が離れた（同じアクションの中で、離れたあとに戻るか、このアクションで置かれたカードのことがあるとき）。 */
export function noteLeftZone(state: GameState, ownerId: PlayerId, zone: TransitZone, cards: readonly CardInstance[]): GameState {
  return note(state, cards.map((card) => ({ kind: "left", zone, ownerId, card })));
}

/** ownerId のユニットがバトルエリアに出た（「出たとき」の効果やバトルで、同じアクションの中で離れることがある）。 */
export function noteEnteredBattle(state: GameState, ownerId: PlayerId, card: CardInstance): GameState {
  return note(state, [{ kind: "entered_battle", ownerId, card }]);
}

/**
 * ownerId のユニットの「バトルエリアに出たとき」を発動させた（enter_effects）・「※これはバトルエリアに出たとき撃破される」を先に処理した
 * （enter_destroy）。効果で出たユニットの受け皿（rules/effectEnteredBattle.ts）が、同じ処理を2度行わないために見る。
 */
export function noteEnterHandled(state: GameState, kind: "enter_effects" | "enter_destroy", ownerId: PlayerId, card: LeftCard): GameState {
  return note(state, [{ kind, ownerId, card: { instanceId: card.instanceId, cardId: card.cardId } }]);
}

/** このアクションの間に noteEnterHandled の印が付いたか。 */
export function enterHandled(state: GameState, kind: "enter_effects" | "enter_destroy", instanceId: string): boolean {
  return (state.zoneTransits ?? []).some((t) => t.kind === kind && t.card.instanceId === instanceId);
}

/**
 * バトルエリアからラッシュエリアに戻ったカードの「戻るとき」「戻るたび」を発動させた（return_effects）・RS-441【コサックダンス】を
 * 発動させた（return_dance）。戻し方によらない受け皿（rules/returnToRush.ts）が、同じ戻りで2度発動させないために見る。
 */
export function noteReturnHandled(state: GameState, kind: "return_effects" | "return_dance", ownerId: PlayerId, cards: readonly LeftCard[]): GameState {
  return note(state, cards.map((c) => ({ kind, ownerId, card: { instanceId: c.instanceId, cardId: c.cardId } })));
}

/** このアクションの間に noteReturnHandled の印が付いたか。 */
export function returnHandled(state: GameState, kind: "return_effects" | "return_dance", instanceId: string): boolean {
  return (state.zoneTransits ?? []).some((t) => t.kind === kind && t.card.instanceId === instanceId);
}

/** ownerId のパワーゾーンの枚数が、アクションの途中でこの枚数になった（同じ処理の中でまた増減するとき。RK-169 の「8枚になったとき」）。 */
export function notePowerCount(state: GameState, ownerId: PlayerId): GameState {
  return note(state, [{ kind: "power_count", ownerId, count: state.players[ownerId].power.length }]);
}

/** ownerId のパワーゾーンの枚数の移り変わり（アクションの前・途中・後）。 */
export function powerCounts(before: GameState, after: GameState, ownerId: PlayerId): number[] {
  const mid = (after.zoneTransits ?? []).flatMap((t) => (t.kind === "power_count" && t.ownerId === ownerId ? [t.count] : []));
  return [before.players[ownerId].power.length, ...mid, after.players[ownerId].power.length];
}

let lastCleared: readonly ZoneTransit[] = [];
/** 直前のアクションで付いた印（テストの見張り用。ルールの処理では使わない）。 */
export const lastZoneTransits = (): readonly ZoneTransit[] => lastCleared;

/** 印を消す。added は、後処理のあとで続けて動かした分（rules/missedLeaveNet.ts）を足すとき。 */
export function clearZoneTransits(state: GameState, added = false): GameState {
  lastCleared = [...(added ? lastCleared : []), ...(state.zoneTransits ?? [])];
  return state.zoneTransits ? { ...state, zoneTransits: undefined } : state;
}

function leftDuring(after: GameState, ownerId: PlayerId, zone: TransitZone): CardInstance[] {
  if (!after.zoneTransits) return [];
  const seen = new Set<string>();
  const out: CardInstance[] = [];
  for (const t of after.zoneTransits) {
    if (t.kind !== "left" || t.zone !== zone || t.ownerId !== ownerId || seen.has(t.card.instanceId)) continue;
    seen.add(t.card.instanceId);
    out.push(t.card);
  }
  return out;
}

/** アクションの前から後まで、ownerId の zone を一度も離れていないカード。 */
export function keptIds(before: GameState, after: GameState, ownerId: PlayerId, zone: TransitZone): Set<string> {
  const now = new Set(after.players[ownerId][zone].map((c) => c.instanceId));
  for (const c of leftDuring(after, ownerId, zone)) now.delete(c.instanceId);
  return new Set(before.players[ownerId][zone].map((c) => c.instanceId).filter((id) => now.has(id)));
}

/** アクションの間に ownerId の zone に置かれたカード（いま zone にあるものと、置かれたあとにまた離れたもの）。 */
export function arrivedCards(before: GameState, after: GameState, ownerId: PlayerId, zone: TransitZone): CardInstance[] {
  const kept = keptIds(before, after, ownerId, zone);
  const here = after.players[ownerId][zone].filter((c) => !kept.has(c.instanceId));
  const seen = new Set([...before.players[ownerId][zone], ...here].map((c) => c.instanceId));
  return [...here, ...leftDuring(after, ownerId, zone).filter((c) => !seen.has(c.instanceId))];
}

/**
 * アクションの間に、ownerId の手札から捨札に置かれたカード。手札から使ったオペレーションも、処理が済んで捨札になったときに数える
 * （grnrngr/faq-rider-2 RK-129 Q「手札のオペレーションを使用して捨札になった場合も、効果を発動させる事ができます」）。処理が選択待ちで
 * 続いている間は state.resolvingOperations にある。
 */
export function discardedFromHand(before: GameState, after: GameState, ownerId: PlayerId): CardInstance[] {
  const from = new Set(before.players[ownerId].hand.map((c) => c.instanceId));
  for (const e of before.resolvingOperations ?? []) if (e.playerId === ownerId) from.add(e.card.instanceId);
  return arrivedCards(before, after, ownerId, "discard").filter((c) => from.has(c.instanceId));
}

/** アクションの間に ownerId の zone を離れたカード（前からあったものと、このアクションで置かれてから離れたもの）。 */
export function leftCards(before: GameState, after: GameState, ownerId: PlayerId, zone: TransitZone): CardInstance[] {
  const kept = keptIds(before, after, ownerId, zone);
  const was = before.players[ownerId][zone];
  const had = new Set(was.map((c) => c.instanceId));
  return [...was.filter((c) => !kept.has(c.instanceId)), ...leftDuring(after, ownerId, zone).filter((c) => !had.has(c.instanceId))];
}

/** ユニットがバトルエリアを離れた（events/emitUnitLeftZone.ts がすべての離場で付ける）。出たときの印がない出し方でも、このアクションで出たと分かる。 */
export function noteLeftBattle(state: GameState, ownerId: PlayerId, card: LeftCard): GameState {
  return note(state, [{ kind: "left_battle", ownerId, card: { instanceId: card.instanceId, cardId: card.cardId } }]);
}

/**
 * アクションの間に ownerId のバトルエリアに出て、同じアクションの中でもう離れたカード。前になかったのにバトルエリアを離れたカードは、
 * このアクションで出たもの。出たときの印があれば、その姿（重ねたカード等を含む）で返す。
 */
export function enteredBattleAndLeft(before: GameState, after: GameState, ownerId: PlayerId): CardInstance[] {
  if (!after.zoneTransits) return [];
  const seen = new Set([...before.players[ownerId].battle, ...after.players[ownerId].battle].map((c) => c.instanceId));
  // アクションの途中から比べるとき（ターンの終わり・モーフの置き換え）、その前に付いた印は数えない。
  const earlier = new Set(before.zoneTransits);
  const out: CardInstance[] = [];
  for (const t of after.zoneTransits) {
    if (earlier.has(t)) continue;
    if ((t.kind !== "entered_battle" && t.kind !== "left_battle") || t.ownerId !== ownerId || seen.has(t.card.instanceId)) continue;
    seen.add(t.card.instanceId);
    out.push(t.card);
  }
  return out;
}

/** アクションの間に ownerId のバトルエリアに新しく出たカード（出たあとに、同じアクションの中で離れたものも含む）。 */
export function enteredBattleCards(before: GameState, after: GameState, ownerId: PlayerId): CardInstance[] {
  const had = new Set(before.players[ownerId].battle.map((c) => c.instanceId));
  return [...after.players[ownerId].battle.filter((c) => !had.has(c.instanceId)), ...enteredBattleAndLeft(before, after, ownerId)];
}
