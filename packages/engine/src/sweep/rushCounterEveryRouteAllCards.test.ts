/**
 * 全カードの効果で場の外から出たユニットに、「ラッシュされたとき」のカウンターの窓が開くかの確認（R-RUSH-22・R-REPL-04・R-CTR-01）。
 *
 * 2026-12-29 報告（?s=PpAAhnZk）の横展開。モーフで出たユニットに RK-012 宏のオルゴール時計が使えなかった。出し方ごとに窓を開く処理を
 * 呼び忘れると、その出し方だけカウンターが使えなくなるので、効果の発動確認（effectBoard.ts・triggerBoard.ts）と同じ盤面・進め方で
 * 全カードを使って見る。両軍の手札に RS-026 疾風流超忍法、コマンドゾーンに MA を置き、合法手を1つ適用するたびに、新しく場に出た
 * ユニットのうち、いまカウンターを使えるものを覚える。最後まで進めて、まだ使えるのに一度も窓が開かなかったユニットがあれば失敗。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { turnPlayerOf } from "../core/helpers";
import { listUsableRushCounters } from "../rules/operationCounters";
import { rushedCardIsVehicle } from "../rules/unitNow";
import { wasRushedThisTurn } from "../rules/turnModifiers";
import type { GameState, PlayerId } from "../types/game";
import { allEffectUnits, allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, hasEnterBattleTrigger, hasOnRushTrigger, mk, type DriveResult, type Probe } from "./effectBoard";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { plainOperations } from "./rushBoard";
import { checkAttack, checkDestroyed, checkTurnEnd } from "./triggerBoard";

const PLAYERS = ["player1", "player2"] as const;
const other = (pid: PlayerId): PlayerId => (pid === "player1" ? "player2" : "player1");
const COUNTER = "RS-026";
const MA = plainOperations.find((d) => d.category === "MA")!.id;
const onField = (s: GameState) => PLAYERS.flatMap((pid) => [...s.players[pid].rush, ...s.players[pid].battle].map((card) => ({ pid, card })));

function addCounters(s: GameState): GameState {
  const players = { ...s.players };
  for (const pid of PLAYERS) {
    const p = players[pid];
    players[pid] = { ...p, hand: [...p.hand, mk(COUNTER)], command: [mk(MA, { commandHeld: false }), ...p.command].slice(0, 5) };
  }
  return { ...s, players };
}
const usable = (s: GameState, id: string, owner: PlayerId) => {
  const turn = turnPlayerOf(s);
  return listUsableRushCounters({ ...s, activePlayer: turn }, other(turn), id, owner).length > 0;
};

type Watch = { entered: Map<string, { pid: PlayerId; cardId: string; by: string }>; seen: Set<string>; unmarked: string[]; last?: GameState };
function watcher(): { w: Watch; probe: Probe } {
  const w: Watch = { entered: new Map(), seen: new Set(), unmarked: [] };
  return {
    w,
    probe: {
      afterAction: (before, after, action) => {
        w.last = after;
        if (after.pendingRush) w.seen.add(after.pendingRush.rushedInstanceId);
        if (after.winner) return;
        const was = new Set(onField(before).map((x) => x.card.instanceId));
        for (const { pid, card } of onField(after)) {
          if (was.has(card.instanceId) || after.definitions[card.cardId]?.type !== "unit" || rushedCardIsVehicle(after, card.instanceId)) continue;
          // どの出し方でも、ラッシュした記録が付く（R-RUSH-01。「※これはラッシュしたターンに…できない」）。
          if (before.turn === after.turn && !wasRushedThisTurn(after.players[pid], card.instanceId)) w.unmarked.push(`${pid} ${card.cardId}（${action.type}/${before.pendingEffectChoice?.effectId ?? ""}）`);
          if (usable(after, card.instanceId, pid)) w.entered.set(card.instanceId, { pid, cardId: card.cardId, by: `${action.type}/${before.pendingEffectChoice?.effectId ?? ""}` });
        }
      },
    },
  };
}
const tally = { entries: 0, byCard: new Set<string>(), problems: [] as string[] };
/** 1枚のカードを使い終えた結果を見る。 */
function judge(label: string, w: Watch, r: DriveResult) {
  if (r.kind === "not-offered" || !w.last || w.last.winner) return;
  if (r.kind === "error") {
    if (r.why !== "撃破できなかった") tally.problems.push(`${label}: ${r.why}`);
    return;
  }
  for (const u of w.unmarked) tally.problems.push(`${label}: ${u} にラッシュした記録が付かない`);
  for (const [id, e] of w.entered) {
    tally.entries += 1;
    tally.byCard.add(label.split(" ")[0]!);
    if (!w.seen.has(id) && usable(w.last, id, e.pid)) {
      tally.problems.push(`${label}: ${e.pid} ${e.cardId}（${w.last.definitions[e.cardId]!.name}）への窓が開かない（${e.by}）`);
    }
  }
}
type Policy = "first" | "last";
const POLICIES: Policy[] = ["first", "last"];
type Check = (c: CardDefinition, policy: Policy, probe: Probe) => DriveResult;
const run = async (name: string, cards: CardDefinition[], check: Check) => {
  tally.problems = [];
  for (const card of cards) {
    for (const policy of POLICIES) {
      const { w, probe } = watcher();
      judge(`${card.id} ${name}/${policy}`, w, check(card, policy, probe));
    }
    await yieldToEventLoop();
  }
  expect(tally.problems).toEqual([]);
};
const TIMEOUT = 300_000;
const text = (c: CardDefinition) => (c.text ?? "").normalize("NFKC");

