/**
 * RK-016 ミラーワールドで候補がすべて選べない強制の選択でも、固まらずに終わる（全カードの効果）。
 * ユーザー報告（2026-12-08、共有盤面 awbi4unh）「CPUエラー」: XG2-071 仮面ライダーディエンド【ディメンションシュート】の撃破
 * （強制・候補は敵軍 RK-119 ギガゼールだけ）が、ミラーワールド（ギガゼールを重ねた）のホールドを払えず選べなかった。合法手は
 * skip_effect_choice だけなのに、強制の選択なので not_optional で断られ、CPU が行動できなくなった（core/applyAction.ts）。
 *
 * 盤面: 敵軍（player2）のオペレーションに RK-016、その下に敵軍の場のユニットと同じカードを 6 枚ずつ重ねる（能力 6 つ＝コマンドを
 * 6 つホールドしなければ選べない。コマンドは最大 5 つなので必ず払えない）。どのカードの効果も、ミラーワールドのない盤面で終わるなら
 * この盤面でも終わる（エラーにならない）ことを見る。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type DriveResult, type Tweak } from "./effectBoard";

const mirrorWorld: Tweak = (s: GameState) => {
  const p2 = s.players.player2;
  const names = [...new Set([...p2.rush, ...p2.battle].map((c) => c.cardId))];
  const stacked = names.flatMap((id) => Array.from({ length: 6 }, () => mk(id)));
  return { ...s, players: { ...s.players, player2: { ...p2, operation: [...p2.operation, mk("RK-016", { stackedCards: stacked })] } } };
};

const runs = (d: (typeof allFieldCards)[number], tweak: Tweak | undefined): [string, DriveResult][] => {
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
};

describe("ミラーワールドで選べない強制の選択でも固まらない", () => {
  it("全カードの効果がミラーワールドの盤面でも終わる", async () => {
    const hits: string[] = [];
    const targets = [...allFieldCards, ...allOperations];
    for (const [i, d] of targets.entries()) {
      if (i % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
      const base = runs(d, undefined);
      const mirror = runs(d, mirrorWorld);
      for (const [k, r] of mirror) {
        if (r.kind !== "error") continue;
        const b = base.find(([bk]) => bk === k)?.[1];
        if (b?.kind === "error") continue;
        hits.push(`${d.id} ${d.name} ${k}: ${r.why}`);
      }
    }
    expect(hits).toEqual([]);
  }, 1_200_000);
});
