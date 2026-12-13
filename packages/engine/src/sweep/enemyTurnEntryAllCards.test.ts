/**
 * 「自軍ターン中、これがバトルエリアに出たとき」の効果を持つ全カードで、
 * 敵軍ターン中に効果でバトルエリアに出されたときは発動せず、自軍ターン中に効果で出たときは発動することを確かめる。
 * （各カードの cardSpec で「敵軍ターン中にバトルエリアに出す手順を組めない」と todo にしていたものの横展開。）
 */
import { describe, expect, it } from "vitest";
import { all, real } from "./rushBoard";
import type { DriveResult } from "./effectBoard";
import { checkEnteredByEffect, relogged } from "./triggerBoard";

const OWN_TURN_ENTER = /自軍ターン中、?これが(?:効果で)?バトルエリアに出(?:た|る)(?:とき|時)/;
export const ownTurnEnterCards = all.filter((d) => real(d) && (d.type === "unit" || d.type === "vehicle") && OWN_TURN_ENTER.test((d.text ?? "").normalize("NFKC")));

/** このカード自身の効果が動いたか（同じユニットの進入で開いた、ほかのカード（獣人メレ【臨獣カメレオン拳】等）の選択は数えない）。 */
const fired = (r: DriveResult, cardId: string) =>
  (r.kind === "prompted" && r.promptState?.pendingEffectChoice?.sourceCardId === cardId) || r.kind === "logged";

describe("自軍ターン中、これがバトルエリアに出たとき — 全カード", () => {
  it("対象のカードがある", () => {
    expect(ownTurnEnterCards.length).toBeGreaterThan(10);
  });

  it("敵軍ターン中に効果でバトルエリアに出されたときは発動しない", () => {
    const bad: string[] = [];
    for (const unit of ownTurnEnterCards) {
      for (const policy of ["first", "decline"] as const) {
        const r = relogged(checkEnteredByEffect(unit, policy, "player2"), unit.id);
        if (r.kind === "error") bad.push(`${unit.id} ${policy}: error ${r.why ?? ""}`);
        else if (fired(r, unit.id)) bad.push(`${unit.id} ${policy}: ${r.kind}`);
      }
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it("対照 — 同じ盤面で自軍ターン中に効果で出たときは、多くのカードで発動する（敵軍ターンの確認が空振りでないこと）", () => {
    const own = ownTurnEnterCards.filter((unit) => fired(relogged(checkEnteredByEffect(unit, "first", "player1"), unit.id), unit.id));
    expect(own.length).toBeGreaterThan(100);
  }, 120_000);
});