describe("全カードの効果で出たユニットに「ラッシュされたとき」のカウンターの窓が開く", () => {
  it("ラッシュしたとき", () => run("rush", allEffectUnits.filter(hasOnRushTrigger), (c, p, probe) => checkOnRush(c, p, undefined, addCounters, probe)), TIMEOUT);
  it("バトルエリアに出たとき", () => run("enter", allEffectUnits.filter(hasEnterBattleTrigger), (c, p, probe) => checkEnterBattle(c, p, undefined, addCounters, probe)), TIMEOUT);
  it("オペレーション", () => run("operation", allOperations, (c, p, probe) => checkOperation(c, p, undefined, addCounters, probe)), TIMEOUT);
  it("敵軍ターン中に撃破されたとき", () => run("destroyed", allFieldCards, (c, p, probe) => checkDestroyed(c, p, "player2", addCounters, probe)), TIMEOUT);
  it("自軍ターン中に撃破されたとき", () => run("destroyedOwn", allFieldCards, (c, p, probe) => checkDestroyed(c, p, "player1", addCounters, probe)), TIMEOUT);
  it("ターンを終えるとき", () =>
    run("turnEnd", allFieldCards.filter((c) => /ターンを終える/.test(text(c))), (c, p, probe) => checkTurnEnd(c, p, "battle", addCounters, probe)), TIMEOUT);
  it("アタックするとき", () => run("attack", allEffectUnits.filter((c) => /アタック/.test(text(c))), (c, p, probe) => checkAttack(c, p, addCounters, probe)), TIMEOUT);
  it("起動効果", async () => {
    tally.problems = [];
    for (const card of allFieldCards) {
      for (const policy of POLICIES) {
        const watches: Watch[] = [];
        const results = checkActivations(card, policy, addCounters, () => {
          const { w, probe } = watcher();
          watches.push(w);
          return probe;
        });
        results.forEach((r, i) => judge(`${card.id} activate ${r.where}/${policy}`, watches[i]!, r.outcome));
      }
      await yieldToEventLoop();
    }
    expect(tally.problems).toEqual([]);
  }, TIMEOUT);

  it("場の外から出たユニットを十分な数見た", () => {
    console.log(`rush counter sweep: ${tally.entries} entries from ${tally.byCard.size} cards`);
    expect(tally.byCard.size).toBeGreaterThan(100);
  });
});
