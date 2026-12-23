/**
 * ※「ビークルとして扱う」が無効の間（SX-003 W・FJ、XG6-052 コーカサス【ハイパークロックアップ】）の、ライドされているダークレイダー等
 * （rules/pausedRide.ts。利用者の判断 2026-12-23）。
 *
 * 1. ライドされていなければユニット（ホールドが無効の前でも後でも同じ）。
 * 2. ライドされていれば、オモテ向きで重ねられているカード: アタックも選択もされず、上のユニットもライド中ではない。
 * 3. 上のユニットがいなくなったら、捨札にせず自軍エリアに残って 1 になる。
 * 4. 無効が終われば、ビークルとライド中に戻る。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { syncPausedRides } from "../rules/pausedRide";
import { trySet7DCardEffect } from "../rules/legend1/set7NamedEffectsD";
import { openEffectChoice } from "../rules/pendingChoices";
import { rk1IsSmallNow } from "../rules/rk/rk1Features";
import { fieldUnitsNow, isSmallUnitOnField, isVehicleNow } from "../rules/unitNow";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { S, bp, k, u } from "./xgBoard";

const CARDS = [
  ["RK-280", "ダークレイダー", "S"],
  ["RK-281", "ドラグランザー", "S"],
  ["RM-023", "スクーパー", "S"],
  ["RM-020", "電子星獣ドル", "L"],
  ["XG2-082", "電子星獣ドル（XG2）", "L"],
] as const;
/** コーカサスは「Sユニットの」テキストだけなので、L には SX-003 だけ。 */
const PAIRS = CARDS.flatMap(([id, name, size]) => (size === "S" ? ["SX-003", "XG6-052"] : ["SX-003"]).map((neg) => [id, name, size, neg] as const));

const rider = (on: string | undefined, over: Partial<CardInstance> = {}) => u({ bp: 2000, category: "OR", name: "乗り手" }, { instanceId: "R", ...(on ? { mountedOnInstanceId: on } : {}), ...over });
const attacker = (instanceId: string) => u({ bp: 30000 }, { instanceId });

/** player1 のバトルフェイズ。player2 のバトルエリアに X と、それに乗った R。 */
function board(id: string, neg: string | null, opt: { ridden?: boolean; held?: boolean; turn?: "敵軍" | undefined } = {}): GameState {
  const x = k(id, { instanceId: "X", ...(opt.held ? { commandHeld: true } : {}) });
  return S(
    { command: Array.from({ length: 6 }, (_, i) => k("RK-280", { instanceId: `cost${i}` })), battle: [...(neg ? [k(neg, { instanceId: "neg" })] : []), attacker("atk"), attacker("atk2")] },
    { battle: [x, ...(opt.ridden === false ? [] : [rider("X")])], command: [k("RK-280", { instanceId: "cmd" })] },
    opt.turn ? { turn: opt.turn } : {},
  );
}
const p2 = (s: GameState) => s.players.player2;
const at = (s: GameState, id: string) => [...p2(s).battle, ...p2(s).rush].find((c) => c.instanceId === id);
const attack = (s: GameState, target: string, by = "atk") => getLegalActions(s).find((a) => a.type === "battle" && a.attackerInstanceId === by && a.defenderInstanceId === target);
const selectable = (s: GameState, sourceCardId = "XG1-086") => {
  const next = openEffectChoice(s, { playerId: "player1", phasePlayerId: "player1", effectId: "test", sourceCardId, kind: "select_unit", validInstanceIds: ["X", "R"], selectCount: 1, optional: true });
  return (next.pendingEffectChoice?.validInstanceIds ?? []).filter((id) => at(s, id));
};
function act(s: GameState, a: GameAction): GameState {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state;
}
/** 何も選ばずに進める（止まったら失敗）。until が真になるまで。 */
function pass(s: GameState, until: (s: GameState) => boolean): GameState {
  let now = s;
  for (let i = 0; i < 60; i++) {
    if (until(now)) return now;
    const legal = getLegalActions(now);
    const next = legal.find((a) => a.type === "end_phase") ?? legal.find((a) => /^(pass|skip|decline)/.test(a.type)) ?? legal[0];
    if (!next) throw new Error(`手がない: ${now.phase} ${now.activePlayer}`);
    now = act(now, next);
  }
  throw new Error("60手で終わらない");
}

