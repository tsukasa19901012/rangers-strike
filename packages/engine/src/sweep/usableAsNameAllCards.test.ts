/**
 * 「※これは「X」としてつかえる」カードを、「X」を名指しするカード効果すべてで「X」として扱えるか（全パターン）。
 * 出典: atwiki/page-1668 Q1（山札・手札・エリア・ゾーン・常駐置き場・捨札などの全ての場で常に有効で、特定のカード名を指定する効果の対象になる）。
 * 2026-12-18 X の報告: 捨札の XG1-072 ディケイドキバがあるのに RK-313 キバDGBKF が撃破されても戻らない。ユーザー判断「「〇〇としてつかえる」と
 * 書かれているものは、相手ターンには可能な限りそれとしても扱わねばなりません。」。
 * 組み合わせは、カタログ本文で「」に別名の名前を書いているカード（別名を持つカード自身を除く）と、その名前を別名に持つカードをすべて掛け合わせたもの。
 * ラッシュの追加条件・合体の素材は cardSpec/aliasNames.test.ts で確かめている。
 */
import { describe, expect, it } from "vitest";
import { destroyedInEnemyTurn, inst, zoneOf } from "../cardSpec/RK15-295-315.helpers";
import { beltUsed, choiceIds, deckCards, pick, resolveAll, type Cat } from "../cardSpec/BK1-001-019.helpers";
import { base } from "./rushBoard";

const defOf = (id: string) => base.definitions[id]!;

/** ※撃破されて捨札になったとき、自軍捨札から「X」を1体選び自軍ラッシュエリアに出す。[カード, 別名カード] */
const REANIMATE: [string, string][] = [
  ["PK-012", "XG1-065"],
  ["PK-012", "XG7-036"],
  ["RK-333", "XG1-065"],
  ["RK-333", "XG7-036"],
  ["RK-203", "XG1-066"],
  ["RK-203", "XG4-083"],
  ["RK-206", "XG1-066"],
  ["RK-206", "XG4-083"],
  ["RK-211", "XG1-067"],
  ["RK-222", "XG1-069"],
  ["RK-279", "XG7-036"],
  ["RK-313", "XG1-072"],
  ["XG1-052", "XG1-064"],
];

describe("※撃破されて捨札になったとき、自軍捨札の「X」をラッシュエリアに出す — 「X」としてつかえるカードも出す", () => {
  for (const [id, alias] of REANIMATE) {
    it(`${id}: 相手ターンに撃破されたとき、自軍捨札の ${alias}（「X」としてつかえる）を自軍ラッシュエリアに出す（出典: atwiki/page-1668 Q1、2026-12-18 X の報告「ディケイドキバが捨て札にある状態で…ドガバキの効果（強制）によりディケイドキバはラッシュエリアに帰って来ないといけません」）`, () => {
      const s = destroyedInEnemyTurn(
        { battle: [inst(id, "am")], discard: [inst("TST-UNIT-0", "other"), inst(alias, "p")] },
        `${id}:am`,
        {},
        [`${alias}:p`],
      );
      expect(zoneOf(s, "player1", `${id}:am`)).toBe("discard");
      expect(zoneOf(s, "player1", `${alias}:p`)).toBe("rush");
      expect(zoneOf(s, "player1", "TST-UNIT-0:other")).toBe("discard");
    });
  }
});

/** オペレーション「自軍山札／手札から「X」のカードを1枚選び…」。[カード, 選ぶ効果, 探す場, 行き先, 別名カード] */
const OPERATION_PICK: [string, string, "deck" | "hand", "hand" | "rush", string][] = [
  ["BK-001", "search", "deck", "hand", "RK-175"],
  ["BK-001", "search", "deck", "hand", "XG7-032"],
  ["BK-006", "search", "deck", "hand", "XG6-029"],
  ["BK-013", "rush", "hand", "rush", "XG1-065"],
  ["BK-013", "rush", "hand", "rush", "XG7-036"],
  ["BK-014", "search", "deck", "hand", "XG1-066"],
  ["BK-014", "search", "deck", "hand", "XG4-083"],
  ["BK-015", "rush", "hand", "rush", "XG1-067"],
  ["PK-013", "hibiki_rush", "hand", "rush", "XG1-069"],
  ["RK-252", "hibiki_rush", "hand", "rush", "XG1-069"],
  ["XG1-076", "mode_1", "deck", "rush", "XG7-042"],
];

describe("オペレーションで「X」のカードを選ぶ — 「X」としてつかえるカードも選べる", () => {
  for (const [id, mode, from, to, alias] of OPERATION_PICK) {
    it(`${id}: ${from === "deck" ? "山札" : "手札"}の ${alias}（「X」としてつかえる）を選び、${to === "hand" ? "手札に加え" : "自軍ラッシュエリアに出せ"}る（出典: atwiki/page-1668 Q1・atwiki/page-1084 Q1）`, () => {
      const d = defOf(id);
      const card = inst(alias, "a");
      const p1 = from === "deck" ? { deck: [card, ...deckCards(3)] } : { hand: [card], deck: deckCards(3) };
      let s = pick(beltUsed(id, d.category as Cat, Number(d.powerCost), p1), mode);
      expect(choiceIds(s)).toContain(`${alias}:a`);
      s = resolveAll(pick(s, `${alias}:a`));
      expect(zoneOf(s, "player1", `${alias}:a`)).toBe(to);
    });
  }
});
