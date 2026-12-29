import { describe, expect, it } from "vitest";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { cardsOfPart } from "./allTriggers";
import { checkOverlaps, PARTNER_WAYS, PARTNERS, type Tally } from "./simultaneousChoices";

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
      for (const way of PARTNER_WAYS) if (PARTNERS[way]!.length > 0) expect(tally.opened.get(way)?.size ?? 0, way).toBeGreaterThan(0);
    }, 240_000);
  });
}
