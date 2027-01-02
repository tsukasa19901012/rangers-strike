import type { EffectRushTrigger, GameState, PlayerId } from "../types/game";
import { findInZone, updatePlayer } from "../core/helpers";
import { effectiveBp, getDefinition } from "../core/catalog";
import { findCardOwner } from "../rules/fieldLookup";
import { rushedCardIsVehicle } from "../rules/unitNow";
import type { RushEffectOutcome } from "../rules/rushEffects";
import { openMorphReactionWindow } from "../keywords/morphReaction";
import { openRushCounterWindow } from "../rules/rushEffects";
import { applyOnRushUnitEffects, applyPassiveRushTriggers, runDeferredOtherRushSteps } from "../rules/onRushUnitEffects";
import { settleUnitSizes } from "../rules/sizeSync";
import { markRushedThisTurn } from "../rules/turnModifiers";
import { buildUnitRushedEvent } from "./builders";
import { EventQueue } from "./EventQueue";
import { getEngineEventDispatcher } from "./globalDispatcher";
import { resolveUntilBlocked } from "./EventResolver";
import { rk12HoldOnRush } from "../rules/rk/rk12Fields";
import { openKeyHolderWishDraw, takeKeyHolderWishSources } from "../rules/legend1/set8NamedEffectsB";

/**
 * ラッシュ配置後に `UnitRushed` を発火し、効果解決後にカウンター窓を開く。
 * applyAction の rush 経路はこの関数を経由する（直接 finalizeRushAction を呼ばない）。
 */
export function emitUnitRushedAndFinalize(
  state: GameState,
  rusherPlayerId: PlayerId,
  rushedInstanceId: string,
  phasePlayerId: PlayerId,
  options: { silent?: boolean; viaEffect?: boolean } = {},
): RushEffectOutcome & { counterPending: boolean } {
  // ラッシュで場のユニットが変わったので、「Lユニットがあれば、これはLユニットになる」等のサイズを効果の処理の前に合わせる。
  state = settleUnitSizes(state);
  const rusher = state.players[rusherPlayerId];
  const found = findInZone(rusher, "rush", rushedInstanceId);
  if (!found) {
    return { state, logs: [], counterPending: false };
  }

  // ルール: 「ラッシュされた時点」の BP を記録する（「ラッシュしたとき」の BP 修正より前。atwiki/page-424 Q11）。
  state = {
    ...state,
    rushedBpSnapshot: { instanceId: rushedInstanceId, bp: effectiveBp(state, rusherPlayerId, found.card) },
  };
  // RS-558【鍵の持ち主の願い】: 追加条件を実行して満たしたときに場にあったガンマジン（「ラッシュしたとき」の処理で場を離れても発動する）。
  const wish = takeKeyHolderWishSources(state, rusherPlayerId, rushedInstanceId);
  state = wish.state;
  const queue = new EventQueue();
  queue.enqueue(
    buildUnitRushedEvent({
      state,
      phasePlayerId,
      rusherPlayerId,
      instanceId: rushedInstanceId,
      cardId: found.card.cardId,
      selfEffectsSuppressed: options.silent,
      viaEffect: options.viaEffect,
    }),
  );

  const resolvedRaw = resolveUntilBlocked(state, queue, getEngineEventDispatcher());
  // RS-558【鍵の持ち主の願い】: 追加条件を実行して満たしたラッシュのドロー。ラッシュしたときの処理なので、モーフ・カウンター
  // （「ラッシュされたとき」）の窓より前に開く（相手のモーフの順番の窓が先に開くと、ドローの選択が操作できずに消えていた）。
  const resolved = {
    ...resolvedRaw,
    state: openKeyHolderWishDraw(resolvedRaw.state, rusherPlayerId, wish.sources, phasePlayerId),
  };
  if (hasPendingPromptBlockingEffectRush(resolved.state)) {
    // ルール: R-RUSH-30 — 「ラッシュされたとき」の窓は、ラッシュしたユニットの「ラッシュしたとき」の
    // 効果とそれに誘発する処理をすべて終えてから開く。選択待ちが解けたら窓を開く（applyAction の後処理）。
    return {
      state: {
        ...resolved.state,
        // 予約した他のカードの「ラッシュしたとき」（otherRushSteps）の後に窓を開く。
        effectRushTriggerQueue: insertAfterOtherRushSteps(resolved.state.effectRushTriggerQueue ?? [], rushedInstanceId, {
          rusherPlayerId,
          instanceId: rushedInstanceId,
          phasePlayerId,
          windowOnly: true,
        }),
      },
      logs: resolved.logs,
      counterPending: false,
    };
  }
  const windows = openRushReactionWindows(resolved.state, rusherPlayerId, rushedInstanceId, phasePlayerId);
  return { state: windows.state, logs: resolved.logs, counterPending: windows.counterPending };
}

