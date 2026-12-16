import { describe, expect, it } from "vitest";
import {
  cardFilters,
  cardSearchText,
  emptySelection,
  filterSummary,
  foldSearchText,
  matchesFilters,
  matchesTerms,
  searchTerms,
  toggleFilterOption,
  type FilterKey,
  type FilterSelection,
} from "./cardSearch";
import type { CardDefinition } from "../engineApi";

describe("card search text", () => {
  it("folds width, case and katakana / hiragana", () => {
    expect(foldSearchText("ﾚｯﾄﾞ")).toBe(foldSearchText("れっど"));
    expect(foldSearchText("レッド")).toBe("れっど");
    expect(foldSearchText("ＸＧ３")).toBe("xg3");
  });

  it("matches every space-separated word against number, name, features and text", () => {
    const card = { id: "XG3-012", name: "ゴーカイレッド", features: ["レッド", "男"], text: "【登場時】カードを1枚引く。" } as unknown as CardDefinition;
    const haystack = cardSearchText(card);
    expect(matchesTerms(haystack, searchTerms("xg3"))).toBe(true);
    expect(matchesTerms(haystack, searchTerms("ごーかい　登場時"))).toBe(true);
    expect(matchesTerms(haystack, searchTerms("男 1枚"))).toBe(true);
    expect(matchesTerms(haystack, searchTerms("ゴーカイ ブルー"))).toBe(false);
    expect(searchTerms("  ")).toEqual([]);
  });

  it("matches the card's works (作品名)", () => {
    const card = { id: "XG7-003", name: "ゴーカイレッド", works: ["海賊戦隊ゴーカイジャー"] } as unknown as CardDefinition;
    expect(matchesTerms(cardSearchText(card), searchTerms("海賊戦隊"))).toBe(true);
  });
});

describe("card filters (2026-12-16: 項目内はOR・項目どうしはAND、ユニット・ビークルはサイズでも)", () => {
  const card = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, name: id, type, rarity: "N", ...extra }) as unknown as CardDefinition;
  const pool = [
    card("RS-001", "unit", { size: "S", powerCost: 0, bp: 1000, rarity: "N" }),
    card("RS-002", "unit", { size: "M", powerCost: 1, bp: 3000, rarity: "R" }),
    card("RS-003", "unit", { size: "L", powerCost: 2, bp: 5000, rarity: "SR" }),
    card("RS-004", "unit", { size: "S", powerCost: 3, bp: 2000, rarity: "MR" }),
    card("RK-001", "vehicle", { size: "S", powerCost: 1, bp: 2000, rarity: "N" }),
    card("RK-002", "vehicle", { size: "M", powerCost: 2, bp: 4000, rarity: "R" }),
    card("RK-003", "operation", { powerCost: 0, rarity: "N" }),
  ];
  const filters = cardFilters(pool);
  const filter = (key: FilterKey) => filters.find((f) => f.key === key)!;
  const hits = (selection: FilterSelection) => pool.filter((c) => matchesFilters(c, [], filters, selection)).map((c) => c.id);
  const pick = (picks: Partial<Record<FilterKey, string[]>>) => {
    const selection = emptySelection();
    for (const [key, ids] of Object.entries(picks)) for (const id of ids!) toggleFilterOption(filter(key as FilterKey), selection[key as FilterKey], id);
    return selection;
  };

  it("offers each kind with the sizes its cards come in, and the rarities in the pool", () => {
    expect(filter("type").options.map((o) => o.id)).toEqual(["unit", "unit:S", "unit:M", "unit:L", "operation", "vehicle", "vehicle:S", "vehicle:M"]);
    expect(filter("rarity").options.map((o) => o.id)).toEqual(["N", "R", "SR", "MR"]);
    expect(filter("type").options.find((o) => o.id === "unit:S")!.parent).toBe("unit");
  });

  it("matches any chosen option inside a filter and every filter together", () => {
    expect(hits(emptySelection())).toHaveLength(pool.length);
    expect(hits(pick({ cost: ["0", "1", "2"] }))).toEqual(["RS-001", "RS-002", "RS-003", "RK-001", "RK-002", "RK-003"]);
    expect(hits(pick({ cost: ["0", "1", "2"], type: ["unit:S"] }))).toEqual(["RS-001"]);
    expect(hits(pick({ type: ["unit:S", "vehicle"] }))).toEqual(["RS-001", "RS-004", "RK-001", "RK-002"]);
    expect(hits(pick({ rarity: ["R", "MR"] }))).toEqual(["RS-002", "RS-004", "RK-002"]);
    expect(hits(pick({ rarity: ["N"], set: ["RK"] }))).toEqual(["RK-001", "RK-003"]);
    expect(hits(pick({ bp: ["none", "BP〜2000"] }))).toEqual(["RS-001", "RS-004", "RK-001", "RK-003"]);
  });

  it("takes a kind off when one of its sizes is chosen, and its sizes off when the kind is", () => {
    const chosen = new Set<string>();
    toggleFilterOption(filter("type"), chosen, "unit:S");
    toggleFilterOption(filter("type"), chosen, "unit:M");
    expect([...chosen]).toEqual(["unit:S", "unit:M"]);
    toggleFilterOption(filter("type"), chosen, "unit");
    expect([...chosen]).toEqual(["unit"]);
    toggleFilterOption(filter("type"), chosen, "unit:L");
    expect([...chosen]).toEqual(["unit:L"]);
    toggleFilterOption(filter("type"), chosen, "unit:L");
    expect([...chosen]).toEqual([]);
  });

  it("sums the choices up for a chip", () => {
    expect(filterSummary(filter("cost"), new Set())).toBe("全コスト");
    expect(filterSummary(filter("cost"), new Set(["3"]))).toBe("コスト3");
    expect(filterSummary(filter("cost"), new Set(["0", "1", "2"]))).toBe("コスト0・1・2");
    expect(filterSummary(filter("type"), new Set(["unit:S"]))).toBe("Sユニット");
    expect(filterSummary(filter("type"), new Set(["unit:S", "vehicle"]))).toBe("Sユニット・ビークル");
    expect(filterSummary(filter("rarity"), new Set(["SR", "MR"]))).toBe("SR・MR");
    expect(filterSummary(filter("bp"), new Set(["BP〜2000", "none"]))).toBe("BP〜2000・なし");
  });
});
