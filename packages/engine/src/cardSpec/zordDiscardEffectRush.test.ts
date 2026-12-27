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
import { operationPaid } from "../testing/fixtures";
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
import { enter, enterSeq, passEntry, skip } from "./XG5-001-020.helpers";
import { legal } from "./RK1-001-021.helpers";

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
    const r = playOp(operationPaid(s), "player1", "RS-005:op");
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
    s = resolveAll(enter(passEntry(resolveAll(skip(s))), "XG5-009:d"), ["XG5-006:robo", "XG5-007:j", "XG5-008:t", "XG5-009:d"]);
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
    s = pick(enter(passEntry(resolveAll(skip(s))), "XG5-009:d"), "XG5-006:robo");
    expect(s.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    s = pick(pick(pick(s, "XG5-007:j2"), "XG5-008:t"), "XG5-009:d");
    s = resolveAll(act(s, { type: "confirm_effect_choice", playerId: "player1" }));
    expect(zoneOf(s, "player1", "XG5-006:robo")).toBe("rush");
    expect(under(s, "player1", "XG5-006:robo").map((c) => c.instanceId).sort()).toEqual(["XG5-007:j2", "XG5-008:t", "XG5-009:d"]);
    expect(zoneOf(s, "player1", "XG5-007:j")).toBe("battle");
  });
});

/**
 * 2026-12-19 の不具合報告（デバッグ盤面 ?s=DPbVXsqb）: アークルでクウガUFを出すとき、追加条件で選ぶ4枚の中に超変身（RK-080）が
 * あると、超変身に重なっていたカードがすべて捨札になり、それも「この追加条件で捨札にしたカード」として数えて、UF の下に12枚重ねた。
 *
 * 超変身に重ねたカードが捨札になるのは超変身自身の「これが常駐置き場を離れるとき、重ねたカードはすべて捨札になる。」によるもので、
 * 追加条件で捨札にしたのではない。選んだカードに重なっていて一緒に捨札になったカードは数えない（rules/effectRush.ts
 * zordCollateralStackedIds）。手札からのラッシュ・効果のラッシュ・常駐の置き換えの3か所とも同じ記録を使う。
 */
