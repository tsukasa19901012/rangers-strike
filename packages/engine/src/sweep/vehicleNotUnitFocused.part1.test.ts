/** 「ユニット」を選ぶ効果でビークルを選べない — カードごとの盤面からのランダムな進行（vehicleFocused.ts）の 1/4。 */
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { runFocusedPart } from "./vehicleFocused";
import { FOCUSED_COVERED_MIN, unitTargetCards } from "./vehicleTargets";

it("カードごとの盤面から進めても、「ユニット」を選ぶ効果・使うときの対象にビークルが入らない（1/4）", async () => {
  const { hits, covered } = await runFocusedPart(unitTargetCards(), 1, 4);
  if (process.env.VEHICLE_COVERAGE_OUT) writeFileSync(`${process.env.VEHICLE_COVERAGE_OUT}/focused1.json`, JSON.stringify([...covered]));
  expect(hits).toEqual([]);
  // 選択画面まで届いたカードの数が減っていない（盤面や進め方の変更で調べられなくなったカードに気づく）
  expect(covered.size).toBeGreaterThanOrEqual(FOCUSED_COVERED_MIN[0]!);
}, 1_800_000);