/** 2. の状態: X は重ねられているカード扱い。 */
function expectStacked(s: GameState): void {
  const x = at(s, "X")!;
  const r = at(s, "R")!;
  expect(r.mountedOnInstanceId).toBeUndefined();
  expect(r.ridePausedOnInstanceId).toBe("X");
  expect(isVehicleNow(s, "player2", x)).toBe(false);
  expect(fieldUnitsNow(s, "player2").map((c) => c.instanceId)).toEqual(["R"]);
  expect(isSmallUnitOnField(s, x)).toBe(false);
}
/** 4. の状態: X はビークルで、R はライド中。 */
function expectRiding(s: GameState): void {
  expect(at(s, "R")!.mountedOnInstanceId).toBe("X");
  expect(at(s, "R")!.ridePausedOnInstanceId).toBeUndefined();
  expect(isVehicleNow(s, "player2", at(s, "X")!)).toBe(true);
}

describe.each(PAIRS)("%s %s（%s）× %s", (id, _name, size, neg) => {
  it("対照: 無効がなければライド中のまま", () => {
    const s = syncPausedRides(board(id, null));
    expectRiding(s);
    expect(attack(s, "X")).toBeUndefined();
  });

  it.each([true, false])("1. ライドされていなければユニット（ホールド: %s）", (held) => {
    const s = syncPausedRides(board(id, neg, { ridden: false, held }));
    expect(isVehicleNow(s, "player2", at(s, "X")!)).toBe(false);
    expect(fieldUnitsNow(s, "player2").map((c) => c.instanceId)).toEqual(["X"]);
    expect(attack(s, "X")).toBeDefined();
    expect(selectable(s)).toEqual(["X"]);
  });

  it("2. ライドされていれば、アタックも選択もされない。上のユニットはされる", () => {
    const s = syncPausedRides(board(id, neg));
    expectStacked(s);
    expect(attack(s, "X")).toBeUndefined();
    expect(attack(s, "R")).toBeDefined();
    expect(selectable(s)).toEqual(["R"]);
    // 本文に「ビークル」とある効果（XG4-062）からも選べない。
    expect(selectable(s, "XG4-062")).toEqual(["R"]);
  });

  it("3. 上のユニットがバトルで撃破されたら、場に残ってユニットになる", () => {
    let s = syncPausedRides(board(id, neg));
    s = act(s, attack(s, "R")!);
    s = pass(s, (n) => !n.pendingBattle && !n.pendingLeave && !n.pendingRegister && !n.pendingChase && !at(n, "R") && !n.pendingEffectChoice);
    expect(p2(s).discard.some((c) => c.instanceId === "R")).toBe(true);
    expect(p2(s).battle.map((c) => c.instanceId)).toEqual(["X"]);
    expect(fieldUnitsNow(s, "player2").map((c) => c.instanceId)).toEqual(["X"]);
    expect(isVehicleNow(s, "player2", at(s, "X")!)).toBe(false);
    expect(rk1IsSmallNow(s, at(s, "X")!)).toBe(size === "S");
    // まだアタックしていないユニットからはアタックされる。
    expect(attack(s, "X", "atk2")).toBeDefined();
  });

  it("4. 無効にするカードが場を離れると、ビークルとライド中に戻る", () => {
    const s = syncPausedRides(board(id, neg));
    const p1 = s.players.player1;
    const left = syncPausedRides({ ...s, players: { ...s.players, player1: { ...p1, battle: p1.battle.filter((c) => c.instanceId !== "neg") } } });
    expectRiding(left);
    expect(attack(left, "X")).toBeUndefined();
  });

  it("境目: 相手のターンになると無効が始まり、そのターンが終わると戻る（ターンを実際に進める）", () => {
    const own = syncPausedRides(board(id, neg, { turn: "敵軍" }));
    expectRiding(own);
    const started = pass(own, (n) => n.activePlayer === "player1" && n.phase === "start");
    expectStacked(started);
    // スタートフェイズの「戻す」で無効にするカードがラッシュエリアに戻ると、無効は終わる。
    const battle = pass(started, (n) => n.phase === "battle" && n.activePlayer === "player1");
    expect(battle.players.player1.rush.some((c) => c.instanceId === "neg")).toBe(true);
    expectRiding(battle);
    // バトルエリアに出ると、また始まる。
    const enter = getLegalActions(battle).find((a) => (a.type === "move_to_battle" && a.instanceId === "neg") || (a.type === "initiate_command_payment" && a.sourceInstanceId === "neg"));
    const entered = pass(act(battle, enter!), (n) => n.players.player1.battle.some((c) => c.instanceId === "neg") && !n.pendingEffectChoice);
    expectStacked(entered);
    const ending = pass(entered, (n) => n.activePlayer === "player2" && n.phase === "start");
    expectRiding(ending);
    expect(p2(ending).battle.map((c) => c.instanceId)).toEqual(["X", "R"]);
  });

  it("上のユニットと一緒に動く。ラッシュエリアでは無効にならないので、ライド中に戻る", () => {
    const s = syncPausedRides(board(id, neg));
    const moved = syncPausedRides({ ...s, players: { ...s.players, player2: { ...p2(s), battle: p2(s).battle.filter((c) => c.instanceId !== "R"), rush: [at(s, "R")!] } } });
    expect(p2(moved).battle).toEqual([]);
    expect(p2(moved).rush.map((c) => c.instanceId)).toEqual(["X", "R"]);
    expectRiding(moved);
  });

  it("切り替えは1度で落ち着く（同じ盤面にもう一度かけても変わらない）", () => {
    for (const negator of [neg, null]) {
      const once = syncPausedRides(board(id, negator));
      expect(syncPausedRides(once)).toBe(once);
    }
  });

  it("下のカードがなくなったら、上のユニットは何にも乗っていない", () => {
    const s = syncPausedRides(board(id, neg));
    const gone = syncPausedRides({ ...s, players: { ...s.players, player2: { ...p2(s), battle: [at(s, "R")!] } } });
    expect(at(gone, "R")!.ridePausedOnInstanceId).toBeUndefined();
    expect(at(gone, "R")!.mountedOnInstanceId).toBeUndefined();
  });

  it("「下に重ねたカード（ユニットやビークルとして扱われているものも含む）」（RK-321）には選ばれる", () => {
    const s = syncPausedRides(board(id, neg));
    expect(selectable(s, "RK-321")).toContain("X");
  });
});

