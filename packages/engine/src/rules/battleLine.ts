import type { CardInstance } from "../types/game";

/** バトル左隣が vehicle で、右隣ユニットがまだその vehicle にライド中。 */
export function isRiddenVehiclePair(battle: CardInstance[], vehicleIndex: number): boolean {
  const vehicle = battle[vehicleIndex];
  const rider = battle[vehicleIndex + 1];
  return (
    !!vehicle &&
    !!rider &&
    rider.mountedOnInstanceId === vehicle.instanceId
  );
}

/** ライド中ビークル＋ライダーは1コンボ枠として数える。 */
export function countLogicalBattleSlots(battle: CardInstance[]): number {
  let count = 0;
  let i = 0;
  while (i < battle.length) {
    if (isRiddenVehiclePair(battle, i)) {
      count += 1;
      i += 2;
    } else {
      count += 1;
      i += 1;
    }
  }
  return count;
}

export function logicalBattlePosition(
  battle: CardInstance[],
  instanceId: string,
): number | null {
  let slot = 0;
  let i = 0;
  while (i < battle.length) {
    slot += 1;
    if (isRiddenVehiclePair(battle, i)) {
      const vehicle = battle[i]!;
      const rider = battle[i + 1]!;
      if (vehicle.instanceId === instanceId || rider.instanceId === instanceId) {
        return slot;
      }
      i += 2;
    } else {
      const card = battle[i]!;
      if (card.instanceId === instanceId) return slot;
      i += 1;
    }
  }
  return null;
}

/** バトルエリアの最後の並び（ライド中の組は1つ）にいるか。 */
export function isInLastBattleSlot(battle: CardInstance[], instanceId: string): boolean {
  const position = logicalBattlePosition(battle, instanceId);
  return position !== null && position === countLogicalBattleSlots(battle);
}

/**
 * バトルエリアで隣り合うカード（左右）。ライド中のビークルとユニットは1つの並びなので、
 * ライドしているユニット自身のビークルは隣に数えず、隣の並びがライド中の組なら乗っているユニットを返す。
 */
export function battleNeighbors(
  battle: CardInstance[],
  instanceId: string,
): { left?: CardInstance; right?: CardInstance } {
  const slots: CardInstance[][] = [];
  for (let i = 0; i < battle.length; ) {
    const size = isRiddenVehiclePair(battle, i) ? 2 : 1;
    slots.push(battle.slice(i, i + size));
    i += size;
  }
  const at = slots.findIndex((slot) => slot.some((c) => c.instanceId === instanceId));
  if (at < 0) return {};
  return { left: slots[at - 1]?.at(-1), right: slots[at + 1]?.at(-1) };
}
