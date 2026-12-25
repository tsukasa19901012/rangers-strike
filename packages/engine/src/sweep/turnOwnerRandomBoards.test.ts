/**
 * 両軍のカードの組み合わせで、ターンが誤って切り替わらない（testing/randomTurns.ts）。
 *
 * 2026-12-25 ユーザー「誤ったターン切り替えが発生するパターンを他にも探して」。カードごとのテストでは通らない、自分の効果に相手の
 * カードが応答する組み合わせを、無作為の盤面で通す。
 */
import { describe, expect, it } from "vitest";
import { all, real } from "./rushBoard";
import { playRandomTurns, randomBoard, turnEndBoard } from "../testing/randomTurns";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";

const cards = all.filter(real);

describe("無作為の盤面で、ターンの持ち主が入れ替わらない", () => {
  it("いろいろなフェイズから", async () => {
    const problems: string[] = [];
    let steps = 0;
    for (let seed = 1; seed <= 250; seed++) {
      await yieldToEventLoop();
      const r = playRandomTurns(randomBoard(seed, cards[(seed * 37) % cards.length]));
      steps += r.steps;
      problems.push(...r.problems);
    }
    expect(steps).toBeGreaterThan(5000);
    expect(problems).toEqual([]);
  }, 600_000);

  it("「ターンを終えるとき」の効果に、相手の「場を離れたとき」等のカードが応答する", async () => {
    const problems: string[] = [];
    let steps = 0;
    for (let seed = 1; seed <= 500; seed++) {
      await yieldToEventLoop();
      const r = playRandomTurns(turnEndBoard(seed), { endFirst: true, maxSteps: 14 });
      steps += r.steps;
      problems.push(...r.problems);
    }
    expect(steps).toBeGreaterThan(3000);
    expect(problems).toEqual([]);
  }, 600_000);
});
