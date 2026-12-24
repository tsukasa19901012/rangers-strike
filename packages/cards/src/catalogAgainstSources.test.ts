/**
 * カードデータを、取り込み元の atwiki のページ（docs/wiki/sources/atwiki）と全カード・全部の欄で比べる。
 *
 * - #258: 一覧ページの番号の書き間違いで、ギンクロン（XG4-103）がカタログに入っていなかった → 弾ごとの番号の抜けを見る。
 * - #262: ゼロノスAF の特徴「仮面ライダー」が抜けていた → 特徴などの欄を元のページと比べる。
 *   2026-12-24 にこのテストを作ると、オペレーション14枚の特徴（「アドベントカード」「ディスクアニマル」「武器」「スティライザー」）が
 *   抜けていて、龍騎サバイブ（RK-333）などの効果で選べなかった。
 *
 * 元のページと違うのが正しいものは EXPECTED に理由を書く。
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fullPlayableCatalog } from "./index";

const SOURCES = fileURLToPath(new URL("../../../docs/wiki/sources/atwiki", import.meta.url));
const cards = fullPlayableCatalog.cards as unknown as Array<Record<string, unknown> & { id: string; name: string; type: string }>;
const norm = (x: unknown) => String(x ?? "").normalize("NFKC").trim();

/** カタログの対象外のカード（コマンダーは採用しない。R-DECK-07）。 */
/** 大会専用のコマンダーカード（XC-001〜XC-008）。コマンダーは採用しない。 */
const isEventCommander = (id: string) => id.startsWith("XC-");
const COMMANDERS = ["XG2-030", "XG2-091", "XG2-094", "XG3-001", "XG3-042", "XG3-082", "XG4-003", "XG4-024", "XG4-028"];

/** 元のページと違うのが正しいもの（"カードID 欄": 理由）。 */
const EXPECTED: Record<string, string> = {
  "XG6-042 特徴": "元のページの特徴欄が「男」だけ。関連リンクには「仮面ライダー」がある（2026-12-21 利用者の指摘。#262）",
};

const CATEGORY: Record<string, string> = { ワイルドビースト: "WB", オーバーテクノロジー: "OT", ミスティックアームズ: "MA", ミステックアームズ: "MA", アーステクノロジー: "ET", ダークアライアンス: "DA" };
const TYPE: Record<string, string> = { ユニット: "unit", ビークル: "vehicle", オペレーション: "operation" };
const none = (x: string) => /^(なし|無し|-|ー|―)?$/.test(x);

type Fields = Record<"種類" | "カテゴリ" | "必要パワー" | "BP" | "SP" | "CN" | "特徴" | "追加条件", string>;

/** ページの「欄：値」。テキストより前の欄だけを読む（本文の「特徴「X」を…」を欄と読み違えない）。 */
function readPage(page: string): Partial<Fields> {
  const head = page.slice(page.indexOf("---")).split(/^[ \u3000]*テキスト[ \u3000]*[:：]/m)[0]!;
  const out: Record<string, string> = {};
  for (const m of head.matchAll(/^[ \u3000]*(種類|カテゴリ|必要パワー|BP|ＢＰ|SP|ＳＰ|CN|ＣＮ|特徴|追加条件)[ \u3000]*[:：][ \u3000]*(.*)$/gm)) out[norm(m[1])] ??= norm(m[2]);
  return out as Partial<Fields>;
}

