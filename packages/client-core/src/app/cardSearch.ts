// Card search for the deck builder: filters over the card data fields (type
// and size or operation kind, category, set, power cost, BP, SP, number (NC),
// rarity) and free-text search over a card's number,
// name, features, works (作品名) and effect text. No UI here; DeckBuilder keeps the state.
import type { CardDefinition } from "../engineApi";

export type FilterKey = "type" | "category" | "set" | "cost" | "bp" | "sp" | "nc" | "rarity";

export type FilterOption = {
  id: string;
  /** Menu row text. */
  label: string;
  /** Button text in the filter panel (「S」「0」「ET」). */
  short: string;
  /** Chip text when this option alone is chosen (defaults to label). */
  chip?: string;
  /**
   * A size of a kind (「Sユニット」) or a kind of operation (「常駐」) names its type's option here (「ユニット」):
   * the panel frames them together, and choosing one takes the other off (the type already covers all of them).
   */
  parent?: string;
  /**
   * Options that narrow the filter's other choices instead of adding to them (「マルチのみ」「マルチ除外」:
   * ET + マルチのみ is the multi-category ET cards). Those with the same name are framed together, one at a time.
   */
  narrows?: string;
  test: (card: CardDefinition, categories: readonly string[]) => boolean;
};

export type CardFilter = {
  key: FilterKey;
  title: string;
  /** Chip text when nothing is chosen (「全種類」). */
  allLabel: string;
  /** Put before the chosen options' short names when two or more are chosen (「コスト0・1・2」). */
  prefix: string;
  /** Join the chosen options' chip texts instead (「Sユニット・ビークル」). */
  joinChips?: boolean;
  options: FilterOption[];
};

/** Chosen option ids per filter; an empty set means every card. */
export type FilterSelection = Record<FilterKey, Set<string>>;

export const FILTER_KEYS: readonly FilterKey[] = ["type", "category", "set", "cost", "bp", "sp", "nc", "rarity"];

export function emptySelection(): FilterSelection {
  return {
    type: new Set(),
    category: new Set(),
    set: new Set(),
    cost: new Set(),
    bp: new Set(),
    sp: new Set(),
    nc: new Set(),
    rarity: new Set(),
  };
}

/** Leading number of a power cost ("7+", "10-", 3), or NaN. */
export function costValue(card: CardDefinition): number {
  return typeof card.powerCost === "number" ? card.powerCost : Number.parseInt(String(card.powerCost), 10);
}

/**
 * 常駐 / カウンター, or neither. The card data has no field for it: most cards open their text with it
 * (「※常駐」, a few 「常駐（…」), and the RS-0xx ones whose text leaves it out carry it as a tag. The tests
 * check every operation in the pool against how the engine plays it.
 */
export function operationKind(card: CardDefinition): "resident" | "counter" | undefined {
  if (card.type !== "operation") return undefined;
  const has = (mark: string) => !!card.tags?.includes(mark) || new RegExp(`^※?${mark}`).test(card.text?.trim() ?? "");
  return has("常駐") ? "resident" : has("カウンター") ? "counter" : undefined;
}

/** Set code from the card number: "XG3-012" -> "XG3", "RS-001" -> "RS". */
export function setCode(card: CardDefinition): string {
  return card.id.replace(/-.*$/, "");
}

const SET_ORDER = ["RS", "RK", "RM", "BK", "XG1", "XG2", "XG3", "XG4", "XG5", "XG6", "XG7", "XP"];

const CATEGORY_LABELS: Record<string, string> = {
  ET: "ET アーステクノロジー",
  WB: "WB ワイルドビースト",
  OT: "OT オーバーテクノロジー",
  MA: "MA ミスティックアームズ",
  DA: "DA ダークアライアンス",
};

/** Sizes in the order the panel shows them; only the sizes some card of that kind has are offered. */
const SIZE_ORDER = ["S", "M", "L", "XL", "SC"];

/** SP and number (NC) values in the order the panel shows them; only the values some card has are offered. */
const SP_ORDER = ["1/2", "1/3", "1/4", "1/5", "1", "2", "3", "4", "special"];
const NC_ORDER = ["1", "2", "3", "4", "5", "6", "7", "L", "R", "RC"];

/** Rarities in the order the panel shows them; only the rarities some card has are offered. */
const RARITY_ORDER: [string, string][] = [
  ["N", "ノーマル"],
  ["R", "レア"],
  ["SR", "スーパーレア"],
  ["NR", "ノーマルレア"],
  ["SC", "シークレットレア"],
  ["MR", "メモリアルレア"],
  ["LR", "リミテッドレア"],
  ["PR", "プロモーション"],
];

