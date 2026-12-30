/**
 * モーフで出たユニットは、そのターンにラッシュしたユニット（R-REPL-04・R-RUSH-01）。
 * 2026-12-29 報告（?s=PpAAhnZk）の横展開: ラッシュした記録が付かず、「※これはラッシュしたターンにバトルエリアに出られない」を持つユニットを
 * 自軍ターン中にモーフで出すと、そのままバトルエリアに出られた。【サイカッター】（敵軍ユニットが新しくラッシュされたとき）も同じ場所で見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions } from "../index";
import { openMorphReactionWindow } from "../keywords/morphReaction";
import { wasRushedThisTurn } from "../rules/turnModifiers";
import type { GameState } from "../types/game";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { DEFS, inst, released, specState } from "./RS1-001-023.helpers";

const MORPH = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";
const text = (d: CardDefinition) => String(d.text ?? "").normalize("NFKC");
const noEntry = Object.values(DEFS).filter((d) => /^(RS|RK|RM|XG\d|XP|SR|PR|SX|PK|SK)-/.test(d.id) && d.type === "unit" && (d.features ?? []).length > 0 && /これは、?ラッシュしたターンにバトルエリアに出られない/.test(text(d)));

/** 自軍（player1）のバトルフェイズに敵軍ユニットが効果で出て、自軍のモーフ持ちが id と置き換わる。 */
function morphIn(id: string, zone: "rush" | "battle" = "rush", foe: Record<string, unknown> = {}): GameState {
  const power = Array.from({ length: 9 }, (_, i) => inst("TST-OP-ET", `p${i}`));
  const s = specState([], {
    phase: "battle",
    activePlayer: "player1",
    player1: { hasChargedThisTurn: true, [zone]: [inst("MORPH", "m")], power: [{ ...inst(id, "in"), faceDown: false }, ...power], command: ["", "-MA", "-OT", "-ET", "-DA"].map((c, i) => released(`TST-OP${c}`, `c${i}`)) },
    player2: { rush: [inst("TST-UNIT-0", "e")], ...foe },
  } as never);
  const defs = { ...s.definitions, MORPH: { ...DEFS["TST-UNIT-0"]!, id: "MORPH", name: "MORPH", text: MORPH, features: DEFS[id]!.features, size: "S" } as CardDefinition };
  let next = openMorphReactionWindow({ ...s, definitions: defs }, "player2", "TST-UNIT-0:e", "player1");
  for (let i = 0; i < 20 && (i === 0 || next.pendingEffectChoice || next.pendingMorph || next.pendingRush); i++) {
    const legal = getLegalActions(next);
    const a = legal.find((x) => x.type === "resolve_effect_choice" && x.instanceId === `${id}:in`) ?? legal.find((x) => /^(skip|pass)/.test(x.type)) ?? legal[0]!;
    const r = applyAction(next, a);
    if (!r.ok) throw new Error(r.error);
    next = r.state;
  }
  return next;
}

describe("モーフで出たユニットは、そのターンにラッシュしたユニット", () => {
  it(`「※これはラッシュしたターンにバトルエリアに出られない」の全ユニット（${noEntry.length} 枚）は、モーフで出たターンにバトルエリアに出られない`, async () => {
    const wrong: string[] = [];
    for (const d of noEntry) {
      const s = morphIn(d.id);
      if (!s.players.player1.rush.some((c) => c.instanceId === `${d.id}:in`)) wrong.push(`${d.id}: 出ていない`);
      else if (!wasRushedThisTurn(s.players.player1, `${d.id}:in`)) wrong.push(`${d.id}: 記録が無い`);
      else if (getLegalActions(s).some((a) => a.type === "move_to_battle" && a.instanceId === `${d.id}:in`)) wrong.push(`${d.id} ${d.name}`);
      await yieldToEventLoop();
    }
    expect(wrong).toEqual([]);
    expect(noEntry.length).toBeGreaterThan(8);
  });

  it("対照: 制限の無いユニットは、モーフで出たターンにバトルエリアに出られる", () => {
    const s = morphIn("RK-262");
    expect(getLegalActions(s).some((a) => a.type === "move_to_battle" && a.instanceId === "RK-262:in")).toBe(true);
  });

  it.each(["rush", "battle"] as const)("RS-279【サイカッター】: BP4000 以下のユニットがモーフで出たとき（%s）も撃破する", (zone) => {
    const modifiers = [{ kind: "rule", ruleId: "rs_destroy_on_enemy_rush_bp_le_4000", scope: "turn", payload: { maxBp: 4000 } }];
    expect(morphIn("RK-262", zone, { modifiers }).players.player1.discard.some((c) => c.instanceId === "RK-262:in")).toBe(true);
    expect(morphIn("RK-262", zone).players.player1.discard).toEqual([]);
  });
});
