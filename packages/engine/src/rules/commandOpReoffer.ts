/**
 * コマンドゾーンから使うオペレーション（XG5-010・XG5-016・XG5-017・XG6-008・XG7-030）の「〇〇がバトルエリアに出たとき、これをホールドしてもよい」と、
 * 同じときに働く「自軍コマンドをリリースする」効果（XG4-022【ニンジャミセン】・RS-142【クラウンファイナルクラッシュ】・XG7-028【アルティメットストライク】・
 * RS-029 勇気の魔法・RK-189【地空人の精霊パワー】等）の順番。
 *
 * どちらも「バトルエリアに出たとき」の効果なので、解決の順はターンプレイヤーが決める（R-SIM-01）。先にリリースすれば、ホールド状態だった
 * オペレーションもホールドして使える。処理の順は決まっていて、出た時点でホールド状態のものは選択を開かないので、ここに記録しておき、
 * 同じ進入の選択が続いている間にリリースされたら、そのときに選択を開く（1 回の進入につき 1 枚 1 回）。
 */
import type { GameState, HeldCommandOp, PlayerId } from "../types/game";
import { isSameCardIdentity } from "@rangers-strike/cards";

type CommandOpOffer = (state: GameState, playerId: PlayerId, opInstanceId: string) => GameState;
const OFFERS: Array<{ cardId: string; offer: CommandOpOffer }> = [];

/** リリースされたときに選択を開く処理を登録する（各オペレーションのファイルから）。 */
export function registerCommandOpOffer(cardId: string, offer: CommandOpOffer): void {
  OFFERS.push({ cardId, offer });
}

/** 登録されているオペレーション（テスト用）。 */
export function commandOpsWithOffer(): string[] {
  return OFFERS.map((o) => o.cardId);
}

/** 条件に合うユニットが出たが、コマンドゾーンのこれがホールド状態だった。 */
export function noteHeldCommandOp(state: GameState, playerId: PlayerId, opInstanceId: string): GameState {
  const notes: HeldCommandOp[] = state.heldCommandOps ?? [];
  if (notes.some((n) => n.opInstanceId === opInstanceId)) return state;
  return { ...state, heldCommandOps: [...notes, { playerId, opInstanceId }] };
}

/** 操作の後処理: 記録したオペレーションがリリースされていれば選択を開き、進入の処理が終わっていれば記録を消す。 */
export function applyCommandOpReoffer(state: GameState): GameState {
  const notes = state.heldCommandOps;
  if (!notes) return state;
  let next: GameState = state;
  const held: HeldCommandOp[] = [];
  for (const note of notes) {
    const op = next.players[note.playerId].command.find((c) => c.instanceId === note.opInstanceId);
    if (!op) continue;
    if (op.commandHeld) held.push(note);
    else next = OFFERS.find((o) => isSameCardIdentity(op.cardId, o.cardId))?.offer(next, note.playerId, note.opInstanceId) ?? next;
  }
  // 選択もその割り込みも残っていなければ、同じときに働く効果はすべて終わっている。
  const resolving = !!(next.pendingEffectChoice || next.pendingDamagePayment || next.pendingLeave || next.pendingRegister);
  return { ...next, heldCommandOps: resolving && held.length > 0 && !next.winner ? held : undefined };
}