function range(id: string, label: string, short: string, min: number, max: number, field: (card: CardDefinition) => number | undefined): FilterOption {
  return {
    id,
    label,
    short,
    test: (card) => {
      const value = field(card);
      return value !== undefined && !Number.isNaN(value) && value >= min && value <= max;
    },
  };
}

/** One option per value of a field (「SP1/2」「NC3」) in `order`, then 「なし」 for the cards without one. */
function valueOptions(pool: readonly CardDefinition[], name: string, order: readonly string[], field: (card: CardDefinition) => string | undefined): FilterOption[] {
  const values = new Set(pool.map(field));
  return [
    ...order.filter((value) => values.has(value)).map((value) => {
      const short = value === "special" ? "！" : value;
      return { id: value, label: `${name}${short}`, short, test: (card: CardDefinition) => field(card) === value };
    }),
    { id: "none", label: `${name}なし`, short: "なし", test: (card) => field(card) === undefined },
  ];
}

/** A kind (ユニット / ビークル) and one option per size its cards come in. */
function kindOptions(pool: readonly CardDefinition[], type: "unit" | "vehicle", name: string): FilterOption[] {
  const sizes = new Set(pool.filter((card) => card.type === type).map((card) => card.size));
  return [
    { id: type, label: `${name}（全サイズ）`, short: `${name}全部`, chip: name, test: (card) => card.type === type },
    ...SIZE_ORDER.filter((size) => sizes.has(size as CardDefinition["size"])).map((size) => ({
      id: `${type}:${size}`,
      label: `${size}${name}`,
      short: size,
      parent: type,
      test: (card: CardDefinition) => card.type === type && card.size === size,
    })),
  ];
}

/** The deck builder's filters; set, size, SP, NC and rarity options come from the card pool (main sets first, the rest as "その他"). */
export function cardFilters(pool: readonly CardDefinition[]): CardFilter[] {
  const codes = new Set(pool.map(setCode));
  const main = SET_ORDER.filter((code) => codes.has(code));
  const mainSet = new Set(main);
  const hasOther = [...codes].some((code) => !mainSet.has(code));
  const sets: FilterOption[] = main.map((code) => ({ id: code, label: code, short: code, test: (card: CardDefinition) => setCode(card) === code }));
  if (hasOther) sets.push({ id: "other", label: "その他（PR など）", short: "その他", chip: "その他", test: (card) => !mainSet.has(setCode(card)) });
  const rarities = new Set(pool.map((card) => card.rarity));

  const cost = (card: CardDefinition) => costValue(card);
  const bp = (card: CardDefinition) => card.bp;
  const text = (value: string | number | null | undefined) => (value === null || value === undefined ? undefined : String(value));
  return [
    {
      key: "type",
      title: "種類",
      allLabel: "全種類",
      prefix: "",
      joinChips: true,
      options: [
        ...kindOptions(pool, "unit", "ユニット"),
        ...kindOptions(pool, "vehicle", "ビークル"),
        { id: "operation", label: "オペレーション", short: "オペレーション全部", chip: "オペレーション", test: (card) => card.type === "operation" },
        { id: "operation:resident", label: "常駐オペレーション", short: "常駐", chip: "常駐オペ", parent: "operation", test: (card) => operationKind(card) === "resident" },
        { id: "operation:counter", label: "カウンターオペレーション", short: "カウンター", chip: "カウンターオペ", parent: "operation", test: (card) => operationKind(card) === "counter" },
      ],
    },
    {
      key: "category",
      title: "カテゴリ",
      allLabel: "全カテゴリ",
      prefix: "",
      options: [
        ...Object.entries(CATEGORY_LABELS).map(([id, label]) => ({
          id,
          label,
          short: id,
          chip: id,
          test: (_card: CardDefinition, categories: readonly string[]) => categories.includes(id),
        })),
        { id: "multi", label: "マルチのみ", short: "マルチのみ", narrows: "multi", test: (_card, categories) => categories.length >= 2 },
        { id: "single", label: "マルチ除外", short: "マルチ除外", narrows: "multi", test: (_card, categories) => categories.length < 2 },
      ],
    },
    { key: "set", title: "弾", allLabel: "全弾", prefix: "", options: sets },
    {
      key: "cost",
      title: "コスト",
      allLabel: "全コスト",
      prefix: "コスト",
      options: [
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((n) => range(String(n), `コスト${n}`, String(n), n, n, cost)),
        range("8+", "コスト8以上", "8以上", 8, Infinity, cost),
        { id: "zord", label: "ゾードアップ可（＋）", short: "ゾードアップ可（＋）", chip: "コスト＋", test: (card) => String(card.powerCost).endsWith("+") },
        { id: "minus", label: "マイナス付き（－）", short: "マイナス付き（－）", chip: "コスト－", test: (card) => String(card.powerCost).endsWith("-") },
      ],
    },
    {
      key: "bp",
      title: "BP",
      allLabel: "全BP",
      prefix: "BP",
      options: [
        range("BP〜2000", "BP〜2000", "〜2000", 0, 2000, bp),
        range("BP2500〜4000", "BP2500〜4000", "2500〜4000", 2500, 4000, bp),
        range("BP4500〜6000", "BP4500〜6000", "4500〜6000", 4500, 6000, bp),
        range("BP6500〜9000", "BP6500〜9000", "6500〜9000", 6500, 9000, bp),
        range("BP10000以上", "BP10000以上", "10000以上", 10000, Infinity, bp),
        { id: "none", label: "BPなし", short: "なし", test: (card) => card.bp === undefined },
      ],
    },
    { key: "sp", title: "SP", allLabel: "全SP", prefix: "SP", options: valueOptions(pool, "SP", SP_ORDER, (card) => text(card.sp)) },
    { key: "nc", title: "NC", allLabel: "全NC", prefix: "NC", options: valueOptions(pool, "NC", NC_ORDER, (card) => text(card.comboNumber)) },
    {
      key: "rarity",
      title: "レアリティ",
      allLabel: "全レアリティ",
      prefix: "",
      options: RARITY_ORDER.filter(([id]) => rarities.has(id as CardDefinition["rarity"])).map(([id, name]) => ({
        id,
        label: `${name}（${id}）`,
        short: id,
        chip: id,
        test: (card: CardDefinition) => card.rarity === id,
      })),
    },
  ];
}

