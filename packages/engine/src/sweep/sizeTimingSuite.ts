/**
 * 1つの操作の中でサイズが変わったあとの処理が、変わったあとのサイズを見るか（sizeTiming.ts）を、文面でサイズを見る全カードで比べる。
 * 時間がかかるので sizeTimingRest.partN.test.ts に分け、CI の engine-sim `sources` で回す。
 */
import { describe, expect, it } from "vitest";
import { settleUnitSizes } from "../rules/sizeSync";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { allCards, cardsOfPart, type Way } from "./allTriggers";
import { compareObserver, compareSizeTiming, EVENTS, useSettle } from "./sizeTiming";

const TIMEOUT = 1_800_000;
/** 文面でサイズを見るカード（サイズを見ないカードの処理は、場のサイズが変わっても変わらない）。 */
export const SIZED_CARDS = allCards.filter((d) => /[SML]ユニット/.test((d.text ?? "").normalize("NFKC")));
/** 比べた盤面の数の下限（全カードの合計。組ごとのばらつきがあるので、実際の数の半分ほど）。 */
const MIN_COMPARED = { arrive: 200, leave: 400 } as const;
const LAST_WAYS: ReadonlySet<Way> = new Set(["rush", "enter", "act", "op", "destroyed"]);

export function sizeTimingSuite(part: number, parts: number): void {
  useSettle(settleUnitSizes);
  const cards = cardsOfPart(part, parts, SIZED_CARDS);

  describe(`操作の途中で変わったサイズを見る（${part + 1}/${parts}）`, () => {
    it("対象のカードの数", () => {
      expect(SIZED_CARDS.length).toBeGreaterThan(700);
    });

    for (const [direction, label] of [
      ["arrive", "カードの効果で L ユニットが出たあと、「Lユニットがあれば」のユニットは L ユニット"],
      ["leave", "カードの効果で L ユニットがいなくなったあと、「Lユニットがあれば」のユニットは S ユニット"],
    ] as const) {
      it(label, async () => {
        const bad: string[] = [];
        let compared = 0;
        for (const card of cards) {
          await yieldToEventLoop();
          for (const r of [compareSizeTiming(card, direction, "first"), compareSizeTiming(card, direction, "last", LAST_WAYS)]) {
            compared += r.compared;
            bad.push(...r.diffs);
          }
        }
        expect(bad).toEqual([]);
        // 比べた盤面が無くなっていたら、盤面の作り方が合わなくなっている。
        if (process.env.SWEEP_REPORT) console.log(direction, compared);
        expect(compared).toBeGreaterThan(MIN_COMPARED[direction] / parts);
      }, TIMEOUT);
    }

    for (const event of EVENTS) {
      it(`ほかのカードの行動に反応する効果（両軍に置く）: ${event}`, async () => {
        const bad: string[] = [];
        let compared = 0;
        for (const card of cards) {
          await yieldToEventLoop();
          for (const owner of ["player1", "player2"] as const) {
            const r = compareObserver(card, owner, event);
            compared += r.compared;
            bad.push(...r.diffs);
          }
        }
        expect(bad).toEqual([]);
        expect(compared).toBeGreaterThan(900 / parts);
      }, TIMEOUT);
    }
  });
}
