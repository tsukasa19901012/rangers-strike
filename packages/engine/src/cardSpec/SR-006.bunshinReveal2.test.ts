/**
 * SR-006 シュリケンジャーFM【超忍法・分身魔球】（atwiki/page-811）の横展開（2026-12-11）。
 * 「これが自軍エリアにある間、自軍山札の上のカードが1枚オモテになるたび、オモテにしたカードを効果の対象にする前に次の効果を発動できる⇒
 *  オモテにしたカードを手札に加える。そして、自分の手札からカードを1枚選び相手に見せ、オモテにしたカードのかわりに効果の対象にする。」
 * 発動の確認の後・数字の宣言の後・1回ずつ・ターンを終えるとき・オペレーション・敵軍山札（相手のシュリケンジャーFM）の形ごとに確かめる。
 */
import { describe, expect, it } from "vitest";
import type { GameAction } from "../types/actions";
import type { GameState, PendingEffectChoice } from "../types/game";
import type { GrantKeywordContext } from "../dsl/grantKeyword";
import { openEffectChoice } from "../rules/pendingChoices";
import { openXg7bTurnEndEntry } from "../rules/xg7/xg7bEffects";
import { beginDeclareNumberDeckReveal } from "../rules/keywordChoiceRuntime";
import { applyRk1TurnEndResident } from "../rules/rk/rk1NamedEffects";
import { XG5_KEYWORDS } from "../rules/xg5/xg5Core";
import { p1Battle, inst, deckCards } from "./XG7-024-046.helpers";
import { applyAction } from "../core/applyAction";

function step(s: GameState, a: GameAction): GameState {
  const r = applyAction(s, a);
  expect(r.ok, `${JSON.stringify(a)} ${r.ok ? "" : r.error}`).toBe(true);
  return r.state;
}
const pickId = (s: GameState, id: string) => step(s, { type: "resolve_effect_choice", playerId: s.pendingEffectChoice!.playerId, instanceId: id } as GameAction);
const skipIt = (s: GameState) => step(s, { type: "skip_effect_choice", playerId: s.pendingEffectChoice!.playerId } as GameAction);
const fm = () => inst("SR-006", "fm");

const EACH = "sr006_bunshin_makyu_each";
const confirm = (s: GameState) => step(s, { type: "confirm_effect_choice", playerId: s.pendingEffectChoice!.playerId } as GameAction);
/** 分身魔球の選択で、最初の1枚を手札の handId と入れ替え、残りは見送る。 */
function swapFirst(s: GameState, handId: string): GameState {
  expect(s.pendingEffectChoice?.effectId).toBe(EACH);
  s = pickId(s, handId);
  while (s.pendingEffectChoice?.effectId === EACH) s = skipIt(s);
  return s;
}
const open = (s: GameState, c: Omit<PendingEffectChoice, "selectedInstanceIds">) => openEffectChoice(s, { selectedInstanceIds: [], ...c } as PendingEffectChoice)!;
const kctx = (s: GameState, sourceCardId: string, src?: string) =>
  ({ playerId: "player1", phasePlayerId: "player1", sourceCardId, triggerSourceInstanceId: src, operationInstanceId: src }) as unknown as GrantKeywordContext;

