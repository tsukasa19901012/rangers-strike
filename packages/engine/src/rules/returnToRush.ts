/**
 * バトルエリアからラッシュエリアに戻ったときの誘発（「これが…ラッシュエリアに戻るとき」「…に戻るたび」）を、戻し方によらず発動させる。
 *
 * ユニットを戻す処理は効果ごとに20か所以上あり、以前は誘発を開くところと開かないところがあった。RS-417 冥府神サイクロプスはスタートフェイズと
 * RS-141 紐男爵で戻ったときしか発動せず、RS-221 タイムイエローや RK-234 仮面ライダーケタロスで戻しても発動しなかった（2026-12-30）。
 * そこで、スタートフェイズ（rules/startPhase.ts が1組ずつ解決する）のほかは、アクションの前後を比べてここで開く。
 *
 * - 置き換え・乗り換え（チェイス）などで結果としてラッシュエリアに移ったときも「戻った」と扱う
 *   （atwiki/page-292 Q1: RS-118 ゴーゴーダンプと置きかえた XP-026 仮面ライダーアクセルの【アクセルグランツァー】は発動できる）。
 * - 戻した効果の残り（RS-141 の後半の「出す」、RS-221 の「バトルさせる」等）は、誘発を解決した後に続ける
 *   （faq-card-3 RS-141 Q1・faq-card-6 RS-417 Q4）。
 */
import { isSameCardIdentity } from "@rangers-strike/cards";
import { opponent, turnPlayerOf } from "../core/helpers";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { CYCLOPS_CARD_ID, cyclopsScarletChoice } from "./cyclopsScarlet";
import { isOtherLinesBattleToRushTrigger, tryOtherLinesBattleToRush } from "./legend1/otherLinesNamedEffects";
import { isSet6BBattleToRushTrigger, trySet6BBattleToRush } from "./legend1/set6NamedEffectsB";
import { afterUnitsReturnedToRush, isReturningOneByOne } from "./legend1/set7NamedEffectsA";
import { tryLegend3BattleToRush } from "./legend3/restrictions";
import { activeNamedEffect } from "./ncGatedEffects";
import { appendResumeChoice, openEffectChoice } from "./pendingChoices";
import { isRk4BattleToRushTrigger, tryRk4BattleToRush } from "./rk/rk4UnitEffects";
import { isRk8BattleToRushTrigger, tryRk8BattleToRush } from "./rk/rk8UnitEffects";
import { blockedByOtherPrompt } from "./rm/rm1Effects";
import { xg1cBattleToRush } from "./xg1/xg1cEffects";
import { xg1eBattleToRush } from "./xg1/xg1eEffects";
import { applyXg2BattleToRush, isXg2BattleToRushTrigger } from "./xg2/xg2Effects";
import { xg3eBattleToRush } from "./xg3/xg3eEffects";
import { xg4bBattleToRush } from "./xg4/xg4bEffects";
import { xg4cBattleToRush } from "./xg4/xg4cEffects";
import { isSameVehicleTextIdentity } from "./xg6/xg6dFields";
import { isXg7BattleToRushTrigger, tryXg7BattleToRush } from "./xg7/xg7Effects";
import { isUnitNow } from "./unitNow";
import { noteReturnHandled, returnHandled } from "./zoneTransits";

/** 「これがバトルエリアからラッシュエリアに戻るとき」の効果を持つカードか。 */
export function hasOwnReturnEffect(card: CardInstance): boolean {
  return (
    !!activeNamedEffect(card, "falcon_claw") ||
    isSet6BBattleToRushTrigger(card) ||
    isOtherLinesBattleToRushTrigger(card) ||
    // RK-074 ライダーマン【カギ爪アーム】（rules/rk/rk4UnitEffects.ts）。
    isRk4BattleToRushTrigger(card) ||
    // RK-155 キングライナー・RK-156 マシンデンバード・RK-157 バットイマジン（rules/rk/rk8UnitEffects.ts）。
    isRk8BattleToRushTrigger(card) ||
    // XG7-033【復讐の果てに得たもの】（rules/xg7/xg7Effects.ts）。
    isXg7BattleToRushTrigger(card) ||
    // XG1-060 コーカサスビートルアンデッド【カード強奪】（rules/xg1/xg1cEffects.ts）。
    isSameCardIdentity(card.cardId, "XG1-060") ||
    // XG1-100 ロボコン【お手伝いロボット】（rules/xg1/xg1eEffects.ts）。
    isSameCardIdentity(card.cardId, "XG1-100") ||
    // XG2-048 仮面ライダースーパー1・RH【レーダーアイ】（rules/xg2/xg2cEffects.ts）。
    isXg2BattleToRushTrigger(card) ||
    // XG3-098 ロボタック【ジシャックチェンジ】（rules/xg3/xg3eEffects.ts）。
    isSameCardIdentity(card.cardId, "XG3-098") ||
    // XG4-027 スカーペット【魔法の絨毯】・XG4-050 ロボイザー【後部バルカン砲】（rules/xg4）。
    isSameVehicleTextIdentity(card.cardId, "XG4-027") ||
    isSameVehicleTextIdentity(card.cardId, "XG4-050")
  );
}

