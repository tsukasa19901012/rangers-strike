/**
 * 同じカードを2枚（同じ効果を同じターンに2回）使ったとき、2回目に選んだ・宣言したものにも効果が付く（2026-12-23 全カード確認）。
 *
 * カードごとのテストは1枚だけで確かめていて、ターンの記録（core/scopedModifiers.ts）が「同じ規則が既にあれば書かない」ために
 * 2回目の中身（選んだユニット・宣言したカテゴリ等）が消えるのを見ていなかった。
 */
import { describe, expect, it } from "vitest";
import { pick } from "../cardSpec/XG7-047-068.helpers";
import { applyAction } from "../core/applyAction";
import { unitEffectiveCategories } from "../core/catalog";
import { getLegalActions } from "../core/legalActions";
import { addNextTurnRuleModifier, addTurnRuleModifier, getPlayerModifiers } from "../core/scopedModifiers";
import { addSet8NumberDelta, set8NumberDelta } from "../rules/legend1/set8TurnGrants";
import { applyRocketBoosterDeclaredName } from "../rules/rocketBooster";
import { cardHasKeyword } from "../keywords/cardKeywords";
import type { CardInstance, GameState } from "../types/game";
import { S, k, op, u } from "./xgBoard";

const go = (s: GameState, find: (a: ReturnType<typeof getLegalActions>[number]) => boolean): GameState => {
  const a = getLegalActions(s).find(find);
  if (!a) throw new Error(`その手が無い: ${s.phase} ${s.pendingEffectChoice?.effectId ?? ""} ${[...new Set(getLegalActions(s).map((x) => x.type))].join(",")}`);
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(r.error);
  return r.state!;
};
const enter = (s: GameState, c: CardInstance) => go(s, (a) => a.type === "move_to_battle" && a.instanceId === c.instanceId);

describe("同じ効果を同じターンに2回", () => {
  it("記録は、中身が違えば重なり、同じなら1つ（次のターンの記録も同じ）", () => {
    let p = S({}).players.player1;
    for (const id of ["a", "b", "a"]) p = addTurnRuleModifier(p, "test_rule", { payload: { instanceId: id } });
    for (const id of ["a", "b", "a"]) p = addNextTurnRuleModifier(p, "test_rule", { payload: { instanceId: id } });
    for (let i = 0; i < 2; i++) p = addTurnRuleModifier(p, "no_payload");
    expect(getPlayerModifiers(p).map((m) => (m.kind === "rule" ? `${m.ruleId} ${m.scope} ${(m.payload as { instanceId?: string })?.instanceId ?? ""}` : ""))).toEqual([
      "test_rule turn a", "test_rule turn b", "test_rule next_turn a", "test_rule next_turn b", "no_payload turn ",
    ]);
  });

  it("XG3-020【雷牙一閃】2枚で別々の敵軍Sユニットを選ぶと、両方にカテゴリが追加される", () => {
    const first = k("XG3-020");
    const second = k("XG3-020");
    const e1 = u();
    const e2 = u();
    // 2枚目は「XG3-020」からのコンビネーションではナンバーの位置に置けないので、1枚目を捨札に移してから出す。
    let s = S({ battle: [u()], rush: [first, second] }, { battle: [e1, e2] });
    s = pick(pick(enter(s, first), e1.instanceId), "OT");
    s = go(s, (a) => a.type === "pass_battle_entry");
    s = { ...s, players: { ...s.players, player1: { ...s.players.player1, battle: s.players.player1.battle.filter((c) => c.instanceId !== first.instanceId) } } };
    s = pick(pick(enter(s, second), e2.instanceId), "ET");
    expect(unitEffectiveCategories(s, "player2", e1, "battle")).toEqual(["WB", "OT"]);
    expect(unitEffectiveCategories(s, "player2", e2, "battle")).toEqual(["WB", "ET"]);
  });

  it("XG4-031 を2枚使って別のカード名を宣言すると、どちらのカード名のSユニットもウイングを得る", () => {
    const a = u({ name: "一号" });
    const b = u({ name: "二号" });
    let s = S({ rush: [a, b], operation: [op()] });
    s = applyRocketBoosterDeclaredName(s, "player1", "一号");
    s = applyRocketBoosterDeclaredName(s, "player1", "二号");
    for (const c of [a, b]) expect(cardHasKeyword(s.definitions, c.cardId, "wing", { state: s, playerId: "player1" })).toBe(true);
  });

  it("XG4-100【隠烈剛】2枚とも発動していれば、1枚が離れても、ライドしているSユニットは次の敵軍ターンにアタックされない", () => {
    const first = k("XG4-100");
    const second = k("XG4-100");
    const vehicle = u({ type: "vehicle", bp: undefined });
    const rider = u({ comboNumber: "RC" }, { mountedOnInstanceId: vehicle.instanceId });
    const enemy = u({ bp: 9000 });
    const board = (gone: CardInstance[]) => {
      let p = S({ battle: [vehicle, rider], rush: [first, second].filter((c) => !gone.includes(c)) }, { battle: [enemy] }, { turn: "敵軍" });
      for (const c of [first, second]) {
        const rule = { kind: "rule", ruleId: "xg4_100_inretsugo", scope: "turn", fromNextTurn: true, payload: { instanceId: c.instanceId } } as never;
        p = { ...p, players: { ...p.players, player1: { ...p.players.player1, modifiers: [...getPlayerModifiers(p.players.player1), rule] } } };
      }
      return p;
    };
    const attacked = (s: GameState) => getLegalActions(s).some((a) => "defenderInstanceId" in a && a.defenderInstanceId === rider.instanceId);
    expect(attacked(board([]))).toBe(false);
    expect(attacked(board([first]))).toBe(false);
    expect(attacked(board([first, second]))).toBe(true);
  });

  it("RS-522 で同じユニットを2回選ぶと、ナンバーは2増える", () => {
    const p = addSet8NumberDelta(addSet8NumberDelta(S({}).players.player1, "x", 1, "RS-522"), "x", 1, "RS-522");
    expect(set8NumberDelta(p, { instanceId: "x" })).toBe(2);
  });
});