/** 同じ書き方にそろえた、ページの値とカタログの値。 */
function pairs(card: (typeof cards)[number], f: Partial<Fields>): Array<[string, string, string]> {
  const out: Array<[string, string, string]> = [];
  const set = (xs: string[]) => [...new Set(xs)].sort().join("/");
  const list = (x: string) => x.split(/[/、,]/).map(norm).filter((v) => !none(v));
  if (f.種類) {
    const kind = Object.keys(TYPE).find((k) => f.種類!.includes(k)) ?? "";
    out.push(["種類", `${TYPE[kind] ?? f.種類}${/^(SC|S|M|L|XL)/.exec(f.種類)?.[1] ?? ""}`, `${card.type}${norm(card.size)}`]);
  }
  if (f.カテゴリ !== undefined) out.push(["カテゴリ", set(list(f.カテゴリ).map((c) => CATEGORY[c] ?? c)), set([card.category].flat().map(norm))]);
  if (f.必要パワー !== undefined) out.push(["必要パワー", f.必要パワー, norm(card.powerCost)]);
  if (f.BP !== undefined && card.type !== "operation") out.push(["BP", none(f.BP) ? "" : f.BP, norm(card.bp)]);
  if (f.SP !== undefined && card.type !== "operation") out.push(["SP", none(f.SP) ? "" : f.SP, norm(card.sp).replace("special", "!")]);
  if (f.CN !== undefined && card.type === "unit") out.push(["CN", none(f.CN) ? "" : f.CN, norm(card.comboNumber ?? (card.ridingCombo ? "RC" : ""))]);
  out.push(["特徴", set(f.特徴 === undefined ? [] : list(f.特徴)), set(((card.features as string[] | undefined) ?? []).map(norm))]);
  if (f.追加条件 !== undefined) out.push(["追加条件", none(f.追加条件) ? "なし" : "あり", card.rushAdditionalCondition ? "あり" : "なし"]);
  return out;
}

/** ページの種類は「Sユニット」だが、本文のとおり S ユニットとしても S ビークルとしても扱うカード（データの大きさは SC）。 */
const SC = /SC$/;

const pages = new Map<string, string>();
for (const file of readdirSync(SOURCES).filter((f) => /^page-\d+-.*\.md$/.test(f))) {
  const text = readFileSync(`${SOURCES}/${file}`, "utf8");
  for (const id of (/^カードID: (.+)$/m.exec(text)?.[1] ?? "").split(/[,、\s]+/).filter(Boolean)) pages.set(id, pages.has(id) && !text.includes("種類") ? pages.get(id)! : text);
}

describe("カードデータと取り込み元のページ", () => {
  it("弾ごとのカード番号に抜けがない（コマンダーを除く）", () => {
    const ids = new Set(cards.map((c) => c.id));
    const last = new Map<string, number>();
    for (const id of ids) {
      const m = /^([A-Z]+\d*)-(\d+)$/.exec(id);
      if (m) last.set(m[1]!, Math.max(last.get(m[1]!) ?? 0, Number(m[2])));
    }
    const missing = [...last].flatMap(([set, max]) => Array.from({ length: max }, (_, i) => `${set}-${String(i + 1).padStart(3, "0")}`)).filter((id) => !ids.has(id));
    expect(missing.sort()).toEqual(COMMANDERS);
  });

  it("元のページに出てくるカード番号は、全部カタログにある（コマンダーを除く）", () => {
    const ids = new Set(cards.map((c) => c.id));
    expect([...pages.keys()].filter((id) => /^[A-Z]+\d*-\d+$/.test(id) && !ids.has(id) && !COMMANDERS.includes(id) && !isEventCommander(id))).toEqual([]);
    expect(cards.filter((c) => !pages.has(c.id)).map((c) => c.id)).toEqual([]);
  });

  it("種類・カテゴリ・必要パワー・BP・SP・CN・特徴・追加条件が、元のページと同じ", () => {
    const wrong: string[] = [];
    const used = new Set<string>();
    let compared = 0;
    for (const card of cards) {
      for (const [field, page, data] of pairs(card, readPage(pages.get(card.id) ?? ""))) {
        compared += 1;
        if (page === data || (field === "種類" && data.replace(SC, "S") === page)) continue;
        const key = `${card.id} ${field}`;
        if (key in EXPECTED) used.add(key);
        else wrong.push(`${key}（${card.name}）: ページ「${page}」／データ「${data}」`);
      }
    }
    expect(wrong).toEqual([]);
    expect(Object.keys(EXPECTED).filter((k) => !used.has(k))).toEqual([]);
    expect(compared).toBeGreaterThan(12_000);
  });
});
