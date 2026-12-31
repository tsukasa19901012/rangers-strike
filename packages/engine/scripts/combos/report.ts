/**
 * コンボ一覧を、人が読む Markdown（相手が決まっている組だけ）と、CPU・パズル作りで使う JSONL（全部）に書き出す。
 *
 *   npx tsx scripts/combos/report.ts --in .cache/combos --md combos.md --jsonl combos.jsonl
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arg } from "./args";
import type { Combo } from "./build";
import { defs } from "./sandbox";

const dir = arg("in", ".cache/combos");
const rows = readdirSync(dir).filter((f) => /^combos-\d+\.jsonl$/.test(f)).flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Combo));
const name = (id: string) => `${defs.get(id)?.name ?? "?"}（${id}）`;
const names = (ids: string[], n = 12) => ids.slice(0, n).map(name).join("、") + (ids.length > n ? ` ほか${ids.length - n}枚` : "");
const ZONE: Record<string, string> = { deck: "山札", discard: "捨札", power: "パワーゾーン", command: "コマンドゾーン", hand: "手札", rush: "ラッシュエリア", battle: "バトルエリア", field: "場", operation: "常駐置き場", stack: "重ねたカード", left: "直前（コンビネーション元）", exile: "除外" };
const zone = (z: string) => z.split("|").map((x) => x.split(">").map((y) => ZONE[y.split("/")[0]!.replace(":down", "")] ?? y).join("から")).join("か");
const SECTIONS: { type: string; title: string; lead: string; line: (c: Combo) => string }[] = [
  { type: "refund", title: "帳消し（追加条件や効果で場を離れたカードを、同じターンに戻す）", lead: "左のカードのために場を離れた X を、右のカードの効果が戻します。", line: (c) => `${name(c.cards[0]!)} ＋ ${name(c.cards[1]!)}: X を${zone(c.to)}へ戻す。X = ${names(c.partners, 6)}` },
  { type: "relay", title: "中継（別のゾーンに送ってから場に出し、必要パワーを払わない）", lead: "左のカードの効果で X を送り、右のカードの効果がそこから場に出します。", line: (c) => `${name(c.cards[0]!)} → ${name(c.cards[1]!)}: ${zone(c.from)}から、${zone(c.to)}へ。X = ${names(c.partners, 6)}` },
  { type: "supply", title: "素材の用意（効果で場に出したカードを、追加条件の素材にする）", lead: "", line: (c) => `${name(c.cards[0]!)} → ${name(c.cards[1]!)}: ${zone(c.from)}から X を場に出し、素材にする。X = ${names(c.partners, 6)}` },
  { type: "cheat", title: "踏み倒し（効果で場に出す）", lead: "", line: (c) => `${name(c.cards[0]!)}: ${zone(c.from)}から場へ → ${names(c.partners)}` },
  { type: "swap", title: "入れ替え（自分が離れて、代わりに場に出す）", lead: "", line: (c) => `${name(c.cards[0]!)}: ${zone(c.from)}のカードと → ${names(c.partners)}` },
  { type: "search", title: "サーチ（山札から手札へ）", lead: "", line: (c) => `${name(c.cards[0]!)} → ${names(c.partners)}` },
  { type: "recover", title: "回収（捨札・パワー・コマンドから手札へ）", lead: "", line: (c) => `${name(c.cards[0]!)}: ${zone(c.from)}から → ${names(c.partners)}` },
  { type: "move", title: "そのほかのゾーンの移動", lead: "", line: (c) => `${name(c.cards[0]!)}: ${zone(c.from)}から${zone(c.to)}へ → ${names(c.partners)}` },
  { type: "bounce", title: "場から手札へ", lead: "", line: (c) => `${name(c.cards[0]!)} → ${names(c.partners)}` },
  { type: "fusion", title: "合体", lead: "", line: (c) => `${name(c.cards[0]!)} ← ${names(c.partners, 20)}` },
  { type: "material", title: "追加条件・ゾードダウンの素材", lead: "", line: (c) => `${name(c.cards[0]!)} ← ${names(c.partners)}（素材は${zone(c.to)}へ）` },
  { type: "morph", title: "モーフの置き換え先", lead: "", line: (c) => `${name(c.cards[0]!)} → ${names(c.partners)}` },
  { type: "ride", title: "ライド（相手が決まっているもの）", lead: "", line: (c) => `${name(c.cards[0]!)} ← ${names(c.partners)}` },
  { type: "joint", title: "ジョイントコンビネーション", lead: "", line: (c) => `${name(c.cards[0]!)}（相手が${c.way}）: ${names(c.partners)}` },
  { type: "condition", title: "○○があると効果が変わる", lead: "「変化」は、X を置いた盤面と無関係のカードを置いた盤面の差です。", line: (c) => `${name(c.cards[0]!)}: ${c.note}が${zone(c.from)}にある。X = ${names(c.partners, 6)}` },
];
const TITLES = new Map(SECTIONS.map((s) => [s.type, s.title]));
const specific = rows.filter((c) => !c.generic);
const order = (a: Combo, b: Combo) => a.partners.length - b.partners.length || a.cards.join().localeCompare(b.cards.join());
const lines: string[] = ["# コンボ定義一覧", "", `全 ${defs.size} 枚を、エンジンに総当たりで聞いて作った一覧です（カードの文を人や LLM が読んで書いたものではありません）。`, "", "| 種類 | 相手が決まっている組 | 何でもよいのに近い組 |", "|---|---:|---:|"];
const types = [...SECTIONS.map((s) => s.type)];
for (const t of types) lines.push(`| ${TITLES.get(t)} | ${specific.filter((c) => c.type === t).length} | ${rows.filter((c) => c.type === t && c.generic).length} |`);
lines.push("", "※ を付けた組は、エンジンの判定（ライド・モーフ・並び・素材の条件）で相手を絞っただけで、手順を通した確認はしていません。");
lines.push("", "下には「相手が決まっている組」だけを載せています。何でもよいのに近い組は JSONL にあります。");
for (const s of SECTIONS) {
  const list = specific.filter((c) => c.type === s.type).sort(order);
  if (!list.length) continue;
  lines.push("", `## ${s.title}（${list.length}）`, "");
  if (s.lead) lines.push(s.lead, "");
  if (["refund", "relay", "supply"].includes(s.type)) {
    // 2 枚の組は、鍵になる 1 枚（帳消し・中継は後のカード、素材の用意は先のカード）でまとめる
    const at = s.type === "supply" ? 0 : 1;
    const groups = new Map<string, Combo[]>();
    for (const c of list) {
      const key = `${c.cards[at]}|${s.type === "supply" ? c.from : c.to}`;
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    for (const g of [...groups.values()].sort((a, b) => a.length - b.length)) {
      const c = g[0]!;
      const others = g.length > 1 ? names([...new Set(g.map((x) => x.cards[1 - at]!))], 15) : "";
      lines.push(others ? `- ${name(c.cards[at]!)}: ${s.type === "supply" ? `${zone(c.from)}から出す` : `${zone(c.to)}`} × ${g.length}枚 — ${others}` : `- ${s.line(c)}`);
    }
    continue;
  }
  for (const c of list) lines.push(`- ${c.ok ? "" : "※ "}${s.line(c)}`);
}
writeFileSync(arg("md", join(dir, "combos.md")), lines.join("\n") + "\n");
writeFileSync(arg("jsonl", join(dir, "combos.jsonl")), rows.map((c) => JSON.stringify(c)).join("\n") + "\n");
console.log(lines.slice(4, 8 + types.length).join("\n"));
