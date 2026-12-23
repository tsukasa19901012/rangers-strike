/**
 * オペレーションの対象が文面どおりか（全カード。2026-12-23）。
 *
 * 「自軍Sユニットを1体選ぶ」のようなオペレーションは、選ぶ相手を使う手（targetInstanceId）で渡すものがあり、選択の画面が
 * 開かない。カードごとのテストの見張り（testing/applyAudit.setup.ts）は開いた選択だけを見るので、RS-011 オーラパワーが
 * バトルエリアの S ユニットを選べないことに気づかなかった。ここでは全オペレーションについて、条件を全部満たすカードと
 * 1つだけ外したカードを両軍に置き、対象に取れるカードを文面と比べる。
 */
import { afterEach, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { getLegalActions } from "../core/legalActions";
import { needsOperationTarget } from "../effects/resolveOperation";
import { auditTargets } from "../testing/selectionAudit";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState } from "../types/game";
import { all, base, plainUnits, real } from "./rushBoard";

afterEach(yieldToEventLoop);

const cats = (d: CardDefinition) => (Array.isArray(d.category) ? d.category : [d.category]) as string[];
const operations = all.filter((d) => real(d) && d.type === "operation");

function boardFor(op: CardDefinition, phase: "rush" | "battle"): GameState {
  let n = 0;
  const card = (d: CardDefinition): CardInstance => ({ instanceId: `盤${n++}`, cardId: d.id });
  const plain = (cat: string) => plainUnits.find((u) => cats(u)[0] === cat) ?? plainUnits[0]!;
  const side = (me: boolean) => ({
    ...base.players.player1,
    hand: me ? [{ instanceId: "OP", cardId: op.id }, card(plainUnits[0]!)] : [],
    deck: Array.from({ length: 12 }, () => card(plainUnits[1]!)),
    power: Array.from({ length: 12 }, () => card(plainUnits[2]!)),
    command: me ? Array.from({ length: 5 }, (_, i) => card(plain(cats(op)[i % cats(op).length]!))) : [],
    rush: [],
    battle: [],
    discard: [],
    operation: [],
    damage: 0,
  });
  return {
    ...base,
    phase,
    activePlayer: "player1",
    pendingEffectChoice: undefined,
    players: { player1: { ...side(true), id: base.players.player1.id }, player2: { ...side(false), id: base.players.player2.id } },
  } as GameState;
}

const targetsOf = (s: GameState): string[] => {
  const mine = getLegalActions(s, "player1") as unknown as Record<string, unknown>[];
  return mine
    .filter((a) => a.sourceInstanceId === "OP" || a.instanceId === "OP" || a.operationInstanceId === "OP")
    .flatMap((a) => [a.targetInstanceId, a.extraInstanceId].filter((x): x is string => typeof x === "string"));
};

it("対象を手で渡すオペレーションは、文面どおりのカードだけを、文面どおりにすべて対象に取れる", () => {
  const wrong: string[] = [];
  const checked = new Set<string>();
  for (const op of operations) {
    for (const phase of ["rush", "battle"] as const) {
      const lines = auditTargets(boardFor(op, phase), "player1", op.id, targetsOf);
      if (lines === null) continue;
      checked.add(op.id);
      wrong.push(...lines);
    }
  }
  expect(wrong).toEqual([]);
  // 盤面が合わずに見ていないカードが無いこと
  expect(operations.filter((op) => needsOperationTarget(op.id) && !checked.has(op.id)).map((op) => op.id)).toEqual([]);
  expect(checked.size).toBeGreaterThanOrEqual(16);
});
