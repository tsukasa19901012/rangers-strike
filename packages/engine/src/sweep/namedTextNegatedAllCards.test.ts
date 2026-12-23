/** RS-497 キリカゲがいる間、効果名を持つテキストは何もしない（全カード）。盤面と確かめ方は sweep/namedTextNegatedBoards.ts。 */
import { describe, expect, it } from "vitest";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { HINDERED, hindranceProblems } from "./namedTextNegatedBoards";

const PARTS = 8;

describe("RS-497【変身の妨害】× 効果名を持つテキスト（全カード）", () => {
  it("対象のカードがある", () => {
    expect(HINDERED.length).toBeGreaterThan(200);
  });
  for (let part = 0; part < PARTS; part++) {
    it(`キリカゲがいる間、本文の無いユニットと同じ（${part + 1}/${PARTS}）`, async () => {
      await yieldToEventLoop();
      expect(hindranceProblems(part, PARTS)).toEqual([]);
    }, 120_000);
  }
});
