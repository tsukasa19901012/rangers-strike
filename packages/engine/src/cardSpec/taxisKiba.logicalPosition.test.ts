/**
 * タクスとキバ(XG5-074)の「SP1/3」の位置は、バトルエリアの並び（ライド中のビークルとライダーは1つの並び）で数える。
 * 出典: R-KW-TAKUS-01（タクス）、atwiki/page-2245（XG5-074【ファンガイアの王】「本来のSPが空欄なら「SP1/3」になる」）、
 * R-KW-CROSS-01（左側のクロスで分数 SP の分母は X 少なくなる）、rules/battleLine.ts（ライド中は1コンボ枠）。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { endPhase, fill, inst, powerCards, releasedCat, resolveAll, rushBoard, settle, spOf, st, sUnit, tryAct } from "./XG5-061-080.helpers";

const DA_NOSP = sUnit("SPEC-DA-NOSP", { category: "DA", bp: 1000, sp: undefined, powerCost: 2 });
const EXTRA = [DA_NOSP];

/** XG5-080 マシンディケイダーに TST-UNIT-0 がライドしている1つの並び。 */
const riddenPair = (suffix: string): CardInstance[] => {
  const vehicle = inst("XG5-080", `md${suffix}`);
  return [vehicle, { ...inst("TST-UNIT-0", `r${suffix}`), mountedOnInstanceId: vehicle.instanceId }];
};

describe("タクス: ライド中の並びがあっても位置を数え違えない", () => {
  it("1番目がライド中の並びで、2番目のニンジャホワイト(RS-458 タクスMA)の次に並ぶ MA の S ユニットは「SP1」", () => {
    const s = st({ player1: { battle: [...riddenPair("a"), inst("RS-458", "tx"), inst("RS-455", "next")] } });
    expect(spOf(s, "player1", "RS-455:next")).toBe(1);
  });

  it("ライド中の並びが2番目にあり、そのライダーがタクスMAを持てば、次の MA の S ユニットは「SP1」", () => {
    const vehicle = inst("XG5-080", "md");
    const s = st({ player1: { battle: [inst("TST-UNIT-0", "f0"), vehicle, { ...inst("RS-458", "tx"), mountedOnInstanceId: vehicle.instanceId }, inst("RS-455", "next")] } });
    expect(spOf(s, "player1", "RS-455:next")).toBe(1);
  });

  it("対照: タクスの持ち主が3番目の並びなら SP は付かない", () => {
    const s = st({ player1: { battle: [...riddenPair("a"), inst("TST-UNIT-0", "f0"), inst("RS-458", "tx"), inst("RS-455", "next")] } });
    expect(spOf(s, "player1", "RS-455:next")).toBe(0);
  });
});

describe("XG5-074 キバ【ファンガイアの王】の「SP1/3」", () => {
  /** キバをホールドして DA のユニットをラッシュし、バトルフェイズにする。 */
  const rushedWithKiva = (): GameState => {
    const s0 = rushBoard({ hand: [inst("SPEC-DA-NOSP", "u")], rush: [inst("XG5-074", "kv"), ...fill(2)], command: releasedCat("DA", 1), power: powerCards(3) }, {}, EXTRA);
    const start = tryAct(s0, { type: "initiate_command_payment", playerId: "player1", kind: "category_use", sourceInstanceId: "SPEC-DA-NOSP:u" } as never);
    expect(start.ok, start.error).toBe(true);
    const paid = tryAct(start.state, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ["XG5-074:kv"] } as never);
    expect(paid.ok, paid.error).toBe(true);
    return settle(endPhase(resolveAll(paid.state)));
  };
  /** ラッシュエリアの DA のユニットを、battleBefore の後ろに並べる。 */
  const lineUp = (s: GameState, battleBefore: CardInstance[]): GameState => {
    const p = s.players.player1;
    const unit = p.rush.find((c) => c.instanceId === "SPEC-DA-NOSP:u")!;
    return { ...s, players: { ...s.players, player1: { ...p, rush: p.rush.filter((c) => c !== unit), battle: [...battleBefore, unit] } } };
  };

  it("1番目がライド中の並びなら、3番目の並び（4枚目）に出た DA のユニットは SP1", () => {
    const s = lineUp(rushedWithKiva(), [...riddenPair("a"), inst("TST-UNIT-0", "f9")]);
    expect(spOf(s, "player1", "SPEC-DA-NOSP:u")).toBe(1);
  });

  it("左にクロス1（XG7-013）があれば分母が1減り、2番目で SP1", () => {
    const s = lineUp(rushedWithKiva(), [inst("XG7-013", "x1")]);
    expect(spOf(s, "player1", "SPEC-DA-NOSP:u")).toBe(1);
  });

  it("対照: クロスもライドもなく2番目なら SP は付かない", () => {
    const s = lineUp(rushedWithKiva(), [inst("TST-UNIT-0", "f9")]);
    expect(spOf(s, "player1", "SPEC-DA-NOSP:u")).toBe(0);
  });
});
