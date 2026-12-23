import { applyXg6OnUnitLeft } from "../../rules/xg6/xg6Hooks";
import type { EventListener, UnitLeftZoneEvent } from "../types";
import { resolveUnitLeftZoneEffectsImpl } from "../../rules/leaveEffects";
import { applyGegeruOnEnemyDestroyed } from "../../rules/residentOps";
import { opponent, turnPlayerOf } from "../../core/helpers";
import { openRk10OmegaDraw } from "../../rules/rk/rk10UnitEffects";
import { openRk12CastleDoranDraw } from "../../rules/rk/rk12UnitEffects";
import { applyRk13OnUnitLeft } from "../../rules/rk/rk13UnitEffects";
import { applyRk14OnUnitLeft } from "../../rules/rk/rk14UnitEffects";
import { applyRk15OnUnitLeft } from "../../rules/rk/rk15UnitEffects";
import { applyXg2OnUnitLeftZone } from "../../rules/xg2/xg2Effects";
import type { GameState, PendingEffectChoice } from "../../types/game";

const choiceKey = (c: PendingEffectChoice) => `${c.effectId}|${c.sourceInstanceId ?? ""}|${c.playerId}`;

function chainOf(choice: PendingEffectChoice | undefined): PendingEffectChoice[] {
  const out: PendingEffectChoice[] = [];
  for (let c = choice; c; c = c.resumeChoice) out.push(c);
  return out;
}

/**
 * 「ユニットでなくなったとき」等の誘発（XG6-062 戦闘ワンセブンの※ ほか）は、効果の選択を解決している途中でユニットが場を離れると、
 * 開いている選択の写しの後ろ（resumeChoice）に積まれる（rules/rm/rm1Effects.ts openAfter 等）。解決中の効果は元の選択を閉じるので、
 * 写しに積まれた誘発は効果ごとの閉じ方によっては消えていた（【強襲】RS-136・【忍法折鶴之舞】RS-458 等で戦闘ワンセブンが離れても
 * 要塞ワンセブンを出せなかった。2026-12-15 X の報告）。
 * 開いていた選択はそのまま戻し、新しく積まれた誘発は撃破の誘発の待ち行列に移す。開いている選択が済んだあとに順に開く
 * （rules/destroyTriggerQueue.ts drainDeferredDestroyTriggers。core/applyAction.ts の後処理）。
 */
function detachTriggersFromOpenChoice(before: PendingEffectChoice | undefined, state: GameState): GameState {
  const after = state.pendingEffectChoice;
  if (!before || !after || after === before || choiceKey(after) !== choiceKey(before)) return state;
  const oldChain = chainOf(before);
  const newChain = chainOf(after);
  if (newChain.length <= oldChain.length) return state;
  if (oldChain.some((c, i) => choiceKey(c) !== choiceKey(newChain[i]!))) return state;
  const added = newChain.slice(oldChain.length).map((c) => ({ ...c, resumeChoice: undefined }));
  return {
    ...state,
    pendingEffectChoice: before,
    deferredDestroyTriggers: [
      ...(state.deferredDestroyTriggers ?? []),
      ...added.map((pending) => ({ kind: "open_choice" as const, step: "after_discard" as const, pending })),
    ],
  };
}

export const unitLeftZoneListener: EventListener = (event, state) => {
  const leaveEvent = event as UnitLeftZoneEvent;
  const result = resolveUnitLeftZoneEffectsImpl(state, {
    ownerPlayerId: leaveEvent.ownerPlayerId,
    instanceId: leaveEvent.instanceId,
    cardId: leaveEvent.cardId,
    fromZone: leaveEvent.fromZone,
    toZone: leaveEvent.toZone,
    phasePlayerId: leaveEvent.phasePlayerId,
    destroyed: leaveEvent.destroyed,
    battleOpponentInstanceId: leaveEvent.battleOpponentInstanceId,
  });
  let nextState = result.state;
  // RK-081 ゲゲル: 敵軍ユニットが（撃破されて）捨札になったとき、撃破側で発火
  if (
    leaveEvent.toZone === "discard" &&
    leaveEvent.destroyed !== false &&
    (leaveEvent.fromZone === "battle" || leaveEvent.fromZone === "rush")
  ) {
    nextState = applyGegeruOnEnemyDestroyed(nextState, opponent(leaveEvent.ownerPlayerId));
    // RK-199 オメガゼール【ゼール種の統率】: 相手は「レイヨウ型」のユニットを撃破したとき、1枚ドローしてもよい（rules/rk/rk10UnitEffects.ts）。
    nextState = openRk10OmegaDraw(nextState, leaveEvent.ownerPlayerId, leaveEvent.instanceId, leaveEvent.cardId, leaveEvent.phasePlayerId ?? turnPlayerOf(nextState));
    // RK-238 キャッスルドラン【魂の捕獲】: 「仮面ライダー」のユニットがバトルで撃破して捨札にしたとき（rules/rk/rk12UnitEffects.ts）。
    nextState = openRk12CastleDoranDraw(nextState, leaveEvent);
    // RK-258【猛毒腐食液】の記録・RK-268 デスガロンの※（rules/rk/rk13UnitEffects.ts）。
    nextState = applyRk13OnUnitLeft(nextState, leaveEvent);
    // RK-283【契約解除者の捕食】・RK-292【三つの魂】（rules/rk/rk14UnitEffects.ts）。
    nextState = applyRk14OnUnitLeft(nextState, leaveEvent);
    // RK-302【ワームの頂点に立つ男】の後半・RK-303【擬態の解除】（rules/rk/rk15UnitEffects.ts）。
    nextState = applyRk15OnUnitLeft(nextState, leaveEvent);
    // XG2-026【激流一刀】・XG2-029【災魔ツリー】（rules/xg2/xg2bEffects.ts）。
    nextState = applyXg2OnUnitLeftZone(nextState, leaveEvent);
  }
  // XG6-001 火の山、吠える（※常駐。撃破されて捨札になったときだけ。条件は中で見る）・XG6-062 戦闘ワンセブンの※（「ユニットでなくなったとき」:
  // 撃破に限らず、【グラビトン攻撃】で捨札にしたときや手札・山札に戻ったときも）。以前は撃破のときしか呼ばず、グラビトン攻撃で捨札になっても
  // 要塞ワンセブンが戻らなかった（2026-12-12 X の報告。rules/xg6/xg6Hooks.ts）。
  nextState = applyXg6OnUnitLeft(nextState, leaveEvent);
  nextState = detachTriggersFromOpenChoice(state.pendingEffectChoice, nextState);
  return {
    state: nextState,
    logs: result.logs.length > 0 ? result.logs : undefined,
  };
};
