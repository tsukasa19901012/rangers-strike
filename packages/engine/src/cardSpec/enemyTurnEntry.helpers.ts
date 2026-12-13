/**
 * 「自軍ターン中、これがバトルエリアに出たとき」の共通テスト: 敵軍ターン中に効果でバトルエリアに出されたときは発動しない。
 * 盤面は全カード確認（sweep/enemyTurnEntryAllCards.test.ts）と同じもの（sweep/triggerBoard.ts checkEnteredByEffect）。
 * 同じ盤面で自軍ターン中に出たときは発動することも確かめ、敵軍ターンの確認が空振りでないことを示す。
 */
import { expect, it } from "vitest";
import type { DriveResult } from "../sweep/effectBoard";
import { all } from "../sweep/rushBoard";
import { checkEnteredByEffect, relogged } from "../sweep/triggerBoard";

const fired = (r: DriveResult, cardId: string) =>
  (r.kind === "prompted" && r.promptState?.pendingEffectChoice?.sourceCardId === cardId) || r.kind === "logged";

export function enemyTurnEntryTests(id: string, effect: string, page: string): void {
  it(`${id}: ${effect}— 敵軍ターン中に効果でバトルエリアに出されたときは発動しない（同じ盤面で自軍ターン中に出たときは発動する）（出典: ${page}「自軍ターン中、」）`, () => {
    const unit = all.find((d) => d.id === id)!;
    expect(unit).toBeDefined();
    const own = relogged(checkEnteredByEffect(unit, "first", "player1"), id);
    expect(fired(own, id)).toBe(true);
    for (const policy of ["first", "decline"] as const) {
      const enemy = relogged(checkEnteredByEffect(unit, policy, "player2"), id);
      expect(enemy.kind).not.toBe("error");
      expect(fired(enemy, id)).toBe(false);
    }
  });
}
