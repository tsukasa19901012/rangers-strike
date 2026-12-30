import { describe, expect, it } from "vitest";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { cardsOfPart, type Way } from "./allTriggers";
import { checkOverlaps, PARTNER_WAYS, type Tally } from "./simultaneousChoices";

/** 選択を開くカードが全部で20枚に満たず、分けると1枚も入らないことがあるきっかけ。 */
const RARE_WAYS: readonly Way[] = ["end", "effEnter"];

/**
 * 選択を開く全カードで、同じときに別のカードの選択が重なっても、選ぶ窓が消えない・勝手に決まらない（simultaneousChoices.ts）。
 * 2026-12-30 にこの確認で見つけた漏れは cardSpec/simultaneousChoiceLeaks.test.ts でカードごとに固定している。
 */
export function simultaneousChoicesSuite(part: number, parts: number): void {
  describe(`選択が重なっても、選ぶ窓が消えない（全カード ${part + 1}/${parts}）`, () => {
    it("ほかのカードの選択が同じときに開いても、自分の選択が1つも減らない", async () => {
      const tally: Tally = { opened: new Map(), overlapped: 0, lost: [] };
      for (const card of cardsOfPart(part, parts)) {
        await yieldToEventLoop();
        checkOverlaps(card, PARTNER_WAYS, tally);
      }
      expect(tally.lost.map((l) => `${l.card.id} ${l.card.name}（${l.way}）× ${l.partner.id}: ${l.missing.join("・")} が開かない`)).toEqual([]);
      // 重なりを作れなくなって素通りしていないか（4つに分けたとき、1つあたり約 500 通り）。
      expect(tally.overlapped).toBeGreaterThan(300);
      const opened = (way: Way) => tally.opened.get(way)?.size ?? 0;
      for (const way of PARTNER_WAYS) if (!RARE_WAYS.includes(way)) expect(opened(way), way).toBeGreaterThan(0);
      expect(RARE_WAYS.reduce((n, way) => n + opened(way), 0)).toBeGreaterThan(0);
    }, 240_000);
  });
}
