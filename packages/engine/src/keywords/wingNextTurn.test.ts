import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { deckCards, inst, st } from "../cardSpec/RK1-001-021.helpers";

// 2026-12-11 報告「前のターンでウイング使ったユニットがまたウイング使えたりしない？」:
// ウイングでホールドしたユニットはスタートフェイズでもリリースされない（R-HOLD-02）ので、次の自ターンはホールドし直せない。
// 以前は「ホールド状態でラッシュエリアにいる」だけでアタックを出していたので、毎ターンホールドなしでラッシュエリアからアタックできた。
const WING = "RS-666:j1";

function act(s: GameState, action: GameAction): GameState {
  const r = applyAction(s, action);
  if (!r.ok) throw new Error(`${action.type}: ${r.error}`);
  return r.state;
}

/** player1 の次のバトルフェイズまで、どちらも何もせず進める。 */
function toNextOwnBattle(s: GameState): GameState {
  for (let i = 0; i < 80; i++) {
    if (s.turn > 1 && s.activePlayer === "player1" && s.phase === "battle") return s;
    const legal = getLegalActions(s);
    const pick =
      legal.find((a) => a.type === "release_start_commands" || a.type === "draw") ??
      legal.find((a) => a.type === "end_phase") ??
      legal.find((a) => a.type.startsWith("pass_")) ??
      legal[0];
    if (!pick) throw new Error("no legal action");
    s = act(s, pick);
  }
  throw new Error("did not reach the next battle phase");
}

const board = () =>
  st({
    phase: "battle",
    player1: { rush: [inst("RS-666", "j1")], deck: deckCards(10) },
    player2: { battle: [inst("RS-055", "s1"), inst("RS-055", "s2")], deck: deckCards(10, "e") },
  });

describe("前のターンにウイングを使ったユニット", () => {
  const afterWing = () => {
    let s = act(board(), { type: "hold_for_wing", playerId: "player1", instanceId: WING });
    s = act(s, { type: "battle", playerId: "player1", attackerInstanceId: WING, defenderInstanceId: "RS-055:s1" });
    return toNextOwnBattle(s);
  };

  it("ホールドのまま残り、次の自ターンはラッシュエリアからアタックもホールドもできない", () => {
    const s = afterWing();
    expect(s.players.player1.rush.find((c) => c.instanceId === WING)?.commandHeld).toBe(true);
    const legal = getLegalActions(s);
    expect(legal.some((a) => a.type === "battle" && a.attackerInstanceId === WING)).toBe(false);
    expect(legal.some((a) => a.type === "hold_for_wing")).toBe(false);
    expect(legal.some((a) => a.type === "cancel_wing_hold")).toBe(false);
    expect(applyAction(s, { type: "battle", playerId: "player1", attackerInstanceId: WING, defenderInstanceId: "RS-055:s2" }).ok).toBe(false);
  });

  it("ホールド状態のままバトルエリアには出られる（R-HOLD-03）", () => {
    const s = afterWing();
    expect(getLegalActions(s).some((a) => a.type === "move_to_battle" && a.instanceId === WING)).toBe(true);
  });

  it("効果でリリースされていれば、次のターンもまたウイングでアタックできる（R-KW-WING-03）", () => {
    let s = afterWing();
    s = {
      ...s,
      players: {
        ...s.players,
        player1: { ...s.players.player1, rush: s.players.player1.rush.map((c) => (c.instanceId === WING ? { ...c, commandHeld: false } : c)) },
      },
    };
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: WING });
    expect(getLegalActions(s).some((a) => a.type === "battle" && a.attackerInstanceId === WING)).toBe(true);
  });
});
