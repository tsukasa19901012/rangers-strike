/**
 * 「自軍コマンドを1つホールドしなければバトルエリアに出られない」ユニットが、ビークルにライドしてバトルエリアに出る網羅テスト。
 *
 * 2026-12-20 報告（共有盤面 ?s=MQy9aX8c）: ヘルサターン総統（RS-364【黒き太陽神への忠誠】「ヘルサターン総統」以外の自軍Sユニットは
 * 「これは自軍コマンドを1つホールドしなければバトルエリアに出られない。」と書かれているかのように扱う）がいると、DA の S ユニットが
 * バルジオン（RS-527）にライドしてバトルエリアに出られなかった。ライドして出る手（mount_ride）は、そのまま出られるときだけ
 * 合法手にしていて、ホールドしてライドして出る手が無かった（core/legalActions.ts）。
 *
 * ホールドしなければ出られないすべての S ユニット（自身の※）と、ヘルサターン総統の効果を受ける DA の S ユニットについて、
 * ライドできるビークル（ライドの判定はエンジンの canRiderMountVehicle）といっしょにラッシュエリアに置いた自軍バトルフェイズで、
 *   - コマンドをホールドしてライドして出る手（initiate_command_payment battle_entry + vehicleInstanceId）が合法手に出る
 *   - その手でコマンドを払うと、ライドした状態でバトルエリアに出て、必要な数のコマンドがホールド状態になる
 *   - リリース状態のコマンドが足りなければ出ない
 * を確かめる。
 *
 * 2026-12-29 報告（?s=KNFJqY3M）で前提を直した: バルジオン（RS-527）にライドしたユニットは L ユニットになるので、S ユニットだけにかかる
 * ヘルサターン総統の制限は受けず、ホールドなしでライドして出られる（公式Q&A atwiki/page-1156 Q2 の龍星王と同じ。page-576 カード評価も同じ）。
 * L にならないビークル（RS-492 炎の騎馬）にライドするときは S ユニットのままなので、ホールドが要る。バルジオンの網羅は
 * sweep/rideSizeAllCards.test.ts。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import type { GameAction } from "../types/actions";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { canRiderMountVehicle } from "../keywords/ride";
import { getBattleEntryPaymentNeeds } from "../rules/commandPayment";
import { all, base, plainOperations, real } from "./rushBoard";

const cats = (d: CardDefinition) => (Array.isArray(d.category) ? d.category : [d.category]) as string[];
const vehicles = all.filter((d) => real(d) && d.type === "vehicle").sort((a, b) => a.id.localeCompare(b.id));
const plainCommand = plainOperations[0]!.id;

function board(rider: CardDefinition, vehicle: CardDefinition, opts: { hellSaturn?: boolean; commands?: number }): GameState {
  const p1 = base.players.player1;
  const p2 = base.players.player2;
  const rush: CardInstance[] = [
    { instanceId: "rider", cardId: rider.id },
    { instanceId: "vehicle", cardId: vehicle.id },
    ...(opts.hellSaturn ? [{ instanceId: "hs", cardId: "RS-364" }] : []),
  ];
  const command = Array.from({ length: opts.commands ?? 3 }, (_, i) => ({ instanceId: `cmd${i}`, cardId: plainCommand, commandHeld: false }));
  return {
    ...base,
    turn: 5,
    phase: "battle",
    activePlayer: "player1",
    log: [],
    players: {
      player1: { ...p1, hand: [], rush, battle: [], command, power: [], discard: [], operation: [], exile: [], deck: p1.deck.slice(0, 20), hasChargedThisTurn: true },
      player2: { ...p2, hand: [], rush: [], battle: [], command: [], power: [], discard: [], operation: [], deck: p2.deck.slice(0, 20) },
    },
  };
}

const rideEntry = (s: GameState) =>
  getLegalActions(s).find(
    (a): a is Extract<GameAction, { type: "initiate_command_payment" }> =>
      a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === "rider" && a.vehicleInstanceId === "vehicle",
  );

/** ライドできる最初のビークル（なければ undefined）。 */
function vehicleFor(rider: CardDefinition, hellSaturn: boolean): CardDefinition | undefined {
  return vehicles.find((v) => {
    const s = board(rider, v, { hellSaturn });
    return canRiderMountVehicle(s, "player1", s.players.player1.rush[0]!, "vehicle");
  });
}

