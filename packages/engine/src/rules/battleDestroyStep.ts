/**
 * バトルで撃破されたユニットの、「撃破したとき」と離場（レジスト・その場に留まる効果など）の順番。
 *
 * ルール: R-TIME-01・R-KW-RESIST-05 — 撃破した側の「撃破したとき」を先にすべて解決してから、撃破された側の「撃破されたとき」（レジスト等）と
 * 「ユニットでなくなるとき」（チェイス・ダイノガッツ・ディケイドCF 等）に進む。離場に割り込みがあるときは、撃破されたユニットを場に置いたまま
 * 「撃破したとき」を解決し（GameState.battleDestroyFx の step "leave"）、そのあとで離す（rules/operationCounters.ts）。
 *
 * 「撃破したユニットを捨札にするかわりに…」（XG5-052・XG4-010・SX-005）と「そのユニットを山札の上に戻す」（RS-133）は、この間に使うと
 * 行き先だけを書き換える。捨札にしないのでレジストは使えない（atwiki/page-2226・page-2103・page-335）。行き先が変わっても「ユニットで
 * なくなるとき」その場に留まる効果は使え、留まれば「そうしたとき」以降は行わない（atwiki/page-2226、R-RES-06）。
 *
 * このファイルは状態を見る・書き換えるだけ（ほかの処理を import しない）。
 */
import type { BattleDestroyThen, GameState, PendingEffectChoice, PendingLeave } from "../types/game";

const REPLACING_EFFECTS = new Set<string>();

/** 撃破されたユニットそのものを選ぶ選択（行き先を変えるか）として登録する。 */
export function registerDestroyedUnitChoice(effectId: string): string {
  REPLACING_EFFECTS.add(effectId);
  return effectId;
}

/** 撃破されたユニット instanceId が、場に残ったまま「撃破したとき」の解決を待っているか（まだ捨札になっていない）。 */
export function awaitsLeaveAfterDestroy(state: GameState, instanceId: string): boolean {
  return state.battleDestroyFx?.step === "leave" && !!state.battleDestroyFx.leaves?.some((l) => l.instanceId === instanceId);
}

/** 待っているユニットの行き先を変える（離すのは「撃破したとき」をすべて解決したあと）。then は離れたときだけ行う「そうしたとき」。 */
export function redirectDestroyedUnit(state: GameState, instanceId: string, to: Pick<PendingLeave, "toZone" | "powerDamage">, then?: BattleDestroyThen): GameState {
  const fx = state.battleDestroyFx;
  if (!fx?.leaves || !awaitsLeaveAfterDestroy(state, instanceId)) return state;
  return {
    ...state,
    battleDestroyFx: {
      ...fx,
      leaves: fx.leaves.map((l) => (l.instanceId === instanceId ? { ...l, ...to, discardAsDamage: undefined, replacedDestruction: true } : l)),
      ...(then ? { then: [...(fx.then ?? []), then] } : {}),
    },
  };
}

function withoutUnits(choice: PendingEffectChoice | undefined, gone: Set<string>): PendingEffectChoice | undefined {
  if (!choice) return undefined;
  const resume = withoutUnits(choice.resumeChoice, gone);
  const same = resume === choice.resumeChoice;
  if (REPLACING_EFFECTS.has(choice.effectId) || !choice.validInstanceIds.some((id) => gone.has(id))) {
    return same ? choice : { ...choice, resumeChoice: resume };
  }
  const validInstanceIds = choice.validInstanceIds.filter((id) => !gone.has(id));
  return validInstanceIds.length > 0 ? { ...choice, validInstanceIds, resumeChoice: resume } : resume;
}

/** 撃破されて離れるのを待っているユニットは、「撃破したとき」の効果では選べない（もう撃破されている。faq-card-4 RS-226 Q1）。 */
export function dropDestroyedFromChoices(state: GameState): GameState {
  const fx = state.battleDestroyFx;
  if (fx?.step !== "leave" || !state.pendingEffectChoice) return state;
  const choice = withoutUnits(state.pendingEffectChoice, new Set(fx.leaves?.map((l) => l.instanceId)));
  if (choice === state.pendingEffectChoice) return state;
  return { ...state, pendingEffectChoice: choice, activePlayer: choice?.playerId ?? state.pendingEffectChoice.phasePlayerId };
}
