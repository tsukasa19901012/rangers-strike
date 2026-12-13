/**
 * docs/rules/07-keywords.md「ウイング」節（R-KW-WING-01〜04）のルール仕様テスト。
 * 出典: grnrngr/faq-card-9「ウイング」Q1〜Q6、atwiki/page-1537。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { markBattleBlocked } from "../rules/turnModifiers";
import { act, canAttack, canStrike, card, hasLegal, inst, KW, state, unitDef, where } from "./07-helpers";

const WING = unitDef("RSPEC-WING", { text: KW.wing, bp: 5000, sp: 1 });
const ENEMY = unitDef("RSPEC-ENEMY", { bp: 3000 });
const w = inst(WING.id, "w");
const e = inst(ENEMY.id, "e");

function battlePhase(over: Partial<GameState["players"]["player1"]> = {}): GameState {
  return state([WING, ENEMY], {
    phase: "battle",
    player1: { rush: [w], ...over },
    player2: { battle: [e] },
  });
}

const canHold = (s: GameState, id = w.instanceId) =>
  hasLegal(s, (a) => a.type === "hold_for_wing" && a.instanceId === id);
const canEnter = (s: GameState, id = w.instanceId) =>
  hasLegal(
    s,
    (a) =>
      (a.type === "move_to_battle" && a.instanceId === id) ||
      (a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === id),
  );

describe("R-KW-00 共通（キーワードは※記載のものだけ）", () => {
  // 「ダークウイング」はウイングではない
  it("R-KW-00: 効果名に「ウイング」を含むだけのユニットはウイングを発動できない（出典: docs/rules/07 R-KW-00、atwiki/page-2355 本文）", () => {
    // 既知の不具合: E12（テキスト部分一致で判定）
    const darkWing = unitDef("RSPEC-DARKWING", {
      text: "【ダークウイング】これがバトルエリアに出たとき、敵軍Sユニットを1体選びホールドする。",
    });
    const d = inst(darkWing.id, "d");
    const s = state([darkWing, ENEMY], { phase: "battle", player1: { rush: [d] }, player2: { battle: [e] } });
    expect(canHold(s, d.instanceId)).toBe(false);
  });
});

describe("R-KW-WING-01 規定文", () => {
  // 「ラッシュエリアでホールドして、ラッシュエリアからアタックできる」
  it("R-KW-WING-01: 自軍バトルフェイズにラッシュエリアでホールドし、そこから敵軍ユニットにアタックできる（出典: grnrngr/faq-card-9 ウイング Q1）", () => {
    let s = battlePhase();
    expect(canHold(s)).toBe(true);
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: w.instanceId });
    expect(card(s, "player1", w.instanceId)?.commandHeld).toBe(true);
    expect(where(s, "player1", w.instanceId)).toBe("rush");
    expect(canAttack(s, w.instanceId, e.instanceId)).toBe(true);
    s = act(s, { type: "battle", playerId: "player1", attackerInstanceId: w.instanceId, defenderInstanceId: e.instanceId });
    // BP5000 対 BP3000: 敵が撃破され、ウイングのユニットはラッシュエリアに残る
    expect(where(s, "player2", e.instanceId)).toBe("discard");
    expect(where(s, "player1", w.instanceId)).toBe("rush");
  });

  // 「相手のユニットにアタックすることができます」
  it("R-KW-WING-01: アタック先は相手のユニットなので、敵軍バトルエリアが空ならウイングでアタックもストライクもできない（出典: grnrngr/faq-card-9 ウイング Q1）", () => {
    let s = state([WING, ENEMY], { phase: "battle", player1: { rush: [w] }, player2: { battle: [] } });
    if (canHold(s)) {
      s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: w.instanceId });
    }
    expect(hasLegal(s, (a) => a.type === "battle" && a.attackerInstanceId === w.instanceId)).toBe(false);
    expect(canStrike(s, w.instanceId)).toBe(false);
  });

  // ホールドはアタックの手順の一部。アタック先がいないのにホールドだけする（空打ち）ことはできない。
  it("R-KW-WING-01: アタックできる敵軍ユニットがいなければウイングのホールド自体ができない（空打ち不可）（出典: grnrngr/faq-card-9 ウイング Q1「ホールドして、ラッシュエリアからアタックできる」）", () => {
    const empty = state([WING, ENEMY], { phase: "battle", player1: { rush: [w] }, player2: { battle: [] } });
    expect(canHold(empty)).toBe(false);
    // 敵軍ラッシュエリアのユニットには（効果がなければ）アタックできないので、ラッシュにしかいなくても同じ。
    const rushOnly = state([WING, ENEMY], { phase: "battle", player1: { rush: [w] }, player2: { rush: [e] } });
    expect(canHold(rushOnly)).toBe(false);
    expect(canHold(battlePhase())).toBe(true);
  });
});

describe("R-KW-WING-02 公式Q&A", () => {
  // 「なんらかの制限を受けて…出られない状態でも」→「はい、できます」
  it("R-KW-WING-02: バトルエリアに出られない制限を受けていてもウイングは発動できる（出典: grnrngr/faq-card-9 ウイング Q2）", () => {
    const s0 = battlePhase();
    const s: GameState = {
      ...s0,
      players: { ...s0.players, player1: markBattleBlocked(s0.players.player1, w.instanceId) },
    };
    expect(canEnter(s)).toBe(false);
    expect(canHold(s)).toBe(true);
  });

  // 「自軍バトルフェイズ以外のフェイズに」→「いいえ」
  it("R-KW-WING-02: 自軍ラッシュフェイズにはウイングを発動できない（出典: grnrngr/faq-card-9 ウイング Q3）", () => {
    const s = state([WING, ENEMY], { phase: "rush", player1: { rush: [w] }, player2: { battle: [e] } });
    expect(canHold(s)).toBe(false);
  });

  // 「自軍バトルフェイズ以外のフェイズに」→「いいえ」
  it("R-KW-WING-02: 敵軍バトルフェイズにはウイングを発動できない（出典: grnrngr/faq-card-9 ウイング Q3）", () => {
    const s = state([WING, ENEMY], {
      phase: "battle",
      activePlayer: "player2",
      player1: { rush: [w] },
      player2: { rush: [inst("TST-UNIT-0", "x")], battle: [e] },
    });
    expect(hasLegal(s, (a) => a.type === "hold_for_wing" && a.playerId === "player1")).toBe(false);
  });

  // 「発動したそのターン中にバトルエリアに出ることが」→「いいえ」
  it("R-KW-WING-02: ウイングを発動したターン、そのユニットはバトルエリアに出られない（出典: grnrngr/faq-card-9 ウイング Q4）", () => {
    let s = battlePhase();
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: w.instanceId });
    s = act(s, { type: "battle", playerId: "player1", attackerInstanceId: w.instanceId, defenderInstanceId: e.instanceId });
    expect(canEnter(s)).toBe(false);
  });

  // 「コマンドゾーンやパワーゾーンなど…以外の場所からでも」→「いいえ」
  it("R-KW-WING-02: コマンドゾーンにあるウイング持ちのカードからは発動できない（出典: grnrngr/faq-card-9 ウイング Q5）", () => {
    const s = state([WING, ENEMY], {
      phase: "battle",
      player1: { rush: [], command: [inst(WING.id, "cmd")] },
      player2: { battle: [e] },
    });
    expect(hasLegal(s, (a) => a.type === "hold_for_wing")).toBe(false);
  });

  // 「コマンドゾーンやパワーゾーンなど…以外の場所からでも」→「いいえ」
  it("R-KW-WING-02: パワーゾーンにあるウイング持ちのカードからは発動できない（出典: grnrngr/faq-card-9 ウイング Q5）", () => {
    const s = state([WING, ENEMY], {
      phase: "battle",
      player1: { rush: [], power: [inst(WING.id, "pw")] },
      player2: { battle: [e] },
    });
    expect(hasLegal(s, (a) => a.type === "hold_for_wing")).toBe(false);
  });

  // 「バトルエリアにあるユニット」もラッシュエリア以外
  it("R-KW-WING-02: バトルエリアにいるウイング持ちユニットはウイングを発動できない（出典: grnrngr/faq-card-9 ウイング Q5）", () => {
    const s = state([WING, ENEMY], { phase: "battle", player1: { battle: [w] }, player2: { battle: [e] } });
    expect(canHold(s)).toBe(false);
  });

  // 「アタックするかわりにストライク」→「いいえ」
  it("R-KW-WING-02: SP1 のユニットがウイングを発動しても、アタックのかわりにストライクはできない（出典: grnrngr/faq-card-9 ウイング Q6）", () => {
    let s = battlePhase();
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: w.instanceId });
    expect(canStrike(s, w.instanceId)).toBe(false);
    expect(canAttack(s, w.instanceId, e.instanceId)).toBe(true);
  });
});

describe("R-KW-WING-03 リリースされれば再ウイング", () => {
  // 「同じユニットのウイングを1ターンに複数回使う」
  it("R-KW-WING-03: ウイングでアタックした後、効果でリリースされれば同じターンにもう一度ウイングできる（出典: atwiki/page-1537 本文、page-1974 ゴセイアルティメット）", () => {
    const e2 = inst(ENEMY.id, "e2");
    let s = state([WING, ENEMY], { phase: "battle", player1: { rush: [w] }, player2: { battle: [e, e2] } });
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: w.instanceId });
    s = act(s, { type: "battle", playerId: "player1", attackerInstanceId: w.instanceId, defenderInstanceId: e.instanceId });
    // リリース効果（ギルスレイダー等）の結果を状態で再現する
    s = {
      ...s,
      players: {
        ...s.players,
        player1: {
          ...s.players.player1,
          rush: s.players.player1.rush.map((c) => (c.instanceId === w.instanceId ? { ...c, commandHeld: false } : c)),
        },
      },
    };
    expect(canHold(s)).toBe(true);
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: w.instanceId });
    expect(canAttack(s, w.instanceId, e2.instanceId)).toBe(true);
  });
});

describe("R-KW-WING-04 バトルエリアからの戻りとの組み合わせ", () => {
  // 「何らかの効果でラッシュエリアに戻り、その後ウイングを使うことは可能」
  it("R-KW-WING-04: バトルエリアでアタックした後、効果でラッシュエリアに戻ればウイングで再度アタックできる（出典: atwiki/page-1537 本文）", () => {
    const e2 = inst(ENEMY.id, "e2");
    let s = state([WING, ENEMY], { phase: "battle", player1: { rush: [w] }, player2: { battle: [e, e2] } });
    s = act(s, { type: "move_to_battle", playerId: "player1", instanceId: w.instanceId });
    s = act(s, { type: "battle", playerId: "player1", attackerInstanceId: w.instanceId, defenderInstanceId: e.instanceId });
    expect(where(s, "player1", w.instanceId)).toBe("battle");
    // タイムイエロー等の「バトルエリアからラッシュエリアに戻す」効果の結果を状態で再現する
    const moved = s.players.player1.battle.find((c) => c.instanceId === w.instanceId)!;
    s = {
      ...s,
      players: {
        ...s.players,
        player1: {
          ...s.players.player1,
          battle: s.players.player1.battle.filter((c) => c.instanceId !== w.instanceId),
          rush: [...s.players.player1.rush, { ...moved, battleActed: undefined }],
        },
      },
    };
    expect(canHold(s)).toBe(true);
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: w.instanceId });
    expect(canAttack(s, w.instanceId, e2.instanceId)).toBe(true);
  });

  // 「そうしたターン、これはバトルエリアに出られない」
  // 2026-12-12 確定（TSU YA）: ウイングのためのホールドは取り消せない。ホールドした時点で「そうしたターン」になる。
  it("R-KW-WING-04: ウイングでホールドしたら、アタックする前でも取り消せず、そのターンはバトルエリアに出られない（出典: ユーザー決定 2026-12-12「5は取り消せないようにする」）", () => {
    let s = battlePhase();
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: w.instanceId });
    expect(hasLegal(s, (a) => a.type === "cancel_wing_hold")).toBe(false);
    expect(card(s, "player1", w.instanceId)?.commandHeld).toBe(true);
    expect(canEnter(s)).toBe(false);
  });
});
