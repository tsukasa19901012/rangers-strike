import { afterEach, describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions, isLegalAction } from "../core/legalActions";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import type { GameState, PlayerId } from "../types/game";
import { pickCpuAction } from "./level1";
import { setDeepPlanObserver, setPolicyEvaluator, setTurnPlanObserver, type DeepPlanCandidate } from "./simulation";
import { getCpuLevelConfig } from "./types";

/** 方策ネットワークの代わり: 手札の枚数が多い盤面ほど高い点（決まった好みで選ぶかを見る）。 */
const handLover = (s: GameState, p: PlayerId) => s.players[p].hand.length;

function playGame(options: Parameters<typeof pickCpuAction>[2], seed: number, maxSteps = 1500): { state: GameState; picks: number } {
  let state = createStarterGame({ player1Starter: "abarenoh", player2Starter: "magiking", seed, firstPlayer: "player1" });
  let picks = 0;
  for (let i = 0; i < maxSteps && !state.winner; i++) {
    const legal = getLegalActions(state);
    if (legal.length === 0) break;
    const playerId = legal[0]!.playerId;
    const action = pickCpuAction(state, playerId, playerId === "player1" ? options : { enableSearch: false });
    expect(action).not.toBeNull();
    expect(isLegalAction(state, action!)).toBe(true);
    if (playerId === "player1") picks++;
    const result = applyAction(state, action!);
    expect(result.ok).toBe(true);
    if (result.ok) state = result.state;
  }
  return { state, picks };
}

afterEach(async () => {
  setPolicyEvaluator(null);
  setDeepPlanObserver(null);
  setTurnPlanObserver(null);
  // 1件ごとに処理を返す（待たないテストが続いて合わせて60秒を超えると、vitest の worker との通信が時間切れになる。CI の「Timeout calling onTaskUpdate」）。
  await new Promise((resolve) => setImmediate(resolve));
});

describe("方策ネットワーク（policyPlan）", () => {
  it("pick: ラッシュ・バトルの決定で方策の点が一番高い手を指し、対戦を最後まで進められる", () => {
    const scored: number[] = [];
    setPolicyEvaluator((s, p) => {
      scored.push(handLover(s, p));
      return handLover(s, p);
    });
    const { state } = playGame({ ...getCpuLevelConfig(5), policyPlan: { candidates: 16, mode: "pick" } }, 11);
    expect(state.winner).toBeDefined();
    expect(scored.length).toBeGreaterThan(0);
  }, 120_000);

  it("bonus: 方策の点を読みの点に足しても合法手だけを指す", () => {
    setPolicyEvaluator(handLover);
    const { state } = playGame({ ...getCpuLevelConfig(5), policyPlan: { candidates: 16, mode: "bonus", weight: 0.2 } }, 12);
    expect(state.winner).toBeDefined();
  }, 120_000);

  it("方策の点を付けていないときは、policyPlan があってもいつもの読みと同じ手を指す", () => {
    const a = playGame(getCpuLevelConfig(5), 13, 200);
    const b = playGame({ ...getCpuLevelConfig(5), policyPlan: { candidates: 16, mode: "pick" } }, 13, 200);
    expect(b.state.log).toEqual(a.state.log);
  }, 120_000);

  it("深い読みの決定ごとに、比べた候補（指した直後の盤面と点）と選んだ手を渡す", () => {
    const seen: { candidates: DeepPlanCandidate[]; chosen: number }[] = [];
    setDeepPlanObserver((_s, _p, candidates, chosen) => seen.push({ candidates, chosen }));
    playGame({ ...getCpuLevelConfig(5), deepPlan: { samples: 1, candidates: 4, steps: 40 } }, 14, 120);
    expect(seen.length).toBeGreaterThan(0);
    for (const { candidates, chosen } of seen) {
      expect(candidates.length).toBeGreaterThan(1);
      expect(candidates.length).toBeLessThanOrEqual(4);
      const best = Math.max(...candidates.map((c) => c.score));
      expect(candidates[chosen]!.score).toBe(best);
      // 蒸留用の読みの筋: 配り直しごとに 1 つ。自分のターンを終えた盤面は、相手のターンに入ったか決着した盤面。
      for (const c of candidates) {
        expect(c.samples).toHaveLength(1);
        const { ownEnd, end } = c.samples![0]!;
        expect(end.winner || end.turn > c.after.turn || end === c.after || ownEnd === null).toBeTruthy();
        if (ownEnd) expect(ownEnd.winner || ownEnd.turn === c.after.turn + 1).toBeTruthy();
      }
    }
  }, 120_000);

  it("prior（p2）: 方策は読む候補を選ぶだけで、指す前の盤面と手も受け取り、対戦を最後まで進められる", () => {
    let withCtx = 0;
    setPolicyEvaluator((after, p, ctx) => {
      if (ctx.before && ctx.action && ctx.action.playerId === p) withCtx++;
      return after.players[p].hand.length;
    });
    const { state } = playGame({ ...getCpuLevelConfig(6), policyPlan: { candidates: 64, mode: "prior", top: 7 } }, 15);
    expect(state.winner).toBeDefined();
    expect(withCtx).toBeGreaterThan(0);
  }, 120_000);

  it("ターン単位の読みの決定ごとに、読んだ候補と選んだ手（点が一番高い手）を渡す", () => {
    const seen: { candidates: DeepPlanCandidate[]; chosen: number }[] = [];
    setTurnPlanObserver((_s, _p, candidates, chosen) => seen.push({ candidates, chosen }));
    playGame(getCpuLevelConfig(6), 16, 300);
    expect(seen.length).toBeGreaterThan(0);
    for (const { candidates, chosen } of seen) {
      expect(candidates.length).toBeGreaterThan(1);
      expect(candidates[chosen]!.score).toBe(Math.max(...candidates.map((c) => c.score)));
    }
  }, 120_000);

  it("教師データを記録しても指し手は変わらない（自己対戦の価値データが同じになる）", () => {
    const a = playGame(getCpuLevelConfig(6), 17, 300);
    setTurnPlanObserver(() => {});
    const b = playGame(getCpuLevelConfig(6), 17, 300);
    expect(b.state.log).toEqual(a.state.log);
  }, 120_000);
});
