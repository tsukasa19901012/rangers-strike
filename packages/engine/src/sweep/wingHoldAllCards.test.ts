/**
 * ※ウイングを持つ（文面に「ウイング」とある）全ユニットで、
 *  - アタックできる相手がいなければホールドできない（#93: 空打ちできて、ホールドだけして終わっていた）
 *  - 前のターンからホールドしているだけのユニットは、ウイングでアタックできない（#192）
 *  - ホールドしたら、そのままアタックできる（選べる相手が1体はいる）
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState } from "../types/game";
import { allEffectUnits, enrichBoard, mk } from "./effectBoard";
import { buildRushBoard } from "./rushBoard";

const ME = "ME";
const wings = allEffectUnits.filter((d) => /ウイング/.test((d.text ?? "").normalize("NFKC")));
const norm = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");

function board(d: CardDefinition, me: Partial<CardInstance>, foe: Partial<GameState["players"]["player2"]>): GameState {
  const b = buildRushBoard(d, { commands: "operation", extraPower: 2 });
  const p1 = b.players.player1;
  const s = enrichBoard({ ...b, phase: "battle", players: { ...b.players, player1: { ...p1, hand: p1.hand.slice(1), command: [], rush: [mk(d.id, { instanceId: ME, ...me }), ...p1.rush] } } }, "variety");
  return { ...s, players: { player1: { ...s.players.player1, battle: [] }, player2: { ...s.players.player2, ...foe } } };
}
const holdOf = (s: GameState) => getLegalActions(s).find((a) => a.type === "hold_for_wing" && a.instanceId === ME);
const attacksOf = (s: GameState) => getLegalActions(s).filter((a) => a.type === "battle" && a.attackerInstanceId === ME);

describe("ウイングを持つ全ユニット", () => {
  it("アタック先がなければホールドできず、前のターンのホールドのままではアタックできない", async () => {
    const problems: string[] = [];
    let held = 0;
    for (const d of wings) {
      await yieldToEventLoop();
      const at = `${d.id} ${d.name}`;
      const s = board(d, {}, {});
      const hold = holdOf(s);
      if (hold) {
        held += 1;
        const r = applyAction(s, hold);
        if (!r.ok) problems.push(`${at}: ホールドを断られた ${r.error}`);
        else if (attacksOf(r.state).length === 0) problems.push(`${at}: ホールドしたのにアタックできる相手がいない`);
      }
      if (holdOf(board(d, {}, { battle: [], rush: [] }))) problems.push(`${at}: 敵軍ユニットがいないのにホールドできる`);
      if (!/ラッシュエリアの(ユニット|Sユニット)にアタック/.test(norm(d)) && holdOf(board(d, {}, { battle: [] }))) problems.push(`${at}: 敵軍ラッシュエリアにしかいないのにホールドできる`);
      if (holdOf(board(d, {}, { battle: [mk("RK-024")], rush: [] }))) problems.push(`${at}: 敵軍ビークルしかいないのにホールドできる`);
      if (attacksOf(board(d, { commandHeld: true }, {})).length > 0) problems.push(`${at}: 前のターンのホールドのままアタックできる`);
    }
    expect(held).toBeGreaterThan(60);
    expect(problems).toEqual([]);
  }, 300_000);
});
