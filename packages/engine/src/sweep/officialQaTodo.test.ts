/**
 * カード別・ルール別テストの it.todo が、理由なしに増えない。公式Q&A の it.todo は testing/qaTodoAllowlist.txt に載っているものだけ（#98）。
 *
 * 2026-11-11 に公式Q&A の it.todo 232件を洗い出し、エンジンで確かめられるものは全部テストにした（docs/verification/qa-todo-sweep-2026-11-11.md）。
 * 残っているのは、盤面を作れない・画面や卓上の運用の話などの理由があるものだけ。新しいカードの公式Q&A を it.todo のまま足すと、ここで気づく。
 *
 * 一覧の作り直し: UPDATE_QA_TODO=1 を付けてこのテストを動かす（減ったときも、消えた行を外す）。
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const LIST = fileURLToPath(new URL("../testing/qaTodoAllowlist.txt", import.meta.url));
const OFFICIAL = /公式Q&A|公式 ?FAQ|faq-|page-\d+[^）)]*Q\d|Q\d+/;
/** テストにしていない理由（「—」の後ろの説明、または「[未確定]」「保留」等）。 */
const REASON = /—\s*[^—]{4,}$|\[未確定\]|（[^）]{8,}(ない|できない|不能|対象外|保留|で扱う)[^）]*）|(ため|しない)$/;

type Todo = { file: string; title: string };
function todos(): Todo[] {
  const out: Todo[] = [];
  for (const dir of ["cardSpec", "rulesSpec"]) {
    const root = fileURLToPath(new URL(`../${dir}`, import.meta.url));
    for (const file of readdirSync(root).filter((f) => f.endsWith(".test.ts")).sort()) {
      for (const m of readFileSync(`${root}/${file}`, "utf8").matchAll(/\bit\.todo\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/g)) out.push({ file, title: m[2]! });
    }
  }
  return out;
}
const key = (t: Todo) => `${t.file}\t${t.title.slice(0, 70)}`;

describe("it.todo（まだテストにしていないもの）", () => {
  const all = todos();

  it("どの it.todo にも、テストにしていない理由が書いてある", () => {
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter((t) => !REASON.test(t.title)).map(key)).toEqual([]);
  });

  it("公式Q&A の it.todo は増えていない", () => {
    const found = all.filter((t) => OFFICIAL.test(t.title)).map(key).sort();
    if (process.env.UPDATE_QA_TODO) writeFileSync(LIST, `${found.join("\n")}\n`);
    expect(found).toEqual(readFileSync(LIST, "utf8").split("\n").filter(Boolean));
  });
});
