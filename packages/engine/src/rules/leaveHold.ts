/**
 * 「…してもよい。そうしたとき、…」のユニットが離れるかを先に確かめる処理（仕組みと根拠は rules/leaveHoldState.ts）。
 */
import type { ActionResult } from "../core/applyAction";
import type { GameAction } from "../types/actions";
import type { GameState, HeldLeaveUnit, LeaveHold, PendingEffectChoice, PendingLeave, PlayerId } from "../types/game";
import { drainQueuedFieldLeaves, fieldMoveIntent } from "./fieldLeaveQueue";
import { heldRun, leaveFirstSpec } from "./leaveHoldState";
import { interceptLeave, tryLeaveField } from "./operationCounters";
import { close, proceed } from "./rm/rm1Effects";
import { getDefinition } from "../core/catalog";

/** ログの行の種類（log/formatLog.ts）。 */
export const LEAVE_HOLD_LOG = "leave_hold";
export const LEAVE_STAYED_LOG = "leave_stayed";

function intentOf(state: GameState, unit: HeldLeaveUnit, phasePlayerId: PlayerId): PendingLeave | undefined {
  return fieldMoveIntent(state, unit.ownerPlayerId, unit.instanceId, phasePlayerId, unit.toZone);
}

function cardIdOnField(state: GameState, unit: HeldLeaveUnit): string | undefined {
  const p = state.players[unit.ownerPlayerId];
  return [...p.rush, ...p.battle].find((c) => c.instanceId === unit.instanceId)?.cardId;
}

function holdLog(state: GameState, kind: string, playerId: PlayerId, sourceCardId: string, units: HeldLeaveUnit[]): string {
  const name = getDefinition(state.definitions, sourceCardId)?.name ?? sourceCardId;
  const cards = units.map((u) => cardIdOnField(state, u)).filter((id): id is string => !!id);
  return `${playerId}|${kind}|${sourceCardId}|${name}|${cards.join(",")}|${units[0]?.toZone ?? ""}`;
}

/** どれかのユニットに割り込みがあれば、割り込みだけを先に聞く state。割り込みがなければ null（そのまま解決する）。 */
function hold(state: GameState, units: HeldLeaveUnit[], phasePlayerId: PlayerId, then: LeaveHold["then"]): GameState | null {
  if (units.length === 0 || state.leaveReplay) return null;
  const probe: GameState = { ...state, pendingEffectChoice: undefined };
  const intercepted = units.some((u) => {
    const intent = intentOf(probe, u, phasePlayerId);
    return !!intent && !!interceptLeave(probe, intent);
  });
  if (!intercepted) return null;
  let next: GameState = { ...state, leaveHolds: [...(state.leaveHolds ?? []), { units, passed: [], then }] };
  for (const u of units) {
    const intent = intentOf(next, u, phasePlayerId);
    if (intent) next = tryLeaveField(next, intent).state;
  }
  return next;
}

/** 選択の解決（core/applyAction.ts）の前に呼ぶ。先に割り込みを聞くなら、その state とログ。 */
export function startLeaveHold(state: GameState, action: GameAction): { state: GameState; log: string } | null {
  if (state.leaveReplay) return null;
  const pending = state.pendingEffectChoice;
  const spec = leaveFirstSpec(pending?.effectId);
  if (!pending || !spec) return null;
  const units = spec.units(state, pending, action);
  if (!units || units.length === 0) return null;
  const held = hold({ ...state, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId }, units, pending.phasePlayerId, { kind: "choice", pending, action });
  return held ? { state: held, log: holdLog(state, LEAVE_HOLD_LOG, pending.playerId, pending.sourceCardId, units) } : null;
}

/**
 * 選択を開かずに場のユニットを離す効果で、割り込みがあれば先に聞く。離れると決まったら registerHeldRun(key) の処理（離すところから）を行う。
 * 割り込みがなければ null（呼び出し元がそのまま続ける）。
 */
export function holdLeavesThen(
  state: GameState,
  units: HeldLeaveUnit[],
  phasePlayerId: PlayerId,
  key: string,
  ctx: unknown,
  source: { playerId: PlayerId; sourceCardId: string },
): GameState | null {
  const held = hold(state, units, phasePlayerId, { kind: "run", key, ctx, phasePlayerId, ...source });
  if (!held) return null;
  return { ...held, log: [...held.log, holdLog(state, LEAVE_HOLD_LOG, source.playerId, source.sourceCardId, units)] };
}

