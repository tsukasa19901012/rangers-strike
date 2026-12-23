import { describe, expect, it } from "vitest";
import {
  cardFilters,
  cardSearchText,
  emptySelection,
  filterSummary,
  foldSearchText,
  matchesFilters,
  matchesTerms,
  operationKind,
  searchTerms,
  toggleFilterOption,
  type FilterKey,
  type FilterSelection,
} from "./cardSearch";
import type { CardDefinition } from "../engineApi";
import { getCardEffect } from "@rangers-strike/cards";
import { isPermanentOperationCard } from "@rangers-strike/engine";
import { testEngine } from "../testing/engine";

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
    expect(filter("type").options.map((o) => o.id)).toEqual(["unit", "unit:S", "unit:M", "unit:L", "vehicle", "vehicle:S", "vehicle:M", "operation", "operation:resident", "operation:counter"]);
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

describe("card filters over the full pool (2026-12-23: NC・SP・常駐/カウンター・マルチカテゴリ・コストのマイナス)", () => {
  const api = testEngine.deckApi;
  const filters = cardFilters(api.cards);
  const filter = (key: FilterKey) => filters.find((f) => f.key === key)!;
  const hits = (picks: Partial<Record<FilterKey, string[]>>) => {
    const selection = emptySelection();
    for (const [key, ids] of Object.entries(picks)) for (const id of ids!) toggleFilterOption(filter(key as FilterKey), selection[key as FilterKey], id);
    return api.cards.filter((c) => matchesFilters(c, api.categories(c), filters, selection));
  };
  const ids = (cards: readonly CardDefinition[]) => cards.map((c) => c.id);

  it("sorts every operation into 常駐 / カウンター the way the engine plays it", () => {
    const definitions = Object.fromEntries(api.cards.map((c) => [c.id, c]));
    const operations = api.cards.filter((c) => c.type === "operation");
    expect(operations.length).toBeGreaterThan(200);
    for (const card of operations) {
      const resident = isPermanentOperationCard(definitions, card.id);
      const counter = getCardEffect(card.id)?.kind === "counter";
      expect([card.id, operationKind(card)]).toEqual([card.id, resident ? "resident" : counter ? "counter" : undefined]);
    }
    // The text leaves it out (RS-006, RS-008: a tag), or has no ※ (RS-071); the others only name the word.
    expect(operationKind(definitions["RS-006"]!)).toBe("counter");
    expect(operationKind(definitions["RS-008"]!)).toBe("resident");
    expect(operationKind(definitions["RS-071"]!)).toBe("resident");
    for (const id of ["RS-072", "RS-185", "BK-011"]) expect(operationKind(definitions[id]!)).toBeUndefined();
  });

  it("narrows operations by kind, and keeps オペレーション全部 apart from them", () => {
    const resident = hits({ type: ["operation:resident"] });
    const counter = hits({ type: ["operation:counter"] });
    expect(resident.length).toBeGreaterThan(0);
    expect(counter.length).toBeGreaterThan(0);
    expect(hits({ type: ["operation:resident", "operation:counter"] })).toHaveLength(resident.length + counter.length);
    expect(ids(hits({ type: ["operation:counter", "operation"] }))).toEqual(ids(api.cards.filter((c) => c.type === "operation")));
    expect(filterSummary(filter("type"), new Set(["operation:resident", "operation:counter"]))).toBe("常駐オペ・カウンターオペ");
  });

  it("narrows by NC, SP, multi-category and a minus cost, each value of the pool having its button", () => {
    expect(filter("nc").options.map((o) => o.short)).toEqual(["1", "2", "3", "4", "5", "6", "7", "L", "R", "RC", "なし"]);
    expect(filter("sp").options.map((o) => o.short)).toEqual(["1/2", "1/3", "1/4", "1/5", "1", "2", "3", "4", "！", "なし"]);
    // Every card falls under exactly one NC and one SP button.
    for (const key of ["nc", "sp"] as const) {
      for (const card of api.cards) expect(filter(key).options.filter((o) => o.test(card, []))).toHaveLength(1);
    }
    expect(ids(hits({ nc: ["R", "RC"] }))).toEqual(ids(api.cards.filter((c) => c.comboNumber === "R" || c.comboNumber === "RC")));
    expect(ids(hits({ nc: ["1"] }))).toEqual(ids(api.cards.filter((c) => c.comboNumber === 1)));
    expect(ids(hits({ sp: ["1"] }))).toEqual(ids(api.cards.filter((c) => c.sp === 1)));
    expect(ids(hits({ sp: ["special", "1/2"] }))).toEqual(ids(api.cards.filter((c) => c.sp === "special" || c.sp === "1/2")));
    const minus = hits({ cost: ["minus"] });
    expect(ids(minus)).toEqual(ids(api.cards.filter((c) => /-$/.test(String(c.powerCost)))));
    expect(minus.length).toBeGreaterThan(0);
    expect(filterSummary(filter("nc"), new Set(["1", "R"]))).toBe("NC1・R");
    expect(filterSummary(filter("nc"), new Set(["none"]))).toBe("NCなし");
    expect(filterSummary(filter("sp"), new Set(["special"]))).toBe("SP！");
    expect(filterSummary(filter("cost"), new Set(["minus"]))).toBe("コスト－");
  });

  it("narrows the chosen categories to multi-category cards, or leaves those out (2026-12-23: マルチのみ・マルチ除外)", () => {
    const multi = (c: CardDefinition) => Array.isArray(c.category) && c.category.length > 1;
    const has = (c: CardDefinition, id: string) => ([] as string[]).concat(c.category).includes(id);
    expect(ids(hits({ category: ["multi"] }))).toEqual(ids(api.cards.filter(multi)));
    expect(ids(hits({ category: ["single"] }))).toEqual(ids(api.cards.filter((c) => !multi(c))));
    // With categories chosen it cuts into those (AND), while the categories still add up (OR).
    expect(ids(hits({ category: ["ET", "multi"] }))).toEqual(ids(api.cards.filter((c) => has(c, "ET") && multi(c))));
    expect(ids(hits({ category: ["ET", "WB", "single"] }))).toEqual(ids(api.cards.filter((c) => (has(c, "ET") || has(c, "WB")) && !multi(c))));
    // Only one of the two at a time; the categories stay.
    const chosen = new Set<string>();
    for (const id of ["ET", "multi", "single"]) toggleFilterOption(filter("category"), chosen, id);
    expect([...chosen]).toEqual(["ET", "single"]);
    toggleFilterOption(filter("category"), chosen, "single");
    expect([...chosen]).toEqual(["ET"]);
    expect(filterSummary(filter("category"), new Set(["multi"]))).toBe("マルチのみ");
    expect(filterSummary(filter("category"), new Set(["ET", "single"]))).toBe("ET・マルチ除外");
  });
});
