/**
 * 「自軍コマンドゾーンのカードがコマンドゾーンを離れたとき、自軍捨札からカードを1枚選び、
 * 自軍コマンドゾーンにホールド状態で置いてもよい」（RS-238 ゴーゴーファイヤー【プロジェットカノン】、
 * DSL キーワード `while_command_leave_hold_from_discard`）。
 *
 * - これが自軍ラッシュエリアにある間、敵軍ターン中のみ。
 * - 複数枚が同時に離れたら、離れた枚数だけ置ける（grnrngr/faq-card-1 RS-064 Q1「はい」）。
 * - 離れ方は問わない（手札に戻る・捨札になる。サーガイン／ダイノスラスターでも発動。faq-card-4 RS-238 Q2・RS-233 Q1）。
 * - 任意（「置いてもよい」）。skip でそれ以上置かない。
 */
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { findInZone, removeAt, updatePlayer, turnPlayerOf } from "../core/helpers";
import { cardName } from "../core/catalog";
import { cardHasGrantKeyword } from "../dsl/promotedKeywordBridge";
import { buildLogEntry } from "../log/formatLog";
import { keptCommandIds } from "./commandZoneChanges";

export const COMMAND_LEAVE_REFILL_EFFECT_ID = "command_leave_refill_from_discard";
const KEYWORD = "while_command_leave_hold_from_discard";
const COMMAND_ZONE_MAX = 5;

function refillSources(state: GameState, ownerId: PlayerId) {
  if (turnPlayerOf(state) === ownerId) return [];
  return state.players[ownerId].rush.filter((c) => cardHasGrantKeyword(c.cardId, KEYWORD));
}

function refillChoice(
  state: GameState,
  ownerId: PlayerId,
  remaining: number,
  sourceCardId: string,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): PendingEffectChoice | null {
  const owner = state.players[ownerId];
  if (remaining <= 0 || owner.discard.length === 0 || owner.command.length >= COMMAND_ZONE_MAX) return null;
  return {
    playerId: ownerId,
    effectId: COMMAND_LEAVE_REFILL_EFFECT_ID,
    sourceCardId,
    sourceInstanceId,
    phasePlayerId,
    kind: "select_unit",
    validInstanceIds: owner.discard.map((c) => c.instanceId),
    selectedInstanceIds: [],
    selectCount: remaining,
    optional: true,
  };
}

function openRefill(
  state: GameState,
  ownerId: PlayerId,
  remaining: number,
  sourceCardId: string,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  const choice = refillChoice(state, ownerId, remaining, sourceCardId, sourceInstanceId, phasePlayerId);
  return choice ? { ...state, pendingEffectChoice: choice, activePlayer: ownerId } : state;
}

/**
 * afterCommandCardsLeft と同じ条件で、開く選択だけを返す（ほかの選択の途中で離れたときに、その後へつなげる用）。
 * 例: XG6-060 タカカン※で自軍コマンドゾーンから手札に加えたとき（rules/xg6/xg6cEffects.ts）。
 */
export function commandLeaveRefillChoice(state: GameState, ownerId: PlayerId, count: number): PendingEffectChoice | null {
  if (count <= 0) return null;
  const sources = refillSources(state, ownerId);
  const source = sources[0];
  if (!source) return null;
  return refillChoice(state, ownerId, count * sources.length, source.cardId, source.instanceId, turnPlayerOf(state));
}

/**
 * ownerId の【プロジェットカノン】が、ターンプレイヤー turnPlayerId のターンに自軍コマンドゾーンのカードが1枚離れたら発動できるか
 * （捨札は離れたカードで1枚以上になる）。RS-363【パンサークロー】とのループの判定に使う（rules/legend1/set6NamedEffects348.ts）。
 */
export function commandLeaveRefillWouldOpen(state: GameState, ownerId: PlayerId, turnPlayerId: PlayerId): boolean {
  if (turnPlayerId === ownerId) return false;
  const owner = state.players[ownerId];
  return owner.rush.some((c) => cardHasGrantKeyword(c.cardId, KEYWORD)) && owner.command.length - 1 < COMMAND_ZONE_MAX;
}

/** 自軍コマンドゾーンから `count` 枚が離れた後に呼ぶ。条件を満たせば任意の選択を開く。 */
export function afterCommandCardsLeft(
  state: GameState,
  ownerId: PlayerId,
  count: number,
): GameState {
  if (count <= 0 || state.pendingEffectChoice) return state;
  const sources = refillSources(state, ownerId);
  const source = sources[0];
  if (!source) return state;
  // ゴーゴーファイヤーが2体あれば、1枚離れるごとに2枚置ける（faq-card-4 RS-238 Q3）。
  return openRefill(state, ownerId, count * sources.length, source.cardId, source.instanceId, turnPlayerOf(state));
}

export function isCommandLeaveRefillChoice(pending: PendingEffectChoice | undefined): boolean {
  return pending?.effectId === COMMAND_LEAVE_REFILL_EFFECT_ID;
}

export function isValidCommandLeaveRefillTarget(
  state: GameState,
  pending: PendingEffectChoice,
  instanceId: string,
): boolean {
  return !!findInZone(state.players[pending.playerId], "discard", instanceId);
}

