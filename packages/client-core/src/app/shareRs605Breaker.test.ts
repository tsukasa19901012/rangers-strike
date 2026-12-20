import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import type { GameState } from "../engineApi";
import { parseSharePayload, sharedTurnStart } from "./share";

function withDefs(state: Omit<GameState, "definitions">): GameState {
  const definitions: GameState["definitions"] = {};
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (typeof value !== "object" || value === null) return;
    const card = value as { cardId?: unknown };
    if (typeof card.cardId === "string" && !definitions[card.cardId]) {
      const def = getFullPlayableCardById(card.cardId);
      if (def) definitions[card.cardId] = def as never;
    }
    Object.values(value).forEach(walk);
  };
  walk(state.players);
  return { ...(state as GameState), definitions };
}

function step(st: engine.GameState, pick: number | string): engine.GameState {
  const actions = engine.getLegalActions(st);
  const index = typeof pick === "number" ? pick : actions.findIndex((a) => JSON.stringify(a).includes(pick));
  expect(index, `合法手に ${pick} が無い`).toBeGreaterThanOrEqual(0);
  const r = engine.applyAction(st, actions[index]!);
  expect(r.ok).toBe(true);
  return (r as { state: engine.GameState }).state;
}

// 2026-12-20 報告（共有盤面 ?s=qthyYFhh、18ターン目の自軍ターン）: 自軍ラッシュエリアにスーパーゴセイレッド（SX-007、※ブレイカー）が
// いるのに、異次元からの翼（RS-605）で山札から2体目のスーパーゴセイレッドを出せた。ブレイカーは同名の自軍ユニットがあるとラッシュできない。
// 直したあとは、山札を見る選択の候補に2体目が入らない（見ることはできる）。
describe("共有盤面: スーパーゴセイレッドがいるときの異次元からの翼", () => {
  it("山札の2体目のスーパーゴセイレッドは選べない", () => {
    const json = JSON.parse(readFileSync(new URL("./fixtures/share-rs605-breaker.json", import.meta.url), "utf8"));
    let st = withDefs(sharedTurnStart(parseSharePayload(json)!)!) as engine.GameState;
    expect([...st.players.player1.rush, ...st.players.player1.battle].some((c) => c.cardId === "SX-007")).toBe(true);
    for (const pick of [1, "draw", "bonus_draw", "release_start_commands", '"charge_power","playerId":"player1","instanceId":"XG7-025-40"', 'sourceInstanceId":"RS-605-3', "resolve_command_payment"]) {
      st = step(st, pick);
    }
    const choice = st.pendingEffectChoice;
    expect(choice?.effectId).toBe("rs605_wing_from_deck");
    expect(choice?.viewedInstanceIds).toContain("SX-007-6");
    expect(choice?.validInstanceIds).not.toContain("SX-007-6");
    expect(choice?.validInstanceIds?.length).toBeGreaterThan(0);
  });
});
