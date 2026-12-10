/**
 * 効果でラッシュするときの「自軍ゾーンに送る」「コマンドゾーンに送るか捨札にする」追加条件の送り先。
 *
 * 2026-12-10 X の不具合報告（#レンストアプリ改善）: RS-605 異次元からの翼でスカイアルファー（XG2-005）を山札から出すと、
 * 追加条件「自軍Sユニット1体を自軍ゾーンに送る」の S ユニットが選べずにパワーゾーンへ送られた。手札からのラッシュ
 * （rules/zordSetup.ts）は送り先を選べたが、効果ラッシュ（rules/effectRush.ts planEffectRush）は送り先を選ばせるのを
 * 「send_s_unit_to_command_or_discard」の追加条件だけにしていた。
 * 「ゾーン」はパワーゾーンとコマンドゾーンの総称（atwiki/page-1517 Q1）。「それぞれ」は1体ごとに送り先を選ぶ
 * （grnrngr/faq-card-4 RS-196 Q2）。「それぞれ」の無い2体は同じ送り先で、すべてが入る空きが要る（atwiki/page-1158 Q1）。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "./core/applyAction";
import { EFFECT_RUSH_DESTINATION, EFFECT_RUSH_MATERIAL, startEffectRush } from "./rules/effectRush";
import type { CardInstance, GameState } from "./types/game";
import { inst, powerCards, releasedCat, rushBoard, zoneOf } from "./cardSpec/XG2-001-020.helpers";

function rushByEffect(zordId: string, units: CardInstance[], command: CardInstance[] = releasedCat("OT", 1)): GameState {
  return startEffectRush(rushBoard({ hand: [inst(zordId, "z")], rush: units, power: powerCards(2), command }), {
    playerId: "player1",
    phasePlayerId: "player1",
    effectId: "test_rush",
    sourceCardId: "TST-UNIT-0",
    fromZone: "hand",
    candidates: [`${zordId}:z`],
    maxCount: 1,
    requireConditions: true,
    ignorePowerCost: true,
    mandatory: true,
    forced: true,
  });
}

const sUnits = (n: number) => Array.from({ length: n }, (_, i) => inst("TST-UNIT-0", `s${i}`));

function resolve(s: GameState, instanceId: string): GameState {
  const p = s.pendingEffectChoice!;
  expect(p.validInstanceIds, `${p.effectId}`).toContain(instanceId);
  const r = applyAction(s, { type: "resolve_effect_choice", playerId: p.playerId, instanceId });
  expect(r.ok, r.error).toBe(true);
  return r.state;
}

describe("効果ラッシュ: XG2-005 スカイアルファーの「自軍Sユニット1体を自軍ゾーンに送る」", () => {
  it("送り先（コマンドゾーン／パワーゾーン）を選べる。コマンドゾーンを選ぶとリリース状態で置く", () => {
    const s = rushByEffect("XG2-005", sUnits(1));
    expect(s.pendingEffectChoice?.effectId).toBe(EFFECT_RUSH_DESTINATION);
    expect([...s.pendingEffectChoice!.validInstanceIds].sort()).toEqual(["command", "discard"]);
    const done = resolve(s, "command");
    expect(done.pendingEffectRush).toBeUndefined();
    expect(zoneOf(done, "player1", "XG2-005:z")).toBe("rush");
    expect(zoneOf(done, "player1", "TST-UNIT-0:s0")).toBe("command");
    expect(done.players.player1.command.find((c) => c.instanceId === "TST-UNIT-0:s0")?.commandHeld).toBeFalsy();
  });

  it("パワーゾーンを選ぶとオモテ向きでパワーゾーンに置く（捨札ではない）", () => {
    const done = resolve(rushByEffect("XG2-005", sUnits(1)), "discard");
    expect(zoneOf(done, "player1", "XG2-005:z")).toBe("rush");
    expect(zoneOf(done, "player1", "TST-UNIT-0:s0")).toBe("power");
    expect(done.players.player1.power.find((c) => c.instanceId === "TST-UNIT-0:s0")?.faceDown).toBeFalsy();
  });

  it("コマンドゾーンが5枚なら選ばずにパワーゾーンへ送る", () => {
    const s = rushByEffect("XG2-005", sUnits(1), releasedCat("OT", 5));
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(s, "player1", "XG2-005:z")).toBe("rush");
    expect(zoneOf(s, "player1", "TST-UNIT-0:s0")).toBe("power");
  });
});

describe("効果ラッシュ: XG2-006・XG2-007「自軍Sユニット2体をそれぞれ自軍ゾーンに送る」は1体ごとに送り先を選ぶ", () => {
  for (const id of ["XG2-006", "XG2-007"]) {
    it(`${id}: 1体目をコマンドゾーン、2体目をパワーゾーンに送れる`, () => {
      let s = rushByEffect(id, sUnits(2));
      expect(s.pendingEffectChoice?.effectId).toBe(EFFECT_RUSH_DESTINATION);
      s = resolve(s, "command");
      expect(s.pendingEffectChoice?.effectId).toBe(EFFECT_RUSH_MATERIAL);
      s = resolve(s, "TST-UNIT-0:s0");
      expect(s.pendingEffectChoice?.effectId).toBe(EFFECT_RUSH_DESTINATION);
      s = resolve(s, "discard");
      expect(s.pendingEffectRush).toBeUndefined();
      expect(zoneOf(s, "player1", `${id}:z`)).toBe("rush");
      expect(zoneOf(s, "player1", "TST-UNIT-0:s0")).toBe("command");
      expect(zoneOf(s, "player1", "TST-UNIT-0:s1")).toBe("power");
    });

    it(`${id}: コマンドゾーンの空きが1つなら、1体目をコマンドゾーンに送ったあと2体目は選ばずにパワーゾーンへ送る`, () => {
      let s = rushByEffect(id, sUnits(2), releasedCat("OT", 4));
      s = resolve(s, "command");
      s = resolve(s, "TST-UNIT-0:s1");
      expect(s.pendingEffectRush).toBeUndefined();
      expect(zoneOf(s, "player1", `${id}:z`)).toBe("rush");
      expect(zoneOf(s, "player1", "TST-UNIT-0:s1")).toBe("command");
      expect(zoneOf(s, "player1", "TST-UNIT-0:s0")).toBe("power");
    });
  }
});

describe("効果ラッシュ: 「コマンドゾーンに送るか捨札にする」（横展開）", () => {
  it("RS-075 ブルバルカン「2体をそれぞれ」: 1体ごとに送り先を選べる（grnrngr/faq-card-4 RS-196 Q2）", () => {
    let s = rushByEffect("RS-075", sUnits(2));
    s = resolve(s, "discard");
    s = resolve(s, "TST-UNIT-0:s0");
    s = resolve(s, "command");
    expect(s.pendingEffectRush).toBeUndefined();
    expect(zoneOf(s, "player1", "RS-075:z")).toBe("rush");
    expect(zoneOf(s, "player1", "TST-UNIT-0:s0")).toBe("discard");
    expect(zoneOf(s, "player1", "TST-UNIT-0:s1")).toBe("command");
  });

  it("RS-531 ヘリチェンジャー2「2体を」: 2体とも入る空きが無ければコマンドゾーンは選べず、捨札にして出す（atwiki/page-1158 Q1）", () => {
    const s = rushByEffect("RS-531", sUnits(2), releasedCat("OT", 4));
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(s, "player1", "RS-531:z")).toBe("rush");
    expect(zoneOf(s, "player1", "TST-UNIT-0:s0")).toBe("discard");
    expect(zoneOf(s, "player1", "TST-UNIT-0:s1")).toBe("discard");
  });

  it("RS-531 ヘリチェンジャー2「2体を」: 2体とも同じ送り先（コマンドゾーン）", () => {
    let s = rushByEffect("RS-531", sUnits(2), releasedCat("OT", 3));
    s = resolve(s, "command");
    expect(s.pendingEffectRush).toBeUndefined();
    expect(zoneOf(s, "player1", "RS-531:z")).toBe("rush");
    expect(zoneOf(s, "player1", "TST-UNIT-0:s0")).toBe("command");
    expect(zoneOf(s, "player1", "TST-UNIT-0:s1")).toBe("command");
  });

  it("RK-046 オートバジンBM「自軍「オートバジンVM」1体をコマンドゾーンに送るか捨札にする」: 送り先を選べる", () => {
    let s = rushByEffect("RK-046", [inst("RK-045", "vm")]);
    expect(s.pendingEffectChoice?.effectId).toBe(EFFECT_RUSH_DESTINATION);
    s = resolve(s, "command");
    expect(zoneOf(s, "player1", "RK-046:z")).toBe("rush");
    expect(zoneOf(s, "player1", "RK-045:vm")).toBe("command");
  });
});
