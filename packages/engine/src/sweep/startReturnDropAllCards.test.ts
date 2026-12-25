/**
 * スタートフェイズの「戻す」の途中で相手のユニットがバトルエリアに出ても、ターンは相手に移らない。
 *
 * 2026-12-25: XG7-033 仮面ライダーV3×ライダーマン【復讐の果てに得たもの】で相手の RK-157 バットイマジン等を出すと、自分のスタートフェイズの
 * まま相手の番になり、相手がドローしていた。戻しの持ち主（pendingBattleToRushPhasePlayerId）が残っているのを「窓が開いている」と数えて、
 * 番を戻していなかった（core/helpers.ts keepTurnPlayer）。出したユニット全部で見る。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { windowOpen } from "../core/helpers";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { turnKeeperProblems } from "../testing/turnKeeper";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameState } from "../types/game";
import { allCards } from "./allTriggers";
import { mk } from "./effectBoard";
import { base } from "./rushBoard";

const FILLER = ["RS-048", "RS-059", "RS-164", "RS-099", "RS-341", "RS-040", "RS-161", "RS-055"];
const cards = (ids: readonly string[], extra = {}) => ids.map((id) => mk(id, extra));

function board(unitId: string): GameState {
  const zones = () => ({ hand: cards(["RS-048"]), rush: [], battle: [], command: cards(["RS-164", "RS-059"]), power: cards(FILLER, { faceDown: false }), discard: cards(["RS-040"]), operation: [], exile: [], damage: 0, deck: cards([...FILLER, ...FILLER]) });
  return {
    ...base,
    turn: 6,
    phase: "start",
    activePlayer: "player1",
    log: [],
    players: {
      player1: { ...base.players.player1, ...zones(), battle: [mk("XG7-033")], hasReturnedBattleThisStart: false, hasDrawnThisStart: false },
      player2: { ...base.players.player2, ...zones(), rush: [mk(unitId, { instanceId: "DROPPED" })] },
    },
  };
}

describe("XG7-033 で相手のユニットを出しても、自分のスタートフェイズのまま", () => {
  it("全部のユニット", async () => {
    const problems = new Set<string>();
    let entered = 0;
    for (const unit of allCards.filter((d) => d.type === "unit")) {
      await yieldToEventLoop();
      let s = board(unit.id);
      let seen = false;
      for (let i = 0; i < 40; i++) {
        const legal = getLegalActions(s);
        const actor = getActionPlayerId(s);
        const a = !seen
          ? legal.find((x) => x.type === "return_all_battle_to_rush") ?? legal.find((x) => x.type === "resolve_effect_choice")
          : windowOpen(s)
            ? legal.find((x) => x.playerId === actor && !/^(skip|pass)_/.test(x.type)) ?? legal.find((x) => x.playerId === actor)
            : undefined;
        if (!a) break;
        const r = applyAction(s, a);
        if (!r.ok) {
          problems.add(`${unit.id} ${unit.name}: ${a.type} が断られた（${r.error}）`);
          break;
        }
        for (const p of turnKeeperProblems(s, r.state)) problems.add(`${unit.id} ${unit.name}: ${p}`);
        s = r.state;
        if (!seen && !s.players.player2.rush.some((c) => c.instanceId === "DROPPED")) seen = true;
      }
      if (!seen) continue;
      entered += 1;
      if (s.winner) continue;
      if (windowOpen(s)) problems.add(`${unit.id} ${unit.name}: 選択が終わらない`);
      else if (s.phase === "start" && getActionPlayerId(s) !== "player1") problems.add(`${unit.id} ${unit.name}: スタートフェイズが相手の番になる`);
    }
    expect(entered).toBeGreaterThan(1000);
    expect([...problems]).toEqual([]);
  }, 600_000);
});
