/**
 * ライドで「Lユニット」になるユニットは、バトルエリアに出るときも L ユニットとして扱う網羅テスト。
 *
 * 2026-12-29 報告（共有盤面 ?s=KNFJqY3M）: ヘルサターン総統（RS-364）がいるとき、バルジオン（RS-527【反バイオ粒子砲】これにライドしている
 * ユニットは「Lユニット」になり）にライドして出るのにコマンドのホールドを求められた。サイズを行動の後にだけ合わせていたので、出られるかの
 * 判定と「バトルエリアに出たとき」の間は S ユニットのままだった。
 *
 * 根拠: 公式Q&A atwiki/page-1156 Q2（page-474 Q3 も同じ）「DAを持つSユニットが「RS-527 バルジオン」にライドすることで効果によってLユニットに
 * なり、【飛竜棍・大風車】の効果対象ではなくなるため、バトルエリアに出すことが出来ます」。page-576 カード評価も、ライドするか否かは
 * バトルエリアに出す前に決まるので、ヘルサターン総統の対象から外れてホールドなしで出られ、ライドオフすれば再び影響を受けるとする。
 *
 * バルジオンにライドできる全 S ユニット（本来のカテゴリに DA）× S ユニットだけにかかる・サイズを見る効果で確かめる。対照は、ライドしても
 * S ユニットのままの RS-492 炎の騎馬。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { effectiveBp, unitSizeOf } from "../core/catalog";
import { canRiderMountVehicle } from "../keywords/ride";
import { hellSaturnGrantCount } from "../rules/hellSaturn";
import { all, base, plainOperations, plainUnits, real } from "./rushBoard";

const cats = (d: CardDefinition) => (Array.isArray(d.category) ? d.category : [d.category]) as string[];
const BARJION = "RS-527";
const KIBA = "RS-492";
const SATURN = "RS-364";
const mk = (cardId: string, instanceId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId, cardId, ...extra });

type Side = { rush?: CardInstance[]; battle?: CardInstance[]; operation?: CardInstance[]; held?: number; released?: number };
function board(p1: Side, p2: Side = {}): GameState {
  const side = (id: "player1" | "player2", s: Side) => ({
    ...base.players[id],
    hand: [],
    rush: s.rush ?? [],
    battle: s.battle ?? [],
    operation: s.operation ?? [],
    command: [
      ...Array.from({ length: s.held ?? 0 }, (_, i) => mk(plainOperations[0]!.id, `${id}-h${i}`, { commandHeld: true })),
      ...Array.from({ length: s.released ?? 0 }, (_, i) => mk(plainOperations[0]!.id, `${id}-r${i}`, { commandHeld: false })),
    ],
    power: [],
    discard: [],
    exile: [],
    deck: base.players[id].deck.slice(0, 20),
    hasChargedThisTurn: true,
  });
  return { ...base, turn: 5, phase: "battle", activePlayer: "player1", log: [], players: { player1: side("player1", p1), player2: side("player2", p2) } } as GameState;
}

const rides = (s: GameState) => getLegalActions(s).some((a) => a.type === "mount_ride" && a.riderInstanceId === "rider" && a.vehicleInstanceId === "v");
const paysToRide = (s: GameState) =>
  getLegalActions(s).some((a) => a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === "rider" && a.vehicleInstanceId === "v");
const ride = (s: GameState): GameState => {
  const r = applyAction(s, { type: "mount_ride", playerId: "player1", riderInstanceId: "rider", vehicleInstanceId: "v" });
  expect(r.ok, r.ok ? "" : r.error).toBe(true);
  return r.state!;
};
const inBattle = (s: GameState) => s.players.player1.battle.find((c) => c.instanceId === "rider");
const heldCount = (s: GameState) => s.players.player1.command.filter((c) => c.commandHeld).length;

// 自分の文面で出方が変わるもの（ホールドが要る・出られない等）は除く。
const OWN_ENTRY = /バトルエリアに出たとき撃破される|バトルエリアに出られない|出ることができない|しかバトルエリアに出/;
const RIDERS = all.filter((d) => {
  if (!real(d) || d.type !== "unit" || d.size !== "S" || d.id === SATURN || !cats(d).includes("DA") || OWN_ENTRY.test(d.text ?? "")) return false;
  const s = board({ rush: [mk(d.id, "rider"), mk(BARJION, "v")] });
  return canRiderMountVehicle(s, "player1", s.players.player1.rush[0]!, "v") && rides(s);
});
const kibaRides = (d: CardDefinition) => rides(board({ rush: [mk(d.id, "rider"), mk(KIBA, "v")] }));
const plainS = plainUnits.find((d) => d.category !== "DA")!;
const plainL = all.find((d) => real(d) && d.type === "unit" && d.size === "L" && !d.text)! ?? all.find((d) => d.id === "RS-410")!;

describe("ライドで L ユニットになるユニットは、出るときも L ユニット（2026-12-29 報告 ?s=KNFJqY3M）", () => {
  it("対象の数", () => {
    expect(RIDERS.length).toBeGreaterThan(150);
    expect(RIDERS.filter(kibaRides).length).toBeGreaterThan(100);
  });

  for (const d of RIDERS) {
    it(`${d.id} ${d.name}`, () => {
      // RS-364 ヘルサターン総統: ホールドなしで出られ、求められもしない。
      const saturn = board({ rush: [mk(d.id, "rider"), mk(BARJION, "v"), mk(SATURN, "hs")], released: 1 });
      expect(rides(saturn), "RS-364").toBe(true);
      expect(paysToRide(saturn), "RS-364 pay").toBe(false);
      const on = ride(saturn);
      expect(inBattle(on)?.mountedOnInstanceId).toBe("v");
      expect(unitSizeOf(on.definitions, inBattle(on)!)).toBe("L");
      expect(hellSaturnGrantCount(on, "player1", inBattle(on)!)).toBe(0);
      expect(heldCount(on), "RS-364 held").toBe(0);

      // RS-290 気伝武人龍星王（DA の敵軍 S ユニットは出られない）。
      expect(rides(board({ rush: [mk(d.id, "rider"), mk(BARJION, "v")] }, { battle: [mk("RS-290", "ryu")] })), "RS-290").toBe(true);

      // XG4-062 アクセル バイクフォーム【アクセルメモリ】（敵軍 S ユニットはホールドしなければ出られない）。
      const accel = board({ rush: [mk(d.id, "rider"), mk(BARJION, "v")], released: 1 }, { battle: [mk("XG4-062", "bike"), mk(plainS.id, "on", { mountedOnInstanceId: "bike" })] });
      expect(rides(accel), "XG4-062").toBe(true);
      expect(paysToRide(accel), "XG4-062 pay").toBe(false);

      // XG6-053 アークはほかが S ユニットだけなら、XG2-029 サラマンデスは炎の騎馬の BP+1500 で BP8000 になるので、どちらも L ユニット（sizeTiming.cards.test.ts）。
      if (!kibaRides(d) || d.id === "XG6-053" || d.id === "XG2-029") return;
      // 対照: ライドしても S ユニットのままのビークルでは、制限を受ける。
      const kiba = board({ rush: [mk(d.id, "rider"), mk(KIBA, "v"), mk(SATURN, "hs")], released: 1 });
      expect(rides(kiba), "RS-492 × RS-364").toBe(false);
      if (cats(d).length === 1) expect(paysToRide(kiba), "RS-492 × RS-364 pay").toBe(true);
      expect(rides(board({ rush: [mk(d.id, "rider"), mk(KIBA, "v")] }, { battle: [mk("RS-290", "ryu")] })), "RS-492 × RS-290").toBe(false);
    });
  }
});

describe("サイズを見るほかの効果（バルジオンにライドして出る）", () => {
  const RIDER = "RS-497"; // 冥獣人ニンジャキリカゲ（ナンバー RC）

  it("RS-086 交通整理: 並べるユニットのサイズは、ライドした L ユニットで比べる", () => {
    const police = all.find((d) => d.id === "RS-086")!;
    const rush = [mk(RIDER, "rider"), mk(BARJION, "v")];
    expect(rides(board({ rush, battle: [mk(plainL.id, "l")] }, { battle: [mk(police.id, "tc")] }))).toBe(true);
    expect(rides(board({ rush, battle: [mk(plainS.id, "s")] }, { battle: [mk(police.id, "tc")] }))).toBe(false);
  });

  it("RS-029 勇気の魔法「自軍Sユニットがバトルエリアに出るたびに」は、L ユニットとして出たので発動しない（炎の騎馬なら発動する）", () => {
    const s = (v: string) => ride(board({ rush: [mk(RIDER, "rider"), mk(v, "v")], operation: [mk("RS-029", "magic")], held: 1 }));
    const released = (st: GameState) => st.pendingEffectChoice?.sourceCardId === "RS-029" || heldCount(st) === 0;
    expect(released(s(BARJION))).toBe(false);
    expect(released(s(KIBA))).toBe(true);
  });

  it("ライドオフすると S ユニットに戻り、ふたたびヘルサターン総統の効果を受ける", () => {
    const on = ride(board({ rush: [mk(RIDER, "rider"), mk(BARJION, "v"), mk(SATURN, "hs")] }));
    expect(on.pendingRideOffChoice).toBeTruthy();
    const r = applyAction(on, { type: "resolve_ride_off_choice", playerId: "player1", rideOff: true });
    expect(r.ok).toBe(true);
    const rider = inBattle(r.state!)!;
    expect(rider.mountedOnInstanceId).toBeUndefined();
    expect(unitSizeOf(r.state!.definitions, rider)).toBe("S");
    expect(hellSaturnGrantCount(r.state!, "player1", rider)).toBe(1);
  });

  it("XG6-053 仮面ライダーアーク: ほかに L ユニットがあっても、バルジオンにライドしていれば L ユニットで、【ゴー・トゥー・ヘル！】が発動する", () => {
    const on = ride(board({ rush: [mk("XG6-053", "rider"), mk(BARJION, "v"), mk(plainL.id, "l")] }, { battle: [mk(plainS.id, "e")] }));
    const ark = inBattle(on)!;
    expect(unitSizeOf(on.definitions, ark)).toBe("L");
    // BP+2000 は「これ以外のユニットがSユニットだけなら」なので付かない。
    expect(effectiveBp(on, "player1", ark)).toBe(7000);
    let s = on;
    if (s.pendingRideOffChoice) s = applyAction(s, { type: "resolve_ride_off_choice", playerId: "player1", rideOff: false }).state!;
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG6-053");
  });

  it("XG2-029 幽魔王サラマンデス: BP8000 未満でも、バルジオンにライドしていれば L ユニットのまま。ヘルサターン総統とのループの選択も開かない", () => {
    const on = ride(board({ rush: [mk("XG2-029", "rider"), mk(BARJION, "v"), mk(SATURN, "hs")] }));
    expect(unitSizeOf(on.definitions, inBattle(on)!)).toBe("L");
    expect(on.pendingEffectChoice?.effectId).not.toBe("loop_priority");
  });

  it("ほかのユニット（RS-558 ガンマジン「自分か相手のLユニットがあれば」）のサイズも、出た時点で合う", () => {
    const on = ride(board({ rush: [mk(RIDER, "rider"), mk(BARJION, "v"), mk("RS-558", "gm")] }));
    expect(unitSizeOf(on.definitions, on.players.player1.rush.find((c) => c.instanceId === "gm")!)).toBe("L");
  });
});
