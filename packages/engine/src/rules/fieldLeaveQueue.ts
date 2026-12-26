/**
 * 効果で場（バトル・ラッシュエリア）のカードを、撃破ではなく別のゾーンへ移す処理の共通部品。
 *
 * ルール: R-KW-CHASE-01 — チェイスは「これがライド中にユニットでなくなる時」に使え、撃破に限らずパワー送り・コマンド送りにも
 * 使える（atwiki/page-1292「バトルでの撃破のみならず、パワー送りやコマンド送りなどにも対応できる」）。持ち主のコマンドゾーンに
 * 置く効果も、離場の処理（rules/operationCounters.ts tryLeaveField）を通して、チェイス・「場を離れるとき」の応答の機会を出す。
 *
 * 複数枚をまとめて移す効果（「すべて…置く」）は並び順に1枚ずつ処理する。チェイス等の応答で止まったら、残りは待ち行列
 * （GameState.queuedFieldLeaves）に置き、その応答の解決後（core/applyAction.ts の後処理）に続ける。
 */
import type { CardInstance, GameState, PendingLeave, PlayerId } from "../types/game";
import { emitUnitLeftZoneAndResolve } from "../events/emitUnitLeftZone";
import { moveToExile } from "./exile";
import { interceptLeave, tryLeaveField } from "./operationCounters";
import { patchPlayer } from "./playerPatches";
import { applyXg2AfterUnitLeft } from "./xg2/xg2Core";

function fieldZoneOf(state: Pick<GameState, "players">, ownerId: PlayerId, instanceId: string): "battle" | "rush" | null {
  const p = state.players[ownerId];
  if (p.battle.some((c) => c.instanceId === instanceId)) return "battle";
  if (p.rush.some((c) => c.instanceId === instanceId)) return "rush";
  return null;
}

/** 場のカードを撃破ではない移動で toZone へ送る離場の意図（場になければ undefined）。 */
export function fieldMoveIntent(
  state: Pick<GameState, "players">,
  ownerId: PlayerId,
  instanceId: string,
  phasePlayerId: PlayerId,
  toZone: PendingLeave["toZone"],
): PendingLeave | undefined {
  const fromZone = fieldZoneOf(state, ownerId, instanceId);
  if (!fromZone) return undefined;
  const card = state.players[ownerId][fromZone].find((c) => c.instanceId === instanceId)!;
  return {
    ownerPlayerId: ownerId,
    instanceId,
    fromZone,
    toZone,
    leavingCardId: card.cardId,
    phasePlayerId,
    notDestruction: true,
    skipRegister: true,
  };
}

/** 離場の応答（チェイス・「場を離れるとき」のカウンター・レジスト）やダメージの支払いが開いているか。 */
function leaveBlocked(state: GameState): boolean {
  return !!(state.pendingChase || state.pendingLeave || state.pendingRegister || state.pendingDamagePayment || state.winner);
}

/**
 * 待ち行列の離場を順に処理する。応答が開いたらそこで止める（続きは後処理で再び呼ぶ）。
 * 割り込みで場を離れたカードは飛ばす（R-TIME-04）。
 */
export function drainQueuedFieldLeaves(state: GameState): GameState {
  let next = state;
  for (let guard = 0; guard < 100; guard += 1) {
    const queue = next.queuedFieldLeaves;
    if (!queue || queue.length === 0) break;
    if (leaveBlocked(next)) return next;
    if (queue[0]!.waitForIdle && next.pendingEffectChoice) return next;
    const [head, ...rest] = queue;
    next = { ...next, queuedFieldLeaves: rest.length > 0 ? rest : undefined };
    const intent = fieldMoveIntent(next, head!.ownerPlayerId, head!.instanceId, head!.phasePlayerId, head!.toZone);
    if (!intent) continue;
    next = tryLeaveField(next, { ...head!, fromZone: intent.fromZone, leavingCardId: intent.leavingCardId }).state;
  }
  if (next.queuedFieldLeaves && next.queuedFieldLeaves.length === 0) {
    const { queuedFieldLeaves: _q, ...rest } = next;
    return rest as GameState;
  }
  return next;
}

/** intents を順に離場の処理に通す（応答で止まったら残りは解決後に続ける）。 */
export function leaveFieldInOrder(state: GameState, intents: PendingLeave[]): GameState {
  if (intents.length === 0) return state;
  return drainQueuedFieldLeaves({ ...state, queuedFieldLeaves: [...(state.queuedFieldLeaves ?? []), ...intents] });
}

