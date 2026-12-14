/**
 * 再アタック系の不具合（2026-12-14 報告）。
 *
 * 1. RK-203 ファイズAF【アクセルモード】でラッシュエリアに戻り、もう一度バトルエリアに出てもアタックできなかった
 *    （共有 2GVJj8NW）。このターンのアタックの記録（unitActionsThisTurn）が戻っても残っていた。
 *    効果でバトルエリアからラッシュエリアに戻ったユニットは、出し直せばまたアタック・ストライクできる
 *    （rules/turnModifiers.ts refreshUnitsReturnedToRush）。
 *    出典: atwiki/page-873 RK-203 カード評価（ゲゲルと組み合わせて BP4000 以下を撃破しながら最後にストライク）、
 *    atwiki/page-780 RS-440 Q1・Q2（【武器換装】で戻して再びバトルエリアに出し、コンビネーションして撃破→重複して2点）、
 *    atwiki/page-1615 XG1-012 カード評価（何度でもバトルエリアに出てストライクできる）、atwiki/page-1537（R-KW-WING-04）。
 * 2. XG4-060 ファイズBF【フォトンブレイカー】でウイングの追加アタックが合法手に出るのに、選ぶと wing_attack_not_allowed で
 *    断られた（共有 sMHCWcht）。追加アタックの権利を消してからウイングの可否を見ていた（core/applyAction.ts の battle）。
 *    出典: atwiki/page-2115「追加でアタックしてもよい」・同 Q2。
 *
 * どのシナリオでも「合法手に出ているアタックは applyAction でも通る」ことを確かめる（expectLegalAttacksApply）。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "./core/applyAction";
import { refreshUnitsReturnedToRush } from "./rules/turnModifiers";
import type { GameAction } from "./types/actions";
import type { CardInstance, GameState } from "./types/game";
import {
  act,
  attack,
  canStrike,
  deckCards,
  enter,
  inst,
  legal,
  passEntry,
  pick,
  releasedCat,
  resolveAll,
  settle,
  st,
  sUnit,
  targetsOf,
  zoneOf,
} from "./cardSpec/RK1-001-021.helpers";
import { PLAIN_VEHICLE, rcRideOff } from "./cardSpec/RK4-064-084.helpers";

const E1000 = sUnit("SPEC-E1000", { bp: 1000, powerCost: 1, sp: undefined });
const E1500 = sUnit("SPEC-E1500", { bp: 1500, powerCost: 1, sp: undefined });
const EXTRA: CardDefinition[] = [E1000, E1500];

const enemies = (...ids: string[]) => ids.map((id) => inst("SPEC-E1000", id));

/** いま合法手に出ている player1 のアタックがすべて applyAction で受け付けられる。 */
function expectLegalAttacksApply(s: GameState): void {
  const attacks = legal(s).filter((a): a is Extract<GameAction, { type: "battle" }> => a.type === "battle" && a.playerId === "player1");
  for (const a of attacks) {
    const r = applyAction(s, a);
    expect(r.ok, `${a.attackerInstanceId} → ${a.defenderInstanceId}: ${r.ok ? "" : r.error}`).toBe(true);
  }
}

/** 常駐オペレーション（RK-021 クロックアップ）にウラ向きのカードを n 枚重ねたもの。 */
function residentWithStack(n: number): CardInstance {
  return {
    ...inst("RK-021", "op"),
    stackedCards: Array.from({ length: n }, (_, i) => ({ ...inst("TST-UNIT-0", `stk${i}`), faceDown: true })),
  } as CardInstance;
}

/** 【武器換装】【ボクシングスタイル】など、そのユニットを指す起動の合法手（アタック・ストライク・進入以外）。 */
function activationsOf(s: GameState, instanceId: string): GameAction[] {
  return legal(s).filter(
    (a) =>
      a.playerId === "player1" &&
      !["battle", "strike", "move_to_battle", "pass_battle_entry"].includes(a.type) &&
      Object.values(a as Record<string, unknown>).includes(instanceId),
  );
}

