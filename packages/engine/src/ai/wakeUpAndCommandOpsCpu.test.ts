/**
 * ウエイクアップ！で自身をリリースして「これをホールドしてもよい」を使い回すデッキと、コマンドゾーンから使うオペレーションを同じ進入で
 * リリースして使うデッキで、CPU 同士の対戦が最後まで進むこと（2026-12-30「全て横展開確認と網羅テストの追加を行って」）。
 *
 * どちらも「リリースする → ホールドする」が続くので、繰り返して終わらなくならないかを見る。
 * - エンジンが CPU の手を断らない・決着する・1 つの進入の選択が続きすぎない・コマンドの記録（heldCommandOps）が次の操作に残らない
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { all } from "../sweep/rushBoard";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import { pickCpuAction } from "./index";

const deck = (...rows: [id: string, count: number][]) => rows.flatMap(([id, n]) => Array.from({ length: n }, () => all.find((d) => d.id === id)!));
const DECKS = {
  "ウエイクアップ！とキバたち": deck(["RK-239", 6], ["RK-245", 4], ["RK-321", 4], ["RK-246", 4], ["RK-237", 4], ["XG1-075", 3], ["RK-322", 3], ["XG5-077", 3], ["XG2-062", 3], ["XG2-063", 3], ["XG4-068", 3]),
  "コマンドから使うオペレーションとリリース": deck(["XG7-030", 4], ["XG5-017", 4], ["XG5-016", 3], ["RS-029", 4], ["XG4-022", 4], ["XG4-041", 4], ["XG4-042", 4], ["XG4-043", 4], ["XG4-044", 4], ["XG7-019", 3], ["RK-189", 2]),
};
const CASES = Object.keys(DECKS).flatMap((name) => ([1, 2] as const).flatMap((level) => [1, 2, 3].map((seed) => ({ name: name as keyof typeof DECKS, level, seed }))));
const used = { wake: 0, op: 0 };

describe("ウエイクアップ！・コマンドから使うオペレーションのデッキで CPU 戦が止まらない", () => {
  it.each(CASES)("$name（Lv$level、seed $seed）", ({ name, level, seed }) => {
    const cards = DECKS[name];
    let s = createStarterGame({ player1Deck: cards, player2Deck: cards, seed, firstPlayer: seed % 2 ? "player1" : "player2" });
    let steps = 0;
    let streak = 0;
    for (; steps < 4000 && !s.winner; steps++) {
      const legal = getLegalActions(s);
      if (legal.length === 0) break;
      const action = pickCpuAction(s, legal[0]!.playerId, level) ?? legal[0]!;
      const effectId = s.pendingEffectChoice?.effectId ?? "";
      if (effectId === "rk239_wake_up_hold" && action.type === "resolve_effect_choice") used.wake++;
      if (/^(xg5_command_op|xg6008_sword_command)$|header_command/.test(effectId) && action.type !== "skip_effect_choice") used.op++;
      const r = applyAction(s, action);
      if (!r.ok) throw new Error(`${JSON.stringify(action)}: ${r.error}`);
      s = r.state!;
      streak = s.pendingEffectChoice ? streak + 1 : 0;
      expect(streak, `${effectId} が続く`).toBeLessThan(60);
      if (!s.pendingEffectChoice && !s.pendingLeave && !s.pendingRegister && !s.pendingDamagePayment) expect(s.heldCommandOps).toBeUndefined();
    }
    expect(s.winner, `${steps} 手で決着しない`).toBeTruthy();
  }, 60_000);

  it("どちらも実際に使われている", () => {
    expect(used.wake).toBeGreaterThan(0);
    expect(used.op).toBeGreaterThan(0);
  });
});
