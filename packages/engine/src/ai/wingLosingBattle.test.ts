import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { pickCpuAction } from "./index";
import { pickBestByTurnPlan } from "./simulation";
import { getCpuLevelConfig } from "./types";
import { deckCards, inst, st } from "../cardSpec/RK1-001-021.helpers";

// 本番の対戦記録（2026-11-28、CPU blue-nine-a）: CPU はウイングのユニット 5 体をホールドし、BP4000 のドッガ怪人態に
// 2000・3000 で次々アタックして全滅させた。原因は (1) ターン単位の読みで「フェイズを終える」だけ相手のターンまで指し進めて
// 評価していた、(2) 読みの手数の上限を前の候補で使い切り「終える」を比べていなかった、(3) ホールドの後は負けるバトルでも
// 「戦える」と見て「終える」を候補から外していた。
describe("負けるだけのウイングのアタックをしない", () => {
  const board = () =>
    st({
      phase: "battle",
      player1: { rush: [inst("RS-666", "j1"), inst("RS-666", "j2"), inst("RS-668", "t1")], deck: deckCards(10) },
      player2: { battle: [inst("RK-328", "dg")], deck: deckCards(10, "e") },
    });

  it("格上しかいなければ、Lv5 はウイングでホールドせずバトルフェイズを終える", () => {
    const s = board();
    expect(getLegalActions(s).some((a) => a.type === "hold_for_wing")).toBe(true);
    expect(pickCpuAction(s, "player1", 5)?.type).toBe("end_phase");
  });

  it("次の相手のターンに負ける局面でも、ターン単位の読みは「終える」を相手のターンまで進めずに比べる（自滅しない）", () => {
    const damage = Array.from({ length: 6 }, (_, i) => ({ ...inst("RS-110", `dmg${i}`), faceDown: true }));
    const s = st({
      phase: "battle",
      player1: { rush: [inst("RS-666", "j1"), inst("RS-666", "j2"), inst("RS-666", "j3"), inst("RS-668", "t1"), inst("RS-668", "t2")], power: damage, damage: 6, deck: deckCards(10) },
      player2: { battle: [inst("RK-328", "dg"), inst("RS-055", "s1"), inst("RS-055", "s2")], deck: deckCards(10, "e") },
    });
    // 「終える」は自分のターンの終わりで評価する（相手のターンまで進めると、相手のストライクで負けた盤面になっていた）。
    const legal = getLegalActions(s);
    const end = legal.find((a) => a.type === "end_phase")!;
    const hold = legal.find((a) => a.type === "hold_for_wing")!;
    expect(pickBestByTurnPlan(s, "player1", [hold, end], { ...getCpuLevelConfig(2), simulationDepth: 1 }, 60)?.type).toBe("end_phase");
  });

  it("ホールドした後でも、負けるバトルしかなければ Lv5 はバトルフェイズを終える", () => {
    const r = applyAction(board(), { type: "hold_for_wing", playerId: "player1", instanceId: "RS-666:j1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(getLegalActions(r.state).some((a) => a.type === "battle")).toBe(true);
    expect(pickCpuAction(r.state, "player1", 5)?.type).toBe("end_phase");
  });
});
