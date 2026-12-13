/**
 * 「N番目」「最後に並ぶ」を数える効果は、バトルエリアの並び（ライド中のビークルとライダーは1つの並び）で数える。
 * 出典: rules/battleLine.ts（ライド中は1コンボ枠）、docs/verification/rk-judgments.md（RK-295「ライドしているペアは1つに数えた並び順」）、R-BA-02。
 * タクス・XG5-074 は taxisKiba.logicalPosition.test.ts。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { attackTargets, inst, releasedCat, spOf, st, sUnit } from "./RS8-516-537.helpers";
import { canStrikeWithHelloMirage } from "../rules/helloMirage";
import { gomaPalaceForcesAttack } from "../rules/juuKunDo";

const WB_NOSP = sUnit("SPEC-WB-NOSP", { category: "WB", sp: undefined });
const YELLOW_NOSP = sUnit("SPEC-YELLOW-NOSP", { category: "OT", sp: undefined, features: ["イエロー"] } as never);
const GEKI_M_NOSP = sUnit("SPEC-GEKI-M", { category: "WB", sp: undefined, size: "M", features: ["激気"] } as never);
const EXTRA = [WB_NOSP, YELLOW_NOSP, GEKI_M_NOSP];

/** XG5-080 マシンディケイダーに TST-UNIT-0 がライドしている1つの並び。 */
const riddenPair = (suffix: string): CardInstance[] => {
  const vehicle = inst("XG5-080", `md${suffix}`);
  return [vehicle, { ...inst("TST-UNIT-0", `r${suffix}`), mountedOnInstanceId: vehicle.instanceId }];
};

describe("2番目で SP1 になる能力（ライド中の並びが1番目）", () => {
  it("RS-430 ロボタフ【獣拳トレーナー】: 2番目の並びの WB の S ユニットは SP1", () => {
    const s = st({ player1: { battle: [...riddenPair("a"), inst("SPEC-WB-NOSP", "u")] }, player2: { rush: [inst("RS-430", "rt")] } }, EXTRA);
    expect(spOf(s, "player1", "SPEC-WB-NOSP:u")).toBe(1);
  });

  it("RS-430 対照: 3番目の並びなら SP は付かない", () => {
    const s = st({ player1: { battle: [...riddenPair("a"), inst("TST-UNIT-0", "f"), inst("SPEC-WB-NOSP", "u")] }, player2: { rush: [inst("RS-430", "rt")] } }, EXTRA);
    expect(spOf(s, "player1", "SPEC-WB-NOSP:u")).toBe(0);
  });

  it("RS-501 エレハン・キンポー【遊びの中に修行あり】: 2番目の並びの「イエロー」の S ユニットは SP1", () => {
    const s = st({ player1: { battle: [...riddenPair("a"), inst("SPEC-YELLOW-NOSP", "u")], rush: [inst("RS-501", "ek")] } }, EXTRA);
    expect(spOf(s, "player1", "SPEC-YELLOW-NOSP:u")).toBe(1);
  });

  it("XG7-008 黒騎士ヒュウガ×獣装光ギンガレッド: MA のコマンドがあれば、2番目の並びで SP1", () => {
    const s = st({ player1: { battle: [...riddenPair("a"), inst("XG7-008", "kk")], command: releasedCat("MA", 1) } }, EXTRA);
    expect(spOf(s, "player1", "XG7-008:kk")).toBe(1);
  });

  it("XG7-008: 3番目の並び（4枚目）でも SP1", () => {
    const s = st({ player1: { battle: [inst("TST-UNIT-0", "f"), ...riddenPair("a"), inst("XG7-008", "kk")], command: releasedCat("MA", 1) } }, EXTRA);
    expect(spOf(s, "player1", "XG7-008:kk")).toBe(1);
  });

  it("XG3-031 ゲキブルー【宙宙斬】: 2番目の並びの「激気」の M ユニットは SP1", () => {
    const base = st({ turn: 3, player1: { battle: [...riddenPair("a"), inst("SPEC-GEKI-M", "u")] } }, EXTRA);
    const s = { ...base, xg3: { ...(base as GameState & { xg3?: object }).xg3, gekiBlue: [{ ownerId: "player1", turn: base.turn }] } } as GameState;
    expect(spOf(s, "player1", "SPEC-GEKI-M:u")).toBe(1);
  });
});

describe("並び順の制限・最後に並ぶ・1番目", () => {
  it("RS-407 天空大聖者マジエル【ハロー・ミラージュ】: WB は2番目の並びならストライクできる", () => {
    const s = st({ player1: { battle: [...riddenPair("a"), inst("SPEC-WB-NOSP", "u")] }, player2: { rush: [inst("RS-407", "mj")] } }, EXTRA);
    expect(canStrikeWithHelloMirage(s, "player1", s.players.player1.battle[2]!)).toBe(true);
  });

  it("RS-407 対照: WB が3番目の並びならストライクできない", () => {
    const s = st({ player1: { battle: [...riddenPair("a"), inst("TST-UNIT-0", "f"), inst("SPEC-WB-NOSP", "u")] }, player2: { rush: [inst("RS-407", "mj")] } }, EXTRA);
    expect(canStrikeWithHelloMirage(s, "player1", s.players.player1.battle[3]!)).toBe(false);
  });

  it("XG4-058 オートバジンBM【忠実な愛機】: ライドされていても最後の並びなら、ほかの自軍 S ユニットはアタックされない", () => {
    const vehicle = inst("XG4-058", "ab");
    const s = st({
      activePlayer: "player2",
      player1: { battle: [inst("TST-UNIT-0", "u"), vehicle, { ...inst("TST-UNIT-0", "rider"), mountedOnInstanceId: vehicle.instanceId }] },
      player2: { battle: [inst("TST-UNIT-0", "atk")] },
    }, EXTRA);
    expect(attackTargets(s, "TST-UNIT-0:atk", "player2")).not.toContain("TST-UNIT-0:u");
  });

  it("RS-187 ゴーマ宮: 1番目の並びがライド中なら、ライダーの S ユニットも「可能ならアタックする」", () => {
    const pair = riddenPair("a");
    const s = st({ player1: { battle: [...pair, inst("TST-UNIT-0", "f")] }, player2: { battle: [inst("TST-UNIT-0", "e")] }, ...({} as object) }, EXTRA);
    const withGoma = { ...s, players: { ...s.players, player2: { ...s.players.player2, operation: [inst("RS-187", "gm")] } } } as GameState;
    expect(gomaPalaceForcesAttack(withGoma, "player1", pair[1]!.instanceId)).toBe(true);
    expect(gomaPalaceForcesAttack(withGoma, "player1", "TST-UNIT-0:f")).toBe(false);
  });
});
