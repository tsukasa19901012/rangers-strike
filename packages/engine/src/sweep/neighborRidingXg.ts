import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { enterLine, lineSignature, neighborBoards } from "./neighborRiding";
import { all } from "./rushBoard";

/** ライドしているかどうかを文面で見る（自分がライドすると結果が変わってよい）カード。 */
const READS_OWN_RIDE: Record<string, string> = {
  "XG1-058": "ライド中、BP+1000",
  "XG4-008": "ライドしている間、SP1",
  "XG4-013": "ライド中、ウイングを持たないユニットにアタックされない",
};

/** 隣に置くユニットのサイズとカード名。並びを見ないカードは1通りだけ確かめる。 */
function neighborsFor(card: CardDefinition): Array<[string, string]> {
  const text = card.text ?? "";
  if (!/隣|コンビネーション|並/.test(text)) return [["S", ""]];
  const names = [...text.matchAll(/「([^」]+)」/g)].map((m) => m[1]!).filter((x) => !/^(SP|BP|[A-Z]+$)/.test(x));
  return ["S", "M", "L"].flatMap((size) => ["", ...new Set(names)].slice(0, 4).map((name): [string, string] => [size, name]));
}

export function neighborRidingSuite(ids: RegExp): void {
  describe("隣のユニット・自分がライドしていても、隣り合う・コンビネーションするの結果は同じ", () => {
    for (const card of all.filter((d) => ids.test(d.id) && d.type !== "operation")) {
      it(`${card.id} ${card.name}`, () => {
        for (const [size, name] of neighborsFor(card)) {
          const plain = neighborBoards(card, size, name, "なし");
          for (const how of ["隣", "自分"] as const) {
            if (how === "自分" && (card.type === "vehicle" || READS_OWN_RIDE[card.id])) continue;
            const riding = neighborBoards(card, size, name, how);
            for (const at of Object.keys(plain)) {
              const view = (s: (typeof plain)[string]) => (at === "出る" ? enterLine(s, "SELF") : at === "次に出る" ? enterLine(s, "next") : lineSignature(s));
              const [a, b] = [view(plain[at]!), view(riding[at]!)];
              if (a && b) expect(b, `${how}がライド（${size} ${name}）・${at}`).toEqual(a);
            }
          }
        }
      }, 60000);
    }
  });
}
