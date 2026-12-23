import type { CardInstance, GameState, PlayerId } from "../types/game";

/**
 * 1つのアクションの前後を比べて、コマンドゾーンに「置かれた」「離れた」カードを数えるための共通の判定。
 *
 * コマンドゾーンのカードを山札に戻し、同じ処理の中で山札からコマンドゾーンに置き直す効果（RS-173 ゴーゴーミキサー【ウォールシュート】）では、
 * 戻したカードがもう一度置かれることがある。前後の instanceId だけを比べると「ずっと置かれていた」ように見え、RS-363 バルパンサー
 * 【パンサークロー】等の「コマンドゾーンに置かれたとき」が発動しなかった（2026-12-23 報告: 戻したオーズがまた置かれた）。
 * 効果の側が noteReturnedCommands で印を付け、比べる側は keptCommandIds を使う。印は core/applyAction.ts の後処理の最後に消える。
 */
export function noteReturnedCommands(state: GameState, cards: readonly CardInstance[]): GameState {
  if (cards.length === 0) return state;
  return { ...state, returnedCommandIds: [...(state.returnedCommandIds ?? []), ...cards.map((c) => c.instanceId)] };
}

export function clearReturnedCommands(state: GameState): GameState {
  return state.returnedCommandIds ? { ...state, returnedCommandIds: undefined } : state;
}

/** アクションの前から後まで、ownerId のコマンドゾーンを一度も離れていないカード。 */
export function keptCommandIds(before: GameState, after: GameState, ownerId: PlayerId): Set<string> {
  const now = new Set(after.players[ownerId].command.map((c) => c.instanceId));
  for (const id of after.returnedCommandIds ?? []) now.delete(id);
  return new Set(before.players[ownerId].command.map((c) => c.instanceId).filter((id) => now.has(id)));
}
