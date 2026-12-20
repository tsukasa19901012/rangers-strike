/**
 * 全カードの効果で場の外から出たユニットに、敵軍のモーフが反応できるかの確認（R-KW-MORPH-01・R-RUSH-22）。
 *
 * 2026-12-09 報告（share uDCPUMBY）: RK-061 仮面ライダー電王RF【一本釣り】で敵軍パワーゾーンのユニットを敵軍バトルエリアに
 * 出しても、自軍の XG2-077 仮面ライダーディケイド（※モーフ）が反応しなかった。効果で直接バトルエリアに出たユニットも
 * ラッシュされたユニットだが（atwiki/page-166 カード評価「バトルフェイズ中に敵軍ユニットをラッシュできるので、自軍ターン中に
 * モーフを発動する鍵にもなる」）、applyAction の後処理 settleEffectRushes はラッシュエリアに出たユニットにしかモーフの窓を
 * 開いていなかった。
 *
 * ここでは効果の発動確認（effectsAllCards.test.ts）と同じ盤面・進め方で全カードを使う。両軍のラッシュエリアに
 * XG2-043 仮面ライダーW・CJ（※モーフ）を、パワーゾーンに置き換え先の同じカードを置いておく。合法手を1つ適用するたびに、
 * 場の外からラッシュエリア・バトルエリアに出たユニットを探し、その敵軍のモーフの窓が開いたか（または順番待ちに積まれたか）を見る。
 * モーフ・カメンライドの置き換えで出たユニット（「モーフ以外で」ではない）と、置き換えの効果が自分で窓を扱うユニットは除く。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId, PlayerState } from "../types/game";
import { filthyAirActive } from "../rules/legend1/otherLinesNamedEffects";
import { rushedCardIsVehicle } from "../rules/unitNow";
import {
  allEffectUnits,
  allFieldCards,
  allOperations,
  checkActivations,
  checkEnterBattle,
  checkOnRush,
  checkOperation,
  hasEnterBattleTrigger,
  hasOnRushTrigger,
  mk,
  type Probe,
} from "./effectBoard";

const MORPH = "XG2-043";
const PLAYERS = ["player1", "player2"] as const;
const other = (pid: PlayerId): PlayerId => (pid === "player1" ? "player2" : "player1");
const fieldIds = (p: PlayerState) => [...p.rush, ...p.battle].map((c) => c.instanceId);

/** 両軍のラッシュエリアにモーフ持ち、パワーゾーンにオモテ向きの置き換え先を置く。 */
function addMorph(s: GameState): GameState {
  const players = { ...s.players };
  for (const pid of PLAYERS) {
    const p = players[pid];
    players[pid] = { ...p, rush: [...p.rush, mk(MORPH)], power: [...p.power, mk(MORPH, { faceDown: false })] };
  }
  return { ...s, players };
}

/** 敵軍のモーフがまだ反応できる盤面か（モーフ持ちが場に、置き換え先がパワー・コマンドゾーンにある）。 */
function morphReady(s: GameState, defender: PlayerId): boolean {
  if (filthyAirActive(s)) return false;
  const p = s.players[defender];
  const onField = [...p.rush, ...p.battle].some((c) => c.cardId === MORPH);
  const candidate = [...p.power, ...p.command].some((c) => c.cardId === MORPH && !c.faceDown);
  return onField && candidate;
}

/** そのユニットへの敵軍のモーフが開いた、または開く順番を待っているか。 */
function morphOffered(s: GameState, defender: PlayerId, instanceId: string): boolean {
  if (s.pendingMorph?.defenderPlayerId === defender) return true;
  const choice = s.pendingEffectChoice;
  if (choice?.effectId === "morph_replacement" && choice.playerId === defender) return true;
  if ((s.effectRushTriggerQueue ?? []).some((t) => t.instanceId === instanceId)) return true;
  if (s.deferredRushReaction?.rushedInstanceId === instanceId) return true;
  return false;
}

/** そのカードがラッシュされたこととして、モーフが開いた・順番を待っているか（ほかのユニットへのモーフは数えない）。 */
function morphOfferedFor(s: GameState, instanceId: string): boolean {
  if (s.pendingMorph?.rushedInstanceId === instanceId) return true;
  const choice = s.pendingEffectChoice;
  if (choice?.effectId === "morph_replacement" && choice.morphMeta?.rushedInstanceId === instanceId) return true;
  return false;
}

