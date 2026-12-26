// どんな出し方でも「自軍ユニットがバトルエリアに出たとき」がちょうど1回発動することを全カードで見る（盤面と数え方は enterBattleBoard.ts）。
import { describe, expect, it } from "vitest";
import { addMele, breathe, counter, enterTally, TIMEOUT, type Count } from "./enterBattleBoard";
import { allEffectUnits, allFieldCards, allOperations, checkActivations, checkOnRush, checkOperation, hasOnRushTrigger } from "./effectBoard";
import { checkAttack, checkDestroyed, checkTurnEnd } from "./triggerBoard";

describe("どの出し方でも RS-504 獣人メレ【臨獣カメレオン拳】がユニット1体につき1回発動する（R-REPL-04・R-TIME-08）", () => {
  const { tally, judge, run } = enterTally();

  it("ラッシュしたとき", () => run("rush", allEffectUnits.filter(hasOnRushTrigger), (c, p, probe) => checkOnRush(c, p, undefined, addMele, probe)), TIMEOUT);
  it("オペレーション", () => run("operation", allOperations, (c, p, probe) => checkOperation(c, p, undefined, addMele, probe)), TIMEOUT);
  it("撃破されたとき", () => run("destroyed", allFieldCards, (c, p, probe) => checkDestroyed(c, p, undefined, addMele, probe)), TIMEOUT);
  it("ターンを終えるとき", () =>
    run("turnEnd", allFieldCards.filter((c) => /ターンを終える/.test((c.text ?? "").normalize("NFKC"))), (c, p, probe) => checkTurnEnd(c, p, "battle", addMele, probe)), TIMEOUT);
  it("アタックするとき", () =>
    run("attack", allEffectUnits.filter((c) => /アタック/.test((c.text ?? "").normalize("NFKC"))), (c, p, probe) => checkAttack(c, p, addMele, probe)), TIMEOUT);
  it("起動効果", async () => {
    tally.problems = [];
    for (const card of allFieldCards) {
      for (const policy of ["first", "last"] as const) {
        const counts: Count[] = [];
        const results = checkActivations(card, policy, addMele, () => {
          const { count, probe } = counter();
          counts.push(count);
          return probe;
        });
        results.forEach((r, i) => judge(`${card.id} activate ${r.where}/${policy}`, counts[i]!, r.outcome));
      }
      await breathe();
    }
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  // ここで見るのは主に「出ていないのに発動しない」こと（撃破の続きを「出た」と数え間違えた: RS-505 等）。
  it("出し方を十分な数見た", () => {
    console.log(`enter sweep: ${tally.entries} entries from ${tally.byCard.size} cards`);
    expect(tally.byCard.size).toBeGreaterThanOrEqual(5);
  });
});
