/**
 * 効果でラッシュしたとき・常駐の置き換えで出したときの「この追加条件で捨札にしたカード」
 *
 * 2026-12-16 の不具合報告（デバッグ盤面 ?s=dM8LkTbJ）: アークル（BK-011）で超変身（RK-080）に重ねたクウガUF（SK-004）を出したとき、
 * 追加条件で常駐置き場のカードを4枚捨札にしたのに【凄まじき戦士】が0枚として扱い、ほかの自軍ユニットを捨札にし、何も重ねなかった。
 * そのため、撃破されてもウラ向きのカードを捨札にしてその場に留まれなかった。
 *
 * 原因: 効果のラッシュ（rules/effectRush.ts）と常駐の置き換え（rules/errataCardEffects.ts）は追加条件を実行するが、
 * 捨札にしたカードの記録（lastZordDiscard など）を残していなかった。手札からのラッシュと同じ記録を残すように直した。
 * 置き換えでカードを置くこともラッシュとして扱う（atwiki/page-1413）。
 *
 * 横展開: 同じ記録を読むカード
 *  - SK-004 仮面ライダークウガUF【凄まじき戦士】・RK-277 ン・ダグバ・ゼバ【究極の闇をもたらす者】（lastZordDiscard）
 *  - RS-437 白熱する実況（lastZordDiscard）
 *  - RS-203 大帝ラー・デウス【デウス遺伝子】（捨札にしたユニットの特徴）
 *  - RS-625 メガウインガー・フライヤーモード【シルバー専用機】（zordMaterialCardId）
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { unitFeatures } from "../rules/addedFeatures";
import {
  act,
  attackedInEnemyTurn,
  beltUsed,
  bpOf,
  cardIn,
  choiceIds,
  deckCards,
  held,
  inst,
  pick,
  playOp,
  powerCards,
  released,
  releasedCat,
  resolveAll,
  spOf,
  st,
  zoneOf,
} from "./PROMO1-PK-SK.helpers";
import { enter, enterSeq, passEntry } from "./XG5-001-020.helpers";

const under = (s: GameState, playerId: "player1" | "player2", id: string): CardInstance[] => cardIn(s, playerId, id)?.stackedCards ?? [];

describe("SK-004 仮面ライダークウガUF — アークル（効果のラッシュ）で出したとき", () => {
  /** 報告の盤面: 超変身にクウガUF（とほかのカード）を重ね、アークルで超変身からクウガUFを選ぶ。ラッシュエリアにはサソードのユニットがいる。 */
  const arcleFromChoHenshin = () => {
    let s = beltUsed("BK-011", "MA", 3, {
      rush: [inst("XG1-053", "bf")],
      operation: [{ ...inst("RK-080", "res"), stackedCards: [inst("RK-102", "a"), inst("SK-004", "uf"), inst("RK-271", "b"), inst("XP-016", "c"), inst("RK-330", "d"), inst("RK-271", "e")] }],
    });
    expect(choiceIds(s)).toContain("SK-004:uf");
    s = pick(s, "SK-004:uf");
    for (const id of ["RK-102:a", "RK-271:b", "RK-330:d", "RK-271:e"]) s = pick(s, id);
    return resolveAll(s);
  };

  it("追加条件で捨札にした4枚をすべてウラ向きで重ね、ほかの自軍ユニットは捨札にしない（2026-12-16 報告 ?s=dM8LkTbJ）", () => {
    const s = arcleFromChoHenshin();
    expect(zoneOf(s, "player1", "SK-004:uf")).toBe("rush");
    expect(under(s, "player1", "SK-004:uf").map((c) => c.instanceId).sort()).toEqual(["RK-102:a", "RK-271:b", "RK-271:e", "RK-330:d"]);
    expect(under(s, "player1", "SK-004:uf").every((c) => c.faceDown)).toBe(true);
    expect(zoneOf(s, "player1", "XG1-053:bf")).toBe("rush");
  });

  it("アークルで出して4枚重ねたクウガUFは、撃破されたときウラ向きのカードを1枚捨札にしてその場に留まる（2026-12-16 報告「除去耐性効果が発動してない」）", () => {
    const uf = cardIn(arcleFromChoHenshin(), "player1", "SK-004:uf")!;
    let s = attackedInEnemyTurn({ battle: [uf] }, "SK-004:uf");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("SK-004");
    s = resolveAll(pick(s, "RK-102:a"));
    expect(zoneOf(s, "player1", "SK-004:uf")).toBe("battle");
    expect(zoneOf(s, "player1", "RK-102:a")).toBe("discard");
    expect(under(s, "player1", "SK-004:uf")).toHaveLength(3);
  });

  it("アークルで手札からクウガUFを出したときも、常駐置き場から捨札にした4枚を重ねる", () => {
    let s = beltUsed("BK-011", "MA", 3, {
      hand: [inst("SK-004", "uf")],
      rush: [inst("XG1-053", "bf")],
      operation: [inst("RK-102", "a"), inst("RK-271", "b"), inst("RK-330", "d"), inst("RK-271", "e")],
    });
    if (choiceIds(s).includes("SK-004:uf")) s = pick(s, "SK-004:uf");
    s = resolveAll(s);
    expect(zoneOf(s, "player1", "SK-004:uf")).toBe("rush");
    expect(under(s, "player1", "SK-004:uf")).toHaveLength(4);
    expect(zoneOf(s, "player1", "XG1-053:bf")).toBe("rush");
  });
});

