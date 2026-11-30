/**
 * XG6-032 巨大邪神14（必要パワー14-）の追加条件
 * 「必要パワーの数字が5以上の自軍パワーを4枚捨札にすれば必要パワー0になる」（zord_down_discard_power_cards）を、
 * 効果でラッシュするときにも使えるようにした。
 *
 * 2026-11-29: 手札からのラッシュ（rules/zordSetup.ts）では使えたが、効果ラッシュ（rules/effectRush.ts planEffectRush）は
 * ラッシュ・バトルエリアのユニットだけを素材として探していたので、パワー14未満だと出せなかった。
 * 素材はパワーゾーンのカード（必要パワーの数字が5以上）で、行き先は捨札。
 */
import { describe, expect, it } from "vitest";
import { pickCpuAction } from "./ai";
import { applyAction } from "./core/applyAction";
import { getLegalActions } from "./core/legalActions";
import { EFFECT_RUSH_MATERIAL, EFFECT_RUSH_PAY_MODE, startEffectRush } from "./rules/effectRush";
import type { CardInstance, GameState } from "./types/game";
import { faceUp, inst, powerCards, rushBoard, sUnit, zoneOf } from "./cardSpec/XG6-023-044.helpers";

const C5 = sUnit("SPEC-C5", { category: "DA", bp: 1000, powerCost: 5 });
const C4 = sUnit("SPEC-C4", { category: "DA", bp: 1000, powerCost: 4 });
const EXTRA = [C5, C4];

const five = (n: number, prefix = "f"): CardInstance[] => Array.from({ length: n }, (_, i) => faceUp("SPEC-C5", `${prefix}${i}`));
const four = (n: number): CardInstance[] => Array.from({ length: n }, (_, i) => faceUp("SPEC-C4", `c${i}`));

function rushByEffect(power: CardInstance[]): GameState {
  return startEffectRush(rushBoard({ hand: [inst("XG6-032", "z")], power }, {}, EXTRA), {
    playerId: "player1",
    phasePlayerId: "player1",
    effectId: "test_rush",
    sourceCardId: "TST-UNIT-0",
    fromZone: "hand",
    candidates: ["XG6-032:z"],
    maxCount: 1,
    requireConditions: true,
    mandatory: true,
  });
}

function resolve(s: GameState, instanceId: string): GameState {
  const p = s.pendingEffectChoice!;
  const r = applyAction(s, { type: "resolve_effect_choice", playerId: p.playerId, instanceId });
  expect(r.ok, r.error).toBe(true);
  return r.state;
}

/** 素材の選択を最後まで進める（候補の先頭から選ぶ）。回数に上限を付けて、ループしないことも確かめる。 */
function pickAllMaterials(s: GameState): { state: GameState; picks: number } {
  let state = s;
  let picks = 0;
  while (state.pendingEffectChoice?.effectId === EFFECT_RUSH_MATERIAL) {
    expect(state.pendingEffectChoice.kind).toBe("select_power");
    state = resolve(state, state.pendingEffectChoice.validInstanceIds[0]!);
    picks += 1;
    expect(picks).toBeLessThanOrEqual(4);
  }
  return { state, picks };
}

describe("XG6-032 巨大邪神14を効果でラッシュする: パワーカード4枚を捨札にする追加条件", () => {
  it("パワー14未満でも、必要パワーの数字が5以上の自軍パワー4枚を選んで捨札にすれば出せる", () => {
    const s = rushByEffect([...five(5), ...four(2)]);
    expect(s.pendingEffectChoice).toMatchObject({ effectId: EFFECT_RUSH_MATERIAL, kind: "select_power" });
    // 必要パワー4のカードは素材にならない
    expect([...s.pendingEffectChoice!.validInstanceIds].sort()).toEqual(five(5).map((c) => c.instanceId).sort());

    const { state, picks } = pickAllMaterials(s);
    expect(picks).toBe(4);
    expect(state.pendingEffectRush).toBeUndefined();
    expect(zoneOf(state, "player1", "XG6-032:z")).toBe("rush");
    expect(state.players.player1.power.map((c) => c.cardId).sort()).toEqual(["SPEC-C4", "SPEC-C4", "SPEC-C5"]);
    expect(state.players.player1.discard.filter((c) => c.cardId === "SPEC-C5")).toHaveLength(4);
  });

  it("ちょうど4枚なら選択なしで4枚とも捨札にして出す", () => {
    const s = rushByEffect([...five(4), ...four(3)]);
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(s.pendingEffectRush).toBeUndefined();
    expect(zoneOf(s, "player1", "XG6-032:z")).toBe("rush");
    expect(s.players.player1.power.every((c) => c.cardId === "SPEC-C4")).toBe(true);
    expect(s.players.player1.discard.filter((c) => c.cardId === "SPEC-C5")).toHaveLength(4);
  });

  it("必要パワーの数字が5以上のカードが3枚しかなく、パワーも14未満なら出せない（候補にならない）", () => {
    const s = rushByEffect([...five(3), ...four(9)]);
    expect(s.pendingEffectRush).toBeUndefined();
    expect(zoneOf(s, "player1", "XG6-032:z")).toBe("hand");
  });

  it("パワー14以上なら、追加条件を使うか（4枚捨札）使わないか（パワーを払う）を選べる", () => {
    const s = rushByEffect([...five(5), ...powerCards(10)]);
    expect(s.pendingEffectChoice).toMatchObject({ effectId: EFFECT_RUSH_PAY_MODE, kind: "confirm", validInstanceIds: ["zord_down", "pay_power"] });

    const paid = resolve(s, "pay_power");
    expect(paid.pendingEffectRush).toBeUndefined();
    expect(zoneOf(paid, "player1", "XG6-032:z")).toBe("rush");
    expect(paid.players.player1.power).toHaveLength(15);

    const { state: down, picks } = pickAllMaterials(resolve(s, "zord_down"));
    expect(picks).toBe(4);
    expect(down.pendingEffectRush).toBeUndefined();
    expect(zoneOf(down, "player1", "XG6-032:z")).toBe("rush");
    expect(down.players.player1.power).toHaveLength(11);
  });

  it("パワー14以上でも、素材が足りなければ選択なしでパワーを払って出す", () => {
    const s = rushByEffect([...five(3), ...powerCards(11)]);
    expect(s.pendingEffectChoice?.effectId).not.toBe(EFFECT_RUSH_PAY_MODE);
    expect(s.pendingEffectRush).toBeUndefined();
    expect(zoneOf(s, "player1", "XG6-032:z")).toBe("rush");
    expect(s.players.player1.power).toHaveLength(14);
  });

  it("CPU（Lv1〜5）は素材選択・使う／使わないの選択で止まらず、ループせずに効果ラッシュを終える", () => {
    const boards = [[...five(6)], [...five(5), ...powerCards(10)]];
    for (const [level, power] of ([1, 2, 3, 4, 5] as const).flatMap((lv) => boards.map((b) => [lv, b] as const))) {
      let s = rushByEffect(power);
      for (let i = 0; i < 10 && s.pendingEffectChoice; i++) {
        expect(getLegalActions(s, s.pendingEffectChoice.playerId).length).toBeGreaterThan(0);
        const action = pickCpuAction(s, s.pendingEffectChoice.playerId, level);
        expect(action).not.toBeNull();
        const r = applyAction(s, action!);
        expect(r.ok, r.error).toBe(true);
        s = r.state;
      }
      expect(s.pendingEffectChoice).toBeUndefined();
      expect(s.pendingEffectRush).toBeUndefined();
      expect(zoneOf(s, "player1", "XG6-032:z")).toBe("rush");
    }
  });
});
