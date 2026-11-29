/**
 * いちばん外側の操作の間に「撃破」として場を離れたユニット（rules/leaveEffects.ts resolveUnitLeftZoneEffectsImpl が記録する）。
 * 効果の結果のログ（log/effectResult.ts）で、捨札への移動が撃破か（「撃破した」）、ただ捨札に置いただけかを分ける。
 * core/applyAction.ts がいちばん外側の操作を始めるたびに空にする。
 */
let destroyed = new Set<string>();

export function resetDestroyTracker(): void {
  if (destroyed.size > 0) destroyed = new Set();
}

export function noteDestroyedForLog(instanceId: string): void {
  destroyed.add(instanceId);
}

export function destroyedInThisAction(): ReadonlySet<string> {
  return destroyed;
}