/** ラッシュエリアに戻った card の「戻るとき」の選択を開く（選択が開いていない盤面で呼ぶ）。 */
export function openOwnReturnEffect(state: GameState, ownerId: PlayerId, card: CardInstance, phasePlayerId: PlayerId): GameState {
  const effects = [
    tryLegend3BattleToRush,
    // RS-394/RS-395【チェンジフォーメーション】（rules/legend1/set6NamedEffectsB.ts）。
    trySet6BBattleToRush,
    // XP-026【アクセルグランツァー】（rules/legend1/otherLinesNamedEffects.ts）。
    tryOtherLinesBattleToRush,
    tryRk4BattleToRush,
    tryRk8BattleToRush,
    tryXg7BattleToRush,
    xg1cBattleToRush,
    xg1eBattleToRush,
    applyXg2BattleToRush,
    xg3eBattleToRush,
    xg4bBattleToRush,
    xg4cBattleToRush,
  ];
  let next = state;
  for (const open of effects) {
    if (next.pendingEffectChoice) break;
    next = open(next, ownerId, card, phasePlayerId);
  }
  return next;
}

/** 選択・支払い・離場の反応の途中でなければ開く選択を調べるための、途中の処理を外した盤面。 */
const atRest = (state: GameState): GameState => ({
  ...state,
  pendingEffectChoice: undefined,
  pendingLeave: undefined,
  pendingRegister: undefined,
  pendingDamagePayment: undefined,
  pendingEffectRush: undefined,
  pendingChase: undefined,
});

const chained = (choices: PendingEffectChoice[]): PendingEffectChoice => choices.reduceRight((rest, c) => appendResumeChoice(c, rest));

/**
 * ownerId の cardIds がバトルエリアからラッシュエリアに戻った: まだ開いていない誘発を開く。開いている選択（戻した効果の残り）はその後に回す。
 * 同じアクションの中で何度呼んでも、1つの戻りで開くのは1度だけ（rules/zoneTransits.ts の印）。
 */
export function openReturnTriggers(state: GameState, ownerId: PlayerId, cardIds: readonly string[], phasePlayerId: PlayerId): GameState {
  const fresh = state.players[ownerId].rush.filter((c) => cardIds.includes(c.instanceId) && !returnHandled(state, "return_effects", c.instanceId));
  if (fresh.length === 0) return state;
  const next = noteReturnHandled(state, "return_effects", ownerId, fresh);
  const rest = atRest(next);
  const choices: PendingEffectChoice[] = [];
  for (const card of fresh) {
    const own = hasOwnReturnEffect(card) ? openOwnReturnEffect(rest, ownerId, card, phasePlayerId).pendingEffectChoice : undefined;
    if (own) choices.push(own);
  }
  const cyclopses = state.players[opponent(ownerId)].rush.filter((c) => c.cardId === CYCLOPS_CARD_ID);
  for (const card of cyclopses.length > 0 ? fresh : []) {
    for (const cyclops of cyclopses) {
      const choice = cyclopsScarletChoice(rest, ownerId, card, cyclops.instanceId, phasePlayerId);
      if (choice) choices.push(choice);
    }
  }
  return choices.length > 0 ? openBefore(next, chained(choices)) : next;
}

/** before から after までに戻ったカードの誘発を開く。 */
export function settleReturnsToRush(before: GameState, after: GameState): GameState {
  // 「3体まで選び、戻す」（RS-444【トロピカルダンス】）は1体ずつ選ぶ。選び終えたところで、戻した全部の誘発を開く。
  if (after.winner || isReturningOneByOne(after.pendingEffectChoice)) return after;
  let next = after;
  const phasePlayerId = turnPlayerOf(after);
  for (const ownerId of [phasePlayerId, opponent(phasePlayerId)]) {
    if (before.players[ownerId].battle.length === 0) continue;
    const wasInBattle = new Set(before.players[ownerId].battle.map((c) => c.instanceId));
    const ids = after.players[ownerId].rush.map((c) => c.instanceId).filter((id) => wasInBattle.has(id));
    if (ids.length === 0) continue;
    next = openReturnTriggers(next, ownerId, ids, phasePlayerId);
    // RS-441【コサックダンス】（自軍ユニットが戻るたび。効果の側でもう開いていれば開かない）。
    const undanced = ids.filter((id) => !returnHandled(next, "return_dance", id) && next.players[ownerId].rush.some((c) => c.instanceId === id && isUnitNow(next, ownerId, c)));
    next = afterUnitsReturnedToRush(next, ownerId, undanced, phasePlayerId);
  }
  // 「ターンを終えるとき」に戻した: 誘発を解決し終えたら、残りの「ターンを終えるとき」へ進む（core/applyAction.ts withEndPhaseAutoFinalize）。
  if (next !== after && next.phase === "end" && next.pendingEffectChoice && !next.turnEndProgress) next = { ...next, endTurnReturnPlayerId: phasePlayerId };
  return next;
}

/** choice を、いま開いている選択より先に開く。支払い・離場の反応の途中なら、それが終わってから開く。 */
function openBefore(state: GameState, choice: PendingEffectChoice): GameState {
  if (blockedByOtherPrompt(state)) {
    return { ...state, deferredDestroyTriggers: [...(state.deferredDestroyTriggers ?? []), { kind: "open_choice", step: "after_discard", pending: choice }] };
  }
  // ライドオフするかの選択（バトルエリアに出たときの処理の続き）は、誘発を解決してからもう一度開く。
  if (state.pendingRideOffChoice && !state.deferredBattleEntry) {
    state = { ...state, deferredBattleEntry: state.pendingRideOffChoice.battleEntry, pendingRideOffChoice: undefined };
  }
  const waiting = state.pendingEffectChoice;
  return openEffectChoice({ ...state, pendingEffectChoice: undefined }, waiting ? appendResumeChoice(choice, waiting) : choice);
}
