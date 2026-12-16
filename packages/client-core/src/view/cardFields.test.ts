import { describe, expect, it } from "vitest";
import { cardFieldLines, cardKindLabel, effectParagraphs, rarityLabel } from "./cardFields";

describe("effectParagraphs", () => {
  it("starts each ※ and 【】 effect on its own line", () => {
    expect(effectParagraphs("合体―A＋B ※変更される⇒合体―A 【激激臨臨斬】自軍ターン中")).toBe("合体―A＋B\n※変更される⇒合体―A\n【激激臨臨斬】自軍ターン中");
    expect(effectParagraphs("パトシグナー【ジャスティス】これ")).toBe("パトシグナー\n【ジャスティス】これ");
  });

  it("keeps granted and quoted effects inside their sentence", () => {
    expect(effectParagraphs("能力を得る⇒※レジスト（説明）")).toBe("能力を得る⇒※レジスト（説明）");
    expect(effectParagraphs("「【ジュウオウ】」を持つ")).toBe("「【ジュウオウ】」を持つ");
  });
});

describe("cardFieldLines", () => {
  it("lists a unit's attributes as the wiki does", () => {
    const def = { id: "X-1", name: "X", type: "unit", category: ["WB", "DA"], bp: 4000, sp: "1/2", powerCost: 4, comboNumber: "RC", features: ["仮面ライダー", "男"], works: ["仮面ライダーオーズ/OOO"] } as never;
    expect(cardFieldLines(def)).toEqual(["種類：ユニット", "カテゴリ：ワイルドビースト/ダークアライアンス", "BP：4000", "SP：1/2", "必要パワー：4", "追加条件：なし", "CN：RC", "特徴：仮面ライダー/男", "作品：仮面ライダーオーズ/OOO"]);
  });

  it("lists each work of a card from two works (SX-009) on its own line", () => {
    const def = { id: "X-2", name: "X", type: "unit", category: ["MA"], powerCost: 0, works: ["天装戦隊ゴセイジャー", "海賊戦隊ゴーカイジャー"] } as never;
    expect(cardFieldLines(def).filter((l) => l.startsWith("作品"))).toEqual(["作品：天装戦隊ゴセイジャー", "作品：海賊戦隊ゴーカイジャー"]);
  });
});

describe("rarity", () => {
  // 2026-12-16: the card detail views now show the rarity, as atwiki lists it (before 作品).
  it("lists the rarity by name with its mark, before the works", () => {
    const def = { id: "X-4", name: "X", type: "operation", category: ["ET"], powerCost: 8, rarity: "R", works: ["秘密戦隊ゴレンジャー"] } as never;
    expect(cardFieldLines(def).slice(-2)).toEqual(["レアリティ：レア（R）", "作品：秘密戦隊ゴレンジャー"]);
  });

  it("names every rarity", () => {
    const names = (["N", "R", "SR", "NR", "SC", "PR", "MR", "LR"] as const).map((rarity) => rarityLabel({ rarity }));
    expect(names).toEqual(["ノーマル（N）", "レア（R）", "スーパーレア（SR）", "ノーマルレア（NR）", "シークレットレア（SC）", "プロモーション（PR）", "メモリアルレア（MR）", "リミテッドレア（LR）"]);
  });
});

describe("cardKindLabel", () => {
  // 2026-12-13: the card detail views showed the type and the size apart (「ユニット」「サイズ：S」, or only 「ユニット」 on a phone).
  it("puts the size in front of a unit or vehicle, as the cards print the kind", () => {
    expect(cardKindLabel({ type: "unit", size: "S" })).toBe("Sユニット");
    expect(cardKindLabel({ type: "unit", size: "SC" })).toBe("SCユニット");
    expect(cardKindLabel({ type: "unit", size: "XL" })).toBe("XLユニット");
    expect(cardKindLabel({ type: "vehicle", size: "M" })).toBe("Mビークル");
    expect(cardKindLabel({ type: "operation" })).toBe("オペレーション");
    expect(cardFieldLines({ id: "X-3", name: "X", type: "vehicle", size: "M", category: ["ET"], powerCost: 3 } as never)[0]).toBe("種類：Mビークル");
  });
});
