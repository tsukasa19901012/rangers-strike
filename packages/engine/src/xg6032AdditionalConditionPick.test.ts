/**
 * 追加条件のカードを2枚以上選ぶラッシュは、組み合わせを一覧の行に並べず、カードを選ぶ窓で選ぶ（rules/fusionMaterialPick.ts paymentMaterialSets）。
 * 2026-12-17: SK-004 クウガUF で「常駐置き場のカードを4枚選ぶ」組み合わせが35行の一覧になった報告の横展開。
 * XG6-032 巨大邪神14「必要パワーの数字が5以上の自軍パワーを4枚捨札にすれば必要パワー0になる」も同じ形になる。
 * パワーで払う手とゾードラッシュ準備は窓に入れず、そのまま残す。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "./core/applyAction";
import { getFusionPickActions, getLegalActions } from "./core/legalActions";
import type { GameState } from "./types/game";
import { faceUp, inst, releasedCat, rushBoard, sUnit } from "./cardSpec/XG6-023-044.helpers";

const C5 = sUnit("SPEC-C5", { category: "DA", bp: 1000, powerCost: 5 });
const C4 = sUnit("SPEC-C4", { category: "DA", bp: 1000, powerCost: 4 });
const Z = "XG6-032:z";

function board(n5: number, n4: number): GameState {
  const power = [
    ...Array.from({ length: n5 }, (_, i) => faceUp("SPEC-C5", `f${i}`)),
    ...Array.from({ length: n4 }, (_, i) => faceUp("SPEC-C4", `c${i}`)),
  ];
  return rushBoard({ hand: [inst("XG6-032", "z")], power, command: releasedCat("DA", 4, "lc") }, {}, [C5, C4]);
}

const forZ = (s: GameState) => getLegalActions(s).filter((a) => JSON.stringify(a).includes(`"${Z}"`));
const materialRows = (s: GameState) =>
  forZ(s).filter((a) => ((a as { zordMaterialInstanceIds?: string[] }).zordMaterialInstanceIds?.length ?? 0) >= 2);

function apply(s: GameState, action: Parameters<typeof applyAction>[1]): GameState {
  const r = applyAction(s, action);
  expect(r.ok, r.error).toBe(true);
  return r.state;
}

describe("XG6-032 巨大邪神14: 捨札にするパワー4枚をカードを選ぶ窓で選ぶ", () => {
  it("候補が5枚（組み合わせ5通り）なら窓を開く手が出る。パワーで払う手・ゾードラッシュ準備は合法手に残る", () => {
    const s = board(5, 10);
    expect(materialRows(s)).toHaveLength(5);
    expect(forZ(s).some((a) => a.type === "begin_zord_setup")).toBe(true);
    expect(forZ(s).some((a) => a.type === "initiate_command_payment" && !(a as { zordMaterialInstanceIds?: string[] }).zordMaterialInstanceIds)).toBe(true);
    expect(getFusionPickActions(s).filter((a) => a.instanceId === Z)).toHaveLength(1);
  });

  it("窓では必要パワー5以上のカードだけを選べ、4枚そろうと確定できる。確定すると選んだ4枚の組み合わせのラッシュに進む", () => {
    let s = apply(board(5, 10), { type: "pick_fusion_materials", playerId: "player1", instanceId: Z });
    const pick = s.pendingEffectChoice!;
    expect(pick.fusionPickMeta?.payment).toBeDefined();
    expect([...pick.validInstanceIds].sort()).toEqual(["SPEC-C5:f0", "SPEC-C5:f1", "SPEC-C5:f2", "SPEC-C5:f3", "SPEC-C5:f4"]);
    const chosen = pick.validInstanceIds.slice(0, 4);
    for (const id of chosen) s = apply(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: id });
    expect(s.pendingEffectChoice?.mayConfirm).toBe(true);
    s = apply(s, { type: "confirm_effect_choice", playerId: "player1" });
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(s.pendingCommandPayment?.sourceInstanceId).toBe(Z);
    const continuation = JSON.stringify(s.pendingCommandPayment?.continuation);
    for (const id of chosen) expect(continuation).toContain(id);
  });

  it("候補がちょうど4枚（組み合わせ1通り）なら窓は出さず、今まで通り1行で出す", () => {
    const s = board(4, 10);
    expect(materialRows(s)).toHaveLength(1);
    expect(getFusionPickActions(s).filter((a) => a.instanceId === Z)).toHaveLength(0);
  });
});
