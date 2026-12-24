/**
 * NC を持つ全 S ユニットが、ビークルにライドして出たときも、ライドしていないときと同じように NC を発動するか（#201: ライドオフして
 * 出たユニットの NC が発動しない・二重に発動する件）。
 *  - ライドしたまま: 組で1枠（R-BA-02）。前に「NC の数字−1」体いれば発動する
 *  - ライドオフ: ビークルが先に1枠を取るので、前に「NC の数字−2」体いれば発動する
 * 番号が合わない出し方では発動しない。どちらも2回は発動しない。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { allEffectUnits, enrichBoard, mk } from "./effectBoard";
import { buildRushBoard, plainUnits } from "./rushBoard";

const ME = "ME";
const VEHICLE = "VEHICLE";
const targets = allEffectUnits.filter((d) => d.size === "S" && typeof d.comboNumber === "number" && (d.text ?? "").length > 0);

/** 「ライドオフしたとき、ナンバーに関係なく発動する」等、番号だけで決まらないカード（番号も合えば、それでも1回だけ）。 */
const OTHER_WAYS = (d: CardDefinition) => /ナンバーに関係なく/.test((d.text ?? "").normalize("NFKC"));

function board(d: CardDefinition, before: number, riding: boolean): GameState {
  const b = buildRushBoard(d, { commands: "operation", extraPower: 2 });
  const p1 = b.players.player1;
  const s = enrichBoard({ ...b, phase: "battle", players: { ...b.players, player1: { ...p1, hand: p1.hand.slice(1), command: [], rush: [mk(d.id, { instanceId: ME }), ...p1.rush] } } }, "variety");
  const p = s.players.player1;
  return {
    ...s,
    players: {
      ...s.players,
      player1: {
        ...p,
        battle: Array.from({ length: before }, (_, i) => mk(plainUnits[i % plainUnits.length]!.id)),
        rush: riding ? [mk("RK-024", { instanceId: VEHICLE }), ...p.rush.map((c) => (c.instanceId === ME ? { ...c, mountedOnInstanceId: VEHICLE } : c))] : p.rush,
      },
    },
  };
}

type Mode = "none" | "stay" | "off";
type Fired = { log: number; choices: number } | { error: string };
const pending = (s: GameState) => Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));

/** バトルエリアに出して、NC の行と、そのユニットの選択が開いた回数を数える。 */
function run(start: GameState, d: CardDefinition, mode: Mode): Fired {
  let s = start;
  const own = (a: GameAction, id: string) => (a.type === "move_to_battle" && a.instanceId === id) || (a.type === "initiate_command_payment" && a.sourceInstanceId === id);
  const first = getLegalActions(s);
  let action = first.find((a) => own(a, ME)) ?? (mode === "none" ? undefined : first.find((a) => own(a, VEHICLE)));
  let choices = 0;
  let last: GameState["pendingEffectChoice"];
  for (let i = 0; i < 60 && action; i++) {
    const r = applyAction(s, action);
    if (!r.ok) return { error: `${action.type} ${r.error}` };
    s = r.state;
    const c = s.pendingEffectChoice;
    if (c && c !== last && c.sourceInstanceId === ME && !/^battle_entry/.test(c.effectId) && (c.selectedInstanceIds ?? []).length === 0) choices += 1;
    last = c;
    if (!pending(s)) break;
    const legal = getLegalActions(s).filter((a) => !/cancel|end_phase|end_turn/.test(a.type));
    const rideOff = legal.filter((a) => a.type === "resolve_ride_off_choice");
    action = rideOff.length > 0 ? (rideOff.find((a) => a.type === "resolve_ride_off_choice" && a.rideOff === (mode === "off")) ?? rideOff[0]) : (legal.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? legal[0]);
  }
  return { log: s.log.filter((l) => /(number|riding)_combo/.test(l) && l.includes(`|${d.id}|`)).length, choices };
}

describe("NC はライドしていても、番号が合えば1回だけ発動する", () => {
  it("全 S ユニット × ライドしたまま・ライドオフ × 番号が合う・合わない", async () => {
    const problems: string[] = [];
    let compared = 0;
    for (const d of targets) {
      await yieldToEventLoop();
      const n = d.comboNumber as number;
      const plain = run(board(d, n - 1, false), d, "none");
      if ("error" in plain) continue;
      if (plain.log + plain.choices === 0) continue;
      for (const mode of ["stay", "off"] as const) {
        for (const before of [n - 1, n - 2]) {
          if (before < 0) continue;
          const matches = (mode === "stay" ? before + 1 : before + 2) === n;
          const r = run(board(d, before, true), d, mode);
          const at = `${d.id} ${d.name}（NC${n}）${mode === "stay" ? "ライドしたまま" : "ライドオフ"}・前に${before}体`;
          if ("error" in r) {
            problems.push(`${at}: ${r.error}`);
            continue;
          }
          compared += 1;
          if (r.log > Math.max(1, plain.log)) problems.push(`${at}: NC が${r.log}回発動`);
          if (matches && r.log + r.choices === 0) problems.push(`${at}: 番号が合うのに発動しない`);
          if (!matches && r.log > 0 && !OTHER_WAYS(d)) problems.push(`${at}: 番号が合わないのに発動した`);
        }
      }
    }
    expect(compared).toBeGreaterThan(1000);
    expect(problems).toEqual([]);
  }, 600_000);
});
