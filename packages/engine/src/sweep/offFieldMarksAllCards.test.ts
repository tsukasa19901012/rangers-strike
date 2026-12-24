/**
 * 全カードの効果で、場（ラッシュ・バトルエリア）を離れたユニットの「このターン」の印が消えるかの確認（R-ZONE-04）。
 *
 * 2026-12-09 報告（share zw6HQXoX）: XG4-077 仮面ライダーZX を同じターンに出し直すと、1回目の「ラッシュ済み」の印が
 * 残っていて RS-433 ネコマルが発動しなかった（修正: rules/turnModifiers.ts dropUnitTurnMarksOffField）。
 * ここでは、効果の発動確認（effectsAllCards.test.ts）と同じ盤面・進め方で全カードを使い、場のユニット全部に
 * ユニット用の印（ラッシュ済み等）と「ラッシュフェイズに1度」の使用記録を付けておく。合法手を1つ適用するたびに、
 * 場にいないカードに印・記録が残っていないかを見る。あわせて、どの行き先（手札・山札・捨札・パワー・コマンド・除外・
 * 重ねる）に離れたかを数え、主な行き先がすべて一度は通ったことを確かめる。
 * 2026-12-24 X の報告（12/22: RK-203 のあとウラ向きのカードがコマンドに置かれた）の横展開で、カードそのものに付く印（ウラ向き・
 * 「BPが500になる」等の値・このターンだけの付与。rules/resist.ts stripAreaState）も同じように見る。
 * 出し直す側（手札からのラッシュ・ゾーンからのラッシュ・効果ラッシュ）は src/unitReentryAllPaths.test.ts で見る。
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
import { markField, offFieldMarksProbe, type OffFieldTally } from "./watch/offFieldMarks";

const TIMEOUT = 300_000;
/**
 * 何秒もイベントループを止めると、vitest のワーカーの通信（onTaskUpdate）が時間切れになり「Unhandled Error」で落ちる
 * （CI で起きた）。2 通りの選び方で進めるので、カード 1 枚ごとに処理を返す。
 */
const breathe = () => new Promise((resolve) => setImmediate(resolve));

/** 全カードを通して、少なくとも一度は通るはずの行き先（自軍・敵軍のユニットのどちらかで）。 */
const EXPECTED_DESTINATIONS = [
  "手札",
  "山札",
  "捨札",
  "パワー（オモテ）",
  "パワー（ウラ）",
  "コマンド（リリース）",
  "コマンド（ホールド）",
  "除外",
  "重ねる",
];

describe("全カードの効果で場を離れたユニットの印（R-ZONE-04）", () => {
  const tally: OffFieldTally = { leaves: new Map(), problems: [] };
  const run = async (cards: CardDefinition[], check: (c: CardDefinition, probe: Probe) => void) => {
    for (const card of cards) {
      check(card, offFieldMarksProbe(tally, card.id));
      await breathe();
    }
  };

  it("「ラッシュしたとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasOnRushTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOnRush(c, policy, undefined, markField, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("「バトルエリアに出たとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasEnterBattleTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkEnterBattle(c, policy, undefined, markField, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("オペレーション", async () => {
    await run(allOperations, (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOperation(c, policy, undefined, markField, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("起動効果", async () => {
    await run(allFieldCards, (c) => {
      for (const policy of ["first", "last"] as const) checkActivations(c, policy, markField, () => offFieldMarksProbe(tally, c.id));
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("主な行き先（手札・山札・捨札・パワーのオモテ/ウラ・コマンドのリリース/ホールド・除外・重ねる）をすべて一度は通った", () => {
    const seen = [...tally.leaves.entries()].sort((a, b) => b[1] - a[1]);
    // 失敗したときに、どこへ何回離れたかが分かるように出す。
    const missing = EXPECTED_DESTINATIONS.filter((d) => !seen.some(([to]) => to.endsWith(`→${d}`)));
    expect({ missing, seen: Object.fromEntries(seen) }).toMatchObject({ missing: [] });
  });
});
