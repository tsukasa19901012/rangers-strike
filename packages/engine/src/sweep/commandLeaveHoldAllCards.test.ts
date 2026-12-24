/**
 * 全カードの効果で、コマンドゾーンから別のゾーンへ動いたカードにホールド（横向き）の状態が残らないかの確認（R-HOLD-02・R-ZONE-04）。
 *
 * 2026-12-14 報告（share Kxtz4AoX）: RS-121 ゴーゴードーザー【遺跡発掘】で、相手がホールド状態のコマンドゾーンから選んだ
 * 仮面ライダーアクセルが、ホールド状態のままラッシュエリアに出ていた（修正: core/helpers.ts leaveCommandZone）。
 * ここでは、効果の発動確認（effectsAllCards.test.ts）と同じ盤面・進め方で全カードを使い、両軍のコマンドゾーンのユニットのカードを
 * ホールド状態にし、ホールド状態のコマンドすべてに「支払いでホールドした」印（paymentHeld）を付けておく。paymentHeld は
 * コマンドゾーンの中だけの印なので、コマンドゾーンから動いたカードに残っていれば、コマンドゾーンの状態を持ち込んだことになる
 * （「ホールド状態で置く」効果は新しくホールドするので paymentHeld は付かない）。相手（player2）も、自分のコマンドゾーンの
 * カードを選べる選択では選ぶ（RS-121 等「相手は自分自身のコマンドゾーンから…選び」）。
 * 手札・山札・捨札・パワー等へ動いたものは applyAction の後処理（rules/resist.ts clearRegisterHoldOffField）でも消えるが、
 * ここでは行き先を問わず見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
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
  type Probe,
} from "./effectBoard";
import { commandHoldProbe, holdCommandUnits, type CommandHoldTally } from "./watch/commandHold";

const TIMEOUT = 300_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));

describe("全カードの効果でコマンドゾーンを離れたカードのホールド（R-HOLD-02・R-ZONE-04）", () => {
  const tally: CommandHoldTally = { moved: new Map(), problems: [] };
  const run = async (cards: CardDefinition[], check: (c: CardDefinition, probe: Probe) => void) => {
    tally.problems = [];
    for (const card of cards) {
      check(card, commandHoldProbe(tally, card.id));
      await breathe();
    }
  };

  it("「ラッシュしたとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasOnRushTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOnRush(c, policy, undefined, holdCommandUnits, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("「バトルエリアに出たとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasEnterBattleTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkEnterBattle(c, policy, undefined, holdCommandUnits, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("オペレーション", async () => {
    await run(allOperations, (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOperation(c, policy, undefined, holdCommandUnits, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("起動効果", async () => {
    tally.problems = [];
    await run(allFieldCards, (c) => {
      for (const policy of ["first", "last"] as const) checkActivations(c, policy, holdCommandUnits, () => commandHoldProbe(tally, c.id));
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("ホールド状態のコマンドがラッシュエリア・手札・捨札・山札・パワーへ動く効果を一度は通った", () => {
    const seen = Object.fromEntries([...tally.moved.entries()].sort((a, b) => b[1] - a[1]));
    const missing = ["rush", "hand", "discard", "deck", "power"].filter((z) => !(z in seen));
    expect({ missing, seen }).toMatchObject({ missing: [] });
  });
});
