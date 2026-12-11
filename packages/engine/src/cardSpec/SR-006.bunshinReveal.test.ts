/**
 * SR-006 シュリケンジャーFM【超忍法・分身魔球】（atwiki/page-811）
 * 「これが自軍エリアにある間、自軍山札の上のカードが1枚オモテになるたび、オモテにしたカードを効果の対象にする前に次の効果を発動できる⇒
 *  オモテにしたカードを手札に加える。そして、自分の手札からカードを1枚選び相手に見せ、オモテにしたカードのかわりに効果の対象にする。」
 * 2026-12-11 報告（RK-190 フォッグマザー）の横展開: 自軍山札の上をオモテにする効果すべてで、オモテにしたカードを使う前に入れ替えられる。
 * 入れ替えた手札のカードは、オモテにしたカードがあった山札の位置に置き、効果はそれを使う。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { p1Battle, inst, deckCards, ncBoard } from "./XG7-024-046.helpers";

const EACH = "sr006_bunshin_makyu_each";
export function step(s: GameState, a: GameAction): GameState {
  const r = applyAction(s, a);
  expect(r.ok, `${JSON.stringify(a)} ${r.ok ? "" : r.error}`).toBe(true);
  return r.state;
}
export const pickId = (s: GameState, id: string) => step(s, { type: "resolve_effect_choice", playerId: s.pendingEffectChoice!.playerId, instanceId: id } as GameAction);
export const skipIt = (s: GameState) => step(s, { type: "skip_effect_choice", playerId: s.pendingEffectChoice!.playerId } as GameAction);
export const enter = (s: GameState, id: string) => step(s, { type: "move_to_battle", playerId: "player1", instanceId: id } as GameAction);
export const fm = () => inst("SR-006", "fm");
const zoneOf = (s: GameState, id: string) => (["hand", "deck", "discard", "rush", "battle", "power", "command"] as const).find((z) => s.players.player1[z].some((c) => c.instanceId === id));

describe("RK-259 ジェネラルシャドウ【トランプ占い】× SR-006", () => {
  const board = () => p1Battle({ rush: [inst("RK-259", "g"), fm()], hand: [inst("RK-113", "x")], deck: [inst("RM-057", "y"), ...deckCards(4)] }, { battle: [inst("RK-202", "e1")] });
  it("オモテにしたカード（必要パワー2）を手札の必要パワー1と入れ替えると、BP+4000（出典: atwiki/page-1258）", () => {
    let s = enter(board(), "RK-259:g");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["RM-057:y"]);
    s = pickId(s, "RK-113:x");
    expect(zoneOf(s, "RM-057:y")).toBe("hand");
    expect(s.players.player1.deck.at(-1)?.instanceId).toBe("RK-113:x");
    expect(s.players.player1.battle.find((c) => c.instanceId === "RK-259:g")?.bpModifier ?? 0).toBe(4000);
  });
  it("入れ替えなければ、オモテにしたカード（必要パワー2）で相手がドローを選べる", () => {
    let s = enter(board(), "RK-259:g");
    s = skipIt(s);
    expect(s.pendingEffectChoice?.effectId).toBe("rk259_tarot_draw");
    expect(s.players.player1.deck.at(-1)?.instanceId).toBe("RM-057:y");
  });
});

import * as R5 from "./RS5-243-263.helpers";
describe("RS-250・RS-028 ジャッジメント × SR-006", () => {
  for (const id of ["RS-250", "RS-028"]) {
    it(`${id}: オモテにしたカード（Mユニット）を手札のSユニットと入れ替えると、Sのターゲットを撃破する（出典: atwiki/page-32）`, () => {
      const s0 = R5.st({
        phase: "rush",
        player1: { hand: [inst(id, "op"), inst("RK-202", "x")], rush: [fm()], power: R5.powerCards(5), command: [R5.released(R5.CMD.OT, "c")], deck: [inst("TST-UNIT-2", "y"), ...deckCards(2, "rest")] },
        player2: { battle: [inst("TST-UNIT-0", "t")] },
      });
      let s = R5.payAndUse(s0, "player1", `${id}:op`, { targetInstanceId: "TST-UNIT-0:t" });
      if (s.pendingEffectChoice?.validInstanceIds.includes("TST-UNIT-0:t")) s = R5.pick(s, "TST-UNIT-0:t");
      expect(s.pendingEffectChoice?.effectId).toBe(EACH);
      expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-UNIT-2:y"]);
      s = pickId(s, "RK-202:x");
      expect(s.players.player2.discard.map((c) => c.instanceId)).toContain("TST-UNIT-0:t");
      expect(zoneOf(s, "TST-UNIT-2:y")).toBe("hand");
      expect(s.players.player1.deck.at(-1)?.instanceId).toBe("RK-202:x");
    });
  }
});

// ---------------------------------------------------------------------------
// バトルエリアに出たときに「自軍山札の上から1枚をオモテにしてもよい」系（自分を選ぶとオモテにする）。
import { strikeDamageFor } from "../rules/combo";
const spOfP1 = (s: GameState, id: string) => strikeDamageFor(s.definitions, s.players.player1.battle.find((c) => c.instanceId === id)!, s, "player1");
/** 出したユニット self の効果の確認・選択を「発動する」で進めて、分身魔球の選択が開いた state を返す。 */
function openSwapOnEnter(s0: GameState, self: string, source: string): GameState {
  let s = enter(s0, self);
  for (let i = 0; i < 4 && s.pendingEffectChoice && s.pendingEffectChoice.effectId !== EACH; i++) {
    const p = s.pendingEffectChoice;
    if (p.sourceCardId !== source) { s = skipIt(s); continue; }
    const c = p.kind === "confirm" ? applyAction(s, { type: "confirm_effect_choice", playerId: p.playerId } as GameAction) : null;
    s = c?.ok ? c.state : pickId(s, p.validInstanceIds.includes(self) ? self : (p.validInstanceIds[0] ?? self));
  }
  expect(s.pendingEffectChoice?.effectId).toBe(EACH);
  return s;
}

