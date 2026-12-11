import { describe, expect, it } from "vitest";
import { partnerNameMatches, sharesCardName } from "./cardNames";

const def = (name: string, text = "") => ({ name, text });

describe("sharesCardName（「同じカード名」を比べる効果）", () => {
  it("カード名が同じなら同名", () => {
    expect(sharesCardName(def("マジレッド"), def("マジレッド"))).toBe(true);
  });

  it("「※これは「X」としてつかえる」の別名でも同名になる（どちら側の別名でもよい）（atwiki/page-1668 Q1・page-1739）", () => {
    const red = def("マジレッド", "※これは「マジフェニックス」としてつかえる。【レッドファイヤー】「SP1」");
    expect(sharesCardName(red, def("マジフェニックス"))).toBe(true);
    expect(sharesCardName(def("マジフェニックス"), red)).toBe(true);
  });

  it("名前の一部が同じだけなら同名ではない", () => {
    expect(sharesCardName(def("仮面ライダーキバ"), def("仮面ライダーキバGF"))).toBe(false);
    expect(sharesCardName(undefined, def("マジレッド"))).toBe(false);
  });
});

describe("partnerNameMatches（追加条件の「自軍「X」」）", () => {
  it("完全一致で比べ、空白と全角半角の違いだけは無視する", () => {
    expect(partnerNameMatches("仮面ライダーキバ", "仮面ライダーキバ")).toBe(true);
    expect(partnerNameMatches("仮面ライダー キバ", "仮面ライダーキバ")).toBe(true);
  });

  it("名前に含むだけでは当てはまらない（atwiki/page-1247 コメント「それは無理です」）", () => {
    expect(partnerNameMatches("仮面ライダーキバGF", "仮面ライダーキバ")).toBe(false);
    expect(partnerNameMatches("仮面ライダーキバDF", "仮面ライダーキバ")).toBe(false);
    expect(partnerNameMatches(undefined, "仮面ライダーキバ")).toBe(false);
  });
});
