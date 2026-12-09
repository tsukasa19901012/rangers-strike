/**
 * 後から「選べない」制約を足す効果（RK-016 ミラーワールド、「相手に選ばれない」を足す XG2-093・XG1-081・XG2-033・RS-464 等）が効いて、
 * 効果の選択の候補がなくなっても、どのカードの効果も固まらずに終わる（全カード）。
 * ユーザー報告（2026-12-08、共有盤面 awbi4unh）「CPUエラー」: XG2-071 仮面ライダーディエンドの強制の撃破の候補が、ミラーワールドの
 * ホールドを払えないギガゼールだけになり、合法手の skip_effect_choice が not_optional で断られて CPU が止まった。
 * 盤面は sweep/laterRestrictionBoards.ts。制約のない盤面で終わる効果が、制約を足した盤面でエラーになったら挙げる。
 * 修正前に止まったカードは cardSpec/laterRestrictionCards.test.ts で 1 枚ずつ確かめる。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type DriveResult, type Tweak } from "./effectBoard";
import { LATER_RESTRICTION_BOARDS } from "./laterRestrictionBoards";

/** そのカードの効果を、ラッシュ・バトルエリアに出たとき・起動・オペレーションの使い方ごとに進める。 */
export function runAllWays(d: CardDefinition, tweak: Tweak | undefined): [string, DriveResult][] {
  const out: [string, DriveResult][] = [];
  for (const policy of ["first", "last"] as const) {
    if (d.type === "operation") {
      out.push([`op/${policy}`, checkOperation(d, policy, undefined, tweak)]);
      continue;
    }
    out.push([`rush/${policy}`, checkOnRush(d, policy, undefined, tweak)]);
    out.push([`enter/${policy}`, checkEnterBattle(d, policy, undefined, tweak)]);
    for (const a of checkActivations(d, policy, tweak)) out.push([`act/${a.where}/${policy}`, a.outcome]);
  }
  return out;
}

describe("後から足した「選べない」制約で候補がなくなっても固まらない", () => {
  it("全カードの効果が制約を足した盤面でも終わる", async () => {
    const hits: string[] = [];
    const targets = [...allFieldCards, ...allOperations];
    for (const [i, d] of targets.entries()) {
      if (i % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
      const base = new Map(runAllWays(d, undefined));
      for (const [board, tweak] of Object.entries(LATER_RESTRICTION_BOARDS)) {
        for (const [k, r] of runAllWays(d, tweak)) {
          if (r.kind !== "error" || base.get(k)?.kind === "error") continue;
          hits.push(`${board} ${d.id} ${d.name} ${k}: ${r.why}`);
        }
      }
    }
    if (process.env.LATER_RESTRICTION_DUMP) (await import("node:fs")).writeFileSync(process.env.LATER_RESTRICTION_DUMP, hits.join("\n"));
    expect(hits).toEqual([]);
  }, 1_800_000);
});