describe("バトルエリアに出たときに山札の上から1枚をオモテにする × SR-006", () => {
  it("RS-596 炎神大将軍【炎神剣】: 炎神でない上のカードを手札の炎神（RS-597）と入れ替えると SP2（出典: atwiki/page-1216）", () => {
    let s = openSwapOnEnter(p1Battle({ rush: [inst("RS-596", "u"), fm()], hand: [inst("RS-597", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] }), "RS-596:u", "RS-596");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-UNIT-0:y"]);
    s = pickId(s, "RS-597:x");
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
    expect(s.players.player1.deck.at(-1)?.instanceId).toBe("RS-597:x");
    expect(spOfP1(s, "RS-596:u")).toBe(2);
  });
  it("RS-665 キョウレツオー【キョウレツエクスプレス】: 手札の炎神（RS-597）と入れ替えると SP1（出典: atwiki/page-1476）", () => {
    let s = openSwapOnEnter(p1Battle({ rush: [inst("RS-665", "u"), fm()], hand: [inst("RS-597", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] }), "RS-665:u", "RS-665");
    s = pickId(s, "RS-597:x");
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
    expect(s.players.player1.deck.at(-1)?.instanceId).toBe("RS-597:x");
    expect(spOfP1(s, "RS-665:u")).toBe(1);
  });
  it("RS-641 ギガバイタスSM【スクランブル】: 手札のSCユニットと入れ替えると、それをラッシュエリアに出す（出典: atwiki/page-1465）", () => {
    let s = openSwapOnEnter(p1Battle({ rush: [inst("RS-641", "u"), fm()], hand: [inst("RS-643", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] }), "RS-641:u", "RS-641");
    s = pickId(s, "RS-643:x");
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
    expect(zoneOf(s, "RS-643:x")).toBe("rush");
  });
});

import * as R4 from "./RS4-222-242.helpers";
describe("共通の選択で山札の上をオモテにする効果 × SR-006", () => {
  it("RS-229 爆竜ブラキオサウルス【超ハンガー進化】: 上のカードを手札の WB の M ユニット（RS-035）と入れ替えると、それをラッシュエリアに出す（出典: atwiki/page-98）", () => {
    const s0 = R4.st({ player1: { rush: [inst("RS-229", "br"), fm()], hand: [inst("RS-035", "x")], command: R4.releasedN(2), deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] }, player2: { battle: [inst("TST-UNIT-0", "e")] } });
    let s = R4.enterWithHold(s0, "RS-229:br", ["TST-OP:rc0", "TST-OP:rc1"]);
    s = R4.pick(s, "draw");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-UNIT-0:y"]);
    s = pickId(s, "RS-035:x");
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
    expect(zoneOf(s, "RS-035:x")).toBe("rush");
  });

  it("RS-585 ボウケンシルバー【サガスピアー】: 3枚のうち1枚目を手札のSPのあるユニットと入れ替えると SP1、それは山札の上に戻る（出典: atwiki/page-1141）", () => {
    let s = enter(p1Battle({ rush: [inst("RS-585", "sv"), fm()], hand: [inst("TST-UNIT-0", "x")], deck: [inst("TST-OP", "o1"), inst("TST-OP", "o2"), inst("TST-OP", "o3"), inst("TST-OP", "deep")] }), "RS-585:sv");
    s = pickId(s, "deck_own");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    s = pickId(s, "TST-UNIT-0:x");
    while (s.pendingEffectChoice?.effectId === EACH) s = skipIt(s);
    expect(zoneOf(s, "TST-OP:o1")).toBe("hand");
    expect(s.players.player1.deck.slice(0, 3).map((c) => c.instanceId).sort()).toEqual(["TST-OP:o2", "TST-OP:o3", "TST-UNIT-0:x"]);
    expect(spOfP1(s, "RS-585:sv")).toBe(1);
  });

  it("RS-585: 敵軍の山札をオモテにするときは、相手のシュリケンジャーFMで相手が入れ替えられる（自分のSR-006は使えない）", () => {
    let s = enter(p1Battle({ rush: [inst("RS-585", "sv"), fm()], hand: [inst("TST-UNIT-0", "x")], deck: deckCards(4) }, { rush: [inst("SR-006", "efm")], hand: [inst("TST-UNIT-0", "ex")], deck: [inst("TST-OP", "e1"), inst("TST-OP", "e2"), inst("TST-OP", "e3")] }), "RS-585:sv");
    s = pickId(s, "deck_enemy");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-OP:e1"]);
  });
});

describe("お互いに山札の上から1枚をオモテにする勝負 × SR-006", () => {
  const OWN = () => [inst("RK-113", "y1"), inst("RK-113", "y2"), ...deckCards(2)];
  const ENEMY = () => [inst("RM-057", "e1"), inst("RM-057", "e2"), ...deckCards(2, "ed")];
  it("RS-515 エンジンオー【ゴーオンソード】: 自分の2枚（必要パワー1）を手札の必要パワー5と入れ替えると2連勝で SP3（出典: atwiki/page-760）", () => {
    let s = openSwapOnEnter(p1Battle({ rush: [inst("RS-515", "u"), fm()], hand: [inst("XG5-053", "h1"), inst("XG5-053", "h2")], deck: OWN() }, { deck: ENEMY() }), "RS-515:u", "RS-515");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["RK-113:y1"]);
    s = pickId(s, "XG5-053:h1");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    s = pickId(s, "XG5-053:h2");
    expect(zoneOf(s, "RK-113:y1")).toBe("hand");
    expect(zoneOf(s, "RK-113:y2")).toBe("hand");
    expect(spOfP1(s, "RS-515:u")).toBe(3);
  });
  it("RS-515: 相手のシュリケンジャーFMで、相手も自分の山札の2枚を入れ替えられる（自分のあと）", () => {
    let s = openSwapOnEnter(p1Battle({ rush: [inst("RS-515", "u"), fm()], hand: [inst("XG5-053", "h1")], deck: OWN() }, { rush: [inst("SR-006", "efm")], hand: [inst("TST-OP", "eh")], deck: ENEMY() }), "RS-515:u", "RS-515");
    expect(s.pendingEffectChoice?.playerId).toBe("player1");
    s = skipIt(skipIt(s));
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["RM-057:e1"]);
  });
  it("XG6-008 炎神剣: 自分の2枚を手札の必要パワー5と入れ替えると2連勝し、敵軍ユニットを選んで撃破できる（出典: atwiki/page-2345）", () => {
    const s0 = R5.st({
      phase: "rush",
      player1: { hand: [inst("XG6-008", "op"), inst("XG5-053", "h1"), inst("XG5-053", "h2")], rush: [fm()], power: R5.powerCards(5), command: [R5.released(R5.CMD.OT, "c")], deck: OWN() },
      player2: { battle: [inst("TST-UNIT-0", "t")], deck: ENEMY() },
    });
    let s = R5.payAndUse(s0, "player1", "XG6-008:op");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    s = pickId(pickId(s, "XG5-053:h1"), "XG5-053:h2");
    expect(s.pendingEffectChoice?.effectId).toBe("xg6008_sword_win");
    expect(s.pendingEffectChoice?.validInstanceIds).toContain("TST-UNIT-0:t");
  });
});