describe("RK-203 ファイズAF【アクセルモード】で戻ったあと、出し直してアタックできる", () => {
  const board = (stacked = 2) =>
    st(
      {
        player1: { rush: [inst("RK-203", "af")], operation: [residentWithStack(stacked)], deck: deckCards(5) },
        player2: { battle: enemies("a", "b", "c"), deck: deckCards(5, "e") },
      },
      EXTRA,
    );

  /** AF を出して a にアタックし、【アクセルモード】で重ねたカードを山札の下に戻す（AF はラッシュエリアへ）。 */
  const afterAccel = () => {
    let s = attack(enter(board(), "RK-203:af"), "RK-203:af", "SPEC-E1000:a");
    s = settle(s);
    expect(s.pendingEffectChoice?.effectId).toBe("rk203_accel_mode");
    s = resolveAll(pick(s, s.pendingEffectChoice!.validInstanceIds[0]!));
    expect(zoneOf(s, "player2", "SPEC-E1000:a")).toBe("discard");
    expect(zoneOf(s, "player1", "RK-203:af")).toBe("rush");
    return s;
  };

  it("戻った AF をもう一度バトルエリアに出すと、残りの敵軍ユニットにアタックできる（2026-12-14 報告 2GVJj8NW）", () => {
    const s = enter(afterAccel(), "RK-203:af");
    expect(targetsOf(s, "RK-203:af")).toEqual(["SPEC-E1000:b", "SPEC-E1000:c"]);
    expectLegalAttacksApply(s);
  });

  it("出し直した AF のアタックで勝てば、【アクセルモード】がまた発動し、3回目のアタックもできる", () => {
    let s = attack(enter(afterAccel(), "RK-203:af"), "RK-203:af", "SPEC-E1000:b");
    s = settle(s);
    expect(zoneOf(s, "player2", "SPEC-E1000:b")).toBe("discard");
    expect(s.pendingEffectChoice?.effectId).toBe("rk203_accel_mode");
    s = resolveAll(pick(s, s.pendingEffectChoice!.validInstanceIds[0]!));
    s = enter(s, "RK-203:af");
    expect(targetsOf(s, "RK-203:af")).toEqual(["SPEC-E1000:c"]);
    s = resolveAll(attack(s, "RK-203:af", "SPEC-E1000:c"));
    expect(zoneOf(s, "player2", "SPEC-E1000:c")).toBe("discard");
  });

  it("出し直した AF はストライクもできる（atwiki/page-873 カード評価「撃破しながら最後にストライク」）", () => {
    const s = enter(afterAccel(), "RK-203:af");
    expect(canStrike(s, "RK-203:af")).toBe(true);
  });

  it("【アクセルモード】を使わなかった（戻らなかった）AF は、バトルエリアに残ってももうアタックできない", () => {
    let s = attack(enter(board(), "RK-203:af"), "RK-203:af", "SPEC-E1000:a");
    s = settle(s);
    expect(s.pendingEffectChoice?.effectId).toBe("rk203_accel_mode");
    s = resolveAll(act(s, { type: "skip_effect_choice", playerId: "player1" }));
    expect(zoneOf(s, "player1", "RK-203:af")).toBe("battle");
    expect(targetsOf(s, "RK-203:af")).toEqual([]);
  });

  it("重ねたカードがなく【アクセルモード】が使えなければ、AF は戻らずアタックもできない", () => {
    let s = attack(enter(board(0), "RK-203:af"), "RK-203:af", "SPEC-E1000:a");
    s = resolveAll(s);
    expect(zoneOf(s, "player1", "RK-203:af")).toBe("battle");
    expect(targetsOf(s, "RK-203:af")).toEqual([]);
  });
});