/** 「ラッシュされたとき」の窓（モーフ → カウンター）を開く。 */
function openRushReactionWindows(
  state: GameState,
  rusherPlayerId: PlayerId,
  rushedInstanceId: string,
  phasePlayerId: PlayerId,
): { state: GameState; counterPending: boolean } {
  // ここで開くのは、ほかのカードの「ユニットがラッシュされたとき」「ユニットをラッシュしたとき」（モーフ・疾風流超忍法等のカウンター・
  // ガタックバルカン等）だけ。ビークルはユニットではないので、ビークルのラッシュには反応しない（R-CARD-04。
  // X 報告 2026-12-12: ビークルのラッシュに疾風流超忍法を使えた）。ビークル自身の「これをラッシュしたとき」は別の経路。
  if (rushedCardIsVehicle(state, rushedInstanceId)) return { state, counterPending: false };
  // ルール: R-TIME-01 — 「ラッシュしたとき」の効果（選択を含む）をすべて解決したあとの「ラッシュされたとき」。
  // RS-318 ドギー・クルーガー【出動指令】の選択が開けば、それを解決してからモーフ・カウンターの窓を開く
  // （deferredRushReaction → core/applyAction.ts の後処理 openDeferredRushReaction）。
  if (!state.pendingEffectChoice) {
    const outer = state.deferredRushReaction;
    const waiting = { rusherPlayerId, rushedInstanceId, phasePlayerId, ...(outer ? { outer } : {}) };
    // 誘発の中でその場でラッシュされたユニットがあっても、先に積まれたユニットの処理には進まない（holdQueuedRushTriggers）。
    const passive = applyPassiveRushTriggers({ ...holdQueuedRushTriggers(state), deferredRushReaction: waiting }, rusherPlayerId, rushedInstanceId, phasePlayerId);
    const withLogs =
      passive.logs.length > 0 ? { ...passive.state, log: [...passive.state.log, ...passive.logs] } : passive.state;
    if (hasPendingPromptBlockingEffectRush(withLogs)) {
      return { state: withLogs, counterPending: false };
    }
    state = { ...withLogs, deferredRushReaction: outer };
  }
  const beforePending = state.pendingRush;
  const withMorph = openMorphReactionWindow(
    state,
    rusherPlayerId,
    rushedInstanceId,
    phasePlayerId,
  );
  if (withMorph.pendingMorph || withMorph.pendingEffectChoice) {
    return { state: withMorph, counterPending: false };
  }

  const withCounter = openRushCounterWindow(
    withMorph,
    rusherPlayerId,
    rushedInstanceId,
    phasePlayerId,
  );

  return {
    state: withCounter,
    counterPending: !beforePending && !!withCounter.pendingRush,
  };
}

/**
 * 置き換え（モーフ等）でエリアに出たユニットを、applyAction 後処理の効果ラッシュ検出から外す。
 * 置き換え側が「ラッシュしたとき」等を自前で処理する。
 */
export function markFieldEntryHandled(state: GameState, instanceIds: string[]): GameState {
  if (instanceIds.length === 0) return state;
  return {
    ...state,
    fieldEntryHandledIds: [...(state.fieldEntryHandledIds ?? []), ...instanceIds],
  };
}

/** 効果ラッシュの誘発を止める（先に解決すべき操作待ちがある）状態か。 */
export function hasPendingPromptBlockingEffectRush(state: GameState): boolean {
  return !!(
    state.pendingDamagePayment ||
    state.pendingLeave ||
    state.pendingEffectChoice ||
    state.pendingCommandPayment ||
    state.pendingZordSetup ||
    state.pendingRideOffChoice ||
    state.pendingChase ||
    state.pendingRush ||
    state.pendingMorph ||
    state.pendingRegister ||
    state.pendingBattle ||
    state.pendingStrike ||
    state.winner
  );
}

/**
 * 「ラッシュするとき可能ならバトルエリアに置く」（レッドレーサー等）の自動進入。
 * applyAction 側で登録する（循環 import を避けるため）。
 */
type AutoBattleEntryHandler = (
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
) => GameState;

let autoBattleEntryHandler: AutoBattleEntryHandler | null = null;

export function registerAutoBattleEntryOnRush(handler: AutoBattleEntryHandler): void {
  autoBattleEntryHandler = handler;
}

