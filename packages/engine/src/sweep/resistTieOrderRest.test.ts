/**
 * レジストを持つユニットで同じ BP のユニットにアタックして相打ちになり、守り側の「撃破されて捨札になったとき」等の選択と重なっても、答える番と
 * 合法手の持ち主が食い違わない（#213: XG3-046 仮面ライダーBLACK で、CPU が人のレジストを代わりに選んでいた）。
 *
 * 守り側に全部のユニット・ビークルを1枚ずつ置き、アタックする側はレジストを持つ BP の同じ S ユニット。途中のどの局面でも、答える番
 * （getActionPlayerId）・CPU の番の判定（isCpuTurn）・合法手の先頭の持ち主が同じであることを見る。レジストは使う・使わないの両方。
 */
import { describe, expect, it } from "vitest";
import { isCpuTurn } from "../ai/level1";
import { applyAction } from "../core/applyAction";
import { effectiveBp } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { allEffectUnits, mk } from "./effectBoard";
import { plainUnits } from "./rushBoard";
import { placed } from "./triggerBoard";

const ME = "TST-RESIST";
/** 守り側の盤面（その捨札に名前のカードがある等）は placed が作るので、両軍を入れ替えて使う。 */
function board(card: (typeof allEffectUnits)[number]): { s: GameState; foe: string } {
  const { s: p, card: foe } = placed(card, "battle", "player1", "battle");
  const base = plainUnits.find((d) => d.size === "S")!;
  const s: GameState = {
    ...p,
    players: { player1: { ...p.players.player2, id: "player1" } as never, player2: { ...p.players.player1, id: "player2" } as never },
    activePlayer: "player1",
    definitions: { ...p.definitions, [ME]: { ...base, id: ME, name: "ためしのレジスト", text: "※レジスト", bp: 1000 } as typeof base },
  };
  const me = mk(ME, { instanceId: `${ME}~1` });
  return { s: { ...s, players: { ...s.players, player1: { ...s.players.player1, rush: [me, ...s.players.player1.rush], battle: [] } } }, foe: foe.instanceId };
}

function run(card: (typeof allEffectUnits)[number], use: boolean): { register: boolean; both: boolean; problems: string[] } {
  const { s: s0, foe } = board(card);
  let s = s0;
  const problems: string[] = [];
  let register = false;
  let both = false;
  let attacked = false;
  let next: GameAction | undefined = getLegalActions(s).find((a) => a.type === "move_to_battle" && a.instanceId === `${ME}~1`);
  for (let i = 0; i < 80 && next; i++) {
    const r = applyAction(s, next);
    if (!r.ok) {
      problems.push(`${next.type} を断られた（${r.error}）`);
      break;
    }
    s = r.state;
    if (s.winner) break;
    const legal = getLegalActions(s);
    const actor = getActionPlayerId(s);
    if (attacked) {
      if (s.pendingRegister) register = true;
      if (s.pendingRegister && s.pendingEffectChoice) both = true;
      if (legal[0] && legal[0].playerId !== actor) problems.push(`答える番は ${actor}、合法手の先頭は ${legal[0].playerId} の ${legal[0].type}`);
      if (isCpuTurn(s, "player2") !== (actor === "player2")) problems.push(`CPU の番の判定が違う（${actor}）`);
      if (!legal.some((a) => a.playerId === actor)) problems.push(`${actor} の番なのに合法手がない`);
    }
    const mine = legal.filter((a) => a.playerId === actor);
    const attack = legal.find((a) => a.type === "battle" && a.attackerInstanceId === `${ME}~1` && a.defenderInstanceId === foe);
    if (attack && !attacked) {
      const unit = s.players.player2.battle.find((c) => c.instanceId === foe)!;
      const mineCard = s.players.player1.battle.find((c) => c.instanceId === `${ME}~1`)!;
      const bp = 1000 + effectiveBp(s, "player2", unit) - effectiveBp(s, "player1", mineCard);
      s = { ...s, definitions: { ...s.definitions, [ME]: { ...s.definitions[ME]!, bp } } };
      next = attack;
      attacked = true;
      continue;
    }
    if (attacked && !Object.entries(s).some(([k, v]) => k.startsWith("pending") && k !== "pendingBattleEntry" && v != null)) break;
    next = mine.find((a) => a.type === (use ? "use_register" : "pass_register")) ?? mine.find((a) => /^(resolve|confirm)_/.test(a.type)) ?? mine.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? mine[0];
  }
  return { register, both, problems };
}

describe("レジストの相打ちと、撃破された側の選択が重なっても、答える番が食い違わない", () => {
  it("全部のユニット・ビークル", async () => {
    const problems = new Set<string>();
    let register = 0;
    const both = new Set<string>();
    for (const card of allEffectUnits) {
      await yieldToEventLoop();
      for (const use of [true, false]) {
        const r = run(card, use);
        if (r.register) register += 1;
        if (r.both) both.add(card.id);
        for (const p of r.problems) problems.add(`${card.id} ${card.name}（レジストを${use ? "使う" : "使わない"}）: ${p}`);
      }
    }
    if (process.env.SWEEP_SHOW) console.log(allEffectUnits.length, register, [...both].join(" "));
    expect([...problems]).toEqual([]);
    expect(register).toBeGreaterThan(1500);
    expect(both.size).toBeGreaterThan(20);
  }, 300_000);
});
