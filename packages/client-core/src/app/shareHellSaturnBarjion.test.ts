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

// 2026-12-20 報告（共有盤面 ?s=MQy9aX8c、27ターン目の自軍バトルフェイズ）: ヘルサターン総統（RS-364）がいると、ほかの自軍Sユニットは
// 「自軍コマンドを1つホールドしなければバトルエリアに出られない」と扱われ、バルジオン（RS-527）にライドして出る手が合法手に無かった。
// 直したあとは、コマンドをホールドしてライドして出られる。
describe("共有盤面: ヘルサターン総統がいるときに、バルジオンにライドしてバトルエリアに出る", () => {
  it("ニンジャキリカゲがコマンドを1つホールドしてバルジオンにライドして出られる", () => {
    const json = JSON.parse(readFileSync(new URL("./fixtures/share-hellsaturn-barjion.json", import.meta.url), "utf8"));
    let st = withDefs(parseSharePayload(json)!.state as never) as engine.GameState;
    expect(st.phase).toBe("battle");
    const ride = engine
      .getLegalActions(st)
      .find((a) => a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === "RS-497-26" && a.vehicleInstanceId === "RS-527-29");
    expect(ride).toBeTruthy();
    // 利用者の依頼（2026-12-22）: 「コマンドを支払って使う」ではなく「コマンドを支払ってバトルエリアに進入」と出す。
    expect(describeAction(st, ride!)).toMatch(/^コマンドを支払ってバトルエリアに進入（ライド）: /);
    expect(actionVerbLabel(ride!)).toBe("コマンドを支払ってバトルエリアに進入");
    const plain = engine
      .getLegalActions(st)
      .find((a) => a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === "RS-497-26" && !a.vehicleInstanceId);
    expect(plain).toBeTruthy();
    expect(describeAction(st, plain!)).toMatch(/^コマンドを支払ってバトルエリアに進入: /);
    let r = engine.applyAction(st, ride!);
    expect(r.ok).toBe(true);
    st = (r as { state: engine.GameState }).state;
    const pay = engine.getLegalActions(st).find((a) => a.type === "resolve_command_payment");
    expect(pay).toBeTruthy();
    r = engine.applyAction(st, pay!);
    expect(r.ok).toBe(true);
    st = (r as { state: engine.GameState }).state;
    const rider = st.players.player1.battle.find((c) => c.instanceId === "RS-497-26");
    expect(rider?.mountedOnInstanceId).toBe("RS-527-29");
    expect(st.players.player1.command.filter((c) => c.commandHeld)).toHaveLength(1);
  });
});
