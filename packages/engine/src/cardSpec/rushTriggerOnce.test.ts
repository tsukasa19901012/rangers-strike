/**
 * 効果で出た・置き換えで出たユニットの「ラッシュしたとき」は1回だけ発動する。
 *
 * 2026-12-30: ゴーカイジャー5人（XG7-001〜005）の※と、RK-275 ゴ・ガドル・バ【ザバギンバシグラ】で出たユニットの「ラッシュしたとき」が2回発動していた。
 * ルール: R-REPL-04（置き換えで場に出ることはラッシュに含まれる）。「ラッシュしたとき」は1回のラッシュにつき1回。
 * 全カードは sweep/rushTriggerOnceRest.part1〜2。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { choiceIds, confirm, enter, faceUp, inst, pick, powerCards, releasedCat, rushBoard, rushFromHand, settle, skip, st, sUnit, vehicleCard, zoneOf } from "./XG3-063-083.helpers";
import { ridesOn } from "./XG2-021-041.helpers";

const VEHICLE = vehicleCard("SPEC-V", {});
const EXTRA = [VEHICLE];
const vehicles = (): CardInstance[] => ["v1", "v2", "v3"].map((k) => inst("SPEC-V", k));
/** そのユニットが乗っているビークル（印の付き方は2通りある。player の mountedOn と、カードの mountedOnInstanceId）。 */
const mounted = (s: GameState, pid: "player1" | "player2", id: string) => vehicles().map((v) => v.instanceId).filter((v) => ridesOn(s, pid, id, v))[0];

/** ゴーカイジャーと、置き換えで出せる同じ色のギンガマン（※これをラッシュしたとき、ライドされていない自軍ビークルを1体選び、これの下に重ねてもよい）。 */
const PAIRS = [
  ["XG7-001", "ゴーカイピンク", "XG4-014"],
  ["XG7-002", "ゴーカイグリーン", "XG4-013"],
  ["XG7-003", "ゴーカイレッド", "XG2-025"],
  ["XG7-004", "ゴーカイブルー", "XG2-026"],
  ["XG7-005", "ゴーカイイエロー", "XG2-027"],
] as const;

describe("ゴーカイジャーの※: 置き換えで出たユニットの「ラッシュしたとき」は1回だけ", () => {
  const swapped = (red: string, ginga: string, p1: Partial<GameState["players"]["player1"]> = {}) => {
    const r = rushFromHand(
      rushBoard({ hand: [inst(red, "g")], command: releasedCat("OT", 1), power: [faceUp(ginga, "r"), ...powerCards(8)], rush: vehicles(), ...p1 }, {}, EXTRA),
      "player1",
      `${red}:g`,
    );
    expect(r.ok, r.error).toBe(true);
    return r.state;
  };

  for (const [id, name, ginga] of PAIRS) {
    it(`${id} ${name} × ${ginga}: ビークルを重ねるかを1回だけ聞く`, () => {
      let s = pick(swapped(id, ginga), `${ginga}:r`);
      expect(zoneOf(s, "player1", `${ginga}:r`)).toBe("rush");
      expect(s.pendingEffectChoice?.sourceCardId).toBe(ginga);
      expect(choiceIds(s)).toEqual(["SPEC-V:v1", "SPEC-V:v2", "SPEC-V:v3"]);
      s = pick(s, "SPEC-V:v2");
      expect(s.pendingEffectChoice).toBeFalsy();
      expect(mounted(s, "player1", `${ginga}:r`)).toBe("SPEC-V:v2");
      expect(s.effectRushTriggerQueue ?? []).toEqual([]);
    });

    it(`${id} ${name} × ${ginga}: 見送ったら、もう一度は聞かない`, () => {
      const s = skip(pick(swapped(id, ginga), `${ginga}:r`));
      expect(s.pendingEffectChoice).toBeFalsy();
      expect(mounted(s, "player1", `${ginga}:r`)).toBeUndefined();
    });

    it(`${id} ${name}: 相手の RS-318 ドギー・クルーガー【出動指令】は、置き換えで出たユニットについて1回だけ聞く`, () => {
      const da = sUnit("SPEC-DA-COLOR", { category: "DA", bp: 1000, features: ["ピンク", "グリーン", "レッド", "ブルー", "イエロー"] });
      const r = rushFromHand(
        rushBoard({ hand: [inst(id, "g")], command: releasedCat("OT", 1), power: [faceUp(da.id, "r"), ...powerCards(8)] }, { rush: [inst("RS-318", "dg")], deck: [inst("RS-106", "t1"), inst("RS-106", "t2")] }, [da]),
        "player1",
        `${id}:g`,
      );
      let s = pick(r.state, `${da.id}:r`);
      let asked = 0;
      for (let i = 0; i < 8 && s.pendingEffectChoice; i++) {
        if (s.pendingEffectChoice.sourceCardId === "RS-318") asked += 1;
        s = skip(s);
      }
      expect(asked).toBe(1);
      expect(s.effectRushTriggerQueue ?? []).toEqual([]);
    });

    for (const order of ["super_radar", `${id}:g`]) {
      it(`${id} ${name}: 超電子レーダー（${order === "super_radar" ? "レーダー" : "置き換え"}が先）は、${name}の分と置き換えの分で2枚だけ戻す`, () => {
        let s = pick(swapped(id, ginga, { rush: [], operation: [inst("RS-124", "radar")] }), order);
        const powerBefore = 9;
        for (let i = 0; i < 12 && s.pendingEffectChoice; i++) {
          const pc = s.pendingEffectChoice;
          s = pc.effectId === "xg7_gokai_swap" ? pick(s, `${ginga}:r`) : pick(s, choiceIds(s).find((x) => x.startsWith("TST-P")) ?? "super_radar");
        }
        expect(s.pendingEffectChoice).toBeFalsy();
        expect(s.players.player1.hand).toHaveLength(2);
        expect(s.players.player1.power).toHaveLength(powerBefore - 2);
      });
    }
  }
});

describe("RK-275 ゴ・ガドル・バ【ザバギンバシグラ】で出たユニットの「ラッシュしたとき」は1回だけ", () => {
  const picked = () =>
    pick(
      enter(st({ phase: "battle", player1: { rush: [inst("RK-275", "gd")] }, player2: { power: [faceUp("XG2-025", "r"), ...powerCards(3, "ep")], rush: vehicles() } }, EXTRA), "RK-275:gd"),
      "XG2-025:r",
    );

  for (const put of [true, false]) {
    it(`相手がパワーゾーンに置くかを決めたあとで、1回だけ聞く（${put ? "置く" : "置かない"}）`, () => {
      let s = picked();
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RK-275");
      expect(s.pendingEffectChoice?.playerId).toBe("player2");
      s = put ? confirm(s) : skip(s);
      expect(s.pendingEffectChoice?.sourceCardId).toBe("XG2-025");
      expect(s.pendingEffectChoice?.playerId).toBe("player2");
      s = settle(pick(s, "SPEC-V:v2"));
      expect(mounted(s, "player2", "XG2-025:r")).toBe("SPEC-V:v2");
      expect(s.pendingEffectChoice).toBeFalsy();
      expect(s.effectRushTriggerQueue ?? []).toEqual([]);
    });
  }
});
