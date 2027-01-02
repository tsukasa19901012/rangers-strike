import { describe, expect, it } from "vitest";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { Way } from "./allTriggers";
import { MANY_AT_ONCE, manyAtOnce, offersMissing, onRushChoices, rushingCards, silencesDeployed, swapsBroken, type Seen } from "./effectRushWatch";

const TIMEOUT = 120_000;
const POLICIES = ["first", "last"] as const;

/** 効果でユニットがラッシュされたときの選択（見ることは effectRushWatch.ts）。 */
export function describeEffectRushReactions(part: number, parts: number): void {
  const mine = rushingCards.filter((_, i) => i % parts === part);

  describe(`効果でユニットがラッシュされたときの選択（全カード ${part + 1}/${parts}）`, () => {
    it("出たユニット1体ごとに、相手のモーフ・バトルエリアに出たときの効果・出たユニット自身の「ラッシュしたとき」が選べる", async () => {
      const problems: string[] = [];
      let units = 0;
      let own = 0;
      for (const card of mine) {
        for (const policy of POLICIES) {
          await yieldToEventLoop();
          const at = `${card.id} ${card.name}［${policy}］`;
          const seen: Seen = { rushed: new Map(), units: 0 };
          problems.push(...offersMissing(card, policy, seen).map((x) => `${at} ${x}`));
          units += seen.units;
          for (const [way, ids] of seen.rushed) {
            for (const id of ids) {
              if (/^TST-|^RS-(504|385|353)$/.test(id) || id === card.id) continue;
              const { entered, opened } = onRushChoices(card, policy, way as Way, id);
              own += opened;
              if (opened !== (silencesDeployed(card) ? 0 : entered)) problems.push(`${at} ${way}: ${id} が${entered}体出て、「ラッシュしたとき」が${opened}回`);
            }
          }
        }
      }
      expect(problems).toEqual([]);
      expect(units).toBeGreaterThan(100 / parts);
      expect(own).toBeGreaterThan(50 / parts);
    }, TIMEOUT);

    it("モーフ1回ごとの効果が、次のモーフに割り込まれず1回ずつ開く", async () => {
      const problems: string[] = [];
      const seen = { swaps: 0 };
      for (const card of mine) {
        for (const policy of POLICIES) {
          await yieldToEventLoop();
          problems.push(...swapsBroken(card, policy, seen).map((x) => `${card.id} ${card.name}［${policy}］ ${x}`));
        }
      }
      expect(problems).toEqual([]);
      expect(seen.swaps).toBeGreaterThan(400 / parts);
    }, TIMEOUT);

    if (part > 0) return;
    it.each(MANY_AT_ONCE)("%s で2体以上まとめて出しても、1体ごとに相手のモーフが選べる", (id: string) => {
      const runs = (["S", "M"] as const).flatMap((size) => [false, true].map((own) => manyAtOnce(id, size, own)));
      expect(Math.max(...runs.map((r) => r.most))).toBeGreaterThan(1);
      expect(runs.map((r) => r.missing)).toEqual([0, 0, 0, 0]);
    }, TIMEOUT);
  });
}
