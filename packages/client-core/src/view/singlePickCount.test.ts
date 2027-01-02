// 1枚だけ選ぶ窓の題の数は、選ぶ前は「0/1」（2026-12-27 に見つけた: 相手がデネブを出したときだけ、自分が選ぶ窓が選ぶ前から「1/1」だった）。
// 全カードの見張りは sweep/multiPickWindowsAllCards（testing/multiPickWindowsSuite.ts countProblem）。
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions, type GameState } from "@rangers-strike/engine";
import { testEngine } from "../testing/engine";
import { denebBoard } from "../testing/ownShareBoards";
import { buildPendingView } from "./board";

const title = (s: GameState) => buildPendingView(testEngine, s)?.title ?? "";
const answer = (s: GameState, type: string): GameState => {
  const r = applyAction(s, getLegalActions(s).find((a) => a.type === type)!);
  if (!r.ok) throw new Error(r.error);
  return r.state!;
};

describe("RK-146 デネブ: オペレーションを選ぶ窓の数", () => {
  it("先に選ぶ側も、あとに選ぶ側も「0/1」から始まる", () => {
    const first = answer(denebBoard(), "confirm_effect_choice");
    expect(first.pendingEffectChoice).toMatchObject({ playerId: "player1", effectId: "deneb_candy", selectedInstanceIds: ["player2"] });
    expect(title(first)).toContain(" 0/1");
    const second = answer(answer(first, "resolve_effect_choice"), "confirm_effect_choice");
    expect(second.pendingEffectChoice).toMatchObject({ playerId: "player2", effectId: "deneb_candy" });
    expect(title(second)).toContain(" 0/1");
  });

  it("2枚選ぶ窓・「N枚まで」の窓は、選んだ数を数える", () => {
    const s = answer(denebBoard(), "confirm_effect_choice");
    const ids = s.pendingEffectChoice!.validInstanceIds;
    const two = (over: object): GameState => ({ ...s, pendingEffectChoice: { ...s.pendingEffectChoice!, selectedInstanceIds: [ids[0]!], ...over } });
    expect(title(two({ selectCount: 2 }))).toContain(" 1/2");
    expect(title(two({ selectCount: 1, multiPick: { limit: 3 } }))).toContain(" 1/3");
  });
});
