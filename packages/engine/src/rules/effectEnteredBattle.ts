import { heldByRushReaction } from "../events/emitUnitRushed";
import type { GameState, PlayerId } from "../types/game";
import { emitUnitEnteredBattleEffects } from "../events/emitUnitEnteredBattle";
import { getDefinition } from "../core/catalog";
import { battlePositionAfterMove, resolveAllyEnterTriggersAfterLeave } from "./combo";
import { keepTurnPlayer, turnPlayerOf } from "../core/helpers";
import { rushedCardIsVehicle } from "./unitNow";
import { enterHandled, enteredBattleCards } from "./zoneTransits";

/**
 * 効果でバトルエリアに出たユニットの「バトルエリアに出たとき」の効果。
 *
 * ルール（2026-12-12 確定、TSU YA）: RK-087 ゼクトマイザー等の効果で敵軍ラッシュエリアからバトルエリアに出たユニットも、
 * 「バトルエリアに出たとき」の効果は、効果の制約（「自軍ターン中、」等）に引っかからなければ発動する。
 * NC は自軍バトルフェイズに出たときだけ（R-CN-04）。ここで発動するのは、自軍バトルフェイズに置き換えで出て並び順が合うとき（カメンライド等）。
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

const SILENT_TEXT = /出したユニットの効果は発動しない/;

/**
 * 「出したユニットの効果は発動しない」カードの選択で出た（R-RUSH-24）。止まるのは「ラッシュしたとき」だけで、「バトルエリアに出たとき」は止まらない
 * （grnrngr/faq-card-6 RS-386 Q・faq-card-1 RS-050 Q、atwiki/page-1764 Q1「それ以外の効果は有効です」）。使うのは core/applyAction.ts settleEffectRushes。
 */
export function entersWithoutOwnEffects(before: GameState, after: GameState): boolean {
  const source = before.pendingEffectChoice?.sourceCardId;
  return !!source && SILENT_TEXT.test((getDefinition(after.definitions, source)?.text ?? "").normalize("NFKC"));
}

/**
 * アクションの前後を比べて、バトルエリアに新しく出たのに「バトルエリアに出たとき」をまだ発動させていないユニットを、すべて待ち行列に足す。
 *
 * 出し方ごとに queueEffectEnteredBattle を呼ぶ形だと、呼び忘れた出し方で「出たとき」が丸ごと発動しない。2026-12-26 報告: RK-022 ライダーパスで
 * バトルエリアの電王を置き換えても、RS-504 獣人メレ【臨獣カメレオン拳】が発動しなかった（置き換えた後の場所に「出た」扱い: R-REPL-04、
 * 並び順の確定後に置き換えで出た場合も発動: R-TIME-08）。超変身・オルタフォース・コピーベント・モーフの置き換えや、敵軍ユニットを出す
 * RS-049・RS-108・RS-141・RS-658 等でも同じだった。
 *
 * - 並び順は、出た位置（置き換えなら元のユニットの位置）の左にいるユニットで決める。自軍バトルフェイズなら NC も判定する
 *   （atwiki/page-1748 Q1「置き換えたときのバトルエリアでの並び順が…ＮＣを満たす並び順だったなら…発動することが出来ます」）。
 * - 「出したユニットの効果は発動しない」カード（RS-194・RS-351・XG5-078 等）で出たときも発動させる（止まるのは「ラッシュしたとき」だけ: R-RUSH-24）。
 *   2026-12-31 報告（share 3AGdxA5j）: XG5-078 でバトルエリアに出した RK-233【ハイパーライダーキック】が発動しなかった。
 * - 手順どおりに出たユニット（move_to_battle・出たときの処理の再開待ち）は、そちらで発動させる。
 */
