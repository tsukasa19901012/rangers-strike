/**
 * 「場のユニットを捨札にする・手札に戻す・パワーゾーン／コマンドゾーンに置く。そうしたとき、…」の、ユニットが離れたかの確認待ち。
 *
 * ルール: R-RES-06 — ユニットがその場に留まると「捨札にする」などを満たせないので、「そうしたとき」以降は無効になる
 * （atwiki/page-1665 Q&A アバレンオージと RS-437 白熱する実況、atwiki/page-1825。R-RES-06）。「撃破する。そうしたとき」は、
 * 場に留まっても撃破した事実が残るので対象ではない（R-DESTROY-02）。
 *
 * ユニットに「その場に留まる」効果・チェイス・「場を離れるとき」のカウンターなどが割り込むときは、効果を解決する前に、まず割り込みだけを
 * 聞く（GameState.leaveHolds）。全部のユニットが離れると決まったら、効果を最初から普通に解決する（もう割り込みは聞かない）。1体でも場に
 * 残ったら、離れると決まったユニットだけを離し、「そうしたとき」以降は行わない（巻き戻しもしない。atwiki/page-1819 のコメント）。
 *
 * このファイルは状態と登録だけ（ほかの処理を import しない）。始める・終える処理は rules/leaveHold.ts。
 */
import type { ActionResult } from "../core/applyAction";
import type { GameAction } from "../types/actions";
import type { GameState, HeldLeaveUnit, PendingEffectChoice, PendingLeave, PlayerId } from "../types/game";

export type LeaveFirstSpec = {
  /** この選択でいま離れるユニット（まだ離れない途中の選択・別のカードの選択なら null）。 */
  units: (state: GameState, pending: PendingEffectChoice, action: GameAction) => HeldLeaveUnit[] | null;
  /**
   * 1体でも場に残ったときの処理（省略時は選択を閉じて次へ進む）。state は選択を開いた状態。dispatch は元の選択を解決し直す。
   * passed は離れると決まったユニット（このあと離れる。handlesPassed なら onFail が離す）。
   */
  onFail?: (ctx: {
    state: GameState;
    pending: PendingEffectChoice;
    passed: string[];
    stayed: string[];
    dispatch: (state: GameState, action: GameAction) => ActionResult;
  }) => GameState;
  handlesPassed?: (passed: string[]) => boolean;
};

const SPECS = new Map<string, LeaveFirstSpec>();

/** 選択 effectId を「先に離れたかを確かめる」効果として登録する。 */
export function registerLeaveFirst(effectId: string, spec: LeaveFirstSpec): void {
  SPECS.set(effectId, spec);
}

export function leaveFirstSpec(effectId: string | undefined): LeaveFirstSpec | undefined {
  return effectId ? SPECS.get(effectId) : undefined;
}

export function registeredLeaveFirstEffectIds(): string[] {
  return [...SPECS.keys()];
}

type HeldRun = (state: GameState, ctx: never) => GameState;
const RUNS = new Map<string, HeldRun>();

/** 選択を開かない効果の「離れたあと」の処理（離すところから行う）。 */
export function registerHeldRun<C>(key: string, run: (state: GameState, ctx: C) => GameState): void {
  RUNS.set(key, run as HeldRun);
}

export function heldRun(key: string): ((state: GameState, ctx: unknown) => GameState) | undefined {
  return RUNS.get(key) as ((state: GameState, ctx: unknown) => GameState) | undefined;
}

/** 場にいるユニットの、離れる先の指定（場にいなければ null）。 */
export function heldUnit(state: GameState, ownerId: PlayerId, instanceId: string, toZone: PendingLeave["toZone"]): HeldLeaveUnit | null {
  const p = state.players[ownerId];
  return [...p.rush, ...p.battle].some((c) => c.instanceId === instanceId) ? { ownerPlayerId: ownerId, instanceId, toZone } : null;
}

/** 割り込みがもう済んだユニットか（rules/operationCounters.ts interceptLeave）。 */
export function leaveAlreadyCleared(state: GameState, instanceId: string): boolean {
  return state.leaveCleared?.includes(instanceId) ?? false;
}

/**
 * 割り込みを見送って離れるところ（rules/operationCounters.ts finalizeLeavePending）で、確認中のユニットなら、まだ動かさずに「離れる」と記録する。
 * 確認中でない・行き先が変わった（かわりに別のゾーンに置く効果）なら null（そのまま離れる）。
 */
export function passHeldLeave(state: GameState, leave: PendingLeave): GameState | null {
  const holds = state.leaveHolds;
  const top = holds?.[holds.length - 1];
  if (!holds || !top || !leave.notDestruction || top.passed.includes(leave.instanceId)) return null;
  if (!top.units.some((u) => u.instanceId === leave.instanceId && u.toZone === leave.toZone)) return null;
  return {
    ...state,
    pendingLeave: undefined,
    activePlayer: leave.phasePlayerId,
    leaveHolds: [...holds.slice(0, -1), { ...top, passed: [...top.passed, leave.instanceId] }],
  };
}

/** いちばん外側の操作の終わりに、割り込みが済んだ印を消す。 */
export function clearLeaveCleared(state: GameState): GameState {
  if (!state.leaveCleared) return state;
  const { leaveCleared: _c, ...rest } = state;
  return rest as GameState;
}