/**
 * The filters as one test: a card passes a filter when it matches any chosen option of it (or none is
 * chosen), and it has to pass every filter (2026-12-16: 各項目内はOR、項目どうしはAND). A chosen narrowing
 * option (「マルチのみ」) has to match as well (2026-12-23).
 */
export function matchesFilters(card: CardDefinition, categories: readonly string[], filters: readonly CardFilter[], selection: FilterSelection): boolean {
  return filters.every((f) => {
    const chosen = selection[f.key];
    if (!chosen.size) return true;
    const picked = f.options.filter((option) => chosen.has(option.id));
    const any = picked.filter((option) => !option.narrows);
    return (!any.length || any.some((option) => option.test(card, categories))) && picked.every((option) => !option.narrows || option.test(card, categories));
  });
}

/**
 * Turns one option on or off; a type and its sizes / kinds never stay chosen together (the type covers all
 * of them), nor do two options of one narrowing group (「マルチのみ」 and 「マルチ除外」).
 */
export function toggleFilterOption(filter: CardFilter, chosen: Set<string>, id: string): void {
  if (chosen.has(id)) {
    chosen.delete(id);
    return;
  }
  const option = filter.options.find((o) => o.id === id);
  if (!option) return;
  chosen.add(id);
  if (option.parent) chosen.delete(option.parent);
  for (const other of filter.options) {
    if (other.parent === id || (option.narrows && other.narrows === option.narrows && other !== option)) chosen.delete(other.id);
  }
}

/** Chip text for a filter: 「全コスト」, one choice's chip (「Sユニット」), or the choices together (「コスト0・1・2」). */
export function filterSummary(filter: CardFilter, chosen: ReadonlySet<string>): string {
  const options = filter.options.filter((o) => chosen.has(o.id));
  if (!options.length) return filter.allLabel;
  if (options.length === 1) return options[0]!.chip ?? options[0]!.label;
  if (filter.joinChips) return options.map((o) => o.chip ?? o.label).join("・");
  return filter.prefix + options.map((o) => o.short).join("・");
}

/**
 * Folds text for search: full-width / half-width (NFKC), case, and katakana
 * to hiragana, so "ﾚｯﾄﾞ", "レッド" and "れっど" match each other.
 */
export function foldSearchText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

/** Search terms: words separated by spaces (full-width too); every term must match. */
export function searchTerms(query: string): string[] {
  return foldSearchText(query).split(/\s+/).filter(Boolean);
}

/** What free-text search looks at: number, name, features, works (作品名) and effect text. */
export function cardSearchText(card: CardDefinition): string {
  return foldSearchText([card.id, card.name, ...(card.features ?? []), ...(card.works ?? []), card.text ?? ""].join("\n"));
}

export function matchesTerms(haystack: string, terms: readonly string[]): boolean {
  return terms.every((term) => haystack.includes(term));
}
