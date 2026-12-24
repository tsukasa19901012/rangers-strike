/**
 * 効果で場の外から出たユニットにも、「ユニットがラッシュされたとき」のカウンターを使える（R-RUSH-01・02・22）。
 *
 * #185: 敵軍ターン中に XG4-059【自律変形】で直接バトルエリアに出たユニットに、RK-012 宏のオルゴール時計を使えなかった。直接バトルエリアに
 * 出てもラッシュされたユニットなので、モーフ（morphOnEffectEntryAllCards.test.ts）と同じくカウンターの窓も開く。
 *
 * 全カードの効果を全部のきっかけで動かし、両軍の手札に RS-247 疾風流超忍法（BP8000 以下のユニットがラッシュされたとき）と、支払えるコマンドを
 * 置いておく。ユニットが場の外から出たら、その動きが終わるまでにターンプレイヤーの相手のカウンターの窓が開いたかを見る。
 */
import { describe, expect, it } from "vitest";
import { effectiveBp } from "../core/catalog";
import { turnPlayerOf } from "../core/helpers";
import { listUsableRushCounters } from "../rules/operationCounters";
import { rushedCardIsVehicle } from "../rules/unitNow";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameState, PlayerId } from "../types/game";
import { cardsOfPart, runAllWays } from "./allTriggers";
import { allOperations, mk, type Tweak } from "./effectBoard";

const COUNTER = "RS-247";
/** カウンターの支払いに使う「MA」のコマンド。 */
const MA = allOperations.find((d) => d.category === "MA")!.id;
const SIDES = ["player1", "player2"] as const;
const other = (p: PlayerId): PlayerId => (p === "player1" ? "player2" : "player1");
const field = (s: GameState, p: PlayerId) => [...s.players[p].rush, ...s.players[p].battle];

const withCounter: Tweak = (s) => {
  const put = (p: PlayerId) => ({
    ...s.players[p],
    hand: [...s.players[p].hand, mk(COUNTER, { instanceId: `${COUNTER}~${p}` })],
    power: [...s.players[p].power, ...Array.from({ length: 6 }, (_, i) => mk(MA, { instanceId: `PW~${p}${i}`, faceDown: true }))],
    command: [...s.players[p].command.slice(0, 7), mk(MA, { instanceId: `MA~${p}`, commandHeld: false })],
  });
  return { ...s, players: { player1: put("player1"), player2: put("player2") } };
};

/** 置き換え（モーフ・カメンライド等）の行。もう始まっている反応の続きなので見ない。 */
const SWAP_LOG = /\|(morph_swap|kamen_ride_morph|active_morph_swap)\|/;
const busy = (s: GameState) =>
  Object.entries(s).some(([k, v]) => (k.startsWith("pending") || k === "effectRushTriggerQueue" || k === "deferredRushReaction") && k !== "pendingBattleEntry" && v != null && !(Array.isArray(v) && v.length === 0));
/** 必要パワーと支払いが足りていて、このユニットにカウンターを使える（RS-247 の必要パワーは盤面によって変わる: XG4-072【光弾】等）。 */
const usable = (s: GameState, rusher: PlayerId, id: string) => listUsableRushCounters(s, other(turnPlayerOf(s)), id, rusher).length > 0;

export function counterOnEffectEntrySuite(part: number, parts: number): void {
  describe(`効果で場の外から出たユニットに、「ラッシュされたとき」のカウンターを使える（${part + 1}/${parts}）`, () => {
  it("全カード × 全部のきっかけ", async () => {
    const problems = new Set<string>();
    const asked = new Set<string>();
    for (const card of cardsOfPart(part, parts)) {
      await yieldToEventLoop();
      for (const policy of ["first", "last"] as const) {
        runAllWays(card, policy, withCounter, (way) => {
          const owed = new Map<string, string>();
          return {
            afterAction: (before, after, action) => {
              if (after.winner) return;
              if (after.pendingRush && owed.delete(after.pendingRush.rushedInstanceId)) asked.add(card.id);
              const swapped = after.log.slice(before.log.length).some((l) => SWAP_LOG.test(l));
              const was = new Set(SIDES.flatMap((p) => field(before, p).flatMap((c) => [c.instanceId, ...(c.stackedCards ?? []).map((x) => x.instanceId)])));
              if (!swapped)
                for (const p of SIDES)
                  for (const c of field(after, p)) {
                    if (was.has(c.instanceId) || rushedCardIsVehicle(after, c.instanceId) || effectiveBp(after, p, c) > 8000) continue;
                    if (after.pendingRush?.rushedInstanceId === c.instanceId) asked.add(card.id);
                    else owed.set(c.instanceId, `${card.id} ${card.name}［${way}］${action.type} → ${p} の ${c.cardId}`);
                  }
              if (busy(after)) return;
              // 動きが終わった。場に残っていて、カウンターを使えるままなら、窓が開いていなければならない。
              for (const [id, label] of owed) if (SIDES.some((p) => field(after, p).some((c) => c.instanceId === id) && usable(after, p, id))) problems.add(label);
              owed.clear();
            },
          };
        });
      }
    }
    if (process.env.SWEEP_SHOW) console.log(asked.size, [...asked].join(" "));
    expect([...problems]).toEqual([]);
    expect(asked.size).toBeGreaterThan(1000 / parts);
  }, 600_000);
});
}
