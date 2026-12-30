import { settleUnitSizes } from "../rules/sizeSync";
import type { GameState, PlayerId } from "../types/game";
import type { ZoneName } from "../types/game";
import { noteLeftBattle } from "../rules/zoneTransits";
import { withSyncedEffectStack } from "../rules/effectStack";
import { buildUnitLeftZoneEvent } from "./builders";
import { getEngineEventDispatcher } from "./globalDispatcher";

/** 1回の操作の間に「ユニットでなくなった」イベントを出したカード（rules/leaveAudit.ts が集める）。 */
let leaveSink: Set<string> | null = null;
export function collectLeaveEvents<T>(fn: () => T): { value: T; emitted: Set<string> } {
  const prev = leaveSink;
  const emitted = new Set<string>();
  leaveSink = emitted;
  try {
    return { value: fn(), emitted };
  } finally {
    if (prev) for (const id of emitted) prev.add(id);
    leaveSink = prev;
  }
}

/** いま集めている、この操作で「ユニットでなくなった」イベントを出したカード（集めていなければ null）。 */
export function leaveEventsSoFar(): ReadonlySet<string> | null {
  return leaveSink;
}

export function emitUnitLeftZoneAndResolve(
  state: GameState,
  input: {
    ownerPlayerId: PlayerId;
    instanceId: string;
    cardId: string;
    fromZone: "rush" | "battle";
    toZone: ZoneName;
    phasePlayerId: PlayerId;
    /** ルール: R-DESTROY-02 — 撃破による移動か（省略時は捨札への移動を撃破とみなす）。 */
    destroyed?: boolean;
    /** バトルによる撃破のとき、バトルの相手（RS-453【激怒斬り】）。 */
    battleOpponentInstanceId?: string;
  },
): { state: GameState; logs: string[] } {
  leaveSink?.add(input.instanceId);
  // バトルエリアに出てすぐ離れたユニットも「出た」と数える（rules/zoneTransits.ts enteredBattleAndLeft）。
  const noted = input.fromZone === "battle" ? noteLeftBattle(state, input.ownerPlayerId, input) : state;
  // 場を離れたことで変わるほかのユニットのサイズ（「Lユニットがあれば、これはLユニットになる」等）を、離れたときの処理の前に合わせる。
  const settled = settleUnitSizes(noted);
  const event = buildUnitLeftZoneEvent({
    state: settled,
    phasePlayerId: input.phasePlayerId,
    ownerPlayerId: input.ownerPlayerId,
    instanceId: input.instanceId,
    cardId: input.cardId,
    fromZone: input.fromZone,
    toZone: input.toZone,
    destroyed: input.destroyed,
    battleOpponentInstanceId: input.battleOpponentInstanceId,
  });
  const outcome = getEngineEventDispatcher().dispatch(event, settled);
  return {
    state: withSyncedEffectStack(outcome.state),
    logs: outcome.logs ?? [],
  };
}
