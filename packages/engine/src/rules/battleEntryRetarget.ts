import type { GameState } from "../types/game";

/**
 * 進入中のユニットが効果で別のユニットと置き換わったとき、進入のアタック／ストライクの確認（pendingBattleEntry・deferredBattleEntry）を
 * 置き換えて出したユニットに引き継ぐ。
 *
 * XG6-055【コンボチェンジ】・XG6-036【メモリチェンジ】・XG2-077／XP-004【カメンライド】は、RC で「これと置き換え」、出したユニットを
 * 「ライドオフした直後のユニットとして扱う」。出したユニットはその場でアタックかストライクを選ぶ（進入の続き）。
 * 引き継がないと確認が消え、出したユニットが他のユニットの進入の後でアタックできていた（利用者の報告 2026-12-22 ?s=GcWrq6Vh）。
 */
export function retargetBattleEntry(state: GameState, fromInstanceId: string, toInstanceId: string): GameState {
  const swap = <T extends { instanceId: string } | undefined>(entry: T): T =>
    entry && entry.instanceId === fromInstanceId ? ({ ...entry, instanceId: toInstanceId } as T) : entry;
  if (state.pendingBattleEntry?.instanceId !== fromInstanceId && state.deferredBattleEntry?.instanceId !== fromInstanceId) return state;
  return { ...state, pendingBattleEntry: swap(state.pendingBattleEntry), deferredBattleEntry: swap(state.deferredBattleEntry) };
}