// ---------------------------------------------------------------------------
// 残りの山札の上をオモテにする効果（2026-12-11 横展開の続き）。
const legalOf = (s: GameState) => R5.legal(s);
/** 効果の確認・選択を「発動する」で進め、分身魔球の選択が開いた state を返す（相手の選択は先頭で答える）。 */
function driveToEach(s0: GameState, source: string): GameState {
  let s = s0;
  for (let i = 0; i < 8 && s.pendingEffectChoice && s.pendingEffectChoice.effectId !== EACH; i++) {
    const p = s.pendingEffectChoice;
    if (p.sourceCardId !== source && p.playerId === "player1") { s = skipIt(s); continue; }
    const c = p.kind === "confirm" ? applyAction(s, { type: "confirm_effect_choice", playerId: p.playerId } as GameAction) : null;
    if (c?.ok && c.state.pendingEffectChoice !== p) { s = c.state; continue; }
    const id = p.validInstanceIds.find((v) => v === "accept" || v === "confirm") ?? p.validInstanceIds[0]!;
    s = pickId(s, id);
  }
  expect(s.pendingEffectChoice?.effectId).toBe(EACH);
  return s;
}
const activate = (s: GameState, id: string) => R5.act(s, legalOf(s).find((a) => a.playerId === "player1" && a.type !== "end_phase" && JSON.stringify(a).includes(id))!);

