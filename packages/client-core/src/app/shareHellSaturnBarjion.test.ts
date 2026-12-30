import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import type { GameState } from "../engineApi";
import { parseSharePayload } from "./share";
import { actionVerbLabel, describeAction } from "../text/labels";

function withDefs(state: Omit<GameState, "definitions">): GameState {
  const definitions: GameState["definitions"] = {};
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (typeof value !== "object" || value === null) return;
    const card = value as { cardId?: unknown };
    if (typeof card.cardId === "string" && !definitions[card.cardId]) {
      const def = getFullPlayableCardById(card.cardId);
      if (def) definitions[card.cardId] = def as never;
    }
    Object.values(value).forEach(walk);
  };
  walk(state.players);
  return { ...(state as GameState), definitions };
}

type State = engine.GameState;
type Unit = State["players"]["player1"]["rush"][number];
const load = (name: string): State =>
  withDefs(parseSharePayload(JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")))!.state as never) as State;
const step = (st: State, action: Parameters<typeof engine.applyAction>[1]): State => {
  const r = engine.applyAction(st, action);
  expect(r.ok, r.ok ? "" : r.error).toBe(true);
  return (r as { state: State }).state;
};
const payToEnter = (st: State, unitId: string, vehicleId?: string) =>
  engine.getLegalActions(st).find((a) => a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === unitId && a.vehicleInstanceId === vehicleId);
const mount = (st: State, unitId: string, vehicleId: string) =>
  engine.getLegalActions(st).find((a) => a.type === "mount_ride" && a.riderInstanceId === unitId && a.vehicleInstanceId === vehicleId);
const heldCommands = (st: State) => st.players.player1.command.filter((c) => c.commandHeld).length;

// 2026-12-20 報告（共有盤面 ?s=MQy9aX8c、27ターン目の自軍バトルフェイズ）: ヘルサターン総統（RS-364）がいると、バルジオン（RS-527）に
// ライドして出る手が合法手に無かった。2026-12-29 報告（?s=KNFJqY3M）: ライドすると L ユニットになり、S ユニットだけにかかるヘルサターン総統の
// 効果の対象から外れるので、コマンドをホールドせずに出られる（公式Q&A atwiki/page-1156 Q2 の龍星王と同じ）。
describe("共有盤面: ヘルサターン総統がいるときに、バルジオンにライドしてバトルエリアに出る", () => {
  it("?s=MQy9aX8c ニンジャキリカゲがコマンドをホールドせずにバルジオンにライドして出られる", () => {
    const st = load("share-hellsaturn-barjion");
    expect(st.phase).toBe("battle");
    expect(payToEnter(st, "RS-497-26", "RS-527-29")).toBeUndefined();
    const after = step(st, mount(st, "RS-497-26", "RS-527-29")!);
    const rider = after.players.player1.battle.find((c) => c.instanceId === "RS-497-26");
    expect(rider?.mountedOnInstanceId).toBe("RS-527-29");
    expect(heldCommands(after)).toBe(heldCommands(st));
    // ライドしないで出るときは、これまでどおりホールドが要る。
    const plain = payToEnter(st, "RS-497-26");
    expect(plain).toBeTruthy();
    expect(describeAction(st, plain!)).toMatch(/^コマンドを支払ってバトルエリアに進入: /);
  });

  it("?s=KNFJqY3M 4体のSユニットのどれも、コマンドをホールドせずにバルジオンにライドして出られる。炎の騎馬ならホールドが要る", () => {
    const st = load("share-hellsaturn-barjion-size");
    for (const id of ["XG4-093-41", "RS-497-27", "RS-634-33", "PK-006-1"]) {
      expect(payToEnter(st, id, "RS-527-28"), id).toBeUndefined();
      const after = step(st, mount(st, id, "RS-527-28")!);
      const rider = after.players.player1.battle.find((c) => c.instanceId === id)!;
      expect(engine.unitSizeOf(after.definitions, rider)).toBe("L");
      expect(heldCommands(after)).toBe(heldCommands(st));
      expect(mount(st, id, "RS-492-23"), id).toBeUndefined();
      const pay = payToEnter(st, id, "RS-492-23")!;
      expect(pay, id).toBeTruthy();
      // 利用者の依頼（2026-12-22）: 「コマンドを支払って使う」ではなく「コマンドを支払ってバトルエリアに進入」と出す。
      expect(describeAction(st, pay)).toMatch(/^コマンドを支払ってバトルエリアに進入（ライド）: /);
      expect(actionVerbLabel(pay)).toBe("コマンドを支払ってバトルエリアに進入");
    }
  });
});

// 2026-12-29 報告（?s=gyx3FTz5）: アーク（XG6-053）2体のうち1体が L ユニットになっても、ヘルサターン総統の効果が続く。
// 不具合ではない: 条件は「自軍ユニットがすべてDAなら」で、S ユニットだけであることは求めない（公式Q&A atwiki/page-576 Q6: L ユニットの
// バクレンオー・ガインガインがいても発動する）。L になったアークは効果を受けず、残りの S ユニットは受け続ける。
describe("共有盤面: 仮面ライダーアーク2体の1体が L ユニットになったあとのヘルサターン総統", () => {
  it("?s=gyx3FTz5 L ユニットのアークは BP+3000 を受けず、ほかの DA の S ユニットは受ける", () => {
    const st = load("share-hellsaturn-ark");
    const unit = (id: string): Unit => st.players.player1.rush.find((c) => c.instanceId === id)!;
    const bp = (id: string) => engine.effectiveBp(st, "player1", unit(id));
    expect(engine.unitSizeOf(st.definitions, unit("XG6-053-33"))).toBe("L");
    expect(bp("XG6-053-33")).toBe(9000); // 7000 + 2000（自分の※）
    expect(engine.unitSizeOf(st.definitions, unit("XG6-053-34"))).toBe("S");
    expect(bp("XG6-053-34")).toBe(10000); // 7000 + 3000（ヘルサターン総統）
    expect(bp("RS-497-15")).toBe(8000);
    expect(bp("XG2-009-21")).toBe(7000);
    expect(bp("RS-364-8")).toBe(4000);
  });
});