export function applyAutoBattleEntryOnRushHook(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): GameState {
  return autoBattleEntryHandler ? autoBattleEntryHandler(state, playerId, instanceId) : state;
}

/**
 * 効果でラッシュエリアに出したユニットの「ラッシュしたとき」誘発と「ラッシュされたとき」カウンター窓。
 * ルール: R-RUSH-01 — 効果でエリアに出たユニットも「ラッシュされた」扱い（ラッシュ記録を付ける）。
 * ルール: R-RUSH-22 — 効果でラッシュしたユニットにも「ラッシュしたとき」は発動し、
 * 「ラッシュされたとき」のカウンターも発動できる（通常ラッシュと同じ `emitUnitRushedAndFinalize`）。
 * ルール: R-RUSH-24 — 「このとき出したユニットの効果は発動しない」効果は `silent` を付ける
 * （出たユニット自身の効果と「可能ならバトルエリアに置く」だけを止める）。
 * ルール: R-RUSH-30 — 窓は「ラッシュしたとき」の効果をすべて終えてから開く。
 *
 * 複数体を出した場合は出した順に処理する。先に解決すべき操作待ち（選択・カウンター窓など）が
 * あれば残りは `effectRushTriggerQueue` に積み、操作待ちが解けた時点（applyAction の後処理）で続ける。
 */
export function finalizeEffectRush(
  state: GameState,
  rusherPlayerId: PlayerId,
  rushedInstanceIds: string[],
  phasePlayerId: PlayerId,
  options: { silent?: boolean } = {},
): RushEffectOutcome {
  let owner = state.players[rusherPlayerId];
  for (const instanceId of rushedInstanceIds) {
    owner = rk12HoldOnRush(state, markRushedThisTurn(owner, instanceId), instanceId);
  }
  const marked: GameState = {
    ...state,
    ...updatePlayer(state, rusherPlayerId, owner),
    effectRushTriggerQueue: [
      ...(state.effectRushTriggerQueue ?? []),
      ...rushedInstanceIds.map(
        (instanceId): EffectRushTrigger => ({
          rusherPlayerId,
          instanceId,
          phasePlayerId,
          ...(options.silent ? { silent: true } : {}),
        }),
      ),
    ],
  };
  return drainEffectRushTriggers(marked);
}

/** 先頭に並んだ同じユニットの otherRushSteps の後ろに entry を入れる。 */
function insertAfterOtherRushSteps(queue: EffectRushTrigger[], instanceId: string, entry: EffectRushTrigger): EffectRushTrigger[] {
  let i = 0;
  while (i < queue.length && queue[i]!.otherRushSteps && queue[i]!.instanceId === instanceId) i += 1;
  return [...queue.slice(0, i), entry, ...queue.slice(i)];
}

/**
 * ラッシュエリアを経ずに効果でバトルエリアに出たユニットの「ラッシュしたとき」（自身の効果と、ほかのカードの効果）。
 * 直接バトルエリアに出てもラッシュされたユニット（R-RUSH-01・R-RUSH-02。grnrngr/faq-card-1 RS-009 Q2）なので、ラッシュエリアに出たときと
 * 同じ効果が発動する（R-RUSH-22。atwiki/page-1748 カード評価「ラッシュしたときの効果・バトルエリアに出たときの効果を含め、置き換え先の
 * 効果はいずれも使用可能」）。そのあと「ラッシュされたとき」（ほかのカードの効果 → 敵軍のモーフ → カウンター）の窓を開く。
 * 2026-12-29 報告（?s=PpAAhnZk）の横展開: ここでは超電子レーダー・サイカッター・ガタックバルカン・モーフ・カウンターだけを個別に
 * 呼んでいて、RK-160・RK-293・RM-028・RS-299・RS-318・XG1-055・XG7-018 等が、カメンライド等で出たユニットに反応しなかった。
 */
