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

// 2026-12-18 報告（共有盤面 ?s=7dNdHvh3、13ターン目の開始）: 自軍ターン開始時に XG4-051 マックジャバーを手札の RK-264 アクロバッターと
// 置き換えたら、相手のオーズたち（モーフ持ち 4 体）がモーフし始めた。モーフは「敵軍ユニットがラッシュされたとき」なので、
// ビークルが置き換えで出ても発動しない。
describe("共有盤面: マックジャバーを手札のアクロバッターと置き換える", () => {
  it("置き換えで出たアクロバッター（ビークル）に、相手のオーズたちのモーフは発動しない", () => {
    const json = JSON.parse(readFileSync(new URL("./fixtures/share-macjabber-acrobatter.json", import.meta.url), "utf8"));
    let st = withDefs(sharedTurnStart(parseSharePayload(json)!)!) as engine.GameState;
    expect(st.pendingEffectChoice?.sourceCardId).toBe("XG4-051");
    const swap = engine.getLegalActions(st).find((a) => JSON.stringify(a).includes("RK-264-30"));
    expect(swap).toBeDefined();
    const r = engine.applyAction(st, swap!);
    expect(r.ok).toBe(true);
    st = (r as { state: engine.GameState }).state;
    expect(st.players.player1.battle.some((c) => c.instanceId === "RK-264-30")).toBe(true);
    expect(st.players.player1.hand.some((c) => c.instanceId === "XG4-051-64")).toBe(true);
    expect(st.pendingMorph).toBeUndefined();
    expect(engine.getLegalActions(st).some((a) => a.type === "select_morph_unit" || a.type === "pass_morph_reaction")).toBe(false);
    expect(st.players.player2.rush.map((c) => c.cardId)).toEqual(["XG7-053"]);
    expect(st.players.player2.battle.map((c) => c.cardId)).toEqual(["XG6-057", "XG6-059", "XP-030"]);
  });
});
