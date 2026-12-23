/**
 * 同じカードが2枚あるとき、効果は1枚ごとに働く（2026-12-23 全カード確認）。
 *
 * カードごとのテストは1枚だけで確かめていて、「場から最初の1枚を探す」書き方のために2枚目が働かないのを見ていなかった。
 * 全カード別テストの操作に2枚目を足して発動の回数と BP を比べ、増えなかったカードを文面と照らして残したものをここに並べる。
 * - 誘発: R-TIME-05「同一タイミングに同名カードを含め複数の効果を発動できる」・R-TIME-03（先に全部発動を宣言してから解決する）
 * - 継続: R-CONT-01「同じ常駐効果・継続効果は枚数分重複する」
 */
import { describe, expect, it } from "vitest";
import { bp, k, many, op, S, u, type Side } from "../sweep/xgBoard";
import type { CardInstance, GameState } from "../types/game";
import { act, attack, attackedInEnemyTurn, attackUntilRegister, canSkip, choiceIds, deckCards, inst, lastBattleBps, legal, powerCards, releasedCat, releasedN, rushFromHand, sUnit, settle, st, useCard, zoneIds, zoneOf } from "./RK1-001-021.helpers";

type P = Partial<GameState["players"]["player1"]>;
const riding = (vehicle: CardInstance, rider: CardInstance) => [vehicle, { ...rider, mountedOnInstanceId: vehicle.instanceId }];
const two = (id: string) => [inst(id, "a"), inst(id, "b")];

/** 選択を先頭の候補（prefer にあればそれ。decline なら見送り）で最後まで進め、出どころの並びと最後の盤面を返す。 */
function run(s: GameState, prefer: string[] = [], decline = false): { from: string[]; s: GameState } {
  const from: string[] = [];
  for (let i = 0; i < 30 && s.pendingEffectChoice; i++) {
    const e = s.pendingEffectChoice;
    from.push(e.sourceCardId);
    if (decline && canSkip(s)) s = act(s, { type: "skip_effect_choice", playerId: e.playerId });
    else if (e.kind === "confirm" && e.validInstanceIds.length === 0) s = act(s, { type: "confirm_effect_choice", playerId: e.playerId });
    else s = act(s, { type: "resolve_effect_choice", playerId: e.playerId, instanceId: prefer.find((p) => choiceIds(s).includes(p)) ?? choiceIds(s)[0]! });
  }
  return { from, s: settle(s) };
}
const times = (r: { from: string[] }, id: string) => r.from.filter((x) => x === id).length;

