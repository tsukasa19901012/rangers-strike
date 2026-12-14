/**
 * 「※これはラッシュするとき可能ならバトルエリアに置く」を持つカードの一覧の確認（2026-12-14 報告の横展開）。
 *
 * 2026-12-14 報告（share KhTLouQ6）: XG4-037 牛折神をラッシュしたとき、【荒ぶる折神】の選択が開くと、選択のあと
 * バトルエリアに置かれなかった（RS-090 レッドレーサーも、敵軍 RK-160 シザーズジャガー等の選択が開くと同じ）。
 * 操作待ちがあれば deferredAutoBattleEntry に積み、操作待ちが終わってから置くように直した（core/applyAction.ts）。
 *
 * この注記を持つカードは RS-090・XG4-037 の2枚で、どちらも cardSpec に「選択のあとバトルエリアに置く」回帰テストがある
 * （cardSpec/RS2-071-096.part2.test.ts・cardSpec/XG4-022-043.b.test.ts）。注記を持つカードが増えたら、そのカードにも
 * 同じテストを足すこと。
 */
import { hasAutoBattleEntryOnRushNote } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { all } from "./rushBoard";

describe("「ラッシュするとき可能ならバトルエリアに置く」を持つカード", () => {
  it("注記を持つのは RS-090 レッドレーサー・XG4-037 牛折神だけ（本文の文言とも一致する）", () => {
    const cards = all;
    const byNote = cards.filter((c) => hasAutoBattleEntryOnRushNote(c.id)).map((c) => c.id).sort();
    const byText = cards
      .filter((c) => (c.text ?? "").includes("ラッシュするとき可能ならバトルエリアに置く"))
      .map((c) => c.id)
      .sort();
    expect(byNote).toEqual(["RS-090", "XG4-037"]);
    expect(byText).toEqual(byNote);
  });
});