describe("自分の効果でラッシュエリアに戻るユニット（横展開）", () => {
  it("RS-440 バトルフィーバーロボ【武器換装】で戻して出し直すと、もう一度アタックできる（atwiki/page-780 Q1・Q2）", () => {
    let s = st(
      {
        player1: { rush: [inst("RS-440", "bf")], command: releasedCat("ET", 3), deck: deckCards(5) },
        player2: { battle: enemies("a", "b"), deck: deckCards(5, "e") },
      },
      EXTRA,
    );
    s = resolveAll(attack(enter(s, "RS-440:bf"), "RS-440:bf", "SPEC-E1000:a"));
    expect(zoneOf(s, "player2", "SPEC-E1000:a")).toBe("discard");
    expect(targetsOf(s, "RS-440:bf")).toEqual([]);
    const weapon = activationsOf(s, "RS-440:bf");
    expect(weapon.length).toBeGreaterThan(0);
    s = resolveAll(act(s, weapon[0]!));
    expect(zoneOf(s, "player1", "RS-440:bf")).toBe("rush");
    s = enter(s, "RS-440:bf");
    expect(targetsOf(s, "RS-440:bf")).toEqual(["SPEC-E1000:b"]);
    expectLegalAttacksApply(s);
  });

  it("XG1-012 レッドパンチャー【ボクシングスタイル】で戻して出し直すと、もう一度アタックできる（atwiki/page-1615 カード評価「何度でもバトルエリアに出て…」）", () => {
    let s = st(
      {
        player1: { rush: [inst("XG1-012", "rp")], command: releasedCat("ET", 3), deck: deckCards(5) },
        player2: { battle: enemies("a", "b"), deck: deckCards(5, "e") },
      },
      EXTRA,
    );
    s = resolveAll(attack(enter(s, "XG1-012:rp"), "XG1-012:rp", "SPEC-E1000:a"));
    expect(zoneOf(s, "player2", "SPEC-E1000:a")).toBe("discard");
    expect(targetsOf(s, "XG1-012:rp")).toEqual([]);
    const boxing = activationsOf(s, "XG1-012:rp");
    expect(boxing.length).toBeGreaterThan(0);
    s = resolveAll(act(s, boxing[0]!));
    expect(zoneOf(s, "player1", "XG1-012:rp")).toBe("rush");
    s = enter(s, "XG1-012:rp");
    expect(targetsOf(s, "XG1-012:rp")).toEqual(["SPEC-E1000:b"]);
    expectLegalAttacksApply(s);
  });

  it("RK-026 がんがんじい【日本一の正義の味方】で戻したユニットは、このターン再びバトルエリアに出られない（本文「ただし、戻したユニットはこのターン、再びバトルエリアに出ることはできない」）", () => {
    let s = st(
      {
        player1: { rush: [inst("RK-203", "af"), inst("RK-026", "gj")], deck: deckCards(5) },
        player2: { battle: enemies("a", "b"), deck: deckCards(5, "e") },
      },
      EXTRA,
    );
    s = resolveAll(attack(enter(s, "RK-203:af"), "RK-203:af", "SPEC-E1000:a"));
    s = passEntry(s);
    s = enter(s, "RK-026:gj");
    s = resolveAll(s, ["RK-203:af"]);
    if (zoneOf(s, "player1", "RK-203:af") !== "rush") return; // がんがんじいの任意効果を使わない進み方なら対象外
    expect(legal(s).some((a) => a.type === "move_to_battle" && a.instanceId === "RK-203:af")).toBe(false);
  });
});

