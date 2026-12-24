/**
 * 全カードの効果を1枚ずつ消して、何かの盤面で違いが出るかを見る（#280。やり方は hollowCards.ts）。
 *
 * 決まった盤面では条件がそろわず違いが出ないカードは testing/hollowAllowlist.txt に並べてある。2026-12-24 に、そのカードの効果を消すと
 * カード別のテスト（cardSpec）が落ちることを1枚ずつ確かめた。一覧にないカードで違いが出なければ、効果が実装されていない疑いがある。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { cardsWithText, differs } from "./hollowCards";

const known = new Set(readFileSync(fileURLToPath(new URL("../testing/hollowAllowlist.txt", import.meta.url)), "utf8").split("\n").filter(Boolean));

export function hollowCardsSuite(part: number, parts: number): void {
  const cards = cardsWithText.filter((_, i) => i % parts === part);
  it(`効果を消すと、どこかの盤面で違いが出る（${part + 1}/${parts}、${cards.length}枚）`, { timeout: 1_800_000 }, async () => {
    const silent: string[] = [];
    for (const card of cards) {
      if (differs(card) === null) silent.push(card.id);
      await yieldToEventLoop();
    }
    const listed = cards.filter((d) => known.has(d.id)).map((d) => d.id);
    expect(silent.filter((id) => !known.has(id)), "違いが出ないカード。効果が実装されているかを確かめ、カード別のテストで効果を見てから hollowAllowlist.txt に足す").toEqual([]);
    expect(listed.filter((id) => !silent.includes(id)), "違いが出るようになったカード。hollowAllowlist.txt から消す").toEqual([]);
  });
}
