/**
 * 「〜してもよい」の確認に、同じ結果になる手が2つ並ばないかの確認。
 *
 * 2026-12-24 のユーザーの質問「ゴーブルーの効果の発動すると選択を確定の違いは？」: 違いは無く、「行う」を選ぶ手と確定の手を両方
 * 合法手に出していた。オーレンジャーロボ・ブルースローワー・ピンクエイダーも同じ形だった。片方（確定）を出さないようにした
 * （rules/singleUseConfirm.ts）。前の記録と、窓が開いたままの対戦のために、確定そのものは今も受け付ける。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type Probe, type Tweak } from "./effectBoard";
import { all } from "./rushBoard";
import { checkAttack, checkNumberCombo, checkTurnEnd } from "./triggerBoard";

const vehicles = all.filter((d) => d.type === "vehicle" && d.size === "S").slice(0, 2);

/** 効果の条件を満たす盤面: 自軍コマンドは3つまでで1つはホールド状態、敵軍コマンドは5つ、ライドされていないSビークルが両軍にあり、自軍捨札にカードがある。 */
const ready: Tweak = (s) => {
  const [p1, p2] = [s.players.player1, s.players.player2];
  const filler = p1.deck[0]!.cardId;
  return {
    ...s,
    players: {
      player1: { ...p1, rush: [...p1.rush, mk(vehicles[0]!.id)], discard: [...p1.discard, mk(filler), mk(filler)], command: [...p1.command.slice(0, 2), mk(filler, { commandHeld: true })] },
      player2: { ...p2, rush: [...p2.rush, mk(vehicles[1]!.id)], command: Array.from({ length: 5 }, () => mk(filler, { commandHeld: false })) },
    },
  };
};

/** ログの言葉だけは「選択：使う」の有無で違うので、盤面だけを比べる。 */
const board = (s: GameState) => JSON.stringify({ ...s, log: undefined, definitions: undefined });
const isResolve = (a: GameAction): a is Extract<GameAction, { type: "resolve_effect_choice" }> => a.type === "resolve_effect_choice";
const isConfirm = (a: GameAction) => a.type === "confirm_effect_choice";

/** 「〜してもよい」の確認で、確定と、カードではない選択肢（"accept"・効果の id）が両方あり、結果が同じ。 */
function duplicated(s: GameState): boolean {
  if (s.pendingEffectChoice?.kind !== "confirm") return false;
  const actions = getLegalActions(s);
  const confirm = actions.find(isConfirm);
  const words = actions.filter(isResolve).filter((a) => /^[a-z][a-z0-9_]*$/.test(a.instanceId));
  if (!confirm || words.length === 0) return false;
  const c = applyAction(s, confirm);
  return words.some((w) => {
    const r = applyAction(s, w);
    return c.ok && r.ok && board(c.state) === board(r.state);
  });
}

const CARDS: [id: string, name: string, effectId: string, when: "rush" | "enter"][] = [
  ["RS-142", "オーレンジャーロボ", "crown_final_crush", "enter"],
  ["RS-384", "ブルースローワー", "rs384_water_discharge", "rush"],
  ["RS-387", "ピンクエイダー", "rs387_emergency_guide", "rush"],
  ["RS-389", "ゴーブルー", "rs389_life_search", "enter"],
];

/** そのカードの確認が開いた盤面。 */
function opened(id: string, effectId: string, when: "rush" | "enter"): GameState {
  let found: GameState | undefined;
  const look = (s: GameState) => {
    if (s.pendingEffectChoice?.effectId === effectId) found ??= s;
  };
  const probe: Probe = { see: look, afterAction: (_b, after) => look(after) };
  const d = all.find((x) => x.id === id)!;
  (when === "rush" ? checkOnRush : checkEnterBattle)(d, "first", undefined, ready, probe);
  if (!found) throw new Error(`${id} の確認が開かない`);
  return found;
}

describe("「〜してもよい」の確認に、同じ結果の手を2つ出さない", () => {
  for (const [id, name, effectId, when] of CARDS) {
    it(`${id} ${name}: 「行う」「行わない」の2つだけで、確定も同じ結果で受け付ける`, () => {
      const s = opened(id, effectId, when);
      const actions = getLegalActions(s);
      expect(actions.map((a) => a.type).sort()).toEqual(["resolve_effect_choice", "skip_effect_choice"]);
      const used = applyAction(s, actions.find(isResolve)!);
      const confirmed = applyAction(s, { type: "confirm_effect_choice", playerId: "player1" });
      expect(used.ok && confirmed.ok).toBe(true);
      expect(board(confirmed.state)).toBe(board(used.state));
      expect(board(used.state)).not.toBe(board(applyAction(s, { type: "skip_effect_choice", playerId: "player1" }).state));
      // 相手は確定できない。
      expect(applyAction(s, { type: "confirm_effect_choice", playerId: "player2" }).ok).toBe(false);
    });
  }

  it("全カードの効果で、同じ結果の「行う」と確定が並ばない", async () => {
    const hits = new Set<string>();
    const reached = new Set<string>();
    const probe = (d: CardDefinition): Probe => {
      const look = (s: GameState) => {
        const c = s.pendingEffectChoice;
        if (!c) return;
        reached.add(c.effectId);
        if (duplicated(s)) hits.add(`${d.id} ${d.name}: ${c.sourceCardId} ${c.effectId}`);
      };
      return { see: look, afterAction: (_before, after) => look(after) };
    };
    for (const d of [...allFieldCards, ...allOperations]) {
      await new Promise((resolve) => setImmediate(resolve));
      for (const tweak of [undefined, ready]) {
        if (d.type === "operation") {
          checkOperation(d, "first", undefined, tweak, probe(d));
          continue;
        }
        checkOnRush(d, "first", undefined, tweak, probe(d));
        checkEnterBattle(d, "first", undefined, tweak, probe(d));
        if (tweak) continue;
        checkActivations(d, "first", tweak, () => probe(d));
        if (d.type !== "unit") continue;
        await new Promise((resolve) => setImmediate(resolve));
        checkNumberCombo(d, "first", tweak, probe(d));
        checkAttack(d, "first", tweak, probe(d));
        checkTurnEnd(d, "first", "battle", tweak, probe(d));
      }
    }
    expect([...hits].sort()).toEqual([]);
    for (const [, , effectId] of CARDS) expect(reached.has(effectId), effectId).toBe(true);
    expect(reached.size).toBeGreaterThan(300);
  }, 900_000);
});
