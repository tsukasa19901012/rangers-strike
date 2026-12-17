import type { GameState, PendingStrike } from "../types/game";
import { findInZone } from "../core/helpers";
import { buildStrikeDeclaredEvent } from "./builders";
import { getEngineEventDispatcher } from "./globalDispatcher";

/** ストライク宣言時に StrikeDeclared を発火（反応窓は呼び出し元が Pending で開く）。 */
export function emitStrikeDeclared(
  state: GameState,
  pending: PendingStrike,
): GameState {
  const striker = findInZone(
    state.players[pending.strikerPlayerId],
    "battle",
    pending.strikerInstanceId,
  );
  const event = buildStrikeDeclaredEvent({
    state,
    phasePlayerId: pending.battlePhasePlayer,
    strikerPlayerId: pending.strikerPlayerId,
    strikerInstanceId: pending.strikerInstanceId,
    strikerCardId: striker?.card.cardId ?? pending.strikerInstanceId,
    damage: pending.damage,
  });
  const outcome = getEngineEventDispatcher().dispatch(event, state);
  // 「ストライクしたとき」の効果のログ（RS-576【フェニックススピンキック】のドロー等）を残す。以前は捨てていて、効果は起きていても
  // ログに出ず、「ドローできない」と見えた（2026-12-17 X の報告 ?s=isWoD8Vo）。
  const logs = (outcome.logs ?? []).filter((l) => l.length > 0);
  return logs.length > 0 ? { ...outcome.state, log: [...outcome.state.log, ...logs] } : outcome.state;
}