/** 捨札の1枚をホールド状態でコマンドゾーンへ置き、残りがあれば次の選択を開く。 */
export function resolveCommandLeaveRefill(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): { state: GameState; log: string } | { error: string } {
  const pending = state.pendingEffectChoice;
  if (!pending || !isCommandLeaveRefillChoice(pending)) return { error: "no_pending_choice" };
  if (pending.playerId !== playerId) return { error: "wrong_player" };
  const owner = state.players[playerId];
  const found = findInZone(owner, "discard", instanceId);
  if (!found) return { error: "invalid_target" };
  const [, discard] = removeAt(owner.discard, found.index);
  const placed: GameState = {
    ...state,
    pendingEffectChoice: undefined,
    activePlayer: pending.phasePlayerId,
    ...updatePlayer(state, playerId, {
      ...owner,
      discard,
      command: [...owner.command, { ...found.card, commandHeld: true }],
    }),
  };
  const log = buildLogEntry(
    playerId,
    "resolve_effect_choice",
    pending.sourceCardId,
    state.definitions,
    `${COMMAND_LEAVE_REFILL_EFFECT_ID}:${cardName(state.definitions, found.card.cardId)}`,
  );
  const next = openRefill(
    placed,
    playerId,
    (pending.selectCount ?? 1) - 1,
    pending.sourceCardId,
    pending.sourceInstanceId ?? "",
    pending.phasePlayerId,
  );
  // 続きの選択（resumeChoice）は次の【プロジェットカノン】に引き継ぐ。開かなければ呼び出し側（rules/pendingChoices.ts）が開く。
  if (next.pendingEffectChoice && pending.resumeChoice) {
    return { state: { ...next, pendingEffectChoice: { ...next.pendingEffectChoice, resumeChoice: pending.resumeChoice } }, log };
  }
  return { state: next, log };
}

/**
 * 解決するときに【プロジェットカノン】を自分で扱う（開くか、開かないかを決める）選択の effectId。
 * 例: RS-363【パンサークロー】は、ループでターンプレイヤーが【パンサークロー】を優先したら【プロジェットカノン】を発動させない（faq-card-6 RS-363 Q2）。
 */
const SELF_HANDLED_EFFECT_IDS = new Set<string>();
export function registerCommandLeaveRefillSelfHandled(effectId: string): void {
  SELF_HANDLED_EFFECT_IDS.add(effectId);
}

/** 選択の連なり（resumeChoice）にある ownerId の【プロジェットカノン】の、まだ置ける枚数の合計。 */
function refillCredit(choice: PendingEffectChoice | undefined, ownerId: PlayerId): number {
  let n = 0;
  for (let c = choice; c; c = c.resumeChoice) {
    if (c.effectId === COMMAND_LEAVE_REFILL_EFFECT_ID && c.playerId === ownerId) n += c.selectCount ?? 1;
  }
  return n;
}

/**
 * 1つのアクションの前後を比べて、自軍コマンドゾーンから離れたカードがあれば【プロジェットカノン】の選択を返す
 * （afterCommandCardsLeft を呼んでいない離れ方の漏れを補う。2026-12-11 報告: XG7-067 シンクレッダーの※で捨札にしたとき）。
 * - 離れたときのターン（アクションの前のターンプレイヤー）が敵軍ターンであること。ターンを終えるアクションで自軍のコマンドが離れても、
 *   それは自軍ターン中（R-END-01）。
 * - そのアクションの中で、離れ方の側（afterCommandCardsLeft 等）がすでに開いた分は差し引く（二重に開かない）。開いた分は、選択の連なりにある
 *   【プロジェットカノン】の置ける枚数の増え方で数える（そのアクションで解決した・選ばなかった分を引いてから比べる）。
 * 返した選択は呼び出し側（core/applyAction.ts）が、ほかの選択があればその後に開く。
 */
export function commandLeaveRefillChoicesAfterAction(prev: GameState, next: GameState, actionType?: string): PendingEffectChoice[] {
  const out: PendingEffectChoice[] = [];
  const resolving = prev.pendingEffectChoice?.effectId;
  if (resolving && SELF_HANDLED_EFFECT_IDS.has(resolving)) return out;
  const turnPlayer = turnPlayerOf(prev);
  for (const ownerId of ["player1", "player2"] as const) {
    if (turnPlayer === ownerId) continue;
    const sources = next.players[ownerId].rush.filter((c) => cardHasGrantKeyword(c.cardId, KEYWORD));
    const first = sources[0];
    if (!first) continue;
    const kept = keptCommandIds(prev, next, ownerId);
    const left = prev.players[ownerId].command.filter((c) => !kept.has(c.instanceId)).length;
    if (left === 0) continue;
    const head = prev.pendingEffectChoice;
    const headIsOwnRefill = head?.effectId === COMMAND_LEAVE_REFILL_EFFECT_ID && head.playerId === ownerId;
    const consumed = !headIsOwnRefill ? 0 : actionType === "skip_effect_choice" ? (head.selectCount ?? 1) : actionType === "resolve_effect_choice" ? 1 : 0;
    const opened = Math.max(0, refillCredit(next.pendingEffectChoice, ownerId) - (refillCredit(prev.pendingEffectChoice, ownerId) - consumed));
    const missing = left * sources.length - opened;
    if (missing <= 0) continue;
    const choice = refillChoice(next, ownerId, missing, first.cardId, first.instanceId, turnPlayerOf(next));
    if (choice) out.push(choice);
  }
  return out;
}
