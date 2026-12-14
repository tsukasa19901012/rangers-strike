/**
 * 「※これが撃破されて捨札になったとき、自軍コマンドゾーンか自軍捨札から「X」のカードを1枚選び、自軍ラッシュエリアに出す」
 * （XG2-099 カメロックSM・XG3-099 ロボタックSM・XG7-063 シャークラーSM）。
 * 全カードの撃破時の効果の掃き出し（sweep/triggersAllCards.test.ts）で、文面からの効果と個別の処理の両方が動き、
 * 2 枚出る・候補が古くなって止まることが見つかった。出すのは 1 枚で、コマンドゾーンと捨札の両方にあればどちらからか選べる。
 */
import { describe, expect, it } from "vitest";
import { attack, choiceIds, deckCards, inst, resolveAll, settle, st, zoneOf } from "./XG3-084-103.helpers";

const CASES = [
  { sm: "XG2-099", base: "XG2-098", name: "カメロック" },
  { sm: "XG3-099", base: "XG3-098", name: "ロボタック" },
  { sm: "XG7-063", base: "XG7-062", name: "シャークラー" },
] as const;

type P1 = { command?: ReturnType<typeof inst>[]; discard?: ReturnType<typeof inst>[] };
/** 敵軍ターンに相手のアタックで SM を撃破する（選択はそのまま開いた状態で返す）。 */
const destroyedOpen = (sm: string, p1: P1) =>
  settle(
    attack(
      st({ activePlayer: "player2", player1: { deck: deckCards(5), battle: [inst(sm, "sm")], ...p1 }, player2: { battle: [inst("TST-UNIT-7", "atk")], deck: deckCards(5, "e") } }),
      "TST-UNIT-7:atk",
      `${sm}:sm`,
      "player2",
    ),
  );

for (const c of CASES) {
  describe(`${c.sm} ${c.name}SM 撃破されて捨札になったとき`, () => {
    it(`${c.sm}: 捨札に「${c.name}」が 2 枚あっても、出すのは 1 枚だけ`, () => {
      const s = resolveAll(destroyedOpen(c.sm, { discard: [inst(c.base, "d1"), inst(c.base, "d2")] }));
      const out = [`${c.base}:d1`, `${c.base}:d2`].filter((id) => zoneOf(s, "player1", id) === "rush");
      expect(out).toHaveLength(1);
      expect(s.pendingEffectChoice).toBeUndefined();
    });

    it(`${c.sm}: コマンドゾーンと捨札の両方にあれば、どちらから出すか選べる（コマンドゾーンのものを選ぶ）`, () => {
      const s0 = destroyedOpen(c.sm, { command: [inst(c.base, "cm")], discard: [inst(c.base, "dc")] });
      expect(choiceIds(s0).sort()).toEqual([`${c.base}:cm`, `${c.base}:dc`].sort());
      const s = resolveAll(s0, [`${c.base}:cm`]);
      expect(zoneOf(s, "player1", `${c.base}:cm`)).toBe("rush");
      expect(zoneOf(s, "player1", `${c.base}:dc`)).toBe("discard");
    });

    it(`${c.sm}: コマンドゾーンにだけあれば、それを出す`, () => {
      const s = resolveAll(destroyedOpen(c.sm, { command: [inst(c.base, "cm")] }));
      expect(zoneOf(s, "player1", `${c.base}:cm`)).toBe("rush");
    });

    it(`${c.sm}: ホールド状態のコマンドゾーンの「${c.name}」は、ラッシュエリアにリリース状態で出す（R-HOLD-02・R-ZONE-04）`, () => {
      const s = resolveAll(destroyedOpen(c.sm, { command: [{ ...inst(c.base, "cm"), commandHeld: true, paymentHeld: true }] }));
      expect(zoneOf(s, "player1", `${c.base}:cm`)).toBe("rush");
      const card = s.players.player1.rush.find((x) => x.instanceId === `${c.base}:cm`)!;
      expect(card.commandHeld ?? false).toBe(false);
      expect(card.paymentHeld).toBeUndefined();
    });
  });
}
