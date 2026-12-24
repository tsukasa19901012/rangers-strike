import type { GameState, PlayerId } from "../types/game";
import { openChargeInsteadOfBattle } from "./legend1/set7NamedEffectsB";
import { openXg2OnBattlePhaseStart } from "./xg2/xg2Effects";
import { openXg4BattlePhaseStart } from "./xg4/xg4Effects";
import { openXg5ConfineVentWindow } from "./xg5/xg5dEffects";

/**
 * バトルフェイズの開始（ラッシュフェイズを終えてバトルフェイズに進んだとき）。
 *
 * 「敵軍バトルフェイズ開始時」のカードは XG4-059 オートバジンVM・XG2-009 コンピュータードラゴン・XG5-064 コンファインベント。
 * RK-177 蜂女【催眠音波】の選択で中断したときも、選択のあとに同じ end_phase を続けてここを通る（道ごとに書いていたとき、蜂女の
 * あとは XG4-059 が抜けていた。2026-12-24）。
 *
 * RS-470 ギンガット【花の星獣】（バトルフェイズのかわりにチャージフェイズを行う）を先に確かめる。確かめている間は開始時の効果を待たせ、
 * バトルフェイズを行うと決まってから開く。チャージフェイズにしたら、バトルフェイズは始まらないので開かない（R-REPL-03）。
 */
export function beginBattlePhase(state: GameState, phasePlayerId: PlayerId): GameState {
  if (state.phase !== "battle") return state;
  const asked = openChargeInsteadOfBattle(state, phasePlayerId);
  if (asked !== state) return { ...asked, battlePhaseStartWaiting: { playerId: phasePlayerId, turn: state.turn } };
  return openBattlePhaseStartEffects(state, phasePlayerId);
}

/** 待たせていた開始時の効果を、操作待ちがなくなったら開く（core/applyAction.ts の後処理）。 */
export function resumeBattlePhaseStart(state: GameState): GameState {
  const waiting = state.battlePhaseStartWaiting;
  if (!waiting) return state;
  const cleared: GameState = { ...state, battlePhaseStartWaiting: undefined };
  if (state.phase !== "battle" || state.turn !== waiting.turn) return cleared;
  return openBattlePhaseStartEffects(cleared, waiting.playerId);
}

function openBattlePhaseStartEffects(state: GameState, phasePlayerId: PlayerId): GameState {
  let next = openXg4BattlePhaseStart(state, phasePlayerId);
  next = openXg2OnBattlePhaseStart(next, phasePlayerId);
  // カウンターの窓なので、場のカードの効果のあとに開く。
  return openXg5ConfineVentWindow(next, phasePlayerId);
}
