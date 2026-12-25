/**
 * バトルエリアに出たユニットの「バトルエリアに出たとき」が、出し方によらず処理されるかの見張り（applyAudit.setup.ts がカード別テスト全部で使う）。
 * 2026-12-26 報告: RK-022 ライダーパスで置き換えて出たユニットの「出たとき」が丸ごと処理されず、RS-504 獣人メレが発動しなかった。
 *
 *  - 合法手を1つ適用して新しくバトルエリアに出たユニットは、出たときの処理を済ませたか、順番を待っている
 *  - 同じユニットが2か所で待っていない（2度発動する）
 *  - 選択などの待ちが無くなったのに、順番待ちが残っていない
 */
import { rushedCardIsVehicle } from "../rules/unitNow";
import { lastZoneTransits } from "../rules/zoneTransits";
import type { GameState } from "../types/game";

const waitsForInput = (s: GameState) =>
  Object.entries(s).some(([k, v]) => /^(pending|deferred|rk10Deferred)/.test(k) && v != null && !(Array.isArray(v) && v.length === 0));

export function battleEntryProblems(before: GameState, after: GameState): string[] {
  if (after.winner) return [];
  const out: string[] = [];
  const queue = after.effectEnteredBattleQueue ?? [];
  const deferred = after.deferredBattleEntry;
  const handled = new Set(lastZoneTransits().flatMap((t) => (t.kind === "enter_effects" ? [t.card.instanceId] : [])));
  for (const pid of ["player1", "player2"] as const) {
    const was = new Set(before.players[pid].battle.map((c) => c.instanceId));
    for (const c of after.players[pid].battle) {
      const id = c.instanceId;
      if (was.has(id) || after.definitions[c.cardId]?.type !== "unit" || rushedCardIsVehicle(after, id)) continue;
      const waits = queue.some((e) => e.instanceId === id) || (deferred?.instanceId === id && !!deferred.resumeEnterBattle);
      if (!handled.has(id) && !waits) out.push(`${id} がバトルエリアに出たのに「バトルエリアに出たとき」を処理していない（rules/effectEnteredBattle.ts）`);
    }
  }
  const ids = [...queue.map((e) => e.instanceId), ...(deferred?.resumeEnterBattle ? [deferred.instanceId] : [])];
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length > 0) out.push(`${twice.join("・")} の「バトルエリアに出たとき」が2か所で待っている`);
  if (queue.length > 0 && !waitsForInput(after)) out.push(`${queue.map((e) => e.instanceId).join("・")} の「バトルエリアに出たとき」が、待つ選択がないのに残っている`);
  return out;
}