export function queueUnresolvedBattleEntries(before: GameState, after: GameState): GameState {
  if (after.winner) return after;
  let next = after;
  for (const playerId of ["player1", "player2"] as const) {
    for (const card of enteredBattleCards(before, after, playerId)) {
      const id = card.instanceId;
      if (getDefinition(after.definitions, card.cardId)?.type !== "unit" || rushedCardIsVehicle(after, id)) continue;
      // 場を離れているカードは、出た直後に「※これはバトルエリアに出たとき撃破される」で離れたものだけを数える（選択を挟んだ撃破の
      // 続きで離場の処理が遅れて動くと、前から場にいたユニットも「出て離れた」ように見える: RS-505 等）。
      if (!after.players[playerId].battle.some((c) => c.instanceId === id) && !enterHandled(after, "enter_destroy", id)) continue;
      if (enterHandled(after, "enter_effects", id) || next.effectEnteredBattleQueue?.some((e) => e.instanceId === id)) continue;
      const deferred = next.deferredBattleEntry;
      // 進入の途中のユニットがモーフで置き換わったとき、残りの進入（deferredBattleEntry）は新しいユニットに引き継がれているが、置き換えで
      // 出たことの「出たとき」は別に、反応の中で発動する（RS-284 ホワイトスワン自身の置き換え等）。
      if (deferred?.instanceId === id && deferred.resumeEnterBattle && !heldByRushReaction(next, deferred)) continue;
      const battle = next.players[playerId].battle;
      const at = battle.findIndex((c) => c.instanceId === id);
      const left = at < 0 ? [] : battle.slice(0, at).filter((c) => c.instanceId !== battle[at]!.mountedOnInstanceId);
      next = {
        ...next,
        effectEnteredBattleQueue: [
          ...(next.effectEnteredBattleQueue ?? []),
          { playerId, instanceId: id, battleBeforeEnterInstanceIds: left.map((c) => c.instanceId) },
        ],
        ...(enterHandled(after, "enter_destroy", id) ? { enterDestroyDoneIds: [...(next.enterDestroyDoneIds ?? []), id] } : {}),
      };
    }
  }
  return next;
}

function withoutDestroyDone(state: GameState, instanceId: string): GameState {
  if (!state.enterDestroyDoneIds) return state;
  const rest = state.enterDestroyDoneIds.filter((id) => id !== instanceId);
  return { ...state, enterDestroyDoneIds: rest.length > 0 ? rest : undefined };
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
      // 出たあとで場を離れていても、ほかのカードの「自軍ユニットがバトルエリアに出たとき」は解決する（R-RES-03）。
      next = withoutDestroyDone(next, entry!.instanceId);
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
    // 出した側のユニットの「出たとき」の選択の途中（deferredBattleEntry。RS-284【スワンウィング】で出た敵軍ユニットへのモーフ等）も同じく外す。
    // 残したままだとイベントの解決が始まる前に止まり（events/blocking.ts）、「出たとき」の効果が1つも発動せずに終わっていた
    // （2027-01-02 報告 ?s=9LdbWAQ4: モーフで出たキバの【ダークネスムーンブレイク】と RK-239 ウエイクアップ！が開かなかった）。
    const heldEntry = next.pendingBattleEntry;
    const heldDeferred = next.deferredBattleEntry;
    const emitFrom = heldEntry || heldDeferred ? { ...next, pendingBattleEntry: undefined, deferredBattleEntry: undefined } : next;
    const outcome = emitUnitEnteredBattleEffects(emitFrom, entry!.playerId, card, battlePositionAfterMove(before), {
      battleBeforeEnter: before,
      ...(entry!.resumeFrom ? { resumeFrom: entry!.resumeFrom } : {}),
    });
    let after: GameState = { ...outcome.state, log: outcome.logs.length > 0 ? [...outcome.state.log, ...outcome.logs] : outcome.state.log };
    if (heldEntry && !after.pendingBattleEntry) after = { ...after, pendingBattleEntry: heldEntry };
    if (heldDeferred && !after.deferredBattleEntry) after = { ...after, deferredBattleEntry: heldDeferred };
    if (after.pendingEffectChoice && outcome.enterResumeFrom) {
      // 残りの「出たとき」の効果は、開いた選択が終わってから再開する。
      after = {
        ...after,
        effectEnteredBattleQueue: [{ ...entry!, resumeFrom: outcome.enterResumeFrom }, ...(after.effectEnteredBattleQueue ?? [])],
      };
    }
    else after = withoutDestroyDone(after, entry!.instanceId);
    next = after;
  }
  return next;
}
