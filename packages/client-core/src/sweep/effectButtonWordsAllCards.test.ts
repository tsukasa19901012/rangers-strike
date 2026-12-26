/**
 * 効果の選択の窓のボタンの言葉を、全カードで確かめる（2026-12-02 ユーザー要望「選択を確定だと何を確定するのかが分からない」
 * 「効果を発動する時も発動するなどの直感的にわかりやすい文言に」。text/choiceButtons.ts）。
 *
 * 見ること（人の軍が答える効果の選択の窓ごと）:
 * - カードを選ばない「〜してもよい」の確認に「選択を確定」「選ばない」が出ない（「発動する／発動しない」か、効果の言葉）。
 * - 効果の言葉1つだけの確認に「選ぶ: 使う」「選ぶ: 決定」が出ない（「発動する」）。
 * - どのボタンにも言葉がある（空・内部の id のままでない）。
 * - 相手のカードの効果で自分が答える確認に「発動する／発動しない」が出ない（2026-12-26 RK-146 デネブ: 相手の効果を発動させるかを
 *   こちらが決めているように見えた）。
 */
import { describe, expect, it } from "vitest";
import { getLegalActions, type GameState } from "@rangers-strike/engine";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type Probe } from "../../../engine/src/sweep/effectBoard";
import { describeAction, indexInstances } from "../text/labels";
import { isActivationConfirm } from "../text/choiceButtons";

type Window = { cardId: string; state: GameState };

/** 効果の選択の盤面（カードと効果ごとに1つ）。own = カードを使う人の軍が答える窓、enemy = 相手が答える窓。 */
function choiceWindows(): { own: Window[]; enemy: Window[] } {
  const out = { own: [] as Window[], enemy: [] as Window[] };
  const keys = new Set<string>();
  for (const d of [...allFieldCards, ...allOperations]) {
    const seen: GameState[] = [];
    const probe = (): Probe => ({ injected: true, see: (s) => seen.push(s) });
    try {
      if (d.type === "operation") checkOperation(d, "first", undefined, undefined, probe());
      else {
        checkOnRush(d, "first", undefined, undefined, probe());
        checkEnterBattle(d, "first", undefined, undefined, probe());
        checkActivations(d, "first", undefined, probe);
      }
    } catch {
      continue;
    }
    for (const s of seen) {
      const c = s.pendingEffectChoice;
      if (!c) continue;
      const side = c.playerId === "player1" ? "own" : "enemy";
      const key = `${side}|${d.id}|${c.effectId}`;
      if (keys.has(key)) continue;
      keys.add(key);
      out[side].push({ cardId: d.id, state: s });
    }
  }
  return out;
}

const { own: windows, enemy: enemyWindows } = choiceWindows();

function buttons(state: GameState, player = "player1"): string[] {
  const index = indexInstances(state);
  return getLegalActions(state)
    .filter((a) => (a as { playerId?: string }).playerId === player)
    .filter((a) => a.type === "confirm_effect_choice" || a.type === "skip_effect_choice" || a.type === "resolve_effect_choice" || a.type === "initiate_command_payment")
    .map((a) => describeAction(state, a, index));
}

describe("効果の選択のボタンの言葉（全カード）", () => {
  it("集めた窓がある", () => {
    expect(windows.length).toBeGreaterThan(300);
    expect(windows.filter((w) => isActivationConfirm(w.state.pendingEffectChoice!)).length).toBeGreaterThan(30);
  });

  it("カードを選ばない「〜してもよい」の確認に「選択を確定」「選ばない」が出ない", () => {
    const bad = windows
      .filter((w) => isActivationConfirm(w.state.pendingEffectChoice!))
      .map((w) => ({ card: w.cardId, effect: w.state.pendingEffectChoice!.effectId, labels: buttons(w.state) }))
      .filter((w) => w.labels.some((l) => l === "選択を確定" || l === "選ばない"));
    expect(bad).toEqual([]);
  });

  it("効果の言葉1つだけの確認に「選ぶ: 使う」「選ぶ: 決定」が出ない", () => {
    const bad = windows
      .map((w) => ({ card: w.cardId, effect: w.state.pendingEffectChoice!.effectId, labels: buttons(w.state) }))
      .filter((w) => w.labels.some((l) => l === "選ぶ: 使う" || l === "選ぶ: 決定"));
    expect(bad).toEqual([]);
  });

  it("どのボタンにも言葉がある", () => {
    const bad = windows.flatMap((w) => buttons(w.state).filter((l) => !l || /^[a-z_]+$/.test(l)).map((l) => `${w.cardId}: ${l}`));
    expect(bad).toEqual([]);
  });

  it("相手のカードの効果で自分が答える確認に「発動する／発動しない」が出ない", () => {
    // player1 のカード（1枚だけ使う盤面）の効果に、player2 が答える窓。
    const confirms = enemyWindows.filter((w) => w.state.pendingEffectChoice!.sourceCardId === w.cardId && isActivationConfirm(w.state.pendingEffectChoice!));
    expect(confirms.map((w) => w.cardId)).toEqual(expect.arrayContaining(["RK-146", "RK-198", "RK-275", "RM-034"]));
    const bad = confirms
      .map((w) => ({ card: w.cardId, effect: w.state.pendingEffectChoice!.effectId, labels: buttons(w.state, "player2") }))
      .filter((w) => w.labels.some((l) => l.startsWith("発動")));
    expect(bad).toEqual([]);
  });
});
