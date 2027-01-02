import { describe, expect, it } from "vitest";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { rushingCards } from "./effectRushWatch";
import { enteredReleased } from "./heldOnRushWatch";

const TIMEOUT = 240_000;

/** ホールド状態で置くユニットは、どの効果で出てもホールド状態になる（見ることは heldOnRushWatch.ts）。 */
export function describeHeldOnRush(part: number, parts: number): void {
  describe(`「※これはラッシュするとき、可能ならホールド状態で置く。」（全カード ${part + 1}/${parts}）`, () => {
    it("どのカードの効果で出ても、ホールド状態で出る", async () => {
      const problems: string[] = [];
      const seen = { entered: 0 };
      for (const card of rushingCards.filter((_, i) => i % parts === part)) {
        for (const policy of ["first", "last"] as const) {
          await yieldToEventLoop();
          problems.push(...enteredReleased(card, policy, seen).map((x) => `${card.id} ${card.name}［${policy}］ ${x}`));
        }
      }
      expect(problems).toEqual([]);
      expect(seen.entered).toBeGreaterThan(600 / parts);
    }, TIMEOUT);
  });
}