function holdWaiting(state: GameState): boolean {
  return !!(
    state.pendingLeave ||
    state.pendingRegister ||
    state.pendingChase ||
    state.pendingEffectChoice ||
    state.pendingCommandPayment ||
    state.pendingDamagePayment
  );
}

/** 割り込みの選択がすべて済んだら、効果を解決する（全部離れる）か、「そうしたとき」以降を行わずに終える（1体でも場に残った）。 */
export function settleLeaveHolds(state: GameState, dispatch: (state: GameState, action: GameAction) => ActionResult): { state: GameState; settled?: PendingEffectChoice | true } {
  let next = state;
  let settled: PendingEffectChoice | true | undefined;
  for (let guard = 0; guard < 20 && next.leaveHolds?.length; guard += 1) {
    if (next.winner) return { state: { ...next, leaveHolds: undefined }, settled };
    if (holdWaiting(next)) break;
    if (next.queuedFieldLeaves?.length) {
      const drained = drainQueuedFieldLeaves(next);
      if (drained.queuedFieldLeaves?.length || holdWaiting(drained)) {
        next = drained;
        break;
      }
      next = drained;
    }
    const holds = next.leaveHolds!;
    const top = holds[holds.length - 1]!;
    const rest = holds.slice(0, -1);
    const base: GameState = {
      ...next,
      leaveHolds: rest.length > 0 ? rest : undefined,
      leaveCleared: [...(next.leaveCleared ?? []), ...top.passed],
    };
    settled = top.then.kind === "choice" ? top.then.pending : true;
    next = top.units.every((u) => top.passed.includes(u.instanceId) && !!cardIdOnField(next, u))
      ? resolveHeld(base, top, dispatch)
      : stopHeld(base, top, dispatch);
  }
  return { state: next, settled };
}

function replaying(state: GameState, run: (s: GameState) => GameState): GameState {
  const { leaveReplay: _r, ...rest } = run({ ...state, leaveReplay: true });
  return rest as GameState;
}

function resolveHeld(state: GameState, top: LeaveHold, dispatch: (state: GameState, action: GameAction) => ActionResult): GameState {
  const then = top.then;
  if (then.kind === "run") {
    const run = heldRun(then.key);
    return run ? replaying(state, (s) => run(s, then.ctx)) : state;
  }
  const reopened: GameState = { ...state, pendingEffectChoice: then.pending, activePlayer: then.pending.playerId };
  const result = dispatch({ ...reopened, leaveReplay: true }, then.action);
  // 割り込みの間に効果の前提がなくなった（選んだカードが解決できない）ときは、続きを行わずに終える。
  if (!result.ok) return stopHeld(state, { ...top, passed: [] }, dispatch);
  const { leaveReplay: _r, ...rest } = result.state;
  return rest as GameState;
}

function stopHeld(state: GameState, top: LeaveHold, dispatch: (state: GameState, action: GameAction) => ActionResult): GameState {
  const then = top.then;
  const who = then.kind === "choice" ? { playerId: then.pending.playerId, sourceCardId: then.pending.sourceCardId } : { playerId: then.playerId, sourceCardId: then.sourceCardId };
  const phasePlayerId = then.kind === "choice" ? then.pending.phasePlayerId : then.phasePlayerId;
  const stayed = top.units.filter((u) => !top.passed.includes(u.instanceId) && !!cardIdOnField(state, u));
  let next: GameState = stayed.length > 0 ? { ...state, log: [...state.log, holdLog(state, LEAVE_STAYED_LOG, who.playerId, who.sourceCardId, stayed)] } : state;
  const spec = then.kind === "choice" ? leaveFirstSpec(then.pending.effectId) : undefined;
  if (then.kind === "choice") {
    const pending = then.pending;
    const reopened: GameState = { ...next, pendingEffectChoice: pending, activePlayer: pending.playerId };
    next = spec?.onFail
      ? replaying(reopened, (s) => spec.onFail!({ state: s, pending: s.pendingEffectChoice!, passed: top.passed, stayed: stayed.map((u) => u.instanceId), dispatch }))
      : proceed(close(reopened, reopened.pendingEffectChoice!), pending);
  }
  if (spec?.handlesPassed?.(top.passed)) return next;
  for (const u of top.units) {
    if (!top.passed.includes(u.instanceId)) continue;
    const intent = intentOf(next, u, phasePlayerId);
    if (intent) next = tryLeaveField(next, u.powerDamage ? { ...intent, powerDamage: true } : intent).state;
  }
  return next;
}