describe("横展開: 効果のラッシュで「この追加条件で捨札にしたカード」を読むほかのカード", () => {
  /** RS-005 ランドバルカン: 自軍コマンドゾーンのリリース状態の S ユニットのカードを出す（必要パワーと追加条件は満たす）。 */
  const balkan = (command: CardInstance[], p1: Partial<GameState["players"]["player1"]>, power: number) => {
    const s = st({
      phase: "rush",
      player1: { hand: [inst("RS-005", "op")], power: powerCards(power), command: [held("TST-OP-ET", "pay"), ...command], deck: deckCards(3), ...p1 },
      player2: { rush: [inst("TST-UNIT-0", "e")], deck: deckCards(3, "e") },
    });
    const r = playOp(s, "player1", "RS-005:op");
    expect(r.ok, r.error).toBe(true);
    return r.state;
  };

  it("RK-277 ン・ダグバ・ゼバ: ランドバルカンで出したとき、追加条件で捨札にした DA のカード4枚をウラ向きで重ね、ほかの自軍ユニットは残る", () => {
    const ops = Array.from({ length: 4 }, (_, i) => inst("RK-081", `g${i}`));
    let s = balkan([released("RK-277", "dg")], { operation: ops, rush: [inst("TST-UNIT-0", "own")] }, 9);
    if (choiceIds(s).includes("RK-277:dg")) s = pick(s, "RK-277:dg");
    s = resolveAll(s);
    expect(zoneOf(s, "player1", "RK-277:dg")).toBe("rush");
    expect(under(s, "player1", "RK-277:dg").map((c) => c.instanceId).sort()).toEqual(ops.map((c) => c.instanceId).sort());
    expect(zoneOf(s, "player1", "TST-UNIT-0:own")).toBe("rush");
  });

  it("RS-203 大帝ラー・デウス: ランドバルカンで出したとき、追加条件で捨札にしたユニットの特徴を【デウス遺伝子】ですべてのユニットに追加する", () => {
    let s = balkan([released("RS-203", "d")], { rush: [inst("RS-201", "y")] }, 5);
    if (choiceIds(s).includes("RS-203:d")) s = pick(s, "RS-203:d");
    s = resolveAll(s);
    expect(zoneOf(s, "player1", "RS-203:d")).toBe("rush");
    expect(zoneOf(s, "player1", "RS-201:y")).toBe("discard");
    const e = cardIn(s, "player2", "TST-UNIT-0:e")!;
    expect(unitFeatures(s, "player2", e)).toContain("イエロー");
  });

  it("RS-625 メガウインガー・フライヤーモード: 異次元からの翼（RS-605）で出したとき、捨札にしたメガシルバーの SP が空欄でないので BP+2000・SP1", () => {
    let s = st({
      phase: "rush",
      player1: { hand: [inst("RS-605", "op")], rush: [inst("RS-633", "sv")], command: releasedCat("OT", 1), power: powerCards(4), deck: [inst("RS-625", "fl"), ...deckCards(2)] },
      player2: { deck: deckCards(3, "e") },
    });
    const r = playOp(s, "player1", "RS-605:op");
    expect(r.ok, r.error).toBe(true);
    s = resolveAll(r.state, ["RS-625:fl", "RS-633:sv"]);
    expect(zoneOf(s, "player1", "RS-625:fl")).toBe("rush");
    expect(zoneOf(s, "player1", "RS-633:sv")).toBe("discard");
    expect(bpOf(s, "player1", "RS-625:fl")).toBe(6000);
    expect(spOf(s, "player1", "RS-625:fl")).toBe(1);
  });

  it("RS-437 白熱する実況: ゴーグルダンプ（XG5-009）【ゴーゴーチェンジ】でゴーグルロボを合体で出したとき、追加条件で捨札にした合体ユニット3体をウラ向きで重ねる", () => {
    let s = st({
      player1: {
        operation: [inst("RS-437", "jk")],
        rush: [inst("XG5-007", "j"), inst("XG5-008", "t"), inst("XG5-009", "d")],
        command: [released("XG5-006", "robo")],
        power: powerCards(5),
        deck: deckCards(5),
      },
      player2: { deck: deckCards(5, "e") },
    });
    s = enterSeq(s, ["XG5-007:j", "XG5-008:t"]);
    s = resolveAll(enter(passEntry(resolveAll(s)), "XG5-009:d"), ["XG5-006:robo", "XG5-007:j", "XG5-008:t", "XG5-009:d"]);
    expect(zoneOf(s, "player1", "XG5-006:robo")).toBe("rush");
    expect(under(s, "player1", "XG5-006:robo").map((c) => c.instanceId).sort()).toEqual(["XG5-007:j", "XG5-008:t", "XG5-009:d"]);
    expect(under(s, "player1", "XG5-006:robo").every((c) => c.faceDown)).toBe(true);
  });

  it("RS-437 白熱する実況: 素材を選ぶ窓（ジェットが2体）で選んだ3体を捨札にしてゴーグルロボを出したときも、その3体をウラ向きで重ねる", () => {
    let s: GameState = st({
      player1: {
        operation: [inst("RS-437", "jk")],
        rush: [inst("XG5-007", "j"), inst("XG5-007", "j2"), inst("XG5-008", "t"), inst("XG5-009", "d")],
        command: [released("XG5-006", "robo")],
        power: powerCards(5),
        deck: deckCards(5),
      },
      player2: { deck: deckCards(5, "e") },
    });
    s = { ...s, fusionPickPlayers: ["player1"] };
    s = enterSeq(s, ["XG5-007:j", "XG5-008:t"]);
    s = pick(enter(passEntry(resolveAll(s)), "XG5-009:d"), "XG5-006:robo");
    expect(s.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    s = pick(pick(pick(s, "XG5-007:j2"), "XG5-008:t"), "XG5-009:d");
    s = resolveAll(act(s, { type: "confirm_effect_choice", playerId: "player1" }));
    expect(zoneOf(s, "player1", "XG5-006:robo")).toBe("rush");
    expect(under(s, "player1", "XG5-006:robo").map((c) => c.instanceId).sort()).toEqual(["XG5-007:j2", "XG5-008:t", "XG5-009:d"]);
    expect(zoneOf(s, "player1", "XG5-007:j")).toBe("battle");
  });
});
