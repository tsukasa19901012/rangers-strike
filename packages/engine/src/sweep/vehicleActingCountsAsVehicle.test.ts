/**
 * ビークルとして扱うユニットのカード（ホールド状態の RK-280・RK-281・XG2-082）を、「ビークル」を選ぶ・数える効果が
 * ビークルとして扱う（2026-12-18 利用者の依頼「別PRで直して」。PR #242 の全カード比較で見つかった11枚）。
 * 盤面 A（ホールド状態の RK-281・RK-280・XG2-082）と盤面 B（同じ場所に本物のビークル RK-045・RS-570）で同じ結果になる。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { checkActivations, checkOnRush, checkEnterBattle } from "./effectBoard";
import { checkAttack } from "./triggerBoard";
import { getDefinition } from "../core/catalog";
import { allFieldCards } from "./effectBoard";
import { actingEquivDiffs, mkTweak } from "./vehicleActingEquiv";

const VEHICLE_SIDE_CARDS = ["RK-180", "RK-324", "RM-026", "RS-387", "XG2-025", "XG2-026", "XG2-027", "XG2-072", "XG4-013", "XG4-014", "XG6-037"];
const def = (id: string) => allFieldCards.find((d) => d.id === id) ?? getDefinition({}, id)!;
const zoneOf = (s: GameState | undefined, pid: "player1" | "player2", id: string) => {
  const p = s!.players[pid];
  for (const z of ["hand", "deck", "battle", "rush", "power", "command", "discard", "removed"] as const) {
    if (p[z].some((c) => c.instanceId === id)) return z;
    if (p[z].some((c) => (c.stackedCards ?? []).some((x) => x.instanceId === id))) return `${z}:stacked`;
  }
  return "none";
};

describe("「ビークル」を選ぶ・数える効果は、ビークルとして扱っているユニットのカードもビークルとして扱う", () => {
  it("11枚とも、ホールド状態の RK-280・RK-281・XG2-082 の盤面と本物のビークルの盤面で結果が同じ", async () => {
    const diffs = await actingEquivDiffs(1, 1, new Set(VEHICLE_SIDE_CARDS));
    expect(diffs).toEqual([]);
  }, 120_000);

  it("RS-387【緊急車両誘導】: ライドされていないホールド状態の RK-280（Sビークル）は両軍とも山札の下に戻る。XG2-082（Lビークル）は残る", () => {
    const r = checkOnRush(def("RS-387"), "first", undefined, mkTweak("a", false));
    expect(zoneOf(r.state, "player1", "X~Vor")).toBe("deck");
    expect(zoneOf(r.state, "player2", "X~Ver")).toBe("deck");
    expect(zoneOf(r.state, "player1", "X~Vol")).toBe("rush");
    expect(r.state!.players.player1.deck.find((c) => c.instanceId === "X~Vor")?.commandHeld).toBeFalsy();
  });

  it("XG2-072 トライゴウラム: 追加条件「自軍ビークル1体」にホールド状態の RK-280 を使ってラッシュできる", () => {
    const r = checkOnRush(def("XG2-072"), "first", undefined, mkTweak("a", false));
    expect(r.kind).not.toBe("not-offered");
    expect(r.kind).not.toBe("error");
  });

  it("RK-324 ブロンブースター: 追加条件「自軍ビークル1体を捨札にする」にホールド状態の RK-280 を使ってラッシュできる", () => {
    const r = checkOnRush(def("RK-324"), "first", undefined, mkTweak("a", false));
    expect(r.kind).not.toBe("not-offered");
    expect(r.kind).not.toBe("error");
  });

  it("RM-026【収容】: 自軍バトルエリアのホールド状態の RK-281 をビークルとして選び、パワーゾーンに送れる", () => {
    const r = checkEnterBattle(def("RM-026"), "first", undefined, mkTweak("a", false));
    expect(zoneOf(r.state, "player1", "X~Vob")).toBe("power");
  });

  it("XG2-025 ギンガレッド: ライドされていないホールド状態の RK-280 を自軍ビークルとして下に重ねられる", () => {
    const r = checkOnRush(def("XG2-025"), "first", undefined, mkTweak("a", false));
    expect([zoneOf(r.state, "player1", "X~Vor"), zoneOf(r.state, "player1", "X~Vol")]).toContain("rush:stacked");
  });

  it("XG6-037【振り切るぜ】: ホールド状態の RK-280・RK-281 を S ビークルとして選べる（起動できる）", () => {
    const a = checkActivations(def("XG6-037"), "first", mkTweak("a", false)).map((x) => x.where);
    const b = checkActivations(def("XG6-037"), "first", mkTweak("b", false)).map((x) => x.where);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
  });

  it("RK-180【神出鬼没】: 敵軍ラッシュエリアのライドされていないホールド状態の RK-280 に、敵軍 S ユニットをライドさせる", () => {
    const r = checkAttack(def("RK-180"), "first", mkTweak("a", true));
    const rider = r.state!.players.player2.rush.find((c) => c.mountedOnInstanceId === "X~Ver");
    expect(rider).toBeDefined();
  });
});
