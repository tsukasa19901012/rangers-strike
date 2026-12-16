import { getCardDocument } from "./dslCatalog";

function zordRuleFor(cardId: string) {
  const doc = getCardDocument(cardId);
  return doc?.unnamedRules?.find((entry) => entry.kind === "zord");
}

/** CardDocument unnamedRules.zord から合体パートナーを解決（U4: registry のみ）。 */
export function resolveZordFusionPartnerIds(zordCardId: string): string[] {
  return zordRuleFor(zordCardId)?.partnerCardIds ?? [];
}

/**
 * 「X（または、A＋B＋…）」の代替素材: 枠番号 → かわりにそろえる枠の並び（RS-236 スーパーダイボウケン）。
 */
export function resolveZordFusionSlotAlternatives(zordCardId: string): Map<number, string[][]> {
  const map = new Map<number, string[][]>();
  for (const alt of zordRuleFor(zordCardId)?.partnerSlotAlternatives ?? []) {
    map.set(alt.slot, alt.slots);
  }
  return map;
}

/** 合体―行の各枠ごとに使える cardId。レガシーは 1 ID = 1 枠として扱う。 */
export function resolveZordFusionPartnerSlots(zordCardId: string): string[][] {
  const zordRule = zordRuleFor(zordCardId);
  if (zordRule?.partnerSlotCardIds?.length) {
    return zordRule.partnerSlotCardIds;
  }
  const flat = zordRule?.partnerCardIds ?? [];
  return flat.map((id) => [id]);
}

/**
 * 合体―行の組み合わせ（「X（または A＋B＋…）」の枠ごとに X か A・B…かを選んだもの）を、すべて枠の並びにして返す。
 * 「N体以上の合体が必要な」（XP-027 ダイノミッション）は、選んだ組み合わせの体数で決まる（RS-347 と同じ読み方。
 * grnrngr/faq-card-8 RS-565 Q1）。
 */
export function resolveZordFusionRoutes(zordCardId: string): string[][][] {
  const slots = resolveZordFusionPartnerSlots(zordCardId);
  if (slots.length === 0) return [];
  const alternatives = resolveZordFusionSlotAlternatives(zordCardId);
  let routes: string[][][] = [[]];
  for (const [i, slot] of slots.entries()) {
    const choices = [[slot], ...(alternatives.has(i) ? [alternatives.get(i)!] : [])];
    routes = routes.flatMap((r) => choices.map((c) => [...r, ...c]));
  }
  return routes;
}

/** 合体―行に表記された合体ユニットの枠すべて（「（または A＋B＋…）」の A・B…も含む。XP-006 侍合体「表記された合体ユニット」）。 */
export function resolveZordFusionPrintedSlots(zordCardId: string): string[][] {
  const alternatives = resolveZordFusionSlotAlternatives(zordCardId);
  return [...resolveZordFusionPartnerSlots(zordCardId), ...[...alternatives.values()].flat()];
}
