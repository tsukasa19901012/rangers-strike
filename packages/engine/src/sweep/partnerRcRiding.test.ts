/**
 * 「○○からコンビネーションするときはナンバーに関係なく発動する」RC と、「ライドオフしなくても RC の効果を発動できる」（R-CN-05、
 * ユーザー決定 2026-10-19 RM-045）。ライドせずに出たとき・ライドしたまま進んだとき・ライドオフしたときの、どれでも1回だけ発動する。
 *
 * ライドせずに出た形だけをテストしていて、ライドしたまま進むと発動しないカード（XG6-045 テディ×NEW電王SF 等）に気づけなかった（2026-12-23）。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import type { CardInstance, GameState } from "../types/game";
import { S, k, many, on, op, u, v, type Side } from "./xgBoard";

const cmd = (n: number) => many(n, () => op({ category: ["OT", "ET", "MA", "WB", "DA"], powerCost: 1 }));
const named = (name: string) => () => u({ name, category: "OT", features: ["人型", "男"] });
const insect = () => u({ category: "OT", features: ["昆虫"] });
const teddy = () => k("XG6-045");

/** [RC のカード, 直前のユニット, 発動すると開く選択（選択が無い効果はターンの記録・場の状態で見る）] */
const ROWS: Array<[string, () => CardInstance, string]> = [
  ["RK-064", named("オートバジンBM"), "rk064_faiz_edge"],
  ["RK-167", () => k("RK-121"), "rk167_kaiser_blaygun"],
  ["RK-176", named("仮面ライダー1号"), "rk176_rider_kick"],
  ["RK-223", () => u({ features: ["猛士"] }), "rk223_shippu_issen"],
  ["XG1-088", named("ファイヤー"), "xg1_088_escape_route"],
  ["XG1-094", insect, "xg1_094_tentou_spear"],
  ["XG1-096", insect, "xg1_096_kuwaga_chopper"],
  ["XG3-089", insect, "xg3089_stinger_drill"],
  ["XG3-092", insect, "xg3092_saber_magnum"],
  ["XG6-044", teddy, "counter_strike_reveal"],
  ["XG2-069", teddy, "declare_number_deck_reveal_destroy"],
  ["XG1-088", () => k("XG4-091"), "xg1_088_escape_route"],
  ["XG1-088", () => k("RM-045"), "xg1_088_escape_route"],
];

const HOW = ["ライドせずに出る", "ライドしたまま進む", "ライドオフする"] as const;

/** self をバトルエリアに出し、アタックかストライクを選べるところまで進める。開いた選択の種類を返す。 */
function enter(id: string, prev: CardInstance, how: (typeof HOW)[number]): { opened: string[]; state: GameState; self: string } {
  const self = k(id);
  const foe: Side = { battle: [u({ bp: 4500, text: "※レジスト" }), u({ bp: 5500 }), u({ bp: 4500 })], command: cmd(2), power: cmd(3), hand: cmd(2) };
  const car = v({ features: ["車両", "メカ"] });
  let s = S({ battle: [prev], rush: [u(), ...(how === "ライドせずに出る" ? [self] : on(car, self))], command: cmd(5), power: cmd(8), hand: cmd(2) }, foe);
  const opened: string[] = [];
  let first = true;
  for (let i = 0; i < 30; i++) {
    const legal = getLegalActions(s).filter((a) => !/cancel/.test(a.type));
    if (!first && !s.pendingEffectChoice && !s.pendingRideOffChoice && s.pendingBattleEntry) break;
    const choice = s.pendingEffectChoice;
    if (choice) opened.push(String(choice.effectId));
    const a = first
      ? legal.find((x) => JSON.stringify(x).includes(self.instanceId) && (x.type === "move_to_battle" || x.type === "initiate_command_payment"))
      : s.pendingRideOffChoice
        ? legal.find((x) => x.type === "resolve_ride_off_choice" && x.rideOff === (how === "ライドオフする"))
        : (legal.find((x) => x.type === "skip_effect_choice") ?? legal[0]);
    if (!a) break;
    const r = applyAction(s, a);
    if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
    s = r.state!;
    first = false;
  }
  return { opened, state: s, self: self.instanceId };
}

describe("直前のユニットからのコンビネーションで発動する RC は、ライドしていてもいなくても1回だけ発動する", () => {
  for (const [id, prev, effect] of ROWS) {
    for (const how of HOW) {
      it(`${id}: ${how}`, () => {
        expect(enter(id, prev(), how).opened.filter((x) => x === effect)).toHaveLength(1);
      });
    }
    it(`${id}: 直前が別のユニットなら、ライドしたままでは発動しない`, () => {
      expect(enter(id, u(), "ライドしたまま進む").opened).not.toContain(effect);
    });
  }

  it("XG4-091 ガンギブソン※: DA を持つユニット（RM-034）・「メカ」を持たないユニット（RK-064）は対象外", () => {
    expect(enter("RM-034", k("XG4-091"), "ライドしたまま進む").state.log.some((l) => l.includes("riding_combo") && l.includes("RM-034"))).toBe(false);
    expect(enter("RK-064", k("XG4-091"), "ライドしたまま進む").opened).not.toContain("rk064_faiz_edge");
  });

  for (const how of HOW) {
    it(`XG3-091【パルセイバー】: ${how}と、アタックの前に BP-2000 できる記録が付く`, () => {
      expect(enter("XG3-091", insect(), how).state.xg3?.pulseSaber).toHaveLength(1);
    });
    it(`XG1-095【カブトランサー】: ${how}と、効果は1回だけ発動する`, () => {
      const { state } = enter("XG1-095", insect(), how);
      expect(state.log.filter((l) => l.includes("riding_combo") && l.includes("XG1-095"))).toHaveLength(1);
    });
  }
});
