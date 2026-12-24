import type { GameState, PlayerId } from "../types/game";
import { emitUnitEnteredBattleEffects } from "../events/emitUnitEnteredBattle";
import { battlePositionAfterMove, resolveAllyEnterTriggersAfterLeave } from "./combo";
import { keepTurnPlayer, turnPlayerOf } from "../core/helpers";

/**
 * 効果でバトルエリアに出たユニットの「バトルエリアに出たとき」の効果。
 *
 * ルール（2026-12-12 確定、TSU YA）: RK-087 ゼクトマイザー等の効果で敵軍ラッシュエリアからバトルエリアに出たユニットも、
 * 「バトルエリアに出たとき」の効果は、効果の制約（「自軍ターン中、」等）に引っかからなければ発動する。
 * NC は自軍バトルフェイズに出たときだけなので、ここでは発動しない（R-CN-04）。
 *
 * 出したカードの効果の処理（出す順番の選択・並べ替え等）を終えてから、出た順に1体ずつ発動させる。
 * 発動した効果が選択を開いたら、その選択が終わってから次のユニットに進む。
 */

/** 出たユニットを待ち行列に足す。`before` は出す前の状態（並び順の判定に使う）。 */
export function queueEffectEnteredBattle(before: GameState, after: GameState, ownerId: PlayerId, instanceId: string): GameState {
  if (!after.players[ownerId].battle.some((c) => c.instanceId === instanceId)) return after;
  const battleBeforeEnterInstanceIds = before.players[ownerId].battle.map((c) => c.instanceId).filter((id) => id !== instanceId);
  return {
    ...after,
    effectEnteredBattleQueue: [...(after.effectEnteredBattleQueue ?? []), { playerId: ownerId, instanceId, battleBeforeEnterInstanceIds }],
  };
}

/** 待ち行列のユニットの「出たとき」の効果を発動させる（ほかの処理の途中なら待つ）。 */
export function drainEffectEnteredBattle(state: GameState, isBlocked: (s: GameState) => boolean): GameState {
  let next = state;
  for (let guard = 0; guard < 32; guard += 1) {
    const queue = next.effectEnteredBattleQueue;
    if (!queue || queue.length === 0) return queue ? { ...next, effectEnteredBattleQueue: undefined } : next;
    if (next.winner) return { ...next, effectEnteredBattleQueue: undefined };
    if (isBlocked(next)) return next;
    const [entry, ...rest] = queue;
    const turnPlayer = turnPlayerOf(next);
    next = { ...next, effectEnteredBattleQueue: rest.length > 0 ? rest : undefined };
    const battle = next.players[entry!.playerId].battle;
    const card = battle.find((c) => c.instanceId === entry!.instanceId);
    if (!card) {
      // 出たときの処理の途中で自分を場から離していても、ほかのカードの「自軍ユニットがバトルエリアに出たとき」は解決する（R-RES-03）。
      if (!entry!.resumeFrom) continue;
      const triggers = resolveAllyEnterTriggersAfterLeave(next, entry!.playerId, entry!.instanceId, entry!.resumeFrom);
      next = { ...triggers.state, log: triggers.logs.length > 0 ? [...triggers.state.log, ...triggers.logs] : triggers.state.log };
      next = keepTurnPlayer(next, turnPlayer);
      if (next.pendingEffectChoice && triggers.enterResumeFrom) {
        next = { ...next, effectEnteredBattleQueue: [{ ...entry!, resumeFrom: triggers.enterResumeFrom }, ...(next.effectEnteredBattleQueue ?? [])] };
      }
      continue;
    }
    const before = entry!.battleBeforeEnterInstanceIds
      .map((id) => battle.find((c) => c.instanceId === id))
      .filter((c): c is NonNullable<typeof c> => !!c);
    // 出した側のユニットの「アタック／ストライク」の確認（pendingBattleEntry。RK-139 の RC 等）は、効果の処理の後に残る窓なので、
    // 「出たとき」の効果の処理の間だけ外して、終わったら戻す。
    const heldEntry = next.pendingBattleEntry;
    const outcome = emitUnitEnteredBattleEffects(heldEntry ? { ...next, pendingBattleEntry: undefined } : next, entry!.playerId, card, battlePositionAfterMove(before), {
      battleBeforeEnter: before,
      ...(entry!.resumeFrom ? { resumeFrom: entry!.resumeFrom } : {}),
    });
    let after = { ...outcome.state, log: outcome.logs.length > 0 ? [...outcome.state.log, ...outcome.logs] : outcome.state.log };
    if (heldEntry && !after.pendingBattleEntry) after = { ...after, pendingBattleEntry: heldEntry };
    if (after.pendingEffectChoice && outcome.enterResumeFrom) {
      // 残りの「出たとき」の効果は、開いた選択が終わってから再開する。
      after = {
        ...after,
        effectEnteredBattleQueue: [{ ...entry!, resumeFrom: outcome.enterResumeFrom }, ...(after.effectEnteredBattleQueue ?? [])],
      };
    }
    next = after;
  }
  return next;
}