function run(s: GameState): GameState {
  let r = applyAction(s, rideEntry(s)!);
  expect(r.ok, r.ok ? "" : r.error).toBe(true);
  let st = r.state!;
  for (let i = 0; i < 6 && st.pendingCommandPayment; i++) {
    const pay = getLegalActions(st).find((a) => a.type === "resolve_command_payment");
    expect(pay).toBeTruthy();
    r = applyAction(st, pay!);
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    st = r.state!;
  }
  // ライドオフの確認が出たら、ライドしたまま進む
  if (st.pendingRideOffChoice) {
    r = applyAction(st, { type: "resolve_ride_off_choice", playerId: "player1", rideOff: false });
    expect(r.ok).toBe(true);
    st = r.state!;
  }
  return st;
}

type Case = { rider: CardDefinition; vehicle: CardDefinition; hellSaturn: boolean; holds: number };
const CASES: Case[] = [];
const OWN = all.filter((d) => real(d) && d.type === "unit" && d.size === "S" && /※これは自軍コマンドを(\d)つホールドしなければバトルエリアに出られない/.test(d.text ?? ""));
for (const rider of OWN) {
  const vehicle = vehicleFor(rider, false);
  if (!vehicle) continue;
  const s = board(rider, vehicle, {});
  const needs = getBattleEntryPaymentNeeds(s, "player1", { ...s.players.player1.rush[0]!, mountedOnInstanceId: "vehicle" });
  if (needs) CASES.push({ rider, vehicle, hellSaturn: false, holds: needs.totalNeeded });
}
// ヘルサターン総統の効果を受ける DA の S ユニット（自身の※を持たないもの）× 炎の騎馬（RS-492。ライドしても S ユニットのまま）
const KIBA = all.find((d) => d.id === "RS-492")!;
const DA_S = all.filter((d) => real(d) && d.type === "unit" && d.size === "S" && d.id !== "RS-364" && cats(d).includes("DA") && cats(d).length === 1 && !/ホールドしなければバトルエリアに出られない|バトルエリアに出られない|出ることができない|バトルエリアに出たとき撃破される/.test(d.text ?? ""));
for (const rider of DA_S) {
  const s = board(rider, KIBA, { hellSaturn: true });
  if (!canRiderMountVehicle(s, "player1", s.players.player1.rush[0]!, "vehicle")) continue;
  const needs = getBattleEntryPaymentNeeds(s, "player1", { ...s.players.player1.rush[0]!, mountedOnInstanceId: "vehicle" });
  if (needs) CASES.push({ rider, vehicle: KIBA, hellSaturn: true, holds: needs.totalNeeded });
}

describe("ホールドしなければ出られないユニットも、ホールドしてビークルにライドして出られる（2026-12-20 報告 ?s=MQy9aX8c）", () => {
  it("対象（自身の※のSユニットと、ヘルサターン総統×炎の騎馬のDAのSユニット）", () => {
    expect(CASES.some((c) => c.hellSaturn && c.rider.id === "RS-497")).toBe(true);
    expect(CASES.filter((c) => !c.hellSaturn).length).toBeGreaterThan(0);
  });
  for (const c of CASES) {
    it(`${c.rider.id} ${c.rider.name} → ${c.vehicle.id} ${c.vehicle.name}${c.hellSaturn ? "（ヘルサターン総統あり）" : ""}: コマンドを${c.holds}つホールドしてライドして出る`, () => {
      const s = board(c.rider, c.vehicle, { hellSaturn: c.hellSaturn, commands: c.holds + 1 });
      expect(rideEntry(s)).toBeTruthy();
      const after = run(s);
      const rider = after.players.player1.battle.find((x) => x.instanceId === "rider");
      expect(rider?.mountedOnInstanceId).toBe("vehicle");
      expect(after.players.player1.command.filter((x) => x.commandHeld).length).toBeGreaterThanOrEqual(c.holds);
      // コマンドが足りなければ出ない
      const short = board(c.rider, c.vehicle, { hellSaturn: c.hellSaturn, commands: c.holds - 1 });
      expect(rideEntry(short)).toBeUndefined();
    });
  }
});
