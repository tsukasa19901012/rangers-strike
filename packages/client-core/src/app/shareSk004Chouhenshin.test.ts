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

// 2026-12-19 報告（共有盤面 ?s=DPbVXsqb、11ターン目の開始）: アークルで超変身の上のクウガUF（SK-004-37）を出すとき、追加条件の
// 4枚に超変身（RK-080-7）自身を選ぶと、超変身に重なっていた8枚も一緒に捨札になり、それも「この追加条件で捨札にしたカード」として
// 数えて、【凄まじき戦士】で12枚重ねる窓が出ていた。直したあとは、選んだ4枚だけを重ねる。
describe("共有盤面: アークルで出すクウガUFの追加条件に超変身を選ぶ", () => {
  it("【凄まじき戦士】で重ねるのは選んだ4枚だけ。超変身の下にあったほかのカードは捨札のまま", () => {
    const json = JSON.parse(readFileSync(new URL("./fixtures/share-sk004-chouhenshin.json", import.meta.url), "utf8"));
    let st = withDefs(sharedTurnStart(parseSharePayload(json)!)!) as engine.GameState;
    const step = (pick: number | string) => {
      const acts = engine.getLegalActions(st);
      const idx = typeof pick === "number" ? pick : acts.findIndex((a) => JSON.stringify(a).includes(pick));
      expect(idx, `${pick} in ${JSON.stringify(acts).slice(0, 400)}`).toBeGreaterThanOrEqual(0);
      const r = engine.applyAction(st, acts[idx]!);
      expect(r.ok).toBe(true);
      st = (r as { state: engine.GameState }).state;
    };
    // ドロー → 超変身にクウガPFを重ねる → クウガAMをチャージ → クウガDFをラッシュ（敵軍はシャウタにモーフ）
    // → アークルで超変身の上のクウガUFを選び、追加条件に RK-029-5・XP-016-38・超変身 RK-080-7・RK-272-25 の4枚
    const picks: (number | string)[] = [
      0,
      "RK-103-15",
      "confirm_effect_choice",
      'charge_power","playerId":"player1","instanceId":"RK-331-32',
      'sourceInstanceId":"RK-102-11',
      0,
      "XG7-053-74",
      'sourceInstanceId":"BK-011-3',
      0,
      "SK-004-37",
      "RK-029-5",
      "XP-016-38",
      "RK-080-7",
      "RK-272-25",
    ];
    for (const p of picks) step(p);
    expect(st.pendingEffectChoice?.effectId).toBe("sk004_majiki_stack");
    const want = ["RK-029-5", "RK-080-7", "RK-272-25", "XP-016-38"];
    expect([...st.pendingEffectChoice!.validInstanceIds].sort()).toEqual(want);
    expect(st.pendingEffectChoice?.selectCount).toBe(4);
    for (const id of want) if (st.pendingEffectChoice?.validInstanceIds.includes(id) && !(st.pendingEffectChoice.selectedInstanceIds ?? []).includes(id)) step(id);
    if (st.pendingEffectChoice?.effectId === "sk004_majiki_stack") step("confirm_effect_choice");
    const uf = st.players.player1.rush.find((c) => c.instanceId === "SK-004-37");
    expect(uf?.stackedCards?.map((c) => c.instanceId).sort()).toEqual(want);
    // 超変身の下にあった、選んでいないカードは捨札
    for (const id of ["RK-102-12", "RK-103-13", "RK-104-17", "RK-103-14", "RK-273-27", "XP-016-40", "RK-104-16", "RK-103-15"]) {
      expect(st.players.player1.discard.some((c) => c.instanceId === id)).toBe(true);
    }
    // 4枚重ねたので、クウガDF は残る
    expect(st.players.player1.rush.some((c) => c.instanceId === "RK-102-11")).toBe(true);
  });
});
