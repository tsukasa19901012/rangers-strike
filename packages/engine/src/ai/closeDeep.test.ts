import { afterEach, describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions, isLegalAction } from "../core/legalActions";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import type { GameAction } from "../types/actions";
import { pickCpuAction } from "./level1";
import { closeDeepCandidates, setDeepPlanObserver, type DeepPlanCandidate } from "./simulation";
import { getCpuLevelConfig } from "./types";

const act = (id: string) => ({ type: "end_phase", playerId: "player1", id }) as unknown as GameAction;
const plan = { samples: 1, steps: 40, margin: 1000, top: 3 };

afterEach(() => setDeepPlanObserver(null));

describe("迷う場面だけ深く読む（closeDeep）", () => {
  it("一番と二番の点の差が margin 未満のときだけ、上位 top 手を点の順に返す", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map(act);
    expect(closeDeepCandidates([{ action: a!, score: 10 }, { action: b!, score: 900 }, { action: c!, score: 500 }, { action: d!, score: -3000 }], plan)).toEqual([b, c, a]);
    // 差が大きい・同点（盤面が同じ）・決着する手があるときは読み直さない。
    expect(closeDeepCandidates([{ action: a!, score: 0 }, { action: b!, score: 2000 }], plan)).toBeNull();
    expect(closeDeepCandidates([{ action: a!, score: 700 }, { action: b!, score: 700 }], plan)).toBeNull();
    expect(closeDeepCandidates([{ action: a!, score: 100_000 }, { action: b!, score: 99_500 }], plan)).toBeNull();
  });

  it("Lv6 に closeDeep を付けても合法手だけを指し、迷う決定だけ深い読みにかける", () => {
    const seen: DeepPlanCandidate[][] = [];
    setDeepPlanObserver((_s, _p, candidates) => seen.push(candidates));
    const options = { ...getCpuLevelConfig(6), closeDeep: plan };
    let state = createStarterGame({ player1Starter: "abarenoh", player2Starter: "magiking", seed: 21, firstPlayer: "player1" });
    for (let i = 0; i < 150 && !state.winner; i++) {
      const legal = getLegalActions(state);
      if (legal.length === 0) break;
      const playerId = legal[0]!.playerId;
      const action = pickCpuAction(state, playerId, playerId === "player1" ? options : { enableSearch: false });
      expect(action).not.toBeNull();
      expect(isLegalAction(state, action!)).toBe(true);
      const result = applyAction(state, action!);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.state;
    }
    expect(seen.length).toBeGreaterThan(0);
    for (const candidates of seen) expect(candidates.length).toBeLessThanOrEqual(3);
  }, 120_000);

  it("切り分け用の narrow: 深い読みが Lv6 の候補にない手を足さなくても、合法手だけで最後まで指せる", () => {
    const counts: number[] = [];
    setDeepPlanObserver((_s, _p, candidates) => counts.push(candidates.length));
    const options = { ...getCpuLevelConfig(6), deepPlan: { samples: 1, candidates: 16, steps: 40, narrow: true } };
    let state = createStarterGame({ player1Starter: "abarenoh", player2Starter: "magiking", seed: 22, firstPlayer: "player1" });
    for (let i = 0; i < 120 && !state.winner; i++) {
      const legal = getLegalActions(state);
      if (legal.length === 0) break;
      const playerId = legal[0]!.playerId;
      const action = pickCpuAction(state, playerId, playerId === "player1" ? options : { enableSearch: false });
      expect(action).not.toBeNull();
      expect(isLegalAction(state, action!)).toBe(true);
      const result = applyAction(state, action!);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.state;
    }
    expect(counts.length).toBeGreaterThan(0);
  }, 120_000);

  it("chargeOnly: 深い読みはチャージの決定だけで、ラッシュ・バトルはいつもの読みのまま", () => {
    const phases: string[] = [];
    setDeepPlanObserver((s) => phases.push(s.phase));
    const options = { ...getCpuLevelConfig(6), deepPlan: { samples: 1, candidates: 16, steps: 40, charge: true, chargeOnly: true } };
    let state = createStarterGame({ player1Starter: "abarenoh", player2Starter: "magiking", seed: 23, firstPlayer: "player1" });
    for (let i = 0; i < 150 && !state.winner; i++) {
      const legal = getLegalActions(state);
      if (legal.length === 0) break;
      const playerId = legal[0]!.playerId;
      const action = pickCpuAction(state, playerId, playerId === "player1" ? options : { enableSearch: false });
      expect(action).not.toBeNull();
      expect(isLegalAction(state, action!)).toBe(true);
      const result = applyAction(state, action!);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.state;
    }
    expect(phases.length).toBeGreaterThan(0);
    expect(new Set(phases)).toEqual(new Set(["charge"]));
  }, 120_000);

  it("workBudget: 計算の回数の上限に届いて候補を 2 つ読み終えられなければ、いつもの決め方に戻して合法手を指す", () => {
    const counts: number[] = [];
    setDeepPlanObserver((_s, _p, candidates) => counts.push(candidates.length));
    const options = { ...getCpuLevelConfig(7), deepPlan: { samples: 2, candidates: 16, steps: 200, charge: true, chargeOnly: true, workBudget: 1 } };
    let state = createStarterGame({ player1Starter: "abarenoh", player2Starter: "magiking", seed: 24, firstPlayer: "player1" });
    for (let i = 0; i < 150 && !state.winner; i++) {
      const legal = getLegalActions(state);
      if (legal.length === 0) break;
      const playerId = legal[0]!.playerId;
      const action = pickCpuAction(state, playerId, playerId === "player1" ? options : { enableSearch: false });
      expect(action).not.toBeNull();
      expect(isLegalAction(state, action!)).toBe(true);
      const result = applyAction(state, action!);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.state;
    }
    // 上限 1 回では、どの決定も候補を 2 つ読み終えられない（読み終えた決定だけが観察者に渡る）。
    expect(counts).toEqual([]);
  }, 120_000);
});