/**
 * 場のカード（ユニット・ビークル）を、持ち主のコマンドゾーンにホールド状態で置く（置けなければ捨札。R-ZONE-08）。撃破ではない。
 * ids の順に1枚ずつ置く。ライド中のチェイス持ちのユニットには、チェイスの機会が出る（R-KW-CHASE-01）。
 */
export function sendFieldCardsToCommandHeld(state: GameState, ownerId: PlayerId, ids: string[], phasePlayerId: PlayerId): GameState {
  const intents = ids
    .map((id) => fieldMoveIntent(state, ownerId, id, phasePlayerId, "command"))
    .filter((i): i is PendingLeave => !!i);
  return leaveFieldInOrder(state, intents);
}

/**
 * 「すべて持ち主のコマンドゾーンに置く。置けなければ捨札にする」で、置くカードと捨札にするカードを先に決めたもの（RS-282 等）。
 * 置くカードから順に、どちらも離場の処理を通す（捨札にするのは撃破ではない）。
 */
export function sendFieldCardsToCommandOrDiscard(
  state: GameState,
  ownerId: PlayerId,
  toCommand: string[],
  toDiscard: string[],
  phasePlayerId: PlayerId,
): GameState {
  const intents = [
    ...toCommand.map((id) => fieldMoveIntent(state, ownerId, id, phasePlayerId, "command")),
    ...toDiscard.map((id) => fieldMoveIntent(state, ownerId, id, phasePlayerId, "discard")),
  ].filter((i): i is PendingLeave => !!i);
  return leaveFieldInOrder(state, intents);
}

/**
 * 効果で場のユニットを撃破ではない移動で送るとき（パワー・山札・捨札・手札・除外）、「ユニットでなくなるとき…その場に留まる」効果
 * （XG2-042・XP-005・XG6-031・XG7-058・RK-250 サバイブ・RK-277 等）があれば、離場の処理（tryLeaveField）を通す待ち行列に置いた
 * state を返す。留まる効果がなければ null（呼び出し元がそのまま移す）。
 * ルール: 「ユニットでなくなる」はエリアを離れるとき全てを指す（2026-12-15 ユーザー確認）。2026-12-16: パワー送り・山札の上・除外で
 * 留まる効果の選択が出なかった（rules/bounce.ts の手札に戻すときと同じ形にした）。
 */
export function deferFieldLeaveForStay(
  state: GameState,
  ownerId: PlayerId,
  instanceId: string,
  phasePlayerId: PlayerId,
  toZone: PendingLeave["toZone"],
  extra: Partial<PendingLeave> = {},
): GameState | null {
  const intent = fieldMoveIntent(state, ownerId, instanceId, phasePlayerId, toZone);
  if (!intent) return null;
  const full = { ...intent, ...extra, waitForIdle: true };
  if (!interceptLeave({ ...state, pendingEffectChoice: undefined }, full)) return null;
  return { ...state, queuedFieldLeaves: [...(state.queuedFieldLeaves ?? []), full] };
}

/**
 * 場のユニットをゲームから除外する（撃破ではない）。下に重ねていたカードは捨札、これに乗っていたユニットはライドしていない状態になる。
 * 「ユニットでなくなるとき」の効果（留まる・下のカードの扱い・RS-580 等）を通す。
 * 2026-12-16: 除外では離場のイベントが出ず、下に重ねたカードが除外ゾーンのユニットの下に残り、留まる効果も出なかった。
 */
export function exileFieldUnit(state: GameState, ownerId: PlayerId, instanceId: string, phasePlayerId: PlayerId, extra: Pick<PendingLeave, "unnamedTextOff"> = {}): GameState {
  const deferred = deferFieldLeaveForStay(state, ownerId, instanceId, phasePlayerId, "exile", extra);
  if (deferred) return deferred;
  const from = fieldZoneOf(state, ownerId, instanceId);
  if (!from) return state;
  const card = state.players[ownerId][from].find((c) => c.instanceId === instanceId)!;
  let next = patchPlayer(state, ownerId, (p) => {
    const unmount = (cards: CardInstance[]) => cards.map((c) => (c.mountedOnInstanceId === instanceId ? { ...c, mountedOnInstanceId: undefined } : c));
    return { ...p, rush: unmount(p.rush), battle: unmount(p.battle), discard: [...p.discard, ...(card.stackedCards ?? []).map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }))] };
  });
  next = moveToExile(next, ownerId, from, instanceId);
  next = patchPlayer(next, ownerId, (p) => ({ ...p, exile: (p.exile ?? []).map((c) => (c.instanceId === instanceId ? { instanceId: c.instanceId, cardId: c.cardId } : c)) }));
  const left = emitUnitLeftZoneAndResolve(next, { ownerPlayerId: ownerId, instanceId, cardId: card.cardId, fromZone: from, toZone: "exile", phasePlayerId, destroyed: false });
  const after = applyXg2AfterUnitLeft(left.state, { ownerPlayerId: ownerId, card, phasePlayerId });
  return { ...after, log: [...after.log, ...left.logs] };
}