describe("ラッシュ・バトルエリアに出たときの山札の上をオモテにする効果 × SR-006（横展開の続き）", () => {
  it("XG3-053 港区のウワン【分裂】: 2枚のうち1枚目を手札の「港区のウワン」と入れ替えると、それをラッシュエリアに出す（出典: atwiki/page-1917）", () => {
    let s = driveToEach(enter(p1Battle({ rush: [inst("XG3-053", "u"), fm()], hand: [inst("XG3-053", "x")], deck: [inst("TST-OP", "y1"), inst("TST-OP", "y2"), ...deckCards(3)] }), "XG3-053:u"), "XG3-053");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-OP:y1"]);
    s = pickId(s, "XG3-053:x");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    s = skipIt(s);
    expect(zoneOf(s, "XG3-053:x")).toBe("rush");
    expect(zoneOf(s, "TST-OP:y1")).toBe("hand");
    expect(zoneOf(s, "TST-OP:y2")).toBe("discard");
  });

  it("XG3-071 キバーラ【カプッ】: 上のユニットカードを手札のオペレーションと入れ替えると、それを手札に加える（出典: atwiki/page-1931）", () => {
    const s0 = R5.st({ phase: "rush", player1: { hand: [inst("XG3-071", "k"), inst("TST-OP", "x")], rush: [fm()], power: R5.powerCards(2), command: [R5.released(R5.CMD.MA, "c")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] } });
    const r = R5.rushFromHand(s0, "player1", "XG3-071:k");
    expect(r.ok, r.error).toBe(true);
    let s = driveToEach(r.state, "XG3-071");
    s = pickId(s, "TST-OP:x");
    expect(zoneOf(s, "TST-OP:x")).toBe("hand");
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
  });

  it("XG4-020 リボルバーマンモス【カラクリボール発射】: オモテにする前に入れ替えられ、入れ替えたカードを手札に加える（出典: atwiki/page-2106）", () => {
    let s = driveToEach(R5.enterHold(p1Battle({ rush: [inst("XG4-020", "rm"), fm()], command: R5.releasedN(2), hand: [inst("TST-OP", "x")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] }), "XG4-020:rm"), "XG4-020");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-UNIT-0:y"]);
    s = pickId(s, "TST-OP:x");
    expect(zoneOf(s, "TST-OP:x")).toBe("hand");
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
  });

  it("XG6-028 スカイオン【赤き空の獅子】: 上のカードを手札のシーレオン（特徴「獣」）と入れ替えると、それを手札に加える（出典: atwiki/page-2285）", () => {
    const s0 = R5.st({ phase: "rush", player1: { hand: [inst("XG6-028", "k"), inst("XG6-027", "x")], rush: [fm()], power: R5.powerCards(4), command: [R5.released(R5.CMD.MA, "c")], deck: [inst("TST-OP", "y"), ...deckCards(3)] } });
    const r = R5.rushFromHand(s0, "player1", "XG6-028:k");
    expect(r.ok, r.error).toBe(true);
    let s = driveToEach(r.state, "XG6-028");
    s = pickId(s, "XG6-027:x");
    expect(zoneOf(s, "XG6-027:x")).toBe("hand");
    expect(zoneOf(s, "TST-OP:y")).toBe("hand");
  });

  it("XG6-046 仮面ライダーディエンドCF【ゲキジョウバン】: オモテにする8枚それぞれを、使う前に入れ替えられる（出典: atwiki/page-2314）", () => {
    const s0 = R5.st({ phase: "rush", player1: { hand: [inst("XG6-046", "k"), inst("TST-OP", "x")], rush: [fm()], power: R5.powerCards(8), command: [R5.released(R5.CMD.OT, "c")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(9)] } });
    const r = R5.rushFromHand(s0, "player1", "XG6-046:k");
    expect(r.ok, r.error).toBe(true);
    let s = driveToEach(r.state, "XG6-046");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-UNIT-0:y"]);
    s = pickId(s, "TST-OP:x");
    let n = 1;
    while (s.pendingEffectChoice?.effectId === EACH) { s = skipIt(s); n++; }
    expect(n).toBe(8);
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
  });

  it("XG7-022 マジピンク×マジブルー【トゥインクルイリュージョン】: 入れ替えた手札のカードを手札に加え、その必要パワーで敵軍ユニットを選ぶ（出典: atwiki/page-2390）", () => {
    const s0 = ncBoard("XG7-022:mp", 2, { rush: [fm()], hand: [inst("XG3-053", "x")], deck: [inst("TST-OP", "y"), ...deckCards(3)] }, { battle: [inst("XG3-071", "e2"), inst("XG3-053", "e3")], deck: deckCards(3, "e") });
    let s = driveToEach(s0, "XG7-022");
    s = pickId(s, "XG3-053:x");
    expect(zoneOf(s, "XG3-053:x")).toBe("hand");
    expect(zoneOf(s, "TST-OP:y")).toBe("hand");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["XG3-053:e3"]);
  });

  it("XG7-049 ガタキリバコンボ【分身体】: 1枚目を手札のガタキリバコンボと入れ替えると、それをラッシュエリアに出す（出典: atwiki/page-2412）", () => {
    const s0 = R5.st({ phase: "rush", player1: { hand: [inst("XG7-049", "k"), inst("XG7-049", "x")], rush: [fm()], power: R5.powerCards(4), command: [R5.released(R5.CMD.WB, "c")], deck: [inst("TST-OP", "y1"), inst("TST-OP", "y2"), ...deckCards(3)] } });
    const r = R5.rushFromHand(s0, "player1", "XG7-049:k");
    expect(r.ok, r.error).toBe(true);
    let s = driveToEach(r.state, "XG7-049");
    s = pickId(s, "XG7-049:x");
    s = skipIt(s);
    for (let i = 0; i < 4 && s.pendingEffectChoice; i++) s = pickId(s, s.pendingEffectChoice.validInstanceIds[0]!);
    expect(zoneOf(s, "XG7-049:x")).toBe("rush");
    expect(zoneOf(s, "TST-OP:y1")).toBe("hand");
    expect(zoneOf(s, "TST-OP:y2")).toBe("discard");
  });

  it("XG1-054 仮面ライダーアギトSHF【シャイニングカリバー】: オモテにするかを先に聞き、入れ替えたカードの必要パワーで敵軍ユニットを選ぶ（出典: atwiki/page-1670）", () => {
    const s0 = p1Battle({ rush: [inst("XG1-054", "u"), fm()], hand: [inst("XG4-020", "x")], deck: [inst("XG3-053", "y1"), inst("XG3-053", "y2"), ...deckCards(3)] }, { battle: [inst("XG4-035", "e4")] });
    let s = driveToEach(enter(s0, "XG1-054:u"), "XG1-054");
    s = pickId(s, "XG4-020:x");
    s = skipIt(s);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG1-054");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["XG4-035:e4"]);
    expect(zoneOf(s, "XG3-053:y1")).toBe("hand");
  });
});

