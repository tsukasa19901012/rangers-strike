/**
 * ライドして出て、ライドオフするかを選んだ後（並び順が確定した後）に NC を判定する。
 * ルール: R-BA-01「並び順はライドオフするかしないかを選んだ後で確定する」、grnrngr/faq-rider-1 RK-017 Q3
 * 「RCの効果やNC（ナンバーコンビネーション）の効果は、バトルエリアでのユニットの並び順が確定してから発動します」、
 * R-KW-RIDE-05「ライドオフしたユニットはビークルの次に並び」。
 * X #レンストアプリ改善 の報告（2026-12-12）: コマンドアタッカーにライドしたファイヤーを4番目に出してライドオフし、
 * 5番目に並んだのに NC が出なかった。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState } from "./types/game";
import {
  PLAIN_VEHICLE,
  battleBoard,
  choiceIds,
  pick,
  resolveAll,
  enterSeq,
  fill,
  inst,
  mount,
  rideOff,
  rideOffOffered,
  spOf,
} from "./cardSpec/PROMO2-SX-SR.helpers";

/** 特徴「車両」だけを持つ効果なしの S ビークル。 */
const CAR = { ...PLAIN_VEHICLE, id: "SPEC-CAR", name: "SPEC-CAR", features: ["車両"] } as unknown as CardDefinition;
const board = (p1: Partial<GameState["players"]["player1"]> = {}, p2: Partial<GameState["players"]["player2"]> = {}) =>
  battleBoard([PLAIN_VEHICLE, CAR], p1, p2);

/** 自軍バトルエリアに3体並べ、ラッシュエリアにファイヤーとコマンドアタッカーを置く。 */
function fireAt4th(): GameState {
  let s = board({ rush: [...fill(3), inst("XG1-089", "fire"), inst("RS-393", "ca")] });
  s = enterSeq(s, fill(3).map((c) => c.instanceId));
  return mount(s, "XG1-089:fire", "RS-393:ca");
}

describe("ライドオフ後の並び順で NC を判定する", () => {
  it("XG1-089 ファイヤー（CN5）: RS-393 にライドして4番目に出てもまだ NC は出ず、ライドオフの選択が開く", () => {
    const s = fireAt4th();
    expect(rideOffOffered(s)).toBe(true);
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("XG1-089");
    expect(spOf(s, "player1", "XG1-089:fire")).not.toBe(1);
  });

  it("XG1-089 ファイヤー（CN5）: ライドオフして5番目に並ぶと NC【警視庁特別救急警察隊】で「SP1」になる", () => {
    const s = rideOff(fireAt4th(), true);
    expect(s.players.player1.battle.map((c) => c.instanceId).slice(-2)).toEqual(["RS-393:ca", "XG1-089:fire"]);
    expect(spOf(s, "player1", "XG1-089:fire")).toBe(1);
  });

  it("XG1-089 ファイヤー（CN5）: ライドしたまま進むと4番目のまま（ナンバーは【アタッカーポッド】で2）なので NC は出ない", () => {
    const s = rideOff(fireAt4th(), false);
    expect(spOf(s, "player1", "XG1-089:fire")).not.toBe(1);
    // ライドしたまま進んだ後は、もうライドオフの選択は開かない。
    expect(rideOffOffered(s)).toBe(false);
  });
});

describe("ライドオフ後の NC: 横展開（ナンバーに数字を持ち、ライドできるユニット）", () => {
  /** 敵軍バトルエリアにライドされたビークル（SX-004 の対象）。 */
  const enemy = (): Partial<GameState["players"]["player2"]> => ({
    battle: [inst("SPEC-VEHICLE", "v1"), { ...inst("TST-UNIT-0", "r1"), mountedOnInstanceId: "SPEC-VEHICLE:v1" }],
  });
  /** SX-004 ハイパーゴーオンレッド（CN4）を、自軍3体の次に SPEC-CAR にライドして出す（ビークルと合わせて4番目）。 */
  function sx004At4th(): GameState {
    let s = board({ rush: [...fill(3), inst("SX-004", "hr"), inst("SPEC-CAR", "car")] }, enemy());
    s = enterSeq(s, fill(3).map((c) => c.instanceId));
    return mount(s, "SX-004:hr", "SPEC-CAR:car");
  }

  it("SX-004（CN4）: ライドしたまま進むと、ビークルと合わせた4番目で NC【音速の赤き侍】が発動し、選んだ後にライドオフの選択は出直さない", () => {
    let s = sx004At4th();
    expect(rideOffOffered(s)).toBe(true);
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("SX-004");
    s = rideOff(s, false);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("SX-004");
    expect(choiceIds(s)).toEqual(["SPEC-VEHICLE:v1"]);
    s = resolveAll(pick(s, "SPEC-VEHICLE:v1"));
    expect(spOf(s, "player1", "SX-004:hr")).toBe(1);
    expect(rideOffOffered(s)).toBe(false);
    expect(s.players.player1.battle.find((c) => c.instanceId === "SX-004:hr")?.mountedOnInstanceId).toBe("SPEC-CAR:car");
  });

  it("SX-004（CN4）: ライドオフして5番目に並ぶと「ライドオフしたときナンバーに関係なく」で1回だけ発動する（ナンバーの NC と重ねて2回は出ない）", () => {
    let s = rideOff(sx004At4th(), true);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("SX-004");
    s = resolveAll(pick(s, "SPEC-VEHICLE:v1"));
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("SX-004");
    expect(spOf(s, "player1", "SX-004:hr")).toBe(1);
  });

  it("SX-004（CN4）: 自軍2体の次にライドして3番目に出てライドオフすると4番目に並び、発動は1回だけ", () => {
    let s = board({ rush: [...fill(2), inst("SX-004", "hr"), inst("SPEC-CAR", "car")] }, enemy());
    s = enterSeq(s, fill(2).map((c) => c.instanceId));
    s = rideOff(mount(s, "SX-004:hr", "SPEC-CAR:car"), true);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("SX-004");
    s = resolveAll(pick(s, "SPEC-VEHICLE:v1"));
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("SX-004");
  });
});
