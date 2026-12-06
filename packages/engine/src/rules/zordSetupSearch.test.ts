// 追加条件の手順（rules/zordSetup.ts canFinishZordSetup）の探索が、素材の候補が多い盤面でも終わることの回帰テスト。
// 2026-12-06 自己対戦（seed 8380000 の 1338 試合目）: コマンドゾーンが 6 枚の盤面で、ラッシュエリアの S ユニット 17 体から
// 「自軍Sユニットを5体捨札にする」（RS-440 バトルフィーバーロボ）の素材を選ぶ手順がどれも通らず、選ぶ順の並べ替えを
// すべて試して CPU の 1 手が終わらなかった。
import { describe, expect, it } from "vitest";
import { allCardsCatalog } from "@rangers-strike/cards";
import { buildDefinitionMap } from "../core/catalog";
import { MERGED_DEFINITIONS, createTestState, inst } from "../testing/fixtures";
import { canBeginZordSetup } from "./zordSetup";

const DEFS = { ...MERGED_DEFINITIONS, ...buildDefinitionMap([allCardsCatalog.cards]) };
const S_UNITS = ["XG7-067", "XG7-044", "XG7-022", "XG7-019", "XG1-007", "XG4-035", "XG5-020", "XG7-037", "XG7-033"];

function board(commandCount: number) {
  const rush = Array.from({ length: 17 }, (_, i) => inst(S_UNITS[i % S_UNITS.length]!, `r${i}`));
  return createTestState({
    phase: "rush",
    definitions: DEFS,
    player1: {
      hand: [inst("RS-440", "z")],
      rush,
      power: Array.from({ length: 6 }, (_, i) => inst("XG6-026", `p${i}`)),
      command: Array.from({ length: commandCount }, (_, i) => inst("RS-440", `c${i}`)),
    },
  });
}

describe("ゾードの手順の探索", () => {
  it("コマンドゾーンが上限を超えて 6 枚でも、素材を捨札にするだけの追加条件は通り、すぐ判定が終わる", () => {
    const t = performance.now();
    expect(canBeginZordSetup(board(6), "player1", "RS-440:z")).toBe(true);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});