describe("同じカードが2枚あるとき、誘発する効果は1枚ごとに発動する（R-TIME-05）", () => {
  /** BK-002 ダブルタイフーン（手札から使うオペレーション）を使い終えたところ。 */
  const vehicles = (id: string, p2: P) =>
    run(
      useCard(
        st({
          phase: "rush",
          player1: { hand: [inst("BK-002", "op")], rush: [...riding(inst(id, "v1"), inst("TST-UNIT-0", "r1")), ...riding(inst(id, "v2"), inst("TST-UNIT-0", "r2"))], command: releasedCat("ET", 1), power: powerCards(4), deck: deckCards(6) },
          player2: { deck: deckCards(4, "e"), ...p2 },
        }),
        "player1",
        "BK-002:op",
      ),
    );

  it("RK-129 ブルースペイダー: 手札から1枚捨札に置かれるたび、ライドした2台がそれぞれホールド状態の敵軍ユニットを1体撃破する", () => {
    const r = vehicles("RK-129", { rush: ["h1", "h2", "h3"].map((x) => ({ ...inst("TST-UNIT-0", x), commandHeld: true })) });
    expect(times(r, "RK-129")).toBe(2);
    expect(zoneIds(r.s, "player2", "discard")).toHaveLength(2);
  });

  it("XG1-063 シャドーチェイサー: 同じく、2台がそれぞれ敵軍コマンドを1つホールドする", () => {
    const r = vehicles("XG1-063", { command: releasedCat("WB", 3, "ec") });
    expect(times(r, "XG1-063")).toBe(2);
    expect(r.s.players.player2.command.filter((c) => c.commandHeld)).toHaveLength(2);
  });

  it("XG5-057 レッドランバス: 同じ文面の誘発なので、2台がそれぞれ発動する", () => {
    expect(times(vehicles("XG5-057", { discard: [inst("BK-002", "x1"), inst("BK-002", "x2")] }), "XG5-057")).toBe(2);
  });

  it("RS-452 テトラボーイ: BP6000 以上の敵軍ユニットが出たとき、2体とも戻せる（1体だけ戻すこともできる）", () => {
    const s = act(
      st({ activePlayer: "player2", player1: { battle: two("RS-452"), deck: deckCards(3) }, player2: { rush: [inst("SPEC-B6", "e")], deck: deckCards(3, "e") } }, [sUnit("SPEC-B6", { bp: 6000 })]),
      { type: "move_to_battle", playerId: "player2", instanceId: "SPEC-B6:e" },
    );
    expect(zoneIds(run(s).s, "player1", "rush")).toEqual(["RS-452:a", "RS-452:b"]);
    const one = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "RS-452:b" });
    expect(choiceIds(one)).toEqual(["RS-452:a"]);
    expect(zoneIds(run(one, [], true).s, "player1", "battle")).toEqual(["RS-452:a"]);
  });

  /** コマンドを1つホールドして手札の id をラッシュする。同じカードが手札にあと3枚ある。 */
  const rushOne = (id: string, side: P, copies = 3) =>
    rushFromHand(st({ phase: "rush", player1: { hand: Array.from({ length: copies + 1 }, (_, i) => inst(id, `u${i}`)), command: releasedN(1, id === "RS-668" ? "TST-OP-OT" : "TST-OP"), power: powerCards(3), deck: deckCards(6), ...side } }), "player1", `${id}:u0`).state;

  it("RS-296 バラクティカ: 航空機をラッシュしたとき、2体がそれぞれ同じカード名のカードを1枚出す", () => {
    const r = run(rushOne("RS-668", { rush: two("RS-296") }));
    expect(times(r, "RS-296")).toBe(2);
    expect(zoneIds(r.s, "player1", "hand")).toHaveLength(1);
    // 手札に1枚しかなければ、2体目は選ぶカードがない。
    expect(times(run(rushOne("RS-668", { rush: two("RS-296") }, 1)), "RS-296")).toBe(1);
  });

  it("RS-180 ライドラプター: コマンドをホールドして S ユニットをラッシュしたとき、2枚がそれぞれ手札の WB の S ユニットをラッシュする", () => {
    const r = run(rushOne("TST-UNIT-0", { operation: two("RS-180") }));
    expect(times(r, "RS-180")).toBe(2);
    expect(zoneIds(r.s, "player1", "rush")).toHaveLength(3);
    expect(zoneIds(r.s, "player1", "hand")).toHaveLength(1);
    // 1枚目を見送っても、2枚目は発動できる。
    expect(times(run(rushOne("TST-UNIT-0", { operation: two("RS-180") }), [], true), "RS-180")).toBe(2);
    // 1枚なら1回だけ。
    expect(times(run(rushOne("TST-UNIT-0", { operation: [inst("RS-180", "a")] })), "RS-180")).toBe(1);
  });

  it("RS-299 VRVマスター: 2体がそれぞれ山札の上から1枚をオモテにする", () => {
    const s = st({ phase: "rush", player1: { rush: two("RS-299"), hand: [inst("TST-UNIT-0", "u")], command: releasedN(1), power: powerCards(3), deck: [inst("SPEC-MM", "t1"), inst("SPEC-MM", "t2"), ...deckCards(3)] } }, [sUnit("SPEC-MM", { size: "M", features: ["メカ"] })]);
    expect(zoneIds(run(rushFromHand(s, "player1", "TST-UNIT-0:u").state).s, "player1", "hand")).toEqual(["SPEC-MM:t1", "SPEC-MM:t2"]);
  });

  it("RK-283 ボルキャンサー: 2体なら、自分も相手も2枚ずつ捨札にする", () => {
    const r = run(
      attackedInEnemyTurn({ battle: [inst("SPEC-MIRROR3", "mr")], rush: two("RK-283"), command: [inst("SPEC-C3", "c1"), inst("SPEC-C3", "c2"), inst("SPEC-C3", "c3")] }, "SPEC-MIRROR3:mr", { command: [inst("SPEC-C3", "e1"), inst("SPEC-C3", "e2"), inst("SPEC-C3", "e3")] }, "TST-UNIT-7:atk", [
        sUnit("SPEC-MIRROR3", { powerCost: 3, features: ["ミラーライダー"] }),
        sUnit("SPEC-C3", { powerCost: 3 }),
      ]),
    );
    expect(zoneIds(r.s, "player1", "command")).toHaveLength(1);
    expect(zoneIds(r.s, "player2", "command")).toHaveLength(1);
  });

  for (const id of ["XG1-038", "XP-012"]) {
    it(`${id} シンケンゴールド: 2体とも【サカナマル】を発動できる。1体目を見送っても、1体目で相手のユニットが撃破されても、2体目を尋ねる`, () => {
      const enters = (hand: CardInstance[]) =>
        act(st({ activePlayer: "player2", phase: "battle", player1: { rush: two(id), hand, deck: deckCards(4) }, player2: { rush: [inst("RS-674", "e")], deck: deckCards(3, "e") } }), { type: "move_to_battle", playerId: "player2", instanceId: "RS-674:e" });
      const both = run(enters([inst("TST-OP", "h1"), inst("TST-OP", "h2")]));
      expect(zoneIds(both.s, "player1", "battle")).toEqual([`${id}:a`, `${id}:b`]);
      expect(zoneOf(both.s, "player2", "RS-674:e")).toBe("battle");
      expect(run(enters([]), [], true).from).toEqual([id, id]);
      // RS-676 シンケンピンク（ピンク／女／侍）を捨てると「侍」の1つだけ同じ → 撃破。2体目は出てドローするだけ。
      const killed = run(enters([inst("RS-676", "x")]), ["RS-676:x"]);
      expect(zoneOf(killed.s, "player2", "RS-674:e")).toBe("discard");
      expect(zoneIds(killed.s, "player1", "battle")).toEqual([`${id}:a`, `${id}:b`]);
    });
  }

  it("XP-028 ワンダーゴセイグレート: 手札の2枚とも、コマンドを2つずつホールドして出せる（足りなければ1枚だけ）", () => {
    const used = (n: number) =>
      run(
        useCard(
          st({ phase: "rush", activePlayer: "player2", player1: { hand: two("XP-028"), command: [...releasedCat("MA", n), ...releasedCat("WB", n)], deck: deckCards(3) }, player2: { hand: [inst("BK-002", "op")], command: releasedCat("ET", 1), power: powerCards(4), deck: deckCards(6, "e") } }),
          "player2",
          "BK-002:op",
        ),
      ).s;
    expect(zoneIds(used(2), "player1", "rush")).toHaveLength(2);
    expect(zoneIds(used(1), "player1", "rush")).toHaveLength(1);
  });

  it("XG4-053 仮面ライダーアギトSHF: 手札の2枚とも、MA のコマンドを1つずつホールドして出せる（足りなければ1枚だけ）", () => {
    const lost = (n: number) =>
      run(attackedInEnemyTurn({ battle: [inst("SPEC-RIDER", "r")], hand: two("XG4-053"), command: releasedCat("MA", n), deck: deckCards(5) }, "SPEC-RIDER:r", {}, "TST-UNIT-7:atk", [sUnit("SPEC-RIDER", { features: ["仮面ライダー"] })])).s;
    expect(zoneIds(lost(2), "player1", "rush")).toEqual(["XG4-053:a", "XG4-053:b"]);
    expect(lost(2).players.player1.command.every((c) => c.commandHeld)).toBe(true);
    expect(zoneIds(lost(1), "player1", "rush")).toHaveLength(1);
  });

  it("XG2-090 レゾン: 2台あれば、ホールド状態になったユニットを1台目に乗せなくても、2台目に乗せるか選べる", () => {
    const s = attackUntilRegister({ battle: [...two("XG2-090"), inst("XG2-089", "jb")] }, "XG2-089:jb");
    const held = act(s, legal(s).find((a) => a.type === "use_register" && a.playerId === "player1")!);
    expect(run(held, [], true).from).toEqual(["XG2-090", "XG2-090"]);
    const rode = run(held);
    expect(rode.from).toEqual(["XG2-090"]);
    expect(zoneOf(rode.s, "player1", "XG2-089:jb")).toBe("rush");
  });

  for (const [id, name, enemy] of [["XG1-055", "マンティスロード", "RS-327"], ["XG3-088", "変幻鎧将ビーザック", "RS-628"]] as const) {
    it(`${id} ${name}: 敵軍ユニットがラッシュされたとき、手札の2枚とも DA のコマンドを1つずつホールドして出せる（足りなければ1枚だけ。見送ればもう尋ねない）`, () => {
      const rushed = (n: number) => {
        const r = rushFromHand(
          st({ phase: "rush", activePlayer: "player2", player1: { hand: two(id), command: releasedCat("DA", n), deck: deckCards(5) }, player2: { hand: [inst(enemy, "e")], discard: [inst("RS-115", "u")], command: [...releasedCat("MA", 3), ...releasedCat("ET", 1)], power: powerCards(9), deck: deckCards(5, "e") } }),
          "player2",
          `${enemy}:e`,
        );
        expect(r.ok, r.error).toBe(true);
        return r.state;
      };
      expect(zoneIds(run(rushed(2)).s, "player1", "rush")).toEqual([`${id}:a`, `${id}:b`]);
      expect(zoneIds(run(rushed(1)).s, "player1", "rush")).toEqual([`${id}:a`]);
      expect(times(run(rushed(2), [], true), id)).toBe(1);
    });
  }
});

