/**
 * 「これと置き換えてもよい。このとき出したユニットは、ライドオフした直後のユニットとして扱い、RCの効果を持っていれば、その効果を発動する」
 * （XG2-077・XP-004【カメンライド】、XG6-036【メモリチェンジ】。atwiki/page-1748・page-2321）の RC の部分。
 *
 * ルール: R-REPL-04 — 置き換えられたユニットは、出したカードのいたコマンドのホールド状態を引き継ぐ。ホールド状態で置くときは、RS-385 グリーンホバー
 * 【特殊消化弾】「かわりにリリース状態で置いてもよい」を、置いたその場で（RC の効果より前に）尋ねる。モーフ（keywords/morphReaction.ts）と同じ。
 */
import { hasPendingPromptBlockingEffectRush } from "../events/emitUnitRushed";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { openSpecialExtinguisherFor } from "./legend1/set6NamedEffects348";
import { resolveRidingComboOnRideOff } from "./ridingComboEffects";

/** 置き換えた直後: placedId（置き換えられたユニット）の【特殊消化弾】を尋ね、出した entered の RC の効果を発動する。 */
export function rideOffAfterSwap(state: GameState, playerId: PlayerId, entered: CardInstance, placedId: string): { state: GameState; logs: string[] } {
  const asked = openSpecialExtinguisherFor(state, playerId, placedId);
  if (asked) return { state: { ...asked, deferredSwapRideOff: { playerId, instanceId: entered.instanceId } }, logs: [] };
  return resolveRidingComboOnRideOff(state, playerId, entered);
}

/** 【特殊消化弾】に答えたら、待たせていた RC の効果を発動する（core/applyAction.ts の後処理）。 */
export function resumeSwapRideOff(state: GameState): GameState {
  const waiting = state.deferredSwapRideOff;
  if (!waiting || hasPendingPromptBlockingEffectRush(state)) return state;
  const next: GameState = { ...state, deferredSwapRideOff: undefined };
  const player = state.players[waiting.playerId];
  const entered = [...player.battle, ...player.rush].find((c) => c.instanceId === waiting.instanceId);
  if (!entered) return next;
  const rc = resolveRidingComboOnRideOff(next, waiting.playerId, entered);
  return rc.logs.length > 0 ? { ...rc.state, log: [...rc.state.log, ...rc.logs] } : rc.state;
}