/** 置き換え（モーフ・カメンライド等）の行。ここで出たユニットは「モーフ以外で」ラッシュされたものではない。 */
const SWAP_LOG = /\|(morph_swap|kamen_ride_morph|active_morph_swap)\|/;

type Tally = { entries: number; vehicles: number; byCard: Set<string>; problems: string[] };

function makeProbe(tally: Tally, label: string): Probe {
  return {
    afterAction: (before: GameState, after: GameState, action: GameAction) => {
      const newLines = after.log.slice(before.log.length);
      // ログの行は1行ずつ入る（文字列をスプレッドすると1文字ずつに分かれる。RK-022 ライダーパスで起きていた）。
      if (newLines.some((l) => typeof l !== "string" || l.length <= 1) && tally.problems.length < 40) {
        tally.problems.push(`${label} ${action.type}: 1文字のログの行 ${JSON.stringify(newLines.slice(0, 5))}`);
      }
      if (after.winner) return;
      if (newLines.some((l) => SWAP_LOG.test(l))) return;
      const was = new Set([...fieldIds(before.players.player1), ...fieldIds(before.players.player2)]);
      for (const pid of PLAYERS) {
        const p = after.players[pid];
        for (const zone of ["rush", "battle"] as const) {
          for (const card of p[zone]) {
            if (was.has(card.instanceId) || card.cardId === MORPH) continue;
            const def = after.definitions[card.cardId];
            const defender = other(pid);
            // ビークル（ビークルとして扱うユニットを含む）が効果で出ても、敵軍のモーフは発動しない（R-CARD-04。2026-12-18 報告 ?s=7dNdHvh3）
            if (rushedCardIsVehicle(after, card.instanceId)) {
              tally.vehicles += 1;
              if (morphOfferedFor(after, card.instanceId) && tally.problems.length < 40) {
                tally.problems.push(`${label} ${action.type}: ${pid} ${zone} ${card.cardId} (${def?.name}) はビークルなのに ${defender} のモーフが開く`);
              }
              continue;
            }
            if (def?.type !== "unit") continue;
            if (!morphReady(before, defender) || !morphReady(after, defender)) continue;
            tally.entries += 1;
            tally.byCard.add(label);
            if (!morphOffered(after, defender, card.instanceId) && tally.problems.length < 40) {
              tally.problems.push(`${label} ${action.type}: ${pid} ${zone} ${card.cardId} (${def.name}) → ${defender} のモーフが開かない`);
            }
          }
        }
      }
    },
  };
}

const TIMEOUT = 300_000;
/** カード 1 枚ごとに処理を返す（vitest の onTaskUpdate の時間切れを避ける。offFieldMarksAllCards.test.ts と同じ）。 */
const breathe = () => new Promise((resolve) => setImmediate(resolve));

describe("全カードの効果で場の外から出たユニットに敵軍のモーフが反応する（R-KW-MORPH-01）", () => {
  const tally: Tally = { entries: 0, vehicles: 0, byCard: new Set(), problems: [] };
  const run = async (cards: CardDefinition[], check: (c: CardDefinition, probe: Probe) => void) => {
    for (const card of cards) {
      check(card, makeProbe(tally, card.id));
      await breathe();
    }
  };

  it("「ラッシュしたとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasOnRushTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOnRush(c, policy, undefined, addMorph, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("「バトルエリアに出たとき」のユニット", async () => {
    await run(allEffectUnits.filter(hasEnterBattleTrigger), (c, probe) => {
      for (const policy of ["first", "last"] as const) checkEnterBattle(c, policy, undefined, addMorph, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("オペレーション", async () => {
    await run(allOperations, (c, probe) => {
      for (const policy of ["first", "last"] as const) checkOperation(c, policy, undefined, addMorph, probe);
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("起動効果", async () => {
    await run(allFieldCards, (c) => {
      for (const policy of ["first", "last"] as const) checkActivations(c, policy, addMorph, () => makeProbe(tally, c.id));
    });
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("場の外から出たユニットを十分な数見た", () => {
    console.log(`morph sweep: ${tally.vehicles} vehicle entries, ${tally.entries} entries from ${tally.byCard.size} cards: ${[...tally.byCard].slice(0, 80).join(" ")}`);
    expect(tally.byCard.size).toBeGreaterThan(20);
  });
});
