/**
 * 「手札からラッシュしたとき」「自軍コマンドをホールドして…ラッシュしたとき」は、モーフで出たときには発動しない（カード別）。
 * 全カードは sweep/handRushOnlyAllCards。
 *
 * 2026-12-30: XG7-049 ガタキリバコンボ【分身体】が、敵軍ターンにモーフで出たときにも発動し、自軍山札の上から2枚がオモテになっていた。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions } from "../index";
import { DEFAULT_DRIVERS, freezeProblems } from "../testing/noFreeze";
import type { CardInstance, GameState } from "../types/game";
import { DEFS, inst } from "./RS1-001-023.helpers";
import * as R5 from "./RS5-243-263.helpers";

const cmds = (prefix: string) => [R5.CMD.WB, R5.CMD.MA, R5.CMD.OT, R5.CMD.ET, R5.CMD.DA].map((c, i) => R5.released(c, `${prefix}${i}`));
const deck = (prefix: string, top: CardInstance[] = []) => [...top, ...Array.from({ length: 8 }, (_, i) => inst("TST-OP", `${prefix}${i}`))];
const faceUp = (id: string, key: string) => ({ ...inst(id, key), faceDown: false });
const MORPH = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";

/** 敵軍（player2）が自分のラッシュフェイズに手札からユニットをラッシュし、自軍（player1）のモーフの置き換え先を選ぶところ。 */
function enemyRush(zone: "rush" | "battle", morphId: string, targetId: string, top: CardInstance[], p1: Record<string, unknown> = {}): GameState {
  const s0 = R5.st({
    phase: "rush",
    activePlayer: "player2",
    player1: { hand: [inst("TST-OP", "h")], [zone]: [inst(morphId, "m")], power: [faceUp(targetId, "in"), ...R5.powerCards(6)], command: cmds("c"), deck: deck("d", top), ...p1 },
    player2: { hand: [inst("RS-161", "e")], hasChargedThisTurn: true, command: cmds("ec"), power: R5.powerCards(6), deck: deck("ed") },
  } as never);
  const defs = { ...s0.definitions, "MORPH-AIR": { ...DEFS["TST-UNIT-0"]!, id: "MORPH-AIR", name: "MORPH-AIR", text: MORPH, features: DEFS["RS-668"]!.features } as CardDefinition };
  const s = R5.rushFromHand({ ...s0, definitions: defs }, "player2", "RS-161:e").state;
  if (getLegalActions(s).some((x) => x.type === "resolve_effect_choice" && x.instanceId === `${targetId}:in`)) return s;
  throw new Error("モーフの選択が開かない");
}

function morph(s: GameState, id: string): GameState {
  const r = applyAction(s, getLegalActions(s).find((x) => x.type === "resolve_effect_choice" && x.instanceId === `${id}:in`)!);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}
const has = (list: CardInstance[], id: string) => list.some((c) => c.instanceId === id);

describe("XG7-049 仮面ライダーオーズ・ガタキリバコンボ【分身体】", () => {
  const top = () => [inst("XG7-049", "t1"), inst("XG7-049", "t2")];

  it.each([["rush", "XG6-055"], ["battle", "XG6-055"], ["battle", "XG6-058"], ["rush", "XP-030"]] as const)("敵軍ターンにモーフ（%s の %s と置き換え）で出たときは発動しない（山札は減らず、ガタキリバコンボは増えない）", (zone, morphId) => {
    const s = morph(enemyRush(zone, morphId, "XG7-049", top()), "XG7-049");
    const p = s.players.player1;
    expect(has(p[zone], "XG7-049:in")).toBe(true);
    expect(p.deck).toHaveLength(10);
    expect([...p.rush, ...p.battle].filter((c) => c.cardId === "XG7-049")).toHaveLength(1);
    expect(p.discard).toHaveLength(0);
    // 画面に「効果が発動」と出さない。
    expect(s.log.filter((l) => l.includes("|named_effect|XG7-049|"))).toEqual([]);
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("XG7-049");
  });

  it("対照: 手札からラッシュしたときは発動し、山札の上2枚のガタキリバコンボがラッシュエリアに出る", () => {
    const s0 = R5.st({ phase: "rush", player1: { hand: [inst("XG7-049", "k")], power: R5.powerCards(4), command: [R5.released(R5.CMD.WB, "c")], deck: deck("d", top()) } });
    const r = R5.rushFromHand(s0, "player1", "XG7-049:k");
    expect(r.ok).toBe(true);
    let s = r.state;
    for (let i = 0; i < 6 && s.pendingEffectChoice; i++) s = (applyAction(s, getLegalActions(s)[0]!) as { state: GameState }).state;
    expect(s.players.player1.rush.map((c) => c.instanceId).sort()).toEqual(["XG7-049:k", "XG7-049:t1", "XG7-049:t2"]);
  });

  it("モーフで出しても、しなくても、どのCPUでも止まらず、同じ局面を繰り返さない", () => {
    const start = () => enemyRush("battle", "XG6-055", "XG7-049", top(), { hand: [inst("RK-012", "mb"), inst("XG7-049", "h2")] });
    expect(freezeProblems(start, { drivers: DEFAULT_DRIVERS })).toEqual([]);
    expect(freezeProblems(() => morph(start(), "XG7-049"))).toEqual([]);
  });
});

describe("RS-296 バラクティカ【編隊出撃】", () => {
  it("航空機がモーフで出たときは発動しない（自軍コマンドをホールドしたラッシュではない）", () => {
    const s = morph(enemyRush("battle", "MORPH-AIR", "RS-668", [], { rush: [inst("RS-296", "bc")], hand: [inst("RS-668", "same")] }), "RS-668");
    expect(has(s.players.player1.battle, "RS-668:in")).toBe(true);
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("RS-296");
    expect(has(s.players.player1.hand, "RS-668:same")).toBe(true);
  });
});
