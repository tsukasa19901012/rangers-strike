/**
 * RK-022 ライダーパス・RK-080 超変身・RK-082 オルタフォースで、バトルエリアのユニットと置き換えたカードは「バトルエリアに出た」扱い
 * （R-REPL-04・R-TIME-08。2026-12-26 報告 share CPHFbdL6: RS-504 獣人メレ【臨獣カメレオン拳】が発動しなかった）。
 * 重ねられるカード全部で、置き換えるたびに
 *  - 獣人メレの選択がちょうど1回開く（自分の効果の選択のあとでもよい）
 *  - ラッシュエリアのユニットと置き換えたときは開かない
 *  - 自軍ラッシュフェイズなので、アタックの手番やナンバーコンビネーション待ちが残らず、続けて次の置き換えに進める
 */
import { describe, expect, it } from "vitest";
import { getDefinition } from "../core/catalog";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { raw, act, inst, legal, st, powerCards, deckCards } from "../cardSpec/RK2-022-042.helpers";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { allEffectUnits, mk } from "./effectBoard";

const SWAPS = [
  { op: "RK-022", feature: "DEN-O", unit: "RK-061" },
  { op: "RK-080", feature: "アマダム", unit: "RK-103" },
  { op: "RK-082", feature: "賢者の石", unit: "RK-105" },
] as const;

function board(op: string, unit: string, stack: string, where: "battle" | "rush"): GameState {
  const target = inst(unit, "from");
  const filler = (n: number): CardInstance[] => Array.from({ length: n }, (_, i) => inst("TST-UNIT-0", `f${i}`));
  return st({
    phase: "rush",
    player1: {
      operation: [{ ...inst(op, "op"), stackedCards: [inst(stack, "in")] }],
      battle: where === "battle" ? [...filler(1), target] : filler(1),
      rush: [inst("RS-504", "mele"), inst(unit, "mat"), inst("TST-UNIT-0", "r0"), ...(where === "rush" ? [target] : [])],
      power: powerCards(12),
      command: Array.from({ length: 5 }, (_, i) => inst("TST-OP-ET", `c${i}`)),
      hand: [mk("RS-001")],
      deck: deckCards(10),
    },
    player2: { battle: [inst("RS-001", "e1")], rush: [inst("RS-058", "e2")], command: [inst("TST-OP-ET", "ec")], hand: [mk("RS-001")], deck: deckCards(10, "e") },
  });
}

/** 置き換えて最後まで進め、獣人メレの選択に答えた回数を数える。置き換えられなければ null。 */
function swap(start: GameState, unit: string, card: string, policy: "first" | "skip"): { mele: number; s: GameState; stuck?: string } | null {
  const open = legal(start).find((a) => a.type === "activate_resident_operation" && a.targetInstanceId === `${unit}:from`);
  if (!open) return null;
  let s = act(start, open);
  let mele = 0;
  for (let i = 0; i < 40; i++) {
    const choice = s.pendingEffectChoice;
    if (!choice && !s.pendingCommandPayment && !s.pendingMorph && !s.pendingRushCounter) return { mele, s };
    const actions = legal(s);
    const skip = actions.find((a) => a.type === "skip_effect_choice");
    const pickCard = actions.find((a) => a.type === "resolve_effect_choice" && a.instanceId === card);
    const swapping = choice?.effectId.startsWith("rider_pass") ?? false;
    const next: GameAction | undefined = swapping ? pickCard ?? actions.find((a) => a.type !== "skip_effect_choice") : policy === "skip" ? skip ?? actions[0] : actions[0];
    if (!next) return { mele, s, stuck: choice?.effectId ?? "?" };
    if (choice?.sourceCardId === "RS-504") mele += 1;
    s = raw(s, next);
  }
  return { mele, s, stuck: "終わらない" };
}

describe("置き換えの常駐: バトルエリアで置き換えたら「バトルエリアに出たとき」が発動する（全カード）", () => {
  it.each(SWAPS)("$op", async ({ op, feature, unit }) => {
    const cards = allEffectUnits.filter((d) => (d.features ?? []).includes(feature));
    const bad: string[] = [];
    let swapped = 0;
    for (const card of cards) {
      await yieldToEventLoop();
      for (const where of ["battle", "rush"] as const) {
        for (const policy of ["first", "skip"] as const) {
          const r = swap(board(op, unit, card.id, where), unit, `${card.id}:in`, policy);
          if (!r) continue;
          const p1 = r.s.players.player1;
          const label = `${card.id} ${card.name} ${where}/${policy}`;
          if (r.stuck) bad.push(`${label}: 止まる ${r.stuck}`);
          else if (r.s.winner) continue;
          else {
            swapped += 1;
            const want = where === "battle" ? 1 : 0;
            const moved = where === "rush" && p1.battle.some((c) => c.instanceId === `${card.id}:in`);
            if (r.mele !== want && !moved) bad.push(`${label}: 獣人メレ ${r.mele}回 ${r.s.log.slice(-8).join(" / ")}`);
            if (r.s.phase !== "rush" || r.s.activePlayer !== "player1") bad.push(`${label}: ${r.s.phase} ${r.s.activePlayer}`);
            if (r.s.pendingBattleEntry) bad.push(`${label}: アタックの手番が残る`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
    expect(swapped).toBeGreaterThan(cards.length * 2);
    expect(getDefinition(st({}).definitions, op)?.type).toBe("operation");
  }, 300_000);
});
