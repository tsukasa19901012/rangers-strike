/**
 * ストライクの制限・条件で「ユニット」を数えるとき、ビークルとして扱っているユニットのカード
 * （ホールド状態の RK-280 ダークレイダー・XG2-082 電子星獣ドル）は数えない。
 *
 * 出典: 利用者の報告（2026-12-22「ダークレイダーがビークルの時、電王SFがストライクできない。」盤面 ?s=CQECeDDd）。
 * ルール: ビークルとして扱っているユニットのカードはユニットでない（rules/unitNow.ts・2026-12-18 の利用者の判断）。
 */
import { describe, expect, it } from "vitest";
import { getCardById, type CardDefinition } from "@rangers-strike/cards";
import type { CardInstance } from "../types/game";
import { canStrike, enter, inst, st } from "../cardSpec/RK1-001-021.helpers";
import { deckCards } from "../cardSpec/RK1-001-021.helpers";

// XG1-071 は SP が「special」（【アタックライド】の「SP1」だけ）なので、ストライクの制限だけを見るために SP1 の定義で試す。
const SP1_FOR_TEST: Record<string, CardDefinition> = { "XG1-071": { ...(getCardById("XG1-071") as CardDefinition), sp: 1 } };

const held = (id: string, key: string): CardInstance => ({ ...inst(id, key), commandHeld: true });

function strikeAfterEntry(
  striker: string,
  enemyBattle: CardInstance[],
  ownBattle: CardInstance[] = [],
): boolean {
  const s = st(
    {
      player1: { rush: [inst(striker, "me")], battle: ownBattle, deck: deckCards(5), damage: 0 },
      player2: { battle: enemyBattle, deck: deckCards(5, "e") },
    },
    SP1_FOR_TEST[striker] ? [SP1_FOR_TEST[striker]] : [],
  );
  return canStrike(enter(s, `${striker}:me`), `${striker}:me`);
}

describe("「敵軍バトルエリアにユニットがあるとき、これはストライクできない」はビークル扱いのカードを数えない", () => {
  for (const id of ["RK-066", "PK-004", "RK-068", "RK-269", "XG1-071", "XG5-073"]) {
    it(`${id}: 敵軍バトルエリアがホールド状態の RK-280（Sビークル扱い）だけならストライクできる。ユニットの RK-280 があればできない`, () => {
      expect(strikeAfterEntry(id, [held("RK-280", "dr")])).toBe(true);
      expect(strikeAfterEntry(id, [inst("RK-280", "dr")])).toBe(false);
    });
  }
});

describe("特徴でユニットを数えるストライクの制限もビークル扱いのカードを数えない", () => {
  it("XG2-101: ※特徴「メカ」を持つ敵軍ユニットがあるとき — ホールド状態の XG2-082（ビークル扱い）は数えない", () => {
    expect(strikeAfterEntry("XG2-101", [held("XG2-082", "dol")])).toBe(true);
    expect(strikeAfterEntry("XG2-101", [inst("XG2-082", "dol")])).toBe(false);
  });

  it("XG7-043: ※これ以外の自軍ユニットがあれば — ホールド状態の自軍 RK-280（ビークル扱い）は数えない", () => {
    expect(strikeAfterEntry("XG7-043", [], [held("RK-280", "own")])).toBe(true);
    expect(strikeAfterEntry("XG7-043", [], [inst("RK-280", "own")])).toBe(false);
  });
});
