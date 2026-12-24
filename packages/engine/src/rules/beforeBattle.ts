/**
 * 「アタックするとき、バトルの前にバトル相手のユニットを…してもよい」（XG2-010・XG2-032・XG2-056・XG3-091・XG3-093・XG4-033・XG4-074）の共通部分。
 *
 * 発動の条件はアタックした時点の相手で見て（PendingBattle.beforeBattleArmed）、使うのはカウンターの窓のあと、バトルの解決の直前
 * （rules/operationCounters.ts resolveBattlePendingCore）。効く相手は、そのときのバトル相手（公式Q&A: atwiki/page-1800・1805・1814 Q1）。
 * バトル相手はアタックで決まっていて効果では選ばないので、「選ばれない」は効かない（rules/notChoosingEffects.ts）。
 */
import type { CardInstance, GameState, PendingBattle, PlayerId } from "../types/game";
import { resolveBattlePending } from "./operationCounters";
import { findField } from "./rm/rm1Effects";

/** いまのバトル相手。RS-018 隠流忍術で変わったら、変わったユニット（アタックした側のユニットのこともある）。 */
export function battleOpponentOf(state: GameState, battle: PendingBattle): { ownerId: PlayerId; card: CardInstance } | null {
  const id = battle.substituteInstanceId ?? battle.defenderInstanceId;
  for (const ownerId of ["player1", "player2"] as const) {
    const card = findField(state, ownerId, id);
    if (card) return { ownerId, card };
  }
  return null;
}

/** バトルを解決し直す（バトルのログを state.log に残す）。 */
export function resolveBattleLogged(state: GameState, battle: PendingBattle): GameState {
  const r = resolveBattlePending(state, battle);
  return { ...r.state, log: [...r.state.log, r.log] };
}