describe("XG7-042 仮面ライダークウガ×仮面ライダーディケイド【ライダー大戦の世界】× SR-006（発動の確認の後）", () => {
  it("発動すると決めてから、5枚をオモテにする前に入れ替えられ、入れ替えたカードを手札に加える候補にできる（出典: atwiki/page-2130）", () => {
    const s0 = p1Battle({ battle: [inst("XG7-042", "k")], rush: [fm()], hand: [inst("TST-UNIT-7", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(5)] });
    let s = openXg7bTurnEndEntry(s0, "player1", "search:XG7-042:k");
    expect(s.pendingEffectChoice?.revealGate).toBe(true);
    s = confirm(s);
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-UNIT-0:y"]);
    s = swapFirst(s, "TST-UNIT-7:x");
    expect(s.pendingEffectChoice?.effectId).toBe("xg7042_rider_war");
    expect(s.pendingEffectChoice?.revealGate).toBeFalsy();
    expect(s.pendingEffectChoice?.validInstanceIds).toContain("TST-UNIT-7:x");
    expect(s.pendingEffectChoice?.validInstanceIds).not.toContain("TST-UNIT-0:y");
    expect(s.players.player1.hand.map((c) => c.instanceId)).toContain("TST-UNIT-0:y");
  });
  it("発動しなければ、分身魔球は開かない", () => {
    const s0 = p1Battle({ battle: [inst("XG7-042", "k")], rush: [fm()], hand: [inst("TST-UNIT-7", "x")], deck: deckCards(6) });
    const s = skipIt(openXg7bTurnEndEntry(s0, "player1", "search:XG7-042:k"));
    expect(s.pendingEffectChoice?.effectId).not.toBe(EACH);
  });
});

describe("XG2-069・XP-007 仮面ライダーNEW電王SF【カウント】× SR-006（数字の宣言の後）", () => {
  it("7を宣言し、上の必要パワー0を手札の必要パワー7と入れ替えると、必要パワー7の敵軍ユニットを選べる（出典: atwiki/page-1723）", () => {
    const s0 = p1Battle({ battle: [inst("XG2-069", "d")], rush: [fm()], hand: [inst("TST-UNIT-7", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] }, { battle: [inst("TST-UNIT-7", "e")] });
    let s = beginDeclareNumberDeckReveal(s0, kctx(s0, "XG2-069", "XG2-069:d"))!;
    s = pickId(s, "7");
    s = swapFirst(s, "TST-UNIT-7:x");
    expect(s.pendingEffectChoice?.effectId).toBe("declare_number_send_power");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["TST-UNIT-7:e"]);
    expect(s.players.player1.deck.at(-1)?.instanceId).toBe("TST-UNIT-7:x");
  });
});

describe("XG6-044 仮面ライダーNEW電王SF【カウンターストライク】× SR-006", () => {
  it("オモテにする前に入れ替え、入れ替えたカードの必要パワーの並びの敵軍Sユニットを捨札にする（出典: atwiki/page-2322）", () => {
    const s0 = p1Battle({ battle: [inst("XG6-044", "d")], rush: [fm()], hand: [inst("TST-UNIT-2", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] }, { battle: [inst("TST-UNIT-0", "e1"), inst("TST-UNIT-0", "e2")] });
    let s = open(s0, { playerId: "player1", phasePlayerId: "player2", sourceCardId: "XG6-044", sourceInstanceId: "XG6-044:d", effectId: "counter_strike_reveal", kind: "confirm", validInstanceIds: ["reveal"], optional: true });
    s = pickId(s, "reveal");
    s = swapFirst(s, "TST-UNIT-2:x");
    expect(s.players.player2.discard.map((c) => c.instanceId)).toEqual(["TST-UNIT-0:e2"]);
    expect(s.players.player1.deck.at(-1)?.instanceId).toBe("TST-UNIT-2:x");
  });
});

describe("RK-252・PK-013 変身音叉 音角 × SR-006（敵軍山札）", () => {
  it("敵軍山札の上をオモテにするときは、相手のシュリケンジャーFMで相手が入れ替える（出典: atwiki/page-1339）", () => {
    const s0 = p1Battle({ rush: [fm()], hand: [inst("TST-UNIT-7", "x")] }, { rush: [inst("SR-006", "efm")], hand: [inst("TST-UNIT-2", "ex")], deck: [inst("TST-UNIT-0", "ey"), ...deckCards(3, "ed")] });
    let s = open(s0, { playerId: "player1", phasePlayerId: "player1", sourceCardId: "RK-252", effectId: "rk252_onkaku", kind: "confirm", validInstanceIds: ["hibiki_rush", "reveal_draw"], optional: false });
    s = pickId(s, "reveal_draw");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    s = swapFirst(s, "TST-UNIT-2:ex");
    expect(s.players.player2.deck[0]?.instanceId).toBe("TST-UNIT-2:ex");
    expect(s.players.player2.hand.map((c) => c.instanceId)).toContain("TST-UNIT-0:ey");
  });
  it("「響鬼」を出すほうを選んだら、分身魔球は開かない", () => {
    const s0 = p1Battle({}, { rush: [inst("SR-006", "efm")], hand: [inst("TST-UNIT-2", "ex")] });
    let s = open(s0, { playerId: "player1", phasePlayerId: "player1", sourceCardId: "RK-252", effectId: "rk252_onkaku", kind: "confirm", validInstanceIds: ["hibiki_rush", "reveal_draw"], optional: false });
    s = pickId(s, "hibiki_rush");
    expect(s.pendingEffectChoice?.effectId).not.toBe(EACH);
  });
});

describe("XG5-058 ロイヤルストレートフラッシュ × SR-006", () => {
  it("5枚をオモテにする前に入れ替え、入れ替えたユニットの BP も合計に入る（出典: atwiki/page-2262）", () => {
    const s0 = p1Battle({ rush: [fm()], hand: [inst("TST-UNIT-7", "x")], deck: [inst("TST-OP", "o1"), inst("TST-OP", "o2"), inst("TST-OP", "o3"), inst("TST-OP", "o4"), inst("TST-OP", "o5"), ...deckCards(2)] }, { battle: [inst("TST-UNIT-0", "e")] });
    const r = XG5_KEYWORDS["XG5-058::royal_straight_flash"]!(s0, kctx(s0, "XG5-058", "XG5-058:op"));
    const s = swapFirst(r.state, "TST-UNIT-7:x");
    expect(s.pendingEffectChoice?.effectId).toBe("xg5_058_royal_straight_flash");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["TST-UNIT-0:e"]);
  });
});

describe("RK-010 ハイブリッドエネルギー × SR-006（ターンを終えるとき）", () => {
  it("オモテにする前に入れ替え、入れ替えたカードがオモテのまま山札の上に残る（出典: atwiki/page-210）", () => {
    const s0 = p1Battle({ rush: [fm()], operation: [inst("RK-010", "he")], hand: [inst("TST-UNIT-2", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] });
    let s = applyRk1TurnEndResident(s0, "player1", "RK-010", "player1")!;
    s = swapFirst(s, "TST-UNIT-2:x");
    expect(s.players.player1.deck[0]?.instanceId).toBe("TST-UNIT-2:x");
    expect(s.players.player1.deck[0]?.hybridRevealed).toBe(true);
    expect(s.players.player1.hand.map((c) => c.instanceId)).toContain("TST-UNIT-0:y");
  });
});

describe("RS-071 ヒドラー兵の卵 × SR-006", () => {
  it("オモテにする前に手札の「ヒドラー兵」（RS-080）と入れ替えると、ラッシュエリアに出す（出典: 公式テキスト）", () => {
    const s0 = { ...p1Battle({ rush: [fm()], operation: [inst("RS-071", "egg")], hand: [inst("RS-080", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] }), phase: "rush" as const };
    let s = step(s0, { type: "hidora_egg", playerId: "player1" } as GameAction);
    s = swapFirst(s, "RS-080:x");
    expect(s.players.player1.rush.map((c) => c.instanceId)).toContain("RS-080:x");
    expect(s.players.player1.hand.map((c) => c.instanceId)).toContain("TST-UNIT-0:y");
  });
});

describe("XG6-001 火の山、吠える × SR-006", () => {
  it("発動したら、自軍ダメージの数だけオモテにする前に入れ替えられる（出典: atwiki/page-2246）", () => {
    const s0 = p1Battle({ rush: [fm()], hand: [inst("TST-UNIT-2", "x")], damage: 2, deck: [inst("TST-UNIT-0", "y"), inst("TST-UNIT-0", "z"), ...deckCards(3)] } as never);
    let s = open(s0, { playerId: "player1", phasePlayerId: "player2", sourceCardId: "XG6-001", effectId: "xg6001_fire_mountain_confirm", kind: "confirm", validInstanceIds: [], optional: true, xg6Meta: { tags: [] } } as never);
    s = confirm(s);
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-UNIT-0:y"]);
    s = swapFirst(s, "TST-UNIT-2:x");
    expect(s.players.player1.hand.map((c) => c.instanceId)).toContain("TST-UNIT-0:y");
  });
});

import * as R5 from "./RS5-243-263.helpers";
describe("オペレーションで山札の上をオモテにする × SR-006", () => {
  it("RS-004 デンジマシーン: 3枚をオモテにする前に入れ替えると、入れ替えた手札のSユニットを手札に加える側に入る（出典: 公式テキスト）", () => {
    const s0 = R5.st({
      phase: "rush",
      player1: { hand: [inst("RS-004", "op"), inst("RK-202", "x")], rush: [fm()], power: R5.powerCards(5), command: [R5.released(R5.CMD.OT, "c")], deck: [inst("TST-OP", "o1"), inst("TST-OP", "o2"), inst("TST-OP", "o3"), ...deckCards(2, "rest")] },
    });
    let s = R5.payAndUse(s0, "player1", "RS-004:op");
    s = swapFirst(s, "RK-202:x");
    expect(s.pendingEffectChoice?.kind).toBe("denji_machine");
    expect(s.pendingEffectChoice?.denjiMachineMeta?.toHandInstanceIds).toEqual(["RK-202:x"]);
  });
  it("RS-607 ファルコンサモナー: 1回ごとに、オモテにする前に入れ替えられる（出典: atwiki/page-1449）", () => {
    const s0 = R5.st({
      phase: "rush",
      player1: { hand: [inst("RS-607", "op"), inst("TST-UNIT-0", "x")], rush: [fm()], power: R5.powerCards(6), command: [R5.released(R5.CMD.WB, "c"), R5.released(R5.CMD.WB, "c2")], deck: [inst("TST-OP", "o1"), ...deckCards(3, "rest")] },
      player2: { damage: 2 } as never,
    });
    let s = R5.payAndUse(s0, "player1", "RS-607:op");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-OP:o1"]);
    s = swapFirst(s, "TST-UNIT-0:x");
    expect(s.players.player1.hand.map((c) => c.instanceId)).toContain("TST-OP:o1");
  });
  it("RM-004 巨獣特捜: 敵軍山札をオモテにするときは、相手のシュリケンジャーFMで相手が入れ替える（出典: atwiki/page-891）", () => {
    const s0 = R5.st({
      phase: "rush",
      player1: { hand: [inst("RM-004", "op")], power: [...R5.powerCards(9), { ...inst("TST-UNIT-0", "dmg"), faceDown: true }], command: [R5.released(R5.CMD.OT, "c"), R5.released(R5.CMD.OT, "c2")] },
      player2: { rush: [inst("SR-006", "efm")], hand: [inst("TST-UNIT-2", "ex")], deck: [inst("TST-OP", "e1"), ...deckCards(3, "ed")] },
    });
    const s = R5.payAndUse(s0, "player1", "RM-004:op");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-OP:e1"]);
  });
});