describe("XG4-060 ファイズBF【フォトンブレイカー】のウイング追加アタック", () => {
  const wingBoard = () =>
    st(
      {
        player1: { rush: [inst("XG4-060", "fz")], deck: deckCards(5) },
        player2: { battle: [inst("SPEC-E1500", "t"), inst("SPEC-E1000", "next")], deck: deckCards(5, "e") },
      },
      EXTRA,
    );

  it("ウイングで BP1500 に勝ったあと、合法手に出る追加アタックが実際にできる（2026-12-14 報告 sMHCWcht: wing_attack_not_allowed で断られていた）", () => {
    let s = act(wingBoard(), { type: "hold_for_wing", playerId: "player1", instanceId: "XG4-060:fz" });
    s = resolveAll(attack(s, "XG4-060:fz", "SPEC-E1500:t"));
    expect(zoneOf(s, "player2", "SPEC-E1500:t")).toBe("discard");
    expect(targetsOf(s, "XG4-060:fz")).toEqual(["SPEC-E1000:next"]);
    expectLegalAttacksApply(s);
    s = resolveAll(attack(s, "XG4-060:fz", "SPEC-E1000:next"));
    expect(zoneOf(s, "player2", "SPEC-E1000:next")).toBe("discard");
  });

  it("追加アタックの相手が敵軍ラッシュエリアにしかいなくても、合法手に出るアタックはすべて通る", () => {
    let s = st(
      {
        player1: { rush: [inst("XG4-060", "fz")], deck: deckCards(5) },
        player2: { battle: [inst("SPEC-E1500", "t")], rush: enemies("r1", "r2"), deck: deckCards(5, "e") },
      },
      EXTRA,
    );
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: "XG4-060:fz" });
    s = resolveAll(attack(s, "XG4-060:fz", "SPEC-E1500:t"));
    expect(zoneOf(s, "player2", "SPEC-E1500:t")).toBe("discard");
    expectLegalAttacksApply(s);
  });
});

describe("RK-183 仮面ライダーZO【ZOキック】の追加アタック", () => {
  it("RC で【ZOキック】を得た ZO は、勝つたびの追加アタックが合法手に出て、実際に通る（2回目・3回目）", () => {
    let s = st(
      {
        player1: { rush: [inst("RK-183", "zo"), inst("SPEC-VEHICLE", "v")], deck: deckCards(5) },
        player2: { battle: enemies("a", "b", "c"), deck: deckCards(5, "e") },
      },
      [...EXTRA, PLAIN_VEHICLE],
    );
    s = settle(rcRideOff(s, "RK-183:zo", "SPEC-VEHICLE:v"));
    s = resolveAll(s);
    for (const target of ["a", "b", "c"]) {
      expect(targetsOf(s, "RK-183:zo")).toContain(`SPEC-E1000:${target}`);
      expectLegalAttacksApply(s);
      s = resolveAll(attack(s, "RK-183:zo", `SPEC-E1000:${target}`));
      expect(zoneOf(s, "player2", `SPEC-E1000:${target}`)).toBe("discard");
    }
  });
});

describe("refreshUnitsReturnedToRush（バトルエリア→ラッシュエリアで記録を消す）", () => {
  const base = () => st({ player1: { battle: [{ ...inst("TST-UNIT-0", "u"), battleActed: true }], deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } });
  const moved = (s: GameState, patch: Partial<CardInstance> = {}) => {
    const card = { ...s.players.player1.battle[0]!, ...patch };
    return {
      ...s,
      players: {
        ...s.players,
        player1: { ...s.players.player1, battle: [], rush: [card], unitActionsThisTurn: { [card.instanceId]: { attacked: true } } },
      },
    } as GameState;
  };

  it("アタック済みのユニットが戻ると、battleActed とアタックの記録が消える", () => {
    const before = base();
    const after = refreshUnitsReturnedToRush(before, moved(before));
    expect(after.players.player1.rush[0]!.battleActed).toBeUndefined();
    expect(after.players.player1.unitActionsThisTurn?.["TST-UNIT-0:u"]).toBeUndefined();
  });

  it("「このターン、アタックもストライクもできない」一時ユニット（カメンライド等 tempDiscardAtTurnEnd）は消さない", () => {
    const before = base();
    const after = refreshUnitsReturnedToRush(before, moved(before, { tempDiscardAtTurnEnd: true }));
    expect(after.players.player1.rush[0]!.battleActed).toBe(true);
  });

  it("戻っていなければ同じ state を返す", () => {
    const s = base();
    expect(refreshUnitsReturnedToRush(s, s)).toBe(s);
  });
});
