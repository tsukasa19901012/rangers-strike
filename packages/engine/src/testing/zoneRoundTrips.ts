/**
 * 1つの操作の中で、あるゾーンを離れてから同じゾーンに戻ったカード・一度置かれてすぐ離れたカードを、移動の記録から拾う。
 *
 * 「置かれたとき」「離れたとき」を操作の前後の盤面の差で数えている処理は、こういうカードを見落とす（2026-12-23 RS-173 × RS-363 の報告）。
 */
import { recordedMovesOfAction } from "../log/effectScope";
import { lastZoneTransits } from "../rules/zoneTransits";
import type { GameState, PlayerId } from "../types/game";

export type RoundTrip = { instanceId: string; owner: PlayerId; zone: string; kind: "returned" | "passed"; path: string };

export function zoneRoundTrips(before: GameState, after: GameState): RoundTrip[] {
  const byCard = new Map<string, Array<{ owner: PlayerId; zone: string }>>();
  for (const m of recordedMovesOfAction()) {
    const path = byCard.get(m.instanceId);
    if (path) path.push(m.to);
    else byCard.set(m.instanceId, [m.from, m.to]);
  }
  const has = (s: GameState, owner: PlayerId, zone: string, id: string) =>
    ((s.players[owner] as unknown as Record<string, Array<{ instanceId: string }> | undefined>)[zone] ?? []).some((c) => c.instanceId === id);
  const out: RoundTrip[] = [];
  for (const [instanceId, path] of byCard) {
    if (path.length < 3) continue;
    // 試しに進めた盤面・使う間だけの仮置き（RS-325 マジチケット）の記録も入る。最後の場所が実際の場所と違うものは数えない。
    const last = path[path.length - 1]!;
    if (!has(after, last.owner, last.zone, instanceId)) continue;
    const seen = new Set<string>();
    path.forEach(({ owner, zone }, i) => {
      const key = `${owner}.${zone}`;
      if (seen.has(key)) return;
      seen.add(key);
      const was = has(before, owner, zone, instanceId);
      const is = has(after, owner, zone, instanceId);
      const left = path.slice(i + 1).some((p) => p.zone !== zone || p.owner !== owner);
      const full = path.map((p) => p.zone).join(">");
      if (was && is && left) out.push({ instanceId, owner, zone, kind: "returned", path: full });
      if (!was && !is && i > 0) out.push({ instanceId, owner, zone, kind: "passed", path: full });
    });
  }
  return out;
}

/** 前後の盤面を比べて「置かれた」「離れた」「出た」を数える効果があるゾーン。 */
const COUNTED_ZONES = new Set(["command", "discard", "power", "battle"]);

/**
 * 1つの操作の中で「離れて戻った」「置かれてすぐ離れた」「バトルエリアに出てすぐ離れた」のに、その印（rules/zoneTransits.ts）が付いていないカード。
 * 操作（applyAction）の直後に呼ぶ。
 */
export function unnotedTransits(before: GameState, after: GameState): string[] {
  const out: string[] = [];
  for (const r of zoneRoundTrips(before, after)) {
    if (!COUNTED_ZONES.has(r.zone) || (r.zone === "battle" && r.kind === "returned")) continue;
    // 捨札に置かれたことを数えるのは、ラッシュフェイズの XG4-007 と、手札から捨札に置かれたときの効果だけ。バトルで撃破されたカードを
    // 「捨札ではなく」別の場所に置く効果（RS-133・XG1-037 等）は、捨札を通す作りでも数えない。
    if (r.zone === "discard" && before.phase !== "rush" && !r.path.startsWith("hand>")) continue;
    const noted = lastZoneTransits().some(
      (t) => t.kind !== "power_count" && t.ownerId === r.owner && t.card.instanceId === r.instanceId && (t.kind !== "left" ? r.zone === "battle" : t.zone === r.zone),
    );
    if (noted) continue;
    const how = r.kind === "returned" ? "離れて戻った" : "通ってすぐ離れた";
    out.push(`${r.instanceId} が同じ操作の中で ${r.zone} を${how}（${r.path}）。rules/zoneTransits.ts の note〜 で印を付ける`);
  }
  return out;
}
