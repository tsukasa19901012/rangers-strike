/**
 * XG6-060 タカカン「※これが自軍コマンドゾーンに置かれたとき、これを手札に加えてもよい。」が、効果でコマンドゾーンに
 * 置かれたときにも必ず選べるかの確認（2026-12-11 の報告: XG7-037 カイザファイズ【紅と金】でタカカンを置いて回収すると、
 * 2回目が出なかった。その横展開）。
 *
 * effectsAllCards.test.ts と同じ盤面・進め方で、本文に「コマンドゾーンに…置」とあるカードの効果を使う。両軍の手札・山札の
 * 上と下・捨札・パワーゾーンにタカカンを置いておき、効果の途中でタカカンがコマンドゾーンに置かれたら、その持ち主に
 * 「手札に加えてもよい」の確認が一度は開くこと（後ろの選択に積まれて消えない・ターンが渡ってから開かない）を見る。
 */
import { describe, expect, it } from "vitest";
import {
  allEffectUnits,
  allFieldCards,
  allOperations,
  checkActivations,
  checkEnterBattle,
  checkOnRush,
  checkOperation,
  hasEnterBattleTrigger,
  hasOnRushTrigger,
  type ChoicePolicy,
} from "./effectBoard";
import { placesIntoCommand, takakanMissed, takakanWatch, withTakakan, type TakakanWatch } from "./watch/takakan";

const TIMEOUT = 180_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));
const POLICIES: ChoicePolicy[] = ["first", "last"];

describe("XG6-060 タカカン※は、効果でコマンドゾーンに置かれたときも選べる", () => {
  for (const policy of POLICIES) {
    it(`「ラッシュしたとき」（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const u of allEffectUnits.filter((c) => hasOnRushTrigger(c) && placesIntoCommand(c))) {
        await breathe();
        const w = takakanWatch();
        if (takakanMissed(checkOnRush(u, policy, undefined, withTakakan, w), w)) bad.push(`${u.id} ${u.name}`);
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);

    it(`「バトルエリアに出たとき」（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const u of allEffectUnits.filter((c) => hasEnterBattleTrigger(c) && placesIntoCommand(c))) {
        await breathe();
        const w = takakanWatch();
        if (takakanMissed(checkEnterBattle(u, policy, undefined, withTakakan, w), w)) bad.push(`${u.id} ${u.name}`);
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);

    it(`オペレーション（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const op of allOperations.filter(placesIntoCommand)) {
        await breathe();
        const w = takakanWatch();
        if (takakanMissed(checkOperation(op, policy, undefined, withTakakan, w), w)) bad.push(`${op.id} ${op.name}`);
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);

    it(`起動効果（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const card of allFieldCards.filter(placesIntoCommand)) {
        await breathe();
        for (const { where, outcome, probe } of checkActivations(card, policy, withTakakan, takakanWatch)) {
          if (probe && takakanMissed(outcome, probe as TakakanWatch)) bad.push(`${card.id} ${card.name} ${where}`);
        }
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);
  }

  // 見張りが働いているか（この盤面で山札の上のタカカンを置くカード: BK-014 ファイズドライバーの「ひいて置く」）。
  it("見張りが働いている（BK-014 でタカカンが置かれ、確認が開いたと数える）", () => {
    const op = allOperations.find((c) => c.id === "BK-014");
    expect(op).toBeDefined();
    const w = takakanWatch();
    checkOperation(op!, "last", undefined, withTakakan, w);
    expect(w.arrived.size).toBeGreaterThan(0);
    expect(w.offered.size).toBe(w.arrived.size);
  });
});
