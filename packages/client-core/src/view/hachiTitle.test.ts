import { describe, expect, it } from "vitest";
import { buildPendingView } from "./board";
import { testEngine } from "../testing/engine";

// 蜂女が2体以上いると【催眠音波】の選択が1体ずつ開く（2026-12-26 報告 nXwrbPtb）。どの蜂女の分かを題で分かるようにする。
describe("RK-177 蜂女の選択の題", () => {
  const title = (count: number, index = 1) => {
    const base = testEngine.createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 });
    const state = {
      ...base,
      pendingEffectChoice: {
        playerId: "player1",
        phasePlayerId: "player1",
        kind: "select_unit",
        effectId: "rk177_hypnotic_wave",
        sourceCardId: "RK-177",
        validInstanceIds: [base.players.player1.hand[0]!.instanceId],
        selectCount: 1,
        optional: true,
        rk9Meta: { hachi: { index, count } },
      },
    } as unknown as typeof base;
    return buildPendingView(testEngine, state)?.title;
  };

  it("2体以上いれば、何体目かと、ホールド1回で外れる制限が1体分なことを書く", () => {
    expect(title(2, 2)).toContain("蜂女2体のうち2体目（ホールド1回で外れる制限は1体分）");
  });
  it("1体だけなら書かない", () => {
    expect(title(1)).not.toContain("のうち");
  });
});
