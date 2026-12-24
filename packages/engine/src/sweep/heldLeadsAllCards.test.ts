/**
 * ホールド状態の「※リード」のユニットは、オペレーションの支払いに使えない（#241: 前の支払いでホールドしたリードを数えて、払えないカードを使える・
 * ラッシュできると見ていた）。必要パワーのある全カードで、コマンドが全部ホールド状態のとき、ホールド状態のリードのユニットを
 * 5カテゴリ分置いても、できる手が増えないことを見る。
 */
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState } from "../types/game";
import { allCards } from "./allTriggers";
import { mk, ownTurnBoard } from "./effectBoard";
import { buildRushBoard, RushBoardSkip } from "./rushBoard";

const CATS = ["WB", "MA", "OT", "ET", "DA"];
const ME = "ME";
const lead = (cat: string) => {
  const has = (d: CardDefinition) => d.type === "unit" && new RegExp(`※リード${cat}`).test((d.text ?? "").normalize("NFKC"));
  return allCards.find((d) => has(d) && d.size === "S" && !/ラッシュ|ゾーン/.test(d.text ?? "")) ?? allCards.find(has);
};
const leads = CATS.map(lead);

function materials(d: CardDefinition): CardInstance[] {
  if (d.type !== "unit") return [];
  try {
    const p = buildRushBoard(d, { commands: "operation", extraPower: 2, minimalCommands: true }).players.player1;
    return [...p.rush, ...p.battle];
  } catch (e) {
    if (e instanceof RushBoardSkip) return [];
    throw e;
  }
}
const paid = { commandHeld: true, paymentHeld: true } as Partial<CardInstance>;

describe("支払い済みでホールド状態のリードは、もう一度は使えない", () => {
  it("5カテゴリのリードのユニットがある", () => expect(leads.every(Boolean)).toBe(true));

  it("ホールド状態のリードを置いても、使える・ラッシュできるカードが増えない（全カード）", async () => {
    const problems: string[] = [];
    let checked = 0;
    let withReleased = 0;
    for (const d of allCards) {
      if (String(d.powerCost) === "0") continue;
      await yieldToEventLoop();
      const s0 = ownTurnBoard("rush", { hand: [mk(d.id, { instanceId: ME })] }, 15);
      const p1 = s0.players.player1;
      const mats = materials(d);
      const board = (units: CardInstance[]): GameState => ({ ...s0, players: { ...s0.players, player1: { ...p1, command: p1.command.map((c) => ({ ...c, ...paid })), rush: [...mats, ...units], operation: [] } } });
      const uses = (s: GameState) => getLegalActions(s).filter((a) => a.playerId === "player1" && JSON.stringify(a).includes(`"${ME}"`)).length;
      const place = (extra: Partial<CardInstance>) => board(leads.map((l) => mk(l!.id, extra)));
      const none = uses(board([]));
      checked += 1;
      if (uses(place({})) > none) withReleased += 1;
      if (uses(place(paid)) > none) problems.push(`${d.id} ${d.name}`);
    }
    expect(checked).toBeGreaterThan(1500);
    // リリース状態のリードでは払えること（盤面がリードの支払いを通っている）。
    expect(withReleased).toBeGreaterThan(150);
    expect(problems).toEqual([]);
  }, 300_000);
});
