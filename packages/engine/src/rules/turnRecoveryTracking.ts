import type { GameState, PlayerId } from "../types/game";
import { isSmallUnit } from "../core/catalog";
import { updatePlayer } from "../core/helpers";

/** 捨札から手札へ S ユニットを加えたとき RS-382 用カウンタを増やす。 */
export function recordSUnitRecoveredFromDiscardToHand(
  state: GameState,
  playerId: PlayerId,
  cardId: string,
): GameState {
  if (!isSmallUnit(state.definitions, cardId)) return state;
  const player = state.players[playerId];
  const count = (player.sUnitsRecoveredFromDiscardThisTurn ?? 0) + 1;
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      sUnitsRecoveredFromDiscardThisTurn: count,
    }),
  };
}

/**
 * 行動の前後を比べて、自軍捨札から自分の手札に移った S ユニットのカードを数え、効果ごとの記録
 * （recordSUnitRecoveredFromDiscardToHand）から漏れた分を足す（core/applyAction.ts の後処理）。
 * RS-382 ビクトリーロボ【人の命は地球の未来】・RS-388 ゴーレッド（2nd）【ブイランサー】は「このターン自軍捨札から S ユニットの
 * カードを手札に加えた」かを見るが、RS-091 ゴーレッド【人命救助】など記録を呼ばない効果で加えたときに数えていなかった
 * （X の不具合報告 2026-12-09）。ターンが変わった行動では数えない（カウンタはターンの始めに消える）。
 */
export function syncSUnitsRecoveredFromDiscard(prev: GameState, next: GameState): GameState {
  if (prev.turn !== next.turn) return next;
  let out = next;
  for (const pid of ["player1", "player2"] as const) {
    const before = prev.players[pid];
    const after = out.players[pid];
    const wasInDiscard = new Set(before.discard.map((c) => c.instanceId));
    const wasInHand = new Set(before.hand.map((c) => c.instanceId));
    const moved = after.hand.filter(
      (c) => wasInDiscard.has(c.instanceId) && !wasInHand.has(c.instanceId) && isSmallUnit(out.definitions, c.cardId),
    ).length;
    if (moved === 0) continue;
    const recorded = Math.max(0, (after.sUnitsRecoveredFromDiscardThisTurn ?? 0) - (before.sUnitsRecoveredFromDiscardThisTurn ?? 0));
    const missing = moved - recorded;
    if (missing <= 0) continue;
    out = {
      ...out,
      ...updatePlayer(out, pid, {
        ...after,
        sUnitsRecoveredFromDiscardThisTurn: (after.sUnitsRecoveredFromDiscardThisTurn ?? 0) + missing,
      }),
    };
  }
  return out;
}
