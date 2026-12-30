/**
 * 場に出た S ユニット1体につき、「ラッシュしたとき」の処理がちょうど1回だけ行われることを、出す・置き換える・ラッシュする文を持つ全カードで見る。
 *
 * 2026-12-30: ゴーカイジャー5人（XG7-001〜005）の置き換えと RK-275 ゴ・ガドル・バ【ザバギンバシグラ】は、カードの処理と「場に出たユニット」の
 * まとめ処理（core/applyAction.ts settleEffectRushes）の両方で処理していて、出たユニットの「ラッシュしたとき」が2回発動していた。
 *
 * 目印に RS-124 超電子レーダー（S ユニットをラッシュしたとき1回ずつ発動する）を出しておき、出た S ユニットの数と発動した回数を比べる。
 */
import { describe, expect, it } from "vitest";
import type { GameState, PlayerId } from "../types/game";
import { isSmallUnitOnField } from "../rules/unitNow";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { cardsOfPart, runAllWays } from "./allTriggers";
import { mk } from "./effectBoard";

/** 発動しなくてよいもの（カードID → 理由）。 */
const FIRES_NONE: Record<string, string> = {
  "XG2-060": "「ラッシュエリアに出すかわりに捨札にして」を使うので、ラッシュされていない",
  "XG5-061": "「ラッシュエリアに出すかわりに捨札にして」を使うので、ラッシュされていない",
  "XG5-062": "「ラッシュエリアに出すかわりに捨札にして」を使うので、ラッシュされていない",
  "XG5-063": "「ラッシュエリアに出すかわりに捨札にして」を使うので、ラッシュされていない",
  "XG2-055": "未修正の食い違い（2回発動とは別の原因）: 「このとき、出したユニットの効果は発動しない」で、ほかのカードの「ラッシュしたとき」まで止まっている（R-RUSH-24）",
};

function radarTweak(s: GameState): GameState {
  const more = (pid: PlayerId) => ({ ...s.players[pid], power: [...s.players[pid].power, ...Array.from({ length: 8 }, () => mk("RK-096", { faceDown: false }))] });
  const p1 = more("player1");
  return { ...s, players: { player1: { ...p1, operation: [...p1.operation, mk("RS-124")] }, player2: more("player2") } };
}

/** 場（ラッシュエリア・バトルエリア）にある、いまのサイズが S のユニットの instanceId（RS-420 大剣人ズバーン等は、L ユニットがあれば出たときから L）。 */
function smallOnField(s: GameState): Set<string> {
  const ids = new Set<string>();
  for (const pid of ["player1", "player2"] as const)
    for (const zone of ["rush", "battle"] as const)
      for (const c of s.players[pid][zone]) if (isSmallUnitOnField(s, c)) ids.add(c.instanceId);
  return ids;
}
const allOnField = (s: GameState) =>
  new Set((["player1", "player2"] as const).flatMap((pid) => (["rush", "battle"] as const).flatMap((zone) => s.players[pid][zone].map((c) => c.instanceId))));

export function rushTriggerOnceSuite(part: number, parts: number): void {
  describe(`場に出た S ユニット1体につき、「ラッシュしたとき」は1回だけ（全カード ${part + 1}/${parts}）`, () => {
    it("出た S ユニットの数と、超電子レーダーが発動した回数が同じ", async () => {
      const bad: string[] = [];
      let entered = 0;
      const cards = cardsOfPart(part, parts).filter((c) => /置き換え|に出|を出|ラッシュ/.test((c.text ?? "").normalize("NFKC")));
      for (const card of cards) {
        await yieldToEventLoop();
        const seen = new Map<string, { units: number; fired: number }>();
        runAllWays(card, "first", radarTweak, (way) => {
          const tally = { units: 0, fired: 0 };
          seen.set(way, tally);
          return {
            afterAction: (before, after) => {
              const was = allOnField(before);
              for (const id of smallOnField(after)) if (!was.has(id)) tally.units += 1;
              tally.fired += after.log.slice(before.log.length).filter((l) => l.includes("|rush_effect|RS-124|")).length;
            },
          };
        });
        for (const [way, { units, fired }] of seen) {
          entered += units;
          if (units !== fired && !(card.id in FIRES_NONE && fired < units)) bad.push(`${card.id} ${card.name}（${way}）: 出た S ユニット ${units}体・発動 ${fired}回`);
        }
      }
      expect(bad).toEqual([]);
      // 見たつもりで何も見ていない、を防ぐ。
      expect(entered).toBeGreaterThan(200);
    }, 240_000);
  });
}