describe("追加条件で選んだカードに重なっていたカードは「この追加条件で捨札にしたカード」に数えない（2026-12-19 報告 ?s=DPbVXsqb）", () => {
  const stackIds = (s: GameState, id: string) => under(s, "player1", id).map((c) => c.instanceId).sort();

  it("SK-004: アークルで超変身の上のクウガUFを出すとき、超変身そのものを素材に選んでも、重ねるのは選んだ4枚だけ", () => {
    let s = beltUsed("BK-011", "MA", 3, {
      rush: [inst("XG1-053", "bf")],
      operation: [
        {
          ...inst("RK-080", "res"),
          stackedCards: [inst("RK-102", "a"), inst("SK-004", "uf"), inst("RK-271", "b"), inst("XP-016", "c"), inst("RK-330", "d"), inst("RK-271", "e"), inst("RK-103", "f")],
        },
      ],
    });
    s = pick(s, "SK-004:uf");
    expect(s.pendingEffectChoice?.effectId).toBe("effect_rush_material");
    expect(s.pendingEffectChoice?.validInstanceIds).toContain("RK-080:res");
    for (const id of ["RK-102:a", "RK-271:b", "RK-080:res", "RK-330:d"]) s = pick(s, id);
    // 【凄まじき戦士】の候補は選んだ4枚だけ（超変身の下に残っていた XP-016:c・RK-271:e・RK-103:f は入らない）。
    if (s.pendingEffectChoice?.effectId === "sk004_majiki_stack") {
      expect([...s.pendingEffectChoice.validInstanceIds].sort()).toEqual(["RK-080:res", "RK-102:a", "RK-271:b", "RK-330:d"]);
    }
    s = resolveAll(s);
    expect(zoneOf(s, "player1", "SK-004:uf")).toBe("rush");
    expect(stackIds(s, "SK-004:uf")).toEqual(["RK-080:res", "RK-102:a", "RK-271:b", "RK-330:d"]);
    for (const id of ["XP-016:c", "RK-271:e", "RK-103:f"]) expect(zoneOf(s, "player1", id)).toBe("discard");
    // 4枚重ねたので、ほかの自軍ユニットは捨札にならない
    expect(zoneOf(s, "player1", "XG1-053:bf")).toBe("rush");
  });

  it("SK-004: 超変身の下のカードを素材に選んだときは、そのカードは数える（選んだカードは重なっていても対象）", () => {
    let s = beltUsed("BK-011", "MA", 3, {
      operation: [
        { ...inst("RK-080", "res"), stackedCards: [inst("SK-004", "uf"), inst("RK-102", "a"), inst("RK-271", "b"), inst("RK-330", "d"), inst("RK-271", "e"), inst("RK-103", "f")] },
      ],
    });
    s = pick(s, "SK-004:uf");
    for (const id of ["RK-102:a", "RK-271:b", "RK-330:d", "RK-271:e"]) s = pick(s, id);
    s = resolveAll(s);
    expect(stackIds(s, "SK-004:uf")).toEqual(["RK-102:a", "RK-271:b", "RK-271:e", "RK-330:d"]);
    // 選ばなかった RK-103:f は超変身の下に残る
    expect(s.players.player1.operation.find((c) => c.instanceId === "RK-080:res")?.stackedCards?.map((c) => c.instanceId)).toEqual(["RK-103:f"]);
  });
  it("SK-004: 手札からラッシュするとき、追加条件で超変身を選んでも、重ねるのは選んだ4枚だけ", () => {
    let s = st({
      phase: "rush",
      player1: {
        hand: [inst("SK-004", "uf")],
        operation: [
          { ...inst("RK-080", "res"), stackedCards: [inst("XP-016", "c"), inst("RK-271", "e"), inst("RK-103", "f")] },
          inst("RK-102", "a"),
          inst("RK-271", "b"),
          inst("RK-330", "d"),
        ],
        power: powerCards(7),
        command: releasedCat("MA", 2),
        deck: deckCards(5),
      },
      player2: { deck: deckCards(5, "e") },
    });
    const want = ["RK-080:res", "RK-102:a", "RK-271:b", "RK-330:d"];
    const rush = legal(s).find(
      (a) =>
        a.type === "initiate_command_payment" &&
        a.sourceInstanceId === "SK-004:uf" &&
        [...(a.zordMaterialInstanceIds ?? [])].sort().join() === want.join(),
    );
    expect(rush).toBeTruthy();
    s = act(s, rush!);
    // 支払いのコマンドが1通りなら自動で払う
    const pay = legal(s).find((a) => a.type === "resolve_command_payment");
    if (pay) s = act(s, pay);
    expect(zoneOf(s, "player1", "SK-004:uf")).toBe("rush");
    if (s.pendingEffectChoice?.effectId === "sk004_majiki_stack") {
      expect([...s.pendingEffectChoice.validInstanceIds].sort()).toEqual(want);
    }
    s = resolveAll(s);
    expect(zoneOf(s, "player1", "SK-004:uf")).toBe("rush");
    expect(stackIds(s, "SK-004:uf")).toEqual(want);
    for (const id of ["XP-016:c", "RK-271:e", "RK-103:f"]) expect(zoneOf(s, "player1", id)).toBe("discard");
  });
  it("RK-277 ン・ダグバ・ゼバ（横展開）: 素材に選んだ常駐に重なっていたカードは、【究極の闇をもたらす者】で重ねない", () => {
    const s0 = st({
      phase: "rush",
      player1: {
        hand: [inst("RS-005", "op")],
        power: powerCards(9),
        command: [held("TST-OP-ET", "pay"), released("RK-277", "dg")],
        deck: deckCards(3),
        rush: [inst("TST-UNIT-0", "own")],
        operation: [{ ...inst("RK-081", "g0"), stackedCards: [inst("RK-081", "z0"), inst("RK-081", "z1")] }, inst("RK-081", "g1"), inst("RK-081", "g2"), inst("RK-081", "g3")],
      },
      player2: { rush: [inst("TST-UNIT-0", "e")], deck: deckCards(3, "e") },
    });
    const r = playOp(operationPaid(s0), "player1", "RS-005:op");
    expect(r.ok, r.error).toBe(true);
    let s = r.state;
    if (choiceIds(s).includes("RK-277:dg")) s = pick(s, "RK-277:dg");
    for (const id of ["RK-081:g0", "RK-081:g1", "RK-081:g2", "RK-081:g3"]) if (choiceIds(s).includes(id) && s.pendingEffectChoice?.effectId === "effect_rush_material") s = pick(s, id);
    s = resolveAll(s);
    expect(zoneOf(s, "player1", "RK-277:dg")).toBe("rush");
    expect(stackIds(s, "RK-277:dg")).toEqual(["RK-081:g0", "RK-081:g1", "RK-081:g2", "RK-081:g3"]);
    expect(zoneOf(s, "player1", "RK-081:z0")).toBe("discard");
    expect(zoneOf(s, "player1", "RK-081:z1")).toBe("discard");
    expect(zoneOf(s, "player1", "TST-UNIT-0:own")).toBe("rush");
  });
});
