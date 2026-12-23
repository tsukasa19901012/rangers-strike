/**
 * RS-029【勇気の魔法】「自軍Sユニットがバトルエリアに出るたびに、自軍コマンドを1つリリースしてもよい」が、
 * どの S ユニットがどの並び順で出ても失われないことを全カードで見る。
 *
 * 2026-12-24 X の報告（12/15 poplamonade「ラーデウスで全員獣→トロピカルダンスの連続ストライクコンボが、コマンドリリースできない事で
 * 手札に余ったりします」）: 出たユニットが自分の効果（NC・「出たとき」）で自分自身を場から離すと、残っていた【勇気の魔法】ごと
 * 失われていた（RS-444・RS-060・RK-306・XG4-045・XG6-017・RS-208）。発動した効果は解決する（R-RES-03・R-SIM-01）。
 *
 * 選択は「自分自身を選べるなら自分を選ぶ」「選べるものを先頭から選ぶ」「見送る」の3通りで進める。
 * 対象外: 自分の効果で【勇気の魔法】の常駐カードを動かしたとき、出たときに S ユニットでない XG6-053 仮面ライダーアーク（※で L ユニットになる）、
 * 自分の効果でホールド状態の自軍コマンドがなくなったとき。
 */
import { describe, expect, it } from "vitest";
import { DEFS, inst, released, specState } from "../cardSpec/RS1-001-023.helpers";
import { applyAction, getLegalActions } from "../index";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";

type Policy = "self" | "first" | "skip";
const held = (id: string) => ({ ...inst("TST-OP-ET", id), commandHeld: true });

function board(unit: string, before: number): GameState {
  return specState([], {
    phase: "battle",
    activePlayer: "player1",
    player1: {
      operation: [inst("RS-029", "cm")],
      battle: Array.from({ length: before }, (_, i) => ({ ...inst("TST-UNIT-0", `f${i}`), battleActed: true })),
      rush: [inst(unit, "b"), inst("TST-UNIT-0", "r0")],
      hand: [inst("TST-UNIT-0", "h0"), inst("RS-057", "h1")],
      discard: [inst("TST-UNIT-0", "d0")],
      power: Array.from({ length: 8 }, (_, i) => inst("TST-OP-ET", `p${i}`)),
      command: [held("h"), held("h2"), released("TST-OP-ET", "r1"), released("TST-OP-ET", "r2")],
      deck: Array.from({ length: 10 }, (_, i) => inst(i % 2 ? "TST-UNIT-0" : "TST-OP-ET", `d${i}`)),
    },
    player2: {
      battle: [inst("RS-001", "e1"), inst("RS-060", "e2")],
      rush: [inst("RS-058", "e3")],
      command: [released("TST-OP-ET", "x")],
      hand: [inst("TST-UNIT-0", "eh")],
      deck: Array.from({ length: 10 }, (_, i) => inst("TST-OP-ET", `x${i}`)),
    },
  });
}

/** 【勇気の魔法】が出たか。"left" は出たユニットがバトルエリアを離れたあとに出たもの。 */
function run(unit: string, position: number, policy: Policy): "ok" | "left" | "skip" | string {
  let s = board(unit, position - 1);
  const self = `${unit}:b`;
  const move = getLegalActions(s).find((a) => a.type === "move_to_battle" && a.instanceId === self);
  if (!move) return "skip";
  let action: GameAction = move;
  const trail: string[] = [];
  for (let i = 0; i < 25; i++) {
    const r = applyAction(s, action);
    if (!r.ok) return `${r.error} ${trail.join(">")}`;
    s = r.state;
    const p1 = s.players.player1;
    if (s.pendingEffectChoice?.effectId === "courage_magic") return p1.battle.some((c) => c.instanceId === self) ? "ok" : "left";
    if (p1.operation.length === 0 || !p1.command.some((c) => c.commandHeld)) return "skip";
    if (!s.pendingEffectChoice && !s.pendingCommandPayment && !s.pendingDamagePayment) return `出ない ${trail.join(">") || "-"}`;
    if (s.pendingEffectChoice) trail.push(s.pendingEffectChoice.effectId);
    const legal = getLegalActions(s);
    const pick = (f: (a: GameAction) => boolean) => legal.find(f);
    const resolve = pick((a) => a.type === "resolve_effect_choice" || a.type === "confirm_effect_choice");
    const own = pick((a) => a.type === "resolve_effect_choice" && a.instanceId === self);
    const skip = pick((a) => a.type === "skip_effect_choice");
    const next = (policy === "self" ? own ?? resolve : policy === "skip" ? skip ?? resolve : resolve) ?? legal[0];
    if (!next) return `止まる ${trail.join(">")}`;
    action = next;
  }
  return `終わらない ${trail.slice(0, 5).join(">")}`;
}

const NOT_SMALL_ON_ENTRY = new Set(["XG6-053"]);
const units = Object.values(DEFS).filter(
  (d) => d.type === "unit" && d.size === "S" && !NOT_SMALL_ON_ENTRY.has(d.id) && /^(RS|RK|RM|XG\d|XP|SR|PR|SX|PK|SK|BK)-/.test(d.id),
);

describe("RS-029 勇気の魔法: S ユニットが出るたびに必ず使える（全 S ユニット）", () => {
  it.each(["self", "first", "skip"] as const)("選択の答え方 %s", async (policy) => {
    const bad: string[] = [];
    const left = new Set<string>();
    let ok = 0;
    for (const d of units) {
      await yieldToEventLoop();
      const nc = Number(d.comboNumber);
      const positions = Number.isInteger(nc) && nc > 0 ? [nc, nc === 1 ? 2 : 1] : [1, 3];
      for (const at of positions) {
        const r = run(d.id, at, policy);
        if (r === "skip") continue;
        if (r === "left") left.add(d.id);
        if (r === "ok" || r === "left") ok++;
        else bad.push(`${d.id} ${d.name} ${at}番目: ${r}`);
      }
    }
    expect(bad).toEqual([]);
    expect(ok).toBeGreaterThanOrEqual(1700);
    // 自分自身を場から離したあとでも使えるカード。
    if (policy === "self") expect([...left].sort()).toEqual(expect.arrayContaining(["RK-306", "RS-060", "XG4-045"]));
  }, 300_000);
});
