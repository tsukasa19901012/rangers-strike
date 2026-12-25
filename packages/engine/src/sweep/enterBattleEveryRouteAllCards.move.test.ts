// どんな出し方でも「自軍ユニットがバトルエリアに出たとき」がちょうど1回発動することを全カードで見る（盤面と数え方は enterBattleBoard.ts）。
import { describe, expect, it } from "vitest";
import { addMele, enterTally, TIMEOUT } from "./enterBattleBoard";
import { allEffectUnits, checkEnterBattle } from "./effectBoard";
import { checkNumberCombo } from "./triggerBoard";

describe("どの出し方でも RS-504 獣人メレ【臨獣カメレオン拳】がユニット1体につき1回発動する（R-REPL-04・R-TIME-08）", () => {
  const { tally, run } = enterTally();

  it("バトルエリアに出る", () => run("enter", allEffectUnits, (c, p, probe) => checkEnterBattle(c, p, undefined, addMele, probe)), TIMEOUT);
  it("ナンバーコンビネーション", () => run("nc", allEffectUnits.filter((c) => Number(c.comboNumber) > 0), (c, p, probe) => checkNumberCombo(c, p, addMele, probe)), TIMEOUT);

  it("出し方を十分な数見た", () => {
    console.log(`enter sweep: ${tally.entries} entries from ${tally.byCard.size} cards`);
    expect(tally.byCard.size).toBeGreaterThan(100);
  });
});