describe("同じカードが2枚あるとき、BP の増減は枚数分重複する（R-CONT-01）", () => {
  type Row = [id: string, zone: "rush" | "battle" | "operation", target: CardInstance, perCopy: number, enemyTarget?: boolean, extra?: Side];
  const kyoryu = (over = {}) => u({ features: ["恐竜"], bp: 3000, ...over });
  const beast = u({ features: ["獣"], size: "M", bp: 3000 });
  const STATIC: Row[] = [
    ["RK-046", "battle", u({ bp: 3000 }), -500, true],
    ["RK-099", "rush", u({ features: ["怪人"], bp: 3000 }), 1000],
    ["RS-289", "rush", kyoryu(), 1000],
    ["XP-023", "rush", kyoryu(), 1000],
    ["RS-430", "rush", u({ powerCost: 4, bp: 3000 }), 2000],
    ["RS-560", "rush", beast, 1000, false, { discard: [{ ...beast, instanceId: "copy" }] }],
    ["XG2-031", "rush", u({ features: ["警察"], bp: 3000 }), 1000],
    ["XG4-087", "rush", u({ bp: 3000 }), -500, true],
    ["XP-020", "operation", u({ category: ["WB", "MA"], bp: 3000 }), 1000, true],
    ["XG6-041", "rush", u({ name: "ABC", bp: 3000 }), -1000, true],
  ];
  for (const [id, zone, target, per, enemy, extra] of STATIC) {
    it(`${id}: 1枚で ${per}、2枚で ${per * 2}`, () => {
      const board = (n: number) => {
        const cards = many(n, () => k(id));
        const me: Side = { ...extra, [zone]: cards };
        return enemy ? S(me, { battle: [target] }) : S({ ...me, battle: [...(me.battle ?? []), target] });
      };
      const [none, one, both] = [0, 1, 2].map((n) => bp(board(n), target)) as [number, number, number];
      expect([one - none, both - none]).toEqual([per, per * 2]);
    });
  }

  it("XG2-058 タイガーアンデッド: 「この効果は重複しない」ので、捨札に2枚あっても +1000", () => {
    const rengel = u({ name: "仮面ライダーレンゲル", bp: 3000 });
    expect([0, 1, 2].map((n) => bp(S({ battle: [rengel], discard: many(n, () => k("XG2-058")) }), rengel))).toEqual([3000, 4000, 4000]);
  });

  /** アタックしたとき・されたときの増減。自軍の target が敵軍の相手役とバトルした BP を読む。 */
  const BATTLE: [id: string, zone: "rush" | "battle" | "discard", target: CardInstance, role: "attack" | "attacked", perCopy: number, extra?: Side][] = [
    ["RM-030", "rush", u({ category: "OT", size: "L", bp: 3000 }), "attacked", 2000],
    ["RS-496", "rush", u({ features: ["スワット"], bp: 3000 }), "attacked", 3000],
    ["XP-010", "rush", u({ features: ["スワット"], bp: 3000 }), "attacked", 3000],
    ["XG2-007", "rush", u({ category: ["WB", "MA"], size: "M", bp: 3000 }), "attacked", 3000, { command: [op({ category: ["WB", "MA"] })] }],
    ["XG2-083", "rush", u({ features: ["宇宙刑事"], bp: 3000 }), "attacked", 1000],
    ["XG4-007", "rush", kyoryu(), "attack", 2000],
    ["XG7-007", "discard", kyoryu({ size: "M" }), "attack", 1000],
  ];
  for (const [id, zone, target, role, per, extra] of BATTLE) {
    it(`${id}: ${role === "attack" ? "アタックするとき" : "アタックされるとき"}、1枚で ${per}、2枚で ${per * 2}`, () => {
      const fought = (n: number) => {
        const foe = u({ bp: 20000 });
        const me: Side = { ...extra, battle: [target], [zone]: many(n, () => k(id)) };
        const s = role === "attack" ? attack(S(me, { battle: [foe] }), target.instanceId, foe.instanceId) : attack(S(me, { battle: [foe] }, { turn: "敵軍" }), foe.instanceId, target.instanceId, "player2");
        const bps = lastBattleBps(run(settle(s)).s)!;
        return role === "attack" ? bps.attacker : bps.defender;
      };
      const [none, one, both] = [0, 1, 2].map(fought) as [number, number, number];
      expect([one - none, both - none]).toEqual([per, per * 2]);
    });
  }
});
