/** ターンの持ち主が入れ替わったら、操作の終わりに元に戻す安全網（core/helpers.ts restoreTurnOwner）。 */
import { describe, expect, it } from "vitest";
import { base } from "../sweep/rushBoard";
import type { GameState } from "../types/game";
import { restoreTurnOwner, turnPlayerOf } from "./helpers";

const before: GameState = { ...base, turn: 5, phase: "battle", activePlayer: "player1" };

describe("restoreTurnOwner", () => {
  it("間違いがなければ、同じ状態をそのまま返す", () => {
    const after = { ...before, log: ["x"] };
    expect(restoreTurnOwner(before, after)).toBe(after);
  });

  it("同じターンのまま相手の番になっていたら、戻す", () => {
    expect(restoreTurnOwner(before, { ...before, activePlayer: "player2" }).activePlayer).toBe("player1");
  });

  it("相手が選ぶ間は、選ぶのは相手のまま、ターンの持ち主だけを直す", () => {
    const choice = { playerId: "player2", phasePlayerId: "player2", effectId: "x", sourceCardId: "RS-048", kind: "confirm", validInstanceIds: ["confirm"], selectedInstanceIds: [], optional: true } as unknown as GameState["pendingEffectChoice"];
    const fixed = restoreTurnOwner(before, { ...before, activePlayer: "player2", pendingEffectChoice: choice });
    expect(fixed.activePlayer).toBe("player2");
    expect(fixed.pendingEffectChoice?.playerId).toBe("player2");
    expect(turnPlayerOf(fixed)).toBe("player1");
  });

  it("ターンが進んだら、advancePhase が決めた持ち主にそろえ、印は残さない", () => {
    const passed: GameState = { ...before, turn: 6, phase: "start", turnStartedBy: "player2" };
    expect(restoreTurnOwner(before, { ...passed, activePlayer: "player1" }).activePlayer).toBe("player2");
    // RS-484【ハリーアップ！】の追加ターン
    const extra = restoreTurnOwner(before, { ...passed, turnStartedBy: "player1", activePlayer: "player1" });
    expect(extra.activePlayer).toBe("player1");
    expect("turnStartedBy" in extra).toBe(false);
  });
});
