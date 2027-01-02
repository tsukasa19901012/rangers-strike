import type { CardInstance, EnterBattleResumeFrom, GameState, PlayerId } from "../types/game";
import type { ComboOutcome } from "../rules/comboTypes";
import { buildUnitEnteredBattleEvent } from "./builders";
import { shouldStopEventResolution } from "./blocking";
import { EventQueue } from "./EventQueue";
import { getEngineEventDispatcher } from "./globalDispatcher";
import { resolveUntilBlocked } from "./EventResolver";
import { keepTurnPlayer, turnPlayerOf } from "../core/helpers";
import { settleUnitSizes } from "../rules/sizeSync";
import { noteEnteredBattle, noteEnterHandled } from "../rules/zoneTransits";

export function emitUnitEnteredBattleEffects(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  battlePosition: number,
  options?: {
    battleBeforeEnter?: CardInstance[];
    rideOff?: boolean;
    resumeFrom?: EnterBattleResumeFrom;
  },
): ComboOutcome {
  // 出たこと・ライドしたことで変わるサイズを、「出たとき」の処理の前に合わせる。
  state = settleUnitSizes(state);
  card = state.players[playerId].battle.find((c) => c.instanceId === card.instanceId) ?? card;
  const battleBeforeEnterInstanceIds =
    options?.battleBeforeEnter?.map((c) => c.instanceId) ??
    state.players[playerId].battle
      .filter((c) => c.instanceId !== card.instanceId)
      .map((c) => c.instanceId);

  const queue = new EventQueue();
  queue.enqueue(
    buildUnitEnteredBattleEvent({
      state,
      phasePlayerId: playerId,
      playerId,
      instanceId: card.instanceId,
      cardId: card.cardId,
      battlePosition,
      battleBeforeEnterInstanceIds,
      rideOff: options?.rideOff,
      resumeFrom: options?.resumeFrom,
    }),
  );

  // このあとの効果で同じアクションの中で場を離れても「出た」ことは変わらない（RK-157 バットイマジンの※等）。
  // 先に止まっていて1つも処理しないとき（events/blocking.ts）は、済んだ印を付けない（testing/battleEntryAudit.ts が見つける）。
  const entered = noteEnteredBattle(state, playerId, card);
  const noted = shouldStopEventResolution(entered) ? entered : noteEnterHandled(entered, "enter_effects", playerId, card);
  const resolved = resolveUntilBlocked(noted, queue, getEngineEventDispatcher());
  return {
    // 相手のターンに出たユニットの効果でも、ターンは移らない。
    state: keepTurnPlayer(resolved.state, turnPlayerOf(state)),
    logs: resolved.logs,
    enterResumeFrom: resolved.enterResumeFrom,
  };
}
