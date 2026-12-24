/**
 * カード名の読みの一貫性（#269: 26件が正しい読みと違っていた。「ロボタックSM」はスーパーモード、「仮面ライダー勝鬼」はカチドキになっていた）。
 *
 * 正しい読みそのものは人が確かめるしかないが、同じ言葉を含むカード名どうしで読みが食い違えば、どちらかが間違っている。
 *  - 名前Aに言葉を足した名前B（「仮面ライダー響鬼」と「仮面ライダー響鬼紅」）は、読みも同じ始まり方をする
 *  - 同じ漢字の並びを含む名前は、その並びを同じように読む
 * 食い違うのが正しいものは理由を書く。
 */
import { describe, expect, it } from "vitest";
import { cardNameReading, normalizeKanaReading } from "./cardNameReading";
import { fullPlayableCatalog } from "./index";

const names = [...new Set(fullPlayableCatalog.cards.map((c) => c.name))];
/** かな・記号はそのまま読むので、漢字・英数字の並びだけを言葉とみる。 */
const KANJI = /[\u4e00-\u9fff々]{2,}/g;
const read = (name: string) => cardNameReading(name);
const kana = (x: string) => normalizeKanaReading(x);

/** 名前から漢字の並びを1つ除いた残り（かな）で、読みのその部分を切り出す。切り出せなければ null。 */
function partReading(name: string, word: string): string | null {
  const at = name.indexOf(word);
  const before = name.slice(0, at);
  const after = name.slice(at + word.length);
  if (/[\u4e00-\u9fffA-Za-z0-9々]/.test(before + after)) return null;
  const whole = read(name);
  const [b, a] = [kana(before), kana(after)];
  if (!whole.startsWith(b) || !whole.endsWith(a)) return null;
  return whole.slice(b.length, whole.length - a.length);
}

/** 読みが食い違ってよいもの（"短い名前|長い名前" または言葉）。 */
const DIFFERENT: Record<string, string> = {
  刑事: "「クライマックス刑事」だけがデカ（2026-12-22 利用者が確かめた読み）。「宇宙刑事」「機動刑事」はケイジ",
  獅子: "「黒獅子リオ」はクロジシ（連濁）",
  巨神: "「巨神ゴードム」はキョシン、「獣拳巨神サイダイオー」はキョジンで入っている（英語の戦隊 wiki も獣拳巨神は Kyojin）",
};

describe("カード名の読みの一貫性", () => {
  it("ほかの名前に言葉を足した名前は、読みも同じ始まり方をする", () => {
    const wrong: string[] = [];
    let compared = 0;
    for (const a of names) {
      if (a.length < 3 || !/[\u4e00-\u9fffA-Za-z]/.test(a)) continue;
      for (const b of names) {
        if (a === b || !b.startsWith(a)) continue;
        compared += 1;
        if (!read(b).startsWith(read(a)) && !(`${a}|${b}` in DIFFERENT)) wrong.push(`${a}（${read(a)}）／${b}（${read(b)}）`);
      }
    }
    expect(wrong).toEqual([]);
    expect(compared).toBeGreaterThan(60);
  });

  it("同じ漢字の並びは、どの名前でも同じように読む", () => {
    const known = new Map<string, Map<string, string>>();
    for (const name of names)
      for (const word of name.match(KANJI) ?? []) {
        const r = partReading(name, word);
        if (r) (known.get(word) ?? known.set(word, new Map()).get(word)!).set(r, name);
      }
    const wrong: string[] = [];
    let words = 0;
    for (const [word, readings] of known) {
      words += 1;
      if (readings.size > 1 && !(word in DIFFERENT)) wrong.push(`${word}: ${[...readings].map(([r, n]) => `${r}（${n}）`).join("・")}`);
      // ほかの漢字も並ぶ名前では切り出せないので、読みのどこかにその言葉の読みがあることだけを見る。
      for (const name of names) if (name.includes(word) && !(word in DIFFERENT) && !(name in DIFFERENT) && ![...readings.keys()].some((r) => read(name).includes(r))) wrong.push(`${word}（${[...readings.keys()].join("・")}）が ${name} では ${read(name)}`);
    }
    expect(wrong).toEqual([]);
    expect(words).toBeGreaterThan(80);
  });
});