describe("L にはコーカサスの無効が及ばない", () => {
  it.each(["RM-020", "XG2-082"])("%s はライド中のまま", (id) => expectRiding(syncPausedRides(board(id, "XG6-052"))));
});

it("乗り手の「ライド中、BP+1000」は、無効の間は働かない（XG1-058 × ダークレイダー）", () => {
  const make = (neg: string | null) => {
    const s = board("RK-280", neg);
    const r = k("XG1-058", { instanceId: "R", mountedOnInstanceId: "X" });
    return syncPausedRides({ ...s, players: { ...s.players, player2: { ...p2(s), battle: [p2(s).battle[0]!, r] } } });
  };
  const on = make(null);
  const off = make("SX-003");
  expect(bp(on, at(on, "R")!) - bp(off, at(off, "R")!)).toBe(1000);
});

describe("RS-513 無敵将軍【将軍花吹雪】「敵軍ユニットの下に重ねたカード（ユニットやビークルとして扱われているものも含む）」", () => {
  it.each([
    ["ライドされているビークル", "RK-045", null],
    ["ビークルとして扱われているダークレイダー", "RK-280", null],
    ["無効で重ねられているカード扱いのダークレイダー", "RK-280", "SX-003"],
  ] as const)("%s も持ち主の山札に戻る", (_what, id, neg) => {
    const s = syncPausedRides(board(id, neg));
    const next = trySet7DCardEffect(s, { playerId: "player1" } as never, "effect_card::RS-513::hana")!.state;
    expect(p2(next).battle.map((c) => c.instanceId)).toEqual(["R"]);
    expect(at(next, "R")!.mountedOnInstanceId ?? at(next, "R")!.ridePausedOnInstanceId).toBeUndefined();
    expect(p2(next).deck.filter((c) => c.instanceId === "X")).toHaveLength(1);
  });
});

describe("止まらずに進み、ライドと重ねられているカード扱いが混ざらない（でたらめな手で進める）", () => {
  const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  it.each(PAIRS)("%s %s（%s）× %s", (id, _name, _size, neg) => {
    let paused = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const next = rng(seed * 7919);
      let s = board(id, neg, { held: seed % 2 === 0, turn: seed > 2 ? "敵軍" : undefined });
      for (let i = 0; i < 80 && !s.winner; i++) {
        const legal = getLegalActions(s);
        expect(legal.length, `手がない: ${s.phase} ${s.activePlayer}`).toBeGreaterThan(0);
        s = act(s, legal[Math.floor(next() * legal.length)]!);
        for (const pid of ["player1", "player2"] as const) {
          const p = s.players[pid];
          for (const zone of ["battle", "rush"] as const) {
            for (const c of p[zone]) {
              if (!c.ridePausedOnInstanceId) continue;
              paused++;
              expect(c.mountedOnInstanceId).toBeUndefined();
              expect(zone).toBe("battle");
              expect(p.battle.some((x) => x.instanceId === c.ridePausedOnInstanceId)).toBe(true);
            }
          }
          for (const zone of ["hand", "deck", "discard", "power", "command"] as const) expect(p[zone].some((c) => c.ridePausedOnInstanceId)).toBe(false);
        }
        expect(syncPausedRides(s)).toBe(s);
      }
    }
    expect(paused).toBeGreaterThan(0);
  });
});
