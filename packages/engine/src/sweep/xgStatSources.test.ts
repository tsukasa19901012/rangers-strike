/**
 * XG の場のユニット・ビークルの BP・SP が、どこに置いたカードで動くか（2026-12-23 全カード確認）。
 *
 * どのカードにも、特徴・カテゴリ・サイズのそろったカードを、両軍の10か所（捨札・パワー・コマンド・手札・常駐・山札・除外・ダメージ・
 * ラッシュエリア・バトルエリア）に1か所ずつ置いて、BP/SP が変わる場所を全部集め、文面から確かめた下の表と過不足なく比べる。
 * 「数えるはずの場所で増える」だけを見ていると、XG7-007 が（同じ名前の効果を持つ SR-003 と取り違えて）捨札の「恐竜」まで数えて
 * いたような、余分な場所の数え過ぎに気づかない。
 *
 * 表の書き方: 「置いた場所=BP/SP」。@ は、その条件のときだけ（自軍ターン・これがバトルエリアにいるとき）。
 */
import { describe, expect, it } from "vitest";
import { all } from "./rushBoard";
import { featuresIn } from "./traitSource";
import { S, bp, k, many, op, sp, u, type Side } from "./xgBoard";

const MOVES: Record<string, string> = {
  "XG1-011": "自軍パワー=8000/1 自軍コマンド=8000/1 敵軍パワー=8000/1 敵軍コマンド=8000/1",
  "XG1-012": "自軍コマンド=4000/1",
  "XG1-020": "自軍コマンド=9000/0",
  "XG2-088": "敵軍ラッシュ=6000/1 敵軍バトル=6000/1",
  "XG3-003": "自軍ラッシュ=8000/0 自軍バトル=8000/0 敵軍ラッシュ=8000/0 敵軍バトル=8000/0",
  "XG3-011": "敵軍ラッシュ=4000/1 敵軍バトル=4000/1",
  "XG3-023": "自軍バトル@これがバトルエリア=6000/1",
  "XG3-051": "敵軍パワー=6000/0",
  "XG3-085": "自軍コマンド@自軍ターン=7000/1",
  "XG3-094": "自軍バトル=1500/0",
  "XG4-057": "自軍常駐=6000/0 敵軍常駐=6000/0",
  "XG5-014": "自軍捨札=8000/0 自軍ラッシュ@自軍ターン=9000/1",
  "XG5-034": "自軍ラッシュ@自軍ターン=4000/0 自軍バトル@自軍ターン=4000/0 敵軍ラッシュ@自軍ターン=4000/0 敵軍バトル@自軍ターン=4000/0",
  "XG5-059": "自軍手札=3000/0",
  "XG5-090": "自軍バトル@自軍ターン=2500/0",
  "XG5-091": "自軍パワー=6000/0",
  "XG6-013": "自軍コマンド=2000/0 敵軍コマンド=2000/0",
  "XG6-023": "敵軍ラッシュ=8500/0 敵軍バトル=8500/0",
  "XG6-029": "自軍コマンド=4500/0",
  "XG6-031": "自軍ラッシュ=6500/1 自軍バトル=6500/1 敵軍ラッシュ=6500/1 敵軍バトル=6500/1",
  "XG6-035": "自軍コマンド=13000/1",
  "XG6-046": "自軍ラッシュ=6000/1 自軍バトル=6000/1",
  "XG6-053": "自軍ラッシュ=7000/0 自軍バトル=7000/0 敵軍ラッシュ=7000/0 敵軍バトル=7000/0",
  "XG7-007": "自軍ラッシュ@自軍ターン=6000/0 自軍バトル@自軍ターン=6000/0 敵軍ラッシュ@自軍ターン=6000/0 敵軍バトル@自軍ターン=6000/0",
  "XG7-008": "自軍コマンド@自軍ターン=8000/0",
  "XG7-043": "自軍ラッシュ=1000/1 自軍バトル=1000/1",
  "XG7-053": "自軍手札=2000/0 敵軍手札=2000/0",
};

type Zone = "discard" | "power" | "command" | "hand" | "operation" | "deck" | "exile" | "rush" | "battle";
const PLACES: Array<[string, Zone, boolean?]> = [
  ["捨札", "discard"], ["パワー", "power"], ["コマンド", "command"], ["手札", "hand"], ["常駐", "operation"], ["山札", "deck"],
  ["除外", "exile"], ["ダメージ", "power", true], ["ラッシュ", "rush"], ["バトル", "battle"],
];
const CONTEXT: Record<string, string> = { "自軍バトル+自軍ラッシュ": "@自軍ターン", "敵軍バトル+自軍バトル": "@これがバトルエリア", "敵軍バトル+敵軍ラッシュ+自軍バトル+自軍ラッシュ": "" };

function movedBy(cardId: string, text: string): string {
  const features = [...new Set([...featuresIn(text), "メカ", "人型", "男", "女", "仮面ライダー"])];
  const three = (over = {}) => [
    u({ features, category: ["OT", "ET", "MA", "WB", "DA"], powerCost: 1 }, over),
    u({ features, size: "L", powerCost: 2 }, over),
    u({ features, size: "M", powerCost: 3, category: "DA" }, over),
  ];
  const seen = new Map<string, string[]>();
  for (const turn of [undefined, "敵軍"] as const) {
    for (const area of ["battle", "rush"] as const) {
      const x = k(cardId);
      const stats = (me: Side, foe: Side) => {
        const s = S({ ...me, [area]: [x, ...(me[area] ?? [])] }, foe, { turn });
        return `${bp(s, x)}/${sp(s, x)}`;
      };
      const plain = stats({}, {});
      for (const side of ["自軍", "敵軍"]) {
        for (const [place, zone, down] of PLACES) {
          const cards = zone === "operation" ? many(3, () => op({ features, text: "※常駐" })) : three(down ? { faceDown: true } : {});
          const add: Side = { [zone]: cards, ...(down ? { damage: 3 } : {}) };
          const now = side === "自軍" ? stats(add, {}) : stats({}, add);
          if (now === plain) continue;
          const key = `${side}${place}|${now}`;
          seen.set(key, [...(seen.get(key) ?? []), `${turn ?? "自軍"}${area === "battle" ? "バトル" : "ラッシュ"}`]);
        }
      }
    }
  }
  return [...seen].map(([key, where]) => {
    const [place, now] = key.split("|");
    const at = [...where].sort().join("+");
    return `${place}${CONTEXT[at] ?? `@${at}`}=${now}`;
  }).sort().join(" ");
}

describe("XG の BP・SP を動かすカードの置き場所", () => {
  for (const c of all.filter((d) => /^XG/.test(d.id) && d.type !== "operation")) {
    it(`${c.id} ${c.name}`, () => {
      expect(movedBy(c.id, c.text ?? "")).toBe((MOVES[c.id] ?? "").split(" ").sort().join(" "));
    });
  }
});
