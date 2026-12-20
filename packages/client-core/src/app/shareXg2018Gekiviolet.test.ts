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

// 2026-12-20 報告（共有盤面 ?s=NEzMTEaC、25ターン目の開始）: ゲキバイオレット（RS-499）がいるのに、ゲキタイガー（XG2-018）が
// ラッシュできなかった。ゲキタイガーの追加条件「特徴「レッド」を持つ自軍ユニットがある」が、カードに書かれた特徴だけを見ていて、
// ゲキバイオレットの「※このユニットは、自軍ラッシュフェイズ中、特徴に「レッド」「ブルー」「イエロー」を追加される。」を数えていなかった。
describe("共有盤面: ゲキバイオレットがいるときのゲキタイガー", () => {
  it("自軍ラッシュフェイズにゲキタイガーをラッシュでき、【来来獣】でゲキバイオレットを選べる", () => {
    const json = JSON.parse(readFileSync(new URL("./fixtures/share-xg2018-gekiviolet.json", import.meta.url), "utf8"));
    let st = withDefs(sharedTurnStart(parseSharePayload(json)!)!) as engine.GameState;
    const step = (pick: number | string) => {
      const acts = engine.getLegalActions(st);
      const idx = typeof pick === "number" ? pick : acts.findIndex((a) => JSON.stringify(a).includes(pick));
      expect(idx, `${pick} in ${JSON.stringify(acts).slice(0, 400)}`).toBeGreaterThanOrEqual(0);
      const r = engine.applyAction(st, acts[idx]!);
      expect(r.ok).toBe(true);
      st = (r as { state: engine.GameState }).state;
    };
    // コマンドのリリース → ドロー → 追加のドロー → 激気をコマンドにチャージ（報告と同じ）→ ラッシュフェイズ
    for (const p of [0, 0, 0, 'charge_command","playerId":"player1","instanceId":"RS-436-13']) step(p);
    expect(st.phase).toBe("rush");
    const violet = st.players.player1.rush.find((c) => c.cardId === "RS-499")!;
    expect(violet).toBeTruthy();
    // ゲキタイガーをラッシュできる（以前は候補に出なかった）
    step('sourceInstanceId":"XG2-018-26');
    step("resolve_command_payment");
    expect(st.players.player1.rush.some((c) => c.instanceId === "XG2-018-26")).toBe(true);
    // 【来来獣】「特徴「レッド」を持つ自軍ユニットを1体選びホールドしてもよい」でゲキバイオレットを選べる
    expect(st.pendingEffectChoice?.sourceCardId).toBe("XG2-018");
    expect(st.pendingEffectChoice?.validInstanceIds).toContain(violet.instanceId);
  });
});
