/**
 * XG6-042 仮面ライダーゼロノスAF【ゼロのスタート】を使った次の CPU のターンで、CPU が止まらないこと。
 * 2026-12-09 X の不具合報告「XG6 のゼロノス（アルタイルフォーム）の効果を使うと、CPU 君がエラーを起こす」の回帰。
 * スタートフェイズのドローを済ませたことになり、リリース・戻す・ボーナスドローもないと合法手が0になり「CPU が行動できません」になっていた。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "@rangers-strike/engine";
import { GameSession } from "./session";
import { testEngine } from "../testing/engine";
import { deckCards, fill, inst, p1Battle } from "../../../engine/src/cardSpec/XG6-023-044.helpers";

function newSession(level: 1 | 3 | 5) {
  let now = 0;
  return new GameSession({
    engine: testEngine,
    humanDeck: "abarenoh",
    cpuDeck: "dekaranger",
    seed: 7,
    cpuLevel: level,
    clock: () => (now += 2),
    memory: { sample: () => ({ bytes: 1, kind: "estimate", label: "x" }) },
  });
}

describe("XG6-042 ゼロノスAF【ゼロのスタート】のあとの CPU のターン", () => {
  for (const level of [1, 3, 5] as const) {
    it(`CPU Lv${level}: 相手に1枚ドローさせても、次の CPU のターンが止まらず進む`, () => {
      const session = newSession(level);
      const board: GameState = p1Battle(
        { battle: [...fill(3), inst("XG6-042", "z")], hand: [inst("TST-OP", "h"), inst("TST-OP", "h2")], deck: deckCards(10) },
        { deck: deckCards(10, "e"), hand: [inst("TST-OP", "eh")] },
        [],
      );
      session.loadState(board);
      let used = false;
      for (let step = 0; step < 400 && session.state.turn < 4 && !session.winner; step++) {
        const owner = session.turnOwner();
        expect(owner, `turn ${session.state.turn} ${session.state.phase}`).not.toBe("none");
        if (owner === "cpu") {
          const r = session.cpuStep();
          expect(r.ok, `turn ${session.state.turn} ${session.state.phase}: ${r.ok ? "" : r.error}`).toBe(true);
          continue;
        }
        const options = session.humanOptions();
        let pick = -1;
        if (!used && session.state.pendingEffectChoice?.sourceCardId === "XG6-042") {
          pick = options.findIndex((o) => o.action.type === "confirm_effect_choice");
          used = pick >= 0;
        } else if (!used) {
          pick = options.findIndex((o) => o.action.type === "strike" && (o.action as { instanceId?: string }).instanceId === "XG6-042:z");
        }
        if (pick < 0) pick = Math.max(0, options.findIndex((o) => !o.action.type.startsWith("cancel_") && o.action.type !== "strike"));
        expect(session.chooseHuman(pick).ok).toBe(true);
      }
      expect(used).toBe(true);
      expect(session.state.turn).toBeGreaterThanOrEqual(4);
    });
  }
});
