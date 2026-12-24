/**
 * 追加条件で送るカードの送り先は、効果で出すときも手札からラッシュするときと同じように選べる（#183: RS-605 異次元からの翼で山札から
 * XG2-005 スカイアルファーを出すと、送り先を選べずパワーゾーンに送られていた）。
 *
 * 追加条件を持つ全カードを、同じ盤面で「手札からラッシュ」と「効果でラッシュ（捨札から。追加条件は満たす）」の両方で、選べる手を全部たどり、
 * 場から送られたカードの行き先（置き場・ホールドか・ウラ向きか）の組み合わせが同じになることを見る。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { startEffectRush } from "../rules/effectRush";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { allFieldCards } from "./effectBoard";
import { buildRushBoard } from "./rushBoard";

const ZONES = ["hand", "command", "power", "discard", "deck", "operation"] as const;
const MAX_STATES = 1500;

/** 場にいたカードのうち、出したカードのほかで場を離れたものの行き先。 */
function sentTo(from: GameState, to: GameState, self: string): string {
  const p = to.players.player1;
  const stay = new Set([...p.rush, ...p.battle].map((c) => c.instanceId));
  const mats = [...from.players.player1.rush, ...from.players.player1.battle].map((c) => c.instanceId).filter((id) => id !== self && !stay.has(id));
  return mats
    .map((id) => {
      for (const z of ZONES) {
        const c = p[z].find((x) => x.instanceId === id);
        if (c) return `${id}>${z}${z === "command" ? (c.commandHeld ? "H" : "R") : ""}${z === "power" ? (c.faceDown ? "ウラ" : "オモテ") : ""}`;
      }
      return `${id}>重ねた`;
    })
    .sort()
    .join(" ");
}

type Reach = { ends: Set<string>; cut: boolean };
const PENDING = (s: GameState) => Boolean(s.pendingCommandPayment || s.pendingZordSetup || s.pendingEffectRush || s.pendingEffectChoice);

/** 出し終わるまでの手を全部たどって、行き先の組み合わせを集める。 */
function explore(start: GameState, first: GameAction[], self: string, from: GameState): Reach {
  const ends = new Set<string>();
  const seen = new Set<string>();
  const queue: Array<{ s: GameState; a: GameAction }> = first.map((a) => ({ s: start, a }));
  let n = 0;
  while (queue.length > 0) {
    if (++n > MAX_STATES) return { ends, cut: true };
    const { s, a } = queue.pop()!;
    const r = applyAction(s, a);
    if (!r.ok) continue;
    const next = r.state;
    const p = next.players.player1;
    if ([...p.rush, ...p.battle].some((c) => c.instanceId === self)) {
      ends.add(sentTo(from, next, self));
      continue;
    }
    if (!PENDING(next)) continue;
    const key = JSON.stringify([next.pendingCommandPayment, next.pendingZordSetup, next.pendingEffectRush, next.pendingEffectChoice, sentTo(from, next, self), p.command.map((c) => [c.instanceId, c.commandHeld])]);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const act of getLegalActions(next)) if (act.playerId === "player1" && !/cancel|^skip|end_phase/.test(act.type)) queue.push({ s: next, a: act });
  }
  return { ends, cut: false };
}

/** 手札からのラッシュと効果でのラッシュで、行き先が違ってよいカード（理由つき）。 */
const DIFFERENT_OK: Record<string, string> = {
  "XG6-035": "「※これは手札からしかラッシュできない。」",
};

describe("効果で出すときも、追加条件の送り先を手札からと同じに選べる", () => {
  it("追加条件を持つ全カード", async () => {
    const problems: string[] = [];
    const checked: string[] = [];
    const cut: string[] = [];
    let choices = 0;
    for (const card of allFieldCards) {
      if (!card.rushAdditionalCondition) continue;
      await yieldToEventLoop();
      const s = buildRushBoard(card, { commands: "operation", extraPower: 2, minimalCommands: true });
      const self = s.players.player1.hand[0]!;
      const starts = getLegalActions(s).filter((a) => a.playerId === "player1" && (("sourceInstanceId" in a && a.sourceInstanceId === self.instanceId) || ("zordInstanceId" in a && a.zordInstanceId === self.instanceId) || (a.type === "rush" && a.instanceId === self.instanceId)));
      if (starts.length === 0) continue;
      const hand = explore(s, starts, self.instanceId, s);
      const p1 = s.players.player1;
      const board: GameState = { ...s, players: { ...s.players, player1: { ...p1, hand: p1.hand.slice(1), discard: [self, ...p1.discard] } } };
      const opened = startEffectRush(board, {
        playerId: "player1", phasePlayerId: "player1", effectId: "sweep_effect_rush", sourceCardId: "RS-605",
        fromZone: "discard", candidates: [self.instanceId], maxCount: 1, requireConditions: true, alwaysAsk: true,
      });
      const effect = explore(opened, getLegalActions(opened).filter((a) => a.playerId === "player1" && !/^skip|cancel|end_phase/.test(a.type)), self.instanceId, board);
      if (hand.cut || effect.cut) cut.push(card.id);
      const sent = (e: Set<string>) => [...e].filter((x) => x !== "");
      if (sent(hand.ends).length === 0) continue;
      checked.push(card.id);
      if (hand.ends.size > 1) choices += 1;
      if (hand.cut || effect.cut || DIFFERENT_OK[card.id]) continue;
      const missing = [...hand.ends].filter((x) => !effect.ends.has(x));
      const extra = [...effect.ends].filter((x) => !hand.ends.has(x));
      if (missing.length + extra.length > 0) problems.push(`${card.id} ${card.name}: 効果では選べない [${missing.slice(0, 3).join(" / ")}] 手札からは選べない [${extra.slice(0, 3).join(" / ")}]`);
    }
    if (process.env.SWEEP_SHOW) console.log(`${checked.length} 枚、行き先が2通り以上 ${choices} 枚、たどりきれない ${cut.length}: ${cut.join(" ")}`);
    expect(problems).toEqual([]);
    expect(checked.length).toBeGreaterThan(150);
    expect(choices).toBeGreaterThan(20);
    expect(cut.length).toBeLessThan(10);
  }, 600_000);
});
