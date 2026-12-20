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

// 2026-12-18 報告（共有盤面 ?s=FApoZxeN、23ターン目の開始）: アークルで超変身の上のクウガUF（SK-004-35）を、常駐のカード4枚を
// 追加条件にして出す → オーズのモーフで出たラトラーター（XG6-057）の【トラクロー】の対象選びが、モーフの順番の選択の裏に開いて
// 選べず、次のモーフで消えていた。直したあとは、【トラクロー】でクウガUFを選ぶと【凄まじき戦士】の窓が出て、重ねたカードを1枚捨札にして留まる。
describe("共有盤面: アークルで出したクウガUFにモーフで出たラトラーターの【トラクロー】", () => {
  it("【トラクロー】の対象を選べ、クウガUFは重ねたカードを1枚捨札にして留まり、モーフが続く", () => {
    const json = JSON.parse(readFileSync(new URL("./fixtures/share-sk004-ratorata.json", import.meta.url), "utf8"));
    let st = withDefs(sharedTurnStart(parseSharePayload(json)!)!) as engine.GameState;
    const step = (pick: number | string) => {
      const acts = engine.getLegalActions(st);
      const idx = typeof pick === "number" ? pick : acts.findIndex((a) => JSON.stringify(a).includes(pick));
      expect(idx, `${pick} in ${JSON.stringify(acts).slice(0, 400)}`).toBeGreaterThanOrEqual(0);
      const r = engine.applyAction(st, acts[idx]!);
      expect(r.ok).toBe(true);
      st = (r as { state: engine.GameState }).state;
    };
    // ドロー・超変身に重ねる・チャージを終える → アークル（追加条件に超変身の上の常駐4枚）でクウガUF SK-004-35 を出し、4枚重ねる
    for (const p of [0, 0, 0, 0, 1, 1, "confirm_effect_choice", "end_phase", 0, 0, 2, 0, 0, 0, 0, 0, 0, 0]) step(p);
    const uf = () => st.players.player1.rush.find((c) => c.instanceId === "SK-004-35");
    expect(uf()?.stackedCards?.length).toBe(4);
    // 敵軍のモーフ: 順番を選ぶ → ラトラーター XG6-057-57 に置き換える
    step(0);
    step("XG6-057-57");
    expect(st.pendingEffectChoice?.effectId).toBe("xg6057_tora_claw");
    expect(engine.getLegalActions(st).some((a) => a.type === "select_morph_unit")).toBe(false);
    step("SK-004-35");
    expect(st.pendingEffectChoice?.effectId).toBe("sk004_majiki_stay");
    expect(st.pendingEffectChoice?.validInstanceIds).toHaveLength(4);
    step(0);
    expect(uf()?.stackedCards?.length).toBe(3);
    expect(st.players.player1.exile.some((c) => c.instanceId === "SK-004-35")).toBe(false);
    // 残りのモーフに進む
    expect(engine.getLegalActions(st).some((a) => a.type === "select_morph_unit")).toBe(true);
  });
});
