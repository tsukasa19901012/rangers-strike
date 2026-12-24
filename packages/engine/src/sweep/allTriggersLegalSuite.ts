/**
 * 全カード × 全部のきっかけ（sweep/allTriggers.ts）で、どの効果でも守られるはずのことを見る。
 *  - 出ている合法手は全部通る（断られる手を出さない。2026-12-24: ゴセイピンクがミラーワールドで選べない相手を候補に出していた）
 *  - 同じ合法手が2回並ばない（RS-379【雷の雄叫び】の選択肢が2つ並んでいた件）
 *  - 答える番の側に合法手がある（止まらない）。CPU の番の判定（isCpuTurn）と食い違わない
 *  - ターンが相手に移らない（testing/turnKeeper.ts）・フェイズが勝手に進まない
 *  - 盤面の決まり（testing/stateIntegrity.ts）・途中で通ったゾーンの印（testing/zoneRoundTrips.ts）
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { isCpuTurn } from "../ai/level1";
import { integrityProblems } from "../testing/stateIntegrity";
import { turnKeeperProblems } from "../testing/turnKeeper";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { unnotedTransits } from "../testing/zoneRoundTrips";
import type { GameState } from "../types/game";
import type { Probe } from "./effectBoard";
import { cardsOfPart, runAllWays } from "./allTriggers";

/** 盤面を作れない（撃破のきっかけまで進めない）カード。理由を書いて足す。 */
const NOT_DESTROYED: Record<string, string> = {
  "XG2-042": "※で場に留まる",
  "XP-005": "※で場に留まる",
  "XG4-070": "【不死身のドーパント】で捨札のかわりに山札に戻る",
};
/** 効果でフェイズが進むカード。 */
const PHASE_MOVES: Record<string, string> = { "RS-208": "【天時星・時間返し】もう一度自軍ラッシュフェイズからやり直す" };

const waiting = (s: GameState) => Object.entries(s).some(([key, v]) => key.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));

export function allTriggersLegalSuite(part: number, parts: number): void {
  describe(`全カード×全部のきっかけ: 合法手・手番・盤面の決まり（${part + 1}/${parts}）`, () => {
    it("出ている合法手は全部通り、ターンもフェイズも勝手に移らない", async () => {
      const problems = new Map<string, string>();
      const note = (key: string, detail: string) => void (problems.has(key) || problems.set(key, detail));
      const tried = new Set<string>();
      let applied = 0;
      for (const card of cardsOfPart(part, parts)) {
        await yieldToEventLoop();
        for (const policy of ["first", "last"] as const) {
          const probe = (way: string): Probe => ({
            afterAction: (before, after, action) => {
              const at = `${card.id} ${card.name}［${way}］`;
              for (const p of integrityProblems(before, after)) note(`${at} 盤面の決まり ${action.type}`, p);
              for (const p of unnotedTransits(before, after)) note(`${at} 通ったゾーンの印 ${action.type}`, p);
              for (const p of turnKeeperProblems(before, after)) note(`${at} 手番 ${action.type}`, p);
              if (after.winner) return;
              const legal = getLegalActions(after);
              const actor = getActionPlayerId(after);
              if (!legal.some((a) => a.playerId === actor)) note(`${at} ${actor} の番なのに合法手がない`, action.type);
              if (isCpuTurn(after, "player2") !== (actor === "player2")) note(`${at} CPU の番の判定が違う`, action.type);
              const texts = legal.map((a) => JSON.stringify(a));
              if (new Set(texts).size !== texts.length) note(`${at} 同じ手が2回並ぶ`, texts.find((t, i) => texts.indexOf(t) !== i)!);
              if (!waiting(after)) return;
              const key = `${card.id}|${way}|${after.pendingEffectChoice?.effectId}|${after.phase}|${legal.length}|${[...new Set(legal.map((a) => a.type))].join()}`;
              if (tried.has(key)) return;
              tried.add(key);
              for (const a of legal.slice(0, 40)) {
                applied += 1;
                const r = applyAction(after, a);
                if (!r.ok) note(`${at} 断られる手 ${a.type}（${after.pendingEffectChoice?.effectId ?? ""}）`, `${r.error} ${JSON.stringify(a)}`);
              }
            },
          });
          for (const { way, outcome } of runAllWays(card, policy, undefined, probe)) {
            const at = `${card.id} ${card.name}［${way}］`;
            if (outcome.kind === "error") {
              if (!(way === "destroyed" && NOT_DESTROYED[card.id])) note(`${at} 進められない`, outcome.why);
            } else if (outcome.state && outcome.start && !outcome.state.winner && !way.startsWith("end")) {
              if (outcome.state.phase !== outcome.start.phase && !PHASE_MOVES[card.id]) note(`${at} フェイズが進んだ`, `${outcome.start.phase}→${outcome.state.phase}`);
            }
          }
        }
      }
      expect(applied, "合法手を試していない").toBeGreaterThan(3000 / parts);
      expect([...problems].map(([k, v]) => `${k}: ${v}`)).toEqual([]);
    }, 1_800_000);
  });
}