function resolveOnRushInBattleArea(state: GameState, head: EffectRushTrigger): RushEffectOutcome {
  const { rusherPlayerId, instanceId, phasePlayerId } = head;
  const found = findInZone(state.players[rusherPlayerId], "battle", instanceId);
  let next = state;
  const logs: string[] = [];
  if (found) {
    next = { ...next, rushedBpSnapshot: { instanceId, bp: effectiveBp(next, rusherPlayerId, found.card) } };
    // 出した側の「アタック／ストライク」の窓（pendingBattleEntry）は、処理の間だけ外す（drainEffectRushTriggers と同じ）。
    const { pendingBattleEntry: entry, deferredBattleEntry: deferred } = next;
    const result = applyOnRushUnitEffects({ ...next, pendingBattleEntry: undefined, deferredBattleEntry: undefined }, rusherPlayerId, instanceId, phasePlayerId, "battle", {
      suppressSelfEffects: head.silent === true,
      viaEffect: true,
    });
    logs.push(...result.logs);
    next = {
      ...result.state,
      pendingBattleEntry: result.state.pendingBattleEntry ?? entry,
      deferredBattleEntry: result.state.deferredBattleEntry ?? deferred,
    };
  }
  return {
    state: {
      ...next,
      effectRushTriggerQueue: insertAfterOtherRushSteps(next.effectRushTriggerQueue ?? [], instanceId, {
        rusherPlayerId,
        instanceId,
        phasePlayerId,
        windowOnly: true,
        battleEntry: true,
      }),
    },
    logs,
  };
}

/**
 * カードの処理の途中でバトルエリアに置いたユニット（XG6-005【マジカルショータイム】の置き換え）の「ラッシュしたとき」を、その場で行う。
 * 「ラッシュされたとき」の窓は、そのカードの処理のあとで開く。ラッシュした記録を付けるので、アクションの後処理（core/applyAction.ts
 * settleEffectRushes）では行わない（自身の「ラッシュしたとき」を別に行うと2回働く。2026-12-30）。
 */
export function rushIntoBattleArea(state: GameState, rusherPlayerId: PlayerId, instanceId: string, phasePlayerId: PlayerId): RushEffectOutcome {
  const marked = { ...state, ...updatePlayer(state, rusherPlayerId, rk12HoldOnRush(state, markRushedThisTurn(state.players[rusherPlayerId], instanceId), instanceId)) };
  return resolveOnRushInBattleArea(marked, { rusherPlayerId, instanceId, phasePlayerId, battleEntry: true });
}

/**
 * これから始まる反応（モーフの置き換え・「ラッシュされたとき」の誘発）が選択で止まっても、同じ効果で続けてラッシュされたユニット
 * （RS-284【スワンウィング】の2体目以降等）の処理が追い越さないよう、いま積まれている分に印を付ける。
 * 同じ効果でまだ出している途中のユニット（pendingEffectRush）と、途中のバトル進入の残り（deferredBattleEntry）も同じ。ラッシュの処理は1体ずつで、
 * 反応の中で発動した効果（出たユニットの「バトルエリアに出たとき」等）をすべて終えてから次へ進む（R-TIME-04）。
 * 2027-01-02 報告（?s=9LdbWAQ4）: 1体目へのモーフで出たキバの効果の途中で、2体目へのモーフの選択が先に開き、残りの効果が消えていた。
 */
export function holdQueuedRushTriggers(state: GameState): GameState {
  const { effectRushTriggerQueue: queue, pendingEffectRush: rush, deferredBattleEntry: entry } = state;
  const depth = reactionDepth(state);
  const hold = <T extends { afterReactionDepth?: number }>(t: T): T => (t.afterReactionDepth !== undefined ? t : { ...t, afterReactionDepth: depth });
  return { ...state, ...(queue ? { effectRushTriggerQueue: queue.map(hold) } : {}), ...(rush ? { pendingEffectRush: hold(rush) } : {}), ...(entry ? { deferredBattleEntry: hold(entry) } : {}) };
}

/** いま終えていない反応より前から待っているもの（その反応を終えるまで進めない）か。 */
export function heldByRushReaction(state: GameState, waiting: { afterReactionDepth?: number }): boolean {
  return waiting.afterReactionDepth !== undefined && reactionDepth(state) > waiting.afterReactionDepth;
}

/** 終わっていないラッシュへの反応の数（入れ子の深さ）。 */
function reactionDepth(state: GameState): number {
  let depth = 0;
  for (let m = state.deferredMorphContinuation; m; m = m.outer) depth += 1;
  for (let r = state.deferredRushReaction; r; r = r.outer) depth += 1;
  return depth;
}

/** 次に処理できる効果ラッシュの誘発の位置（なければ -1）。反応の途中は、その反応の中で積まれた分だけを処理する。 */
export function nextRushTriggerIndex(state: GameState): number {
  return (state.effectRushTriggerQueue ?? []).findIndex((t) => !heldByRushReaction(state, t));
}

