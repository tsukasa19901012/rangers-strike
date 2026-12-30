/**
 * 効果の選択の付加情報（`rm1Meta`・`rk13Meta`・`xg6Meta` など `…Meta`）のうち、選ぶ本人が見ている山札のカードを指す欄。
 * client-core text/labels.ts の choiceViewedDeckIds が窓に出す（RM-017 rm1Meta.topInstanceId、RK-270 rk13Meta.target、
 * XG6-045 xg6Meta.ids …）。対人戦の viewFor も、選ぶ本人にはこのカードの中身を渡す（2026-12-14 RM-017 オメデトロフィーで
 * 見たカードが対人戦で出なかった報告）。
 */
import type { PendingEffectChoice } from "../types/game";

export const VIEWED_META_KEYS: ReadonlySet<string> = new Set([
  "top", "topId", "topInstanceId", "revealedId", "revealedInstanceIds", "picked", "remainingIds", "target", "ids", "incomingInstanceId",
]);

/** 選択の `…Meta` の VIEWED_META_KEYS の欄にある文字列（instanceId の候補。山札にあるかは呼ぶ側で確かめる）。 */
export function choiceMetaViewedIds(choice: PendingEffectChoice): string[] {
  const ids: string[] = [];
  for (const [key, value] of Object.entries(choice as unknown as Record<string, unknown>)) {
    if (!key.endsWith("Meta") || !value || typeof value !== "object") continue;
    for (const [field, v] of Object.entries(value as Record<string, unknown>)) {
      if (!VIEWED_META_KEYS.has(field)) continue;
      for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string") ids.push(x);
    }
  }
  return ids;
}