describe("起動・オペレーション・NC で山札の上をオモテにする効果 × SR-006（横展開の続き）", () => {
  it("XP-031【メダルと切符と40周年】: 捨札を除外したとき、3枚それぞれを入れ替えられる（出典: atwiki/page-2446）", () => {
    let s = activate(R5.st({ phase: "rush", player1: { rush: [inst("XP-031", "tt"), fm()], hand: [inst("TST-OP", "x")], discard: [inst("XP-026", "ac")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(4)] } }), "XP-031:tt");
    s = pickId(s, "XP-026:ac");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    s = pickId(s, "TST-OP:x");
    s = skipIt(skipIt(s));
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
    expect(s.pendingEffectChoice?.validInstanceIds).toContain("TST-OP:x");
    expect(zoneOf(s, "XP-026:ac")).toBeUndefined();
  });

  it("XG4-035【モヂカラのプログラム】: ET のコマンドをホールドしたとき、上のカードを入れ替えられる（出典: atwiki/page-2044）", () => {
    let s = activate(R5.st({ phase: "rush", player1: { rush: [inst("XG4-035", "sg"), fm()], hand: [inst("TST-OP", "x")], command: [R5.released(R5.CMD.ET, "et")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(3)] } }), "XG4-035:sg");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    s = pickId(s, "TST-OP:x");
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG4-035");
  });

  it("RK-084 トリックベント: 3枚それぞれを入れ替えられ、入れ替えたカードは捨札になる（出典: atwiki/page-642）", () => {
    const s0 = R5.st({ phase: "rush", player1: { hand: [inst("RK-084", "op"), inst("TST-OP", "x")], rush: [fm()], power: R5.powerCards(4), command: [R5.released(R5.CMD.WB, "c")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(4)] } });
    let s = R5.payAndUse(s0, "player1", "RK-084:op");
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    s = pickId(s, "TST-OP:x");
    s = skipIt(skipIt(s));
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
    expect(zoneOf(s, "TST-OP:x")).toBe("discard");
  });

  it("RK-089 乗車拒否: 相手の分の後、自分の山札の3枚それぞれを入れ替えられる（出典: atwiki/page-667）", () => {
    const s0 = R5.st({ phase: "rush", player1: { hand: [inst("RK-089", "op"), inst("TST-OP", "x")], rush: [fm()], power: R5.powerCards(1), command: [R5.released(R5.CMD.OT, "c")], deck: [inst("TST-UNIT-0", "y"), ...deckCards(4)] }, player2: { deck: deckCards(4, "e") } });
    let s = R5.payAndUse(s0, "player1", "RK-089:op");
    s = driveToEach(s, "RK-089");
    expect(s.pendingEffectChoice?.playerId).toBe("player1");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["TST-UNIT-0:y"]);
    s = pickId(s, "TST-OP:x");
    expect(zoneOf(s, "TST-UNIT-0:y")).toBe("hand");
  });

  it("RS-353 デンジファイター【ファイターチェンジ】: 1枚ずつオモテにする前に入れ替えられ、入れ替えた手札のメカ L を手札に戻す（出典: atwiki/page-551）", () => {
    const s0 = R5.st({ phase: "rush", player1: { hand: [inst("RS-353", "df"), inst("RS-353", "x")], rush: [...[0, 1, 2, 3, 4].map((i) => inst("TST-UNIT-0", `f${i}`)), fm()], power: R5.powerCards(5), command: R5.releasedN(1, "TST-OP-OT"), deck: [inst("TST-OP", "y1"), inst("TST-OP", "y2"), ...deckCards(4)] } });
    const r = R5.rushFromHand(s0, "player1", "RS-353:df");
    expect(r.ok, r.error).toBe(true);
    let s = r.state;
    for (let i = 0; i < 6 && s.pendingEffectChoice?.sourceCardId !== "RS-353"; i++) s = pickId(s, s.pendingEffectChoice!.validInstanceIds[0]!);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-353");
    const gate = applyAction(s, { type: "confirm_effect_choice", playerId: "player1" } as GameAction);
    if (gate.ok) s = gate.state;
    s = pickId(s, s.pendingEffectChoice!.validInstanceIds[0]!);
    expect(s.pendingEffectChoice?.effectId).toBe(EACH);
    s = pickId(s, "RS-353:x");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-353");
    expect(s.pendingEffectChoice?.viewedInstanceIds).toEqual(["RS-353:x"]);
    s = skipIt(s);
    expect(zoneOf(s, "RS-353:x")).toBe("hand");
    expect(zoneOf(s, "TST-OP:y1")).toBe("hand");
  });

  it("RS-077 機関車仮面 NC【競争】: 自分の上のカードを手札の必要パワー5と入れ替えると勝って手札に加える（出典: atwiki/page-1020）", () => {
    const s0 = ncBoard("RS-077:u", 2, { rush: [fm()], hand: [inst("XG4-020", "x")], deck: [inst("TST-OP", "y"), ...deckCards(3)] }, { deck: [inst("XG3-053", "e1"), ...deckCards(3, "e")] });
    let s = driveToEach(s0, "RS-077");
    s = pickId(s, "XG4-020:x");
    expect(zoneOf(s, "TST-OP:y")).toBe("hand");
    expect(zoneOf(s, "XG4-020:x")).toBe("hand");
  });
});