/** 積まれた効果ラッシュの誘発を、操作待ちが無い間だけ順に処理する。 */
export function drainEffectRushTriggers(state: GameState): RushEffectOutcome {
  let nextState = state;
  const logs: string[] = [];
  for (let guard = 0; guard < 32; guard += 1) {
    const queue = nextState.effectRushTriggerQueue ?? [];
    if (queue.length === 0) break;
    if (hasPendingPromptBlockingEffectRush(nextState)) break;
    const at = nextRushTriggerIndex(nextState);
    if (at < 0) break;
    const head = queue[at]!;
    const rest = queue.filter((_, i) => i !== at);
    nextState = {
      ...nextState,
      effectRushTriggerQueue: rest.length > 0 ? rest : undefined,
    };
    if (head.otherRushSteps) {
      const resumed = runDeferredOtherRushSteps(nextState, { ...head, otherRushSteps: head.otherRushSteps });
      nextState = resumed.state;
      logs.push(...resumed.logs);
      continue;
    }
    if (head.battleEntry && !head.windowOnly) {
      const resolved = resolveOnRushInBattleArea(nextState, head);
      nextState = resolved.state;
      logs.push(...resolved.logs);
      continue;
    }
    // 「ラッシュしたとき」の選択の間にラッシュされたユニットが場を離れても、ラッシュされた事実は残る。ほかのカードの
    // 「ラッシュされたとき」（XG7-018【影武者】等）・モーフ・カウンターは発動する（rules/rushedUnitView.ts。R-KW-MORPH-03）。
    // 同時にラッシュされたユニット（RS-284【スワンウィング】の2体目以降等）が、自分の番の前に先の処理で場を離れたときも同じ。
    if (head.windowOnly || !findInZone(nextState.players[head.rusherPlayerId], "rush", head.instanceId)) {
      nextState = openRushReactionWindows(
        nextState,
        head.rusherPlayerId,
        head.instanceId,
        head.phasePlayerId,
      ).state;
      continue;
    }
    // バトルエリアに出たユニットのアタック／ストライク選択待ち（pendingBattleEntry）はイベント解決を
    // 止めるが、「バトルエリアに出たとき」の効果で出したユニットの誘発はその前に解決する。
    const parkedEntry = nextState.pendingBattleEntry;
    const parkedDeferred = nextState.deferredBattleEntry;
    const result = emitUnitRushedAndFinalize(
      parkedEntry || parkedDeferred
        ? { ...nextState, pendingBattleEntry: undefined, deferredBattleEntry: undefined }
        : nextState,
      head.rusherPlayerId,
      head.instanceId,
      head.phasePlayerId,
      { silent: head.silent, viaEffect: true },
    );
    nextState = result.state;
    if (parkedEntry && !nextState.pendingBattleEntry) {
      nextState = { ...nextState, pendingBattleEntry: parkedEntry };
    }
    if (parkedDeferred && !nextState.deferredBattleEntry) {
      nextState = { ...nextState, deferredBattleEntry: parkedDeferred };
    }
    logs.push(...result.logs);
    if (!head.silent) {
      // ルール: R-RUSH-22 — 効果で出したレッドレーサーも「ラッシュするとき可能ならバトルエリアに置く」に従う。
      // 操作待ち（「ラッシュしたとき」の選択など）があれば、それが終わってから置く（deferredAutoBattleEntry）。
      nextState = applyAutoBattleEntryOnRushHook(nextState, head.rusherPlayerId, head.instanceId);
    }
  }
  if (nextState.effectRushTriggerQueue && nextState.effectRushTriggerQueue.length === 0) {
    nextState = { ...nextState, effectRushTriggerQueue: undefined };
  }
  return { state: nextState, logs };
}

/**
 * 遅らせていた「ラッシュされたとき」の反応（モーフ・カウンター）を、操作待ちがなくなった時点で開く。
 */
export function openDeferredRushReaction(state: GameState): GameState {
  const deferred = state.deferredRushReaction;
  if (!deferred || hasPendingPromptBlockingEffectRush(state)) return state;
  const cleared: GameState = { ...state, deferredRushReaction: deferred.outer };
  // 先に解決した「ラッシュされたとき」（XG2-063【鬼幻術・鬼火】・RK-160【ナノロボット散布実験】等）でラッシュされたユニットが
  // 場を離れても、モーフ・カウンターは発動できる（R-KW-MORPH-03・atwiki/page-1294 A6・page-424 Q12）。
  const withMorph = openMorphReactionWindow(
    { ...cleared, activePlayer: deferred.phasePlayerId },
    deferred.rusherPlayerId,
    deferred.rushedInstanceId,
    deferred.phasePlayerId,
  );
  if (withMorph.pendingMorph || withMorph.pendingEffectChoice) return withMorph;
  return openRushCounterWindow(
    withMorph,
    deferred.rusherPlayerId,
    deferred.rushedInstanceId,
    deferred.phasePlayerId,
  );
}