const ZONES_AFTER_LEAVE = ["discard", "power", "command", "hand", "deck", "exile"] as const;

/**
 * 追加条件（コスト）で場のユニットを捨札・パワーゾーン・コマンドゾーン等に送ったあと、そのユニットの「ユニットでなくなるとき／なくなったとき」
 * の効果を通す（撃破ではない離場として離場のイベントを出す）。before は支払う前、after は支払ったあとの state。
 * ルール: 「ユニットでなくなる」はエリアを離れるとき全てを指す（2026-12-15 ユーザー確認）。2026-12-17 X の報告: RS-580 絶対神ン・マを
 * RS-203 大帝ラー・デウスの追加条件で捨札にしても、捨札が山札に戻らなかった（素材の支払いは離場のイベントを出していなかった）。
 * 「その場に留まる」効果はコストの支払いでは使わない（留まればコストを払えない）ので、ここでは開かない。
 */
export function emitMaterialsLeftField(
  before: Pick<GameState, "players">,
  after: GameState,
  ownerId: PlayerId,
  phasePlayerId: PlayerId,
  excludeInstanceIds: readonly string[] = [],
): GameState {
  const was = [...before.players[ownerId].rush.map((c) => ({ c, from: "rush" as const })), ...before.players[ownerId].battle.map((c) => ({ c, from: "battle" as const }))];
  let next = after;
  for (const { c: card, from } of was) {
    if (excludeInstanceIds.includes(card.instanceId)) continue;
    // RS-359【最後の手段】で「捨札にしたことにした」山札のカードは、場のユニットではなかった（rules/legend1/icyLastResort.ts）。
    if (card.icyPhantomDeckIndex !== undefined) continue;
    if (fieldZoneOf(next, ownerId, card.instanceId)) continue;
    const p = next.players[ownerId];
    const toZone = ZONES_AFTER_LEAVE.find((z) => ((p[z] ?? []) as CardInstance[]).some((x) => x.instanceId === card.instanceId));
    if (!toZone) continue;
    // 支払いはカードだけを移し、下に重ねていたカードはどこにも置かない（あとで rules/stackedLeaveSettle.ts が捨札に置く）。
    // XG2-029「この下に重ねたウラ向きのカードから…1枚選び手札に加えて」などが下のカードを読めるように、離れた先のカードの下に戻しておく。
    const lost = (card.stackedCards ?? []).filter((x) => !instanceAnywhere(next, x.instanceId));
    if (lost.length > 0) {
      next = patchPlayer(next, ownerId, (pl) => ({
        ...pl,
        [toZone]: ((pl[toZone] ?? []) as CardInstance[]).map((x) => (x.instanceId === card.instanceId ? { ...x, stackedCards: [...(x.stackedCards ?? []), ...lost] } : x)),
      }));
    }
    const left = emitUnitLeftZoneAndResolve(next, { ownerPlayerId: ownerId, instanceId: card.instanceId, cardId: card.cardId, fromZone: from, toZone, phasePlayerId, destroyed: false });
    const settled = applyXg2AfterUnitLeft(left.state, { ownerPlayerId: ownerId, card, phasePlayerId });
    next = { ...settled, log: [...settled.log, ...left.logs] };
  }
  return next;
}

function instanceAnywhere(state: GameState, instanceId: string): boolean {
  const contains = (cards: readonly CardInstance[] | undefined): boolean => !!cards?.some((c) => c.instanceId === instanceId || contains(c.stackedCards));
  return (["player1", "player2"] as const).some((pid) =>
    (["hand", "deck", "discard", "power", "command", "rush", "battle", "operation", "exile"] as const).some((z) => contains(state.players[pid][z] as CardInstance[] | undefined)),
  );
}
