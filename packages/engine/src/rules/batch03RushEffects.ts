import { isSmallUnitOnField, isVehicleNow } from "./unitNow";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { unitSizeOf } from "../core/catalog";
import { updatePlayer } from "../core/helpers";

function isUnriddenSVehicle(
  state: GameState,
  playerId: PlayerId,
  vehicleInstanceId: string,
): boolean {
  const player = state.players[playerId];
  const card = player.rush.find((c) => c.instanceId === vehicleInstanceId);
  if (!card) return false;
  // ホールド状態の RK-280・RK-281（Sビークルとして扱う）も「Sビークル」（unitNow.ts isVehicleNow）。
  if (!isVehicleNow(state, playerId, card) || unitSizeOf(state.definitions, card) !== "S") return false;
  return !player.rush.some(
    (c) =>
      c.mountedOnInstanceId === vehicleInstanceId &&
      c.instanceId !== vehicleInstanceId,
  );
}

/** RS-387 緊急車両誘導: 未ライドSビークルを持ち主山札下へ（CPUは見た順で自動）。 */
export function applyPinkRaiderVehicleReturn(
  state: GameState,
  phasePlayerId: PlayerId,
): GameState {
  let next = state;
  for (const ownerId of ["player1", "player2"] as const) {
    const player = next.players[ownerId];
    const toReturn = player.rush.filter((c) =>
      isUnriddenSVehicle(next, ownerId, c.instanceId),
    );
    if (toReturn.length === 0) continue;

    const returnIds = new Set(toReturn.map((c) => c.instanceId));
    const rush = player.rush.filter((c) => !returnIds.has(c.instanceId));
    const deck = [...player.deck, ...toReturn];
    next = {
      ...next,
      ...updatePlayer(next, ownerId, { ...player, rush, deck }),
    };
  }
  return next;
}

/**
 * RS-576 マジフェニックス「※これをラッシュしたとき、ホールド状態の自軍Sユニットをすべてリリースしてもよい。」（atwiki）。
 * 「ユニット」は場（ラッシュエリア・バトルエリア）のユニットだけで、コマンドゾーンのカードは含まない（grnrngr FAQ）。
 * 通常は rules/legend1/set8NamedEffectsC.ts の確認つきの効果（rs576_release_held_s）が使われる。これは DSL の汎用キーワードの受け皿。
 */
export function releaseHeldSUnitCommands(
  state: GameState,
  playerId: PlayerId,
): GameState {
  const player = state.players[playerId];
  let changed = false;
  const release = (c: CardInstance): CardInstance => {
    if (!c.commandHeld || !isSmallUnitOnField(state, c)) return c;
    changed = true;
    const { commandHeld: _h, registerHeld: _r, ...rest } = c;
    return rest as CardInstance;
  };
  const rush = player.rush.map(release);
  const battle = player.battle.map(release);
  if (!changed) return state;
  return { ...state, ...updatePlayer(state, playerId, { ...player, rush, battle }) };
}
