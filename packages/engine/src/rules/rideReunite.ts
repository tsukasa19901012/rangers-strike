/**
 * ライド中のユニットとビークルが、バトルエリアとラッシュエリアに分かれたままにならないようにする（行動のあとの後始末）。
 *
 * ライドしているユニットはビークルと1組で動く（rules/xg1/xg1aEffects.ts の returnBattleUnitToRush と同じ扱い）。効果ごとの移動の処理には
 * 組を見ないものが残っている（2026-12-11 報告: RS-003 バトルダンスでジェイクロッサーにライドしたブルービートを戻すと、ジェイクロッサーだけ
 * バトルエリアに残った）。そこで行動の前後を比べ、組の片方だけがバトルエリア⇔ラッシュエリアを移ったときは、もう片方も同じエリアに移す。
 * - ライドしているユニットだけが移った: ビークルをそのユニットの前に置く。
 * - ビークルだけが移った: ライドしているユニットをビークルの後に置く。
 * - 場を離れた側がある組（捨札など）はここでは扱わない（降りる処理は離れる処理の側）。
 */
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { patchPlayer } from "./playerPatches";

type FieldZone = "battle" | "rush";

function fieldZoneOf(state: GameState, playerId: PlayerId, instanceId: string): FieldZone | undefined {
  const p = state.players[playerId];
  if (p.battle.some((c) => c.instanceId === instanceId)) return "battle";
  if (p.rush.some((c) => c.instanceId === instanceId)) return "rush";
  return undefined;
}

function moveNextTo(state: GameState, playerId: PlayerId, movingId: string, anchorId: string, to: FieldZone, place: "before" | "after"): GameState {
  return patchPlayer(state, playerId, (p) => {
    const from: FieldZone = to === "battle" ? "rush" : "battle";
    const card = p[from].find((c) => c.instanceId === movingId);
    if (!card) return p;
    const target = p[to].filter((c) => c.instanceId !== movingId);
    const at = target.findIndex((c) => c.instanceId === anchorId);
    const index = at < 0 ? target.length : place === "before" ? at : at + 1;
    const placed: CardInstance[] = [...target.slice(0, index), card, ...target.slice(index)];
    return { ...p, [from]: p[from].filter((c) => c.instanceId !== movingId), [to]: placed };
  });
}

export function reuniteSplitRides(prev: GameState, next: GameState): GameState {
  let out = next;
  for (const playerId of ["player1", "player2"] as const) {
    const p = out.players[playerId];
    const riders = [...p.battle, ...p.rush].filter((c) => c.mountedOnInstanceId);
    for (const rider of riders) {
      const vehicleId = rider.mountedOnInstanceId!;
      const riderZone = fieldZoneOf(out, playerId, rider.instanceId);
      const vehicleZone = fieldZoneOf(out, playerId, vehicleId);
      if (!riderZone || !vehicleZone || riderZone === vehicleZone) continue;
      const riderMoved = fieldZoneOf(prev, playerId, rider.instanceId) !== riderZone;
      const vehicleMoved = fieldZoneOf(prev, playerId, vehicleId) !== vehicleZone;
      out =
        vehicleMoved && !riderMoved
          ? moveNextTo(out, playerId, rider.instanceId, vehicleId, vehicleZone, "after")
          : moveNextTo(out, playerId, vehicleId, rider.instanceId, riderZone, "before");
    }
  }
  return out;
}
