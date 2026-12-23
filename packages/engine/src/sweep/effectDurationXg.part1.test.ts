/**
 * 効果の期間（XG1〜XG3）。全カードの効果を使ったあとターンを進め、「何も使っていない同じ並びの盤面」と BP・SP・合法手が
 * 同じに戻っているかを見る（effectDuration.ts）。次のターンに及ぶと書いてあるカードは、逆に違いが出ることを見る。
 */
import { describe, expect, it } from "vitest";
import { lingeringEffects } from "./effectDuration";
import { all } from "./rushBoard";

/** 文面で次のターンにも効くカード。 */
const NEXT_TURN: Record<string, string> = {
  "XG2-099": "次の相手のターン、選んだコマンドはリリースできない",
  "XG3-099": "次の相手ターン、選んだユニットはアタックもストライクもできない",
};

describe("効果はそのターンだけで終わる", () => {
  for (const card of all.filter((d) => /^XG[1-3]-/.test(d.id))) {
    it(`${card.id} ${card.name}`, () => {
      const { lingering } = lingeringEffects(card);
      if (NEXT_TURN[card.id]) expect(lingering.length, NEXT_TURN[card.id]).toBeGreaterThan(0);
      else expect(lingering).toEqual([]);
    }, 60000);
  }
});
