/** ビークルとして扱うユニットのカードが本物のビークルと同じに扱われるか — 全カードの比較（vehicleActingEquiv.ts）の 2/2。 */
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { actingEquivDiffs, unexpectedDiffs } from "./vehicleActingEquiv";

it("ホールド状態の RK-280・RK-281・XG2-082 は、どのカードの効果でも本物のビークルと同じに扱われる（2/2）", async () => {
  const only = process.env.EQ_IDS ? new Set(process.env.EQ_IDS.split(",")) : undefined;
  const diffs = await actingEquivDiffs(2, 2, only);
  if (process.env.EQ_OUT) writeFileSync(`${process.env.EQ_OUT}.2`, diffs.join("\n"));
  expect(unexpectedDiffs(diffs)).toEqual([]);
}, 1_800_000);
