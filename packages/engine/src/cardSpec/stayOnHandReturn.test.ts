/**
 * 手札に戻す・山札に戻すのも「ユニットでなくなる」移動（R-MOVE-01）。「重ねたユニットがユニットでなくなるとき…その場に留める」効果は、
 * 撃破のときと同じく手札・山札に戻すときも使われる（2026-12-11 の確認: 山札は留まったが、手札に戻すときは留まらなかった）。
 * 手札に戻したユニットの下に重ねていたカードは捨札になる（手札のカードの下に残って、どこにも見えなくなっていた）。
 *
 * 手札に戻す効果は RS-458 ニンジャホワイト【忍法折鶴之舞】（敵軍ユニットを持ち主の手札に戻す。rules/legend1/set7NamedEffectsB.ts）の
 * 選択を、player1 が敵軍（player2）のユニットを選ぶところから使う。山札に戻す効果は RS-489 二の槍チュウズーボ【宇宙忍法・箱次元】。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { choiceIds, deckCards, enter, fillers, inst, pick, resolveAll, st, sUnit, zoneOf } from "./RS7-474-494.helpers";

const UNIT_A = sUnit("SPEC-MN-A", { features: ["男", "忍者", "レッド"], category: "WB" });
const UNIT_B = sUnit("SPEC-MN-B", { features: ["男", "忍者"] });

const stackedOn = (id: string, suf: string, stacked: CardInstance[]): CardInstance => ({ ...inst(id, suf), stackedCards: stacked });

/** player1 の RS-458【忍法折鶴之舞】で、敵軍バトルエリアの target を手札に戻す選択の途中。 */
const orizuru = (enemyBattle: CardInstance[], target: string): GameState => {
  const s = st({ player1: { battle: fillers(1), rush: [], deck: deckCards(5) }, player2: { battle: enemyBattle, rush: [], deck: [inst("TST-OP", "edeck")] } }, [UNIT_A]);
  return {
    ...s,
    pendingEffectChoice: {
      playerId: "player1",
      effectId: "rs458_orizuru",
      sourceCardId: "RS-458",
      kind: "select_unit",
      phasePlayerId: "player1",
      validInstanceIds: [target],
      selectCount: 1,
      optional: true,
      unitDestination: "hand",
    },
  } as GameState;
};

const stackedIds = (s: GameState, id: string) =>
  (s.players.player2.battle.find((c) => c.instanceId === id)?.stackedCards ?? []).map((c) => c.instanceId);

describe("手札に戻すときの「ユニットでなくなるとき」その場に留まる効果", () => {
  it("RK-250 サバイブ: 重ねたユニットを手札に戻す効果でも、サバイブを捨札にしてその場に留まる（出典: atwiki/page-1350「重ねたユニットがユニットでなくなるとき、このカードを捨札にしてその場に留める」）", () => {
    const s = resolveAll(pick(orizuru([stackedOn("SPEC-MN-A", "a", [inst("RK-250", "sv")])], "SPEC-MN-A:a"), "SPEC-MN-A:a"));
    expect(zoneOf(s, "player2", "SPEC-MN-A:a")).toBe("battle");
    expect(zoneOf(s, "player2", "RK-250:sv")).toBe("discard");
    expect(s.players.player2.hand).toHaveLength(0);
  });

  it("XP-027 ダイノミッション: 重ねたユニットを手札に戻す効果でも、このカードを捨札にしてその場に留まる（出典: XP-027「重ねたユニットがユニットでなくなるとき、このカードを捨札にしてその場に留める」）", () => {
    const s = resolveAll(pick(orizuru([stackedOn("SPEC-MN-A", "a", [inst("XP-027", "dm")])], "SPEC-MN-A:a"), "SPEC-MN-A:a"));
    expect(zoneOf(s, "player2", "SPEC-MN-A:a")).toBe("battle");
    expect(zoneOf(s, "player2", "XP-027:dm")).toBe("discard");
  });

  it("RK-277 ン・ダグバ・ゼバ: 手札に戻す効果でも、重ねたウラ向きのカードを1枚選んで捨札にし、その場に留まる（出典: atwiki/page-1254「これがユニットでなくなるとき、これにウラ向きで重ねたカードをウラ向きのまま1枚選び捨札にして、これをその場に留める」）", () => {
    const dagba = stackedOn("RK-277", "dg", [{ ...inst("TST-OP", "f1"), faceDown: true }, { ...inst("TST-OP", "f2"), faceDown: true }]);
    let s = pick(orizuru([dagba], "RK-277:dg"), "RK-277:dg");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RK-277");
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    expect([...choiceIds(s)].sort()).toEqual(["TST-OP:f1", "TST-OP:f2"]);
    s = resolveAll(pick(s, "TST-OP:f2"));
    expect(zoneOf(s, "player2", "RK-277:dg")).toBe("battle");
    expect(zoneOf(s, "player2", "TST-OP:f2")).toBe("discard");
    expect(stackedIds(s, "RK-277:dg")).toEqual(["TST-OP:f1"]);
  });

  it("RK-277 ン・ダグバ・ゼバ: ウラ向きのカードが無ければ留まらず、手札に戻る", () => {
    const s = resolveAll(pick(orizuru([inst("RK-277", "dg")], "RK-277:dg"), "RK-277:dg"));
    expect(zoneOf(s, "player2", "RK-277:dg")).toBe("hand");
  });

  it("留まる効果のないユニットはこれまでどおり手札に戻り、下に重ねていたカードは捨札になる（手札のカードの下に残らない）", () => {
    const s = resolveAll(pick(orizuru([stackedOn("SPEC-MN-A", "a", [{ ...inst("TST-OP", "x"), faceDown: true }])], "SPEC-MN-A:a"), "SPEC-MN-A:a"));
    expect(zoneOf(s, "player2", "SPEC-MN-A:a")).toBe("hand");
    expect(zoneOf(s, "player2", "TST-OP:x")).toBe("discard");
    expect(s.players.player2.hand.find((c) => c.instanceId === "SPEC-MN-A:a")?.stackedCards).toBeUndefined();
  });
});

describe("山札に戻すときの「ユニットでなくなるとき」その場に留まる効果", () => {
  /** player1 の RS-489【宇宙忍法・箱次元】で、敵軍バトルエリアの2体を山札の下に戻す。 */
  const boxDimension = (a: CardInstance) =>
    resolveAll(
      enter(st({ player1: { battle: fillers(1), rush: [inst("RS-489", "zb")], deck: deckCards(5) }, player2: { battle: [a, inst("SPEC-MN-B", "b")], rush: [], deck: [inst("TST-OP", "edeck")] } }, [UNIT_A, UNIT_B]), "RS-489:zb"),
      ["SPEC-MN-A:a", "SPEC-MN-B:b"],
    );

  for (const id of ["RK-250", "XP-027"]) {
    it(`${id}: 重ねたユニットを山札に戻す効果でも、このカードを捨札にしてその場に留まる（もう1体は山札に戻る）`, () => {
      const s = boxDimension(stackedOn("SPEC-MN-A", "a", [inst(id, "sv")]));
      expect(zoneOf(s, "player2", "SPEC-MN-A:a")).toBe("battle");
      expect(zoneOf(s, "player2", `${id}:sv`)).toBe("discard");
      expect(zoneOf(s, "player2", "SPEC-MN-B:b")).toBe("deck");
    });
  }
});
