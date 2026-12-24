/**
 * ほかの選択の後ろで待っている間に場から消えたカードが、その選択を開いたときに候補に残らないかの確認
 * （2026-12-11 ユーザー報告の横展開: RM-017 オメデトロフィーの後に開いた XG5-020 ボウケンレッドの選択の候補が、
 * 待っている間の盤面の変化を見ていなかった。全カードで試すと、選択を開く効果はどれも待っている間の変化を見ていなかった）。
 *
 * effectsAllCards.test.ts と同じ盤面・進め方で、そのカードの効果の最初の選択（カードを選ぶもの）が開いたら、
 * それを見張り役の選択（RS-558 ガンマジンの「1枚ドローしてもよい」と同じ形）の後ろに回す。待っている間に候補の
 * 1枚を別のゾーンへ移し、見張り役を見送ってその選択を開いたとき、
 * - 移したカードは候補に入っていない。
 * - ほかの候補はそのまま残っている（場所の変わらないカードを外さない）。
 */
import { describe, expect, it } from "vitest";
import {
  allEffectUnits,
  allOperations,
  checkEnterBattle,
  checkOnRush,
  checkOperation,
  hasEnterBattleTrigger,
  hasOnRushTrigger,
} from "./effectBoard";
import { staleChoiceProbe } from "./watch/staleChoice";

const TIMEOUT = 300_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));

describe("後ろで待つ選択は、待っている間に場から消えたカードを候補に残さない", () => {
  it("「ラッシュしたとき」", async () => {
    const bad: string[] = [];
    const counts = { checked: 0 };
    for (const u of allEffectUnits.filter(hasOnRushTrigger)) {
      await breathe();
      checkOnRush(u, "first", undefined, undefined, staleChoiceProbe(bad, `${u.id} ${u.name}`, counts));
    }
    expect(counts.checked).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  }, TIMEOUT);

  it("「バトルエリアに出たとき」", async () => {
    const bad: string[] = [];
    const counts = { checked: 0 };
    for (const u of allEffectUnits.filter(hasEnterBattleTrigger)) {
      await breathe();
      checkEnterBattle(u, "first", undefined, undefined, staleChoiceProbe(bad, `${u.id} ${u.name}`, counts));
    }
    expect(counts.checked).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  }, TIMEOUT);

  it("オペレーション", async () => {
    const bad: string[] = [];
    const counts = { checked: 0 };
    for (const op of allOperations) {
      await breathe();
      checkOperation(op, "first", undefined, undefined, staleChoiceProbe(bad, `${op.id} ${op.name}`, counts));
    }
    expect(counts.checked).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  }, TIMEOUT);
});
