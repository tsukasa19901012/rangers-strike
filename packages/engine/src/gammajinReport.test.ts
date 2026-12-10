/**
 * RS-558 ガンマジン（2026-12-10 報告の 5 件）。
 *
 * 1. SX-009 ゴセイレッド×ゴーカイレッド【バトンタッチ】で「＋」のユニットを出し、追加条件を実行してもドローできなかった。
 * 2. 相手のモーフが起きるとドローが飛ぶことがあった（相手にモーフ持ちが 2 体以上いて、どちらから置き換えるかの窓が先に開くと、
 *    その上にドローの選択が開いて操作できず消えていた）。
 * 3. ガンマジンが複数いても 1 回しかドローできなかった（同じ継続効果は重複する: docs/rules R-CONT-01）。
 * 4. RS-005 ランドバルカンで出したときもドローが飛んでいた（効果のラッシュはドローを見ていなかった）。
 * 5. L ユニットになったガンマジンが、印刷サイズしか見ない判定で S ユニットとして選べた（M ユニットの追加条件
 *    「自軍Sユニットを1体…」、RS-516 アースフォースの「SPが空欄のSユニット」のコールET 等）。
 *
 * 出典: atwiki/page-1186（RS-558 本文・Q&A）、grnrngr/faq-card-8 RS-558 Q1〜Q3、atwiki/page-249（RS-005）、atwiki/page-2457（SX-009）。
 * 全カードの横展開は src/sweep/keyHolderWishAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import { freezeProblems, watchedOpened } from "./testing/noFreeze";
import {
  act,
  canStartRush,
  deckCards,
  inst,
  legal,
  pick,
  playOp,
  powerCards,
  releasedCat,
  releasedN,
  resolveAll,
  rushFromHand,
  skip,
  st,
  zoneOf,
} from "./cardSpec/RS8-538-559.helpers";
import type { CardInstance, GameState } from "./types/game";
import { isSmallUnit, unitSizeOf } from "./core/catalog";
import { syncConditionalSizes as syncBecomesLargeSizes } from "./rules/sizeSync";

const WISH = "rs558_key_holder_wish";
const GAO = (): CardInstance[] => ["RS-560", "RS-561", "RS-562", "RS-563", "RS-564"].map((id) => inst(id, "m"));
const isWish = (s: GameState) => s.pendingEffectChoice?.effectId === WISH;

/** 開いている選択を、ドローは draw、効果のラッシュは pickId（あれば）、ほかは先頭で進める。ドローの選択が開いた数を返す。 */
function settleCounting(s0: GameState, pickId?: string): { state: GameState; wishes: number } {
  let s = s0;
  let wishes = 0;
  for (let i = 0; i < 30; i += 1) {
    if (s.pendingCommandPayment) {
      const p = s.pendingCommandPayment;
      s = act(s, { type: "resolve_command_payment", playerId: p.playerId, commandInstanceIds: p.validInstanceIds.slice(0, p.totalNeeded) });
      continue;
    }
    const c = s.pendingEffectChoice;
    if (!c) break;
    if (c.effectId === WISH) {
      wishes += 1;
      s = pick(s, "draw");
      continue;
    }
    const id = (pickId && c.validInstanceIds.find((v) => v === pickId)) ?? c.validInstanceIds[0];
    s = id ? pick(s, id) : skip(s);
  }
  return { state: s, wishes };
}

// ===========================================================================
describe("RS-558 効果のラッシュでも追加条件を実行すればドローできる（報告 1・4）", () => {
  /** ランドバルカンでコマンドゾーンの XG7-019（2+・追加条件「追加で自軍コマンドを1つホールドする」）を出す。 */
  const landVulcan = (gm: "own" | "enemy" | "none" = "own"): GameState => {
    const s0 = st({
      phase: "rush",
      player1: {
        hand: [inst("RS-005", "lv")],
        rush: gm === "own" ? [inst("RS-558", "gm")] : [],
        command: [...releasedCat("ET", 1, "et"), ...releasedCat("MA", 1, "ma"), { ...inst("XG7-019", "cmd"), commandHeld: false }],
        power: powerCards(4),
        deck: deckCards(5),
      },
      player2: { rush: gm === "enemy" ? [inst("RS-558", "egm")] : [], deck: deckCards(3, "e") },
    });
    const r = playOp(s0, "player1", "RS-005:lv");
    expect(r.ok, r.error).toBe(true);
    return r.state;
  };

  it("RS-005 ランドバルカンで「追加で自軍コマンドを1つホールドする」を実行して出すと、1枚ドローしてもよい（出典: atwiki/page-1186・page-249）", () => {
    const { state, wishes } = settleCounting(landVulcan(), "XG7-019:cmd");
    expect(zoneOf(state, "player1", "XG7-019:cmd")).toBe("rush");
    expect(wishes).toBe(1);
    expect(state.players.player1.hand).toHaveLength(1);
  });

  it("RS-005: 敵軍のガンマジンでも、出したカードの持ち主がドローできる（出典: atwiki/page-1186「自分も相手も」）", () => {
    const { state, wishes } = settleCounting(landVulcan("enemy"), "XG7-019:cmd");
    expect(wishes).toBe(1);
    expect(state.players.player1.hand).toHaveLength(1);
    expect(state.players.player2.hand).toHaveLength(0);
  });

  it("RS-005: ガンマジンがいなければドローしない", () => {
    const { state, wishes } = settleCounting(landVulcan("none"), "XG7-019:cmd");
    expect(zoneOf(state, "player1", "XG7-019:cmd")).toBe("rush");
    expect(wishes).toBe(0);
  });

  /** SX-009【バトンタッチ】: TST-UNIT-0 を捨札にして、山札の XG7-019 を出す（必要パワーと追加条件は満たす）。 */
  const baton = (): GameState => {
    const s0 = st({
      phase: "rush",
      player1: {
        rush: [inst("RS-558", "gm"), inst("SX-009", "sx"), inst("TST-UNIT-0", "f")],
        command: releasedN(3),
        power: powerCards(4),
        deck: [inst("XG7-019", "d"), ...deckCards(3)],
      },
      player2: { deck: deckCards(3, "e") },
    });
    const a = legal(s0).find((x) => x.type === "activate_field_unit_ability" && x.unitInstanceId === "SX-009:sx")!;
    return pick(act(s0, a), "TST-UNIT-0:f");
  };

  it("SX-009 ゴセイレッド×ゴーカイレッドで山札の「＋」ユニットを出し、追加条件を実行すると1枚ドローしてもよい（出典: atwiki/page-1186・page-2457「必要パワーと追加条件は満たすこと」）", () => {
    const { state, wishes } = settleCounting(baton(), "XG7-019:d");
    expect(zoneOf(state, "player1", "XG7-019:d")).toBe("rush");
    expect(wishes).toBe(1);
    expect(state.players.player1.hand).toHaveLength(1);
  });

  it("SX-009: ドローは任意（見送れる）", () => {
    let s = pick(baton(), "XG7-019:d");
    for (let i = 0; i < 4 && s.pendingCommandPayment; i += 1) {
      const p = s.pendingCommandPayment;
      s = act(s, { type: "resolve_command_payment", playerId: p.playerId, commandInstanceIds: p.validInstanceIds.slice(0, p.totalNeeded) });
    }
    expect(isWish(s)).toBe(true);
    s = skip(s);
    expect(s.players.player1.hand).toHaveLength(0);
    expect(s.pendingEffectChoice).toBeUndefined();
  });

  it("フリーズ・ループの回帰: ランドバルカン・バトンタッチのドローの選択は 1 回ずつしか開かず、CPU と固定の手で進めても止まらない", () => {
    for (const start of [landVulcan, baton]) {
      expect(watchedOpened(start, [WISH])).toBe(true);
      expect(freezeProblems(start, { watch: [WISH], maxOpen: 1 })).toEqual([]);
    }
  });
});

// ===========================================================================
describe("RS-558 複数のガンマジンはそれぞれドローさせる（報告 3）", () => {
  const gaoRush = (own: number, enemy: number): GameState =>
    st({
      phase: "rush",
      player1: {
        hand: [inst("RS-559", "u")],
        rush: [...GAO(), ...Array.from({ length: own }, (_, i) => inst("RS-558", `gm${i}`))],
        command: releasedN(2),
        power: powerCards(8),
        deck: deckCards(5),
      },
      player2: { rush: Array.from({ length: enemy }, (_, i) => inst("RS-558", `egm${i}`)), deck: deckCards(3, "e") },
    });

  it("自軍に 2 体いれば 2 回ドローできる（出典: docs/rules R-CONT-01「同じ常駐効果・継続効果は枚数分重複する」・atwiki/page-1828「同名のカードの効果を含め複数の効果を発動することが可能」）", () => {
    const r = rushFromHand(gaoRush(2, 0), "player1", "RS-559:u");
    const { state, wishes } = settleCounting(r.state);
    expect(wishes).toBe(2);
    expect(state.players.player1.hand).toHaveLength(2);
  });

  it("自軍と敵軍に 1 体ずつでも 2 回（どちらも「自分も相手も」）", () => {
    const r = rushFromHand(gaoRush(1, 1), "player1", "RS-559:u");
    const { state, wishes } = settleCounting(r.state);
    expect(wishes).toBe(2);
    expect(state.players.player1.hand).toHaveLength(2);
  });

  it("1 回目を見送っても 2 回目は選べる（それぞれ任意）", () => {
    let s = rushFromHand(gaoRush(2, 0), "player1", "RS-559:u").state;
    expect(isWish(s)).toBe(true);
    const first = s.pendingEffectChoice!.sourceInstanceId;
    s = skip(s);
    expect(isWish(s)).toBe(true);
    expect(s.pendingEffectChoice!.sourceInstanceId).not.toBe(first);
    s = pick(s, "draw");
    expect(s.players.player1.hand).toHaveLength(1);
  });

  it("フリーズ・ループの回帰: 2 体のドローの選択はそれぞれ 1 回ずつ開き、止まらない", () => {
    const start = () => rushFromHand(gaoRush(2, 0), "player1", "RS-559:u").state;
    expect(freezeProblems(start, { watch: [WISH], maxOpen: 2 })).toEqual([]);
  });
});

// ===========================================================================
describe("RS-558 相手のモーフがあってもドローが飛ばない（報告 2）", () => {
  /** 自軍がガオゴッドを合体ユニットを捨札にしてラッシュ。敵軍には XG2-043 仮面ライダーW・CJ（※モーフ）が n 体。 */
  const morphBoard = (n: number): GameState =>
    st({
      phase: "rush",
      player1: { hand: [inst("RS-559", "u")], rush: [...GAO(), inst("RS-558", "gm")], command: releasedN(2), power: powerCards(8), deck: deckCards(5) },
      player2: {
        rush: Array.from({ length: n }, (_, i) => inst("XG2-043", `m${i}`)),
        power: Array.from({ length: n }, (_, i) => ({ ...inst("XG2-043", `mp${i}`), faceDown: false })),
        command: releasedN(3, "TST-OP", "ec"),
        deck: deckCards(5, "e"),
      },
    });

  it("モーフ持ちが 2 体（どちらから置き換えるかの窓が開く）でも、ドローの選択が先に開き、ドローしてからモーフの窓に進む（出典: atwiki/page-1186・R-RUSH-30「ラッシュしたとき」の処理を終えてから「ラッシュされたとき」）", () => {
    let s = rushFromHand(morphBoard(2), "player1", "RS-559:u").state;
    expect(isWish(s)).toBe(true);
    expect(s.pendingMorph).toBeUndefined();
    s = pick(s, "draw");
    expect(s.players.player1.hand).toHaveLength(1);
    expect(legal(s).some((a) => a.type === "select_morph_unit" || (a.type === "resolve_effect_choice" && s.pendingEffectChoice?.effectId === "morph_replacement"))).toBe(true);
  });

  it("モーフ持ちが 1 体でも、ドローが先・モーフが後", () => {
    let s = rushFromHand(morphBoard(1), "player1", "RS-559:u").state;
    expect(isWish(s)).toBe(true);
    s = pick(s, "draw");
    expect(s.pendingEffectChoice?.effectId).toBe("morph_replacement");
    s = pick(s, "XG2-043:mp0");
    expect(zoneOf(s, "player2", "XG2-043:mp0")).toBe("rush");
    expect(s.players.player1.hand).toHaveLength(1);
  });

  it("フリーズ・ループの回帰: モーフ 2 体の盤面を CPU Lv1/Lv3/Lv5・いつも最初の手・いつも最後の手で進めても止まらない", () => {
    const start = () => rushFromHand(morphBoard(2), "player1", "RS-559:u").state;
    expect(freezeProblems(start, { watch: [WISH], maxOpen: 1 })).toEqual([]);
  });
});

// ===========================================================================
describe("RS-558 L ユニットになったガンマジンは S ユニットとして選べない（報告 5）", () => {
  /** 行動の後の状態（サイズの同期済み）。実際の対局では盤面はいつも前の行動の後。 */
  const after = (s: GameState) => syncBecomesLargeSizes(s);
  const L_UNIT = (): CardInstance => inst("TST-UNIT-7", "big");

  it("自分か相手の L ユニットがあれば、場のガンマジンは L ユニットになる（印刷サイズしか見ない判定でも）（出典: atwiki/page-1186「これはLユニットになり」）", () => {
    const s = after(st({ player1: { rush: [inst("RS-558", "gm")] }, player2: { battle: [L_UNIT()] } }));
    const gm = s.players.player1.rush[0]!;
    expect(unitSizeOf(s.definitions, gm)).toBe("L");
    expect(isSmallUnit(s.definitions, gm)).toBe(false);
  });

  it("M ユニット（RK-148 デンライナーレッコウ 4+「自軍Sユニットを1体パワーゾーンに送る」）の追加条件に、L のガンマジンは使えない", () => {
    const board = (big: boolean) =>
      after(
        st({
          phase: "rush",
          player1: { hand: [inst("RK-148", "rk")], rush: [inst("RS-558", "gm")], command: releasedCat("OT", 2), power: powerCards(4), deck: deckCards(3) },
          player2: { battle: big ? [L_UNIT()] : [], deck: deckCards(3, "e") },
        }),
      );
    expect(canStartRush(board(false), "player1", "RK-148:rk")).toBe(true);
    expect(canStartRush(board(true), "player1", "RK-148:rk")).toBe(false);
  });

  it("RS-516 アースフォース: L のガンマジンは「SPが空欄のSユニット」ではないのでコールET を得ない（出典: atwiki/page-1149）", () => {
    const board = (big: boolean) =>
      after(
        st({
          phase: "rush",
          turn: 3,
          player1: {
            hand: [inst("TST-ET-S", "e")],
            command: releasedCat("WB", 1),
            operation: [inst("RS-516", "ef")],
            rush: [inst("RS-558", "gm")],
            deck: deckCards(3),
          },
          player2: { battle: big ? [L_UNIT()] : [], deck: deckCards(3, "e") },
        }, [{ id: "TST-ET-S", name: "ET S", type: "unit", category: "ET", size: "S", bp: 1000, powerCost: 0 } as never]),
      );
    expect(canStartRush(board(false), "player1", "TST-ET-S:e")).toBe(true);
    expect(canStartRush(board(true), "player1", "TST-ET-S:e")).toBe(false);
  });

  it("L ユニットがいなくなれば S ユニットに戻る（行動の後に合わせる）", () => {
    let s = after(st({ player1: { rush: [inst("RS-558", "gm")] }, player2: { battle: [L_UNIT()] } }));
    expect(s.players.player1.rush[0]!.sizeOverride).toBe("L");
    s = after({ ...s, players: { ...s.players, player2: { ...s.players.player2, battle: [] } } });
    expect(s.players.player1.rush[0]!.sizeOverride).toBeUndefined();
    expect(isSmallUnit(s.definitions, s.players.player1.rush[0]!)).toBe(true);
  });

  it("ガンマジンどうしは支え合わない: 2 体いて L ユニットが離れれば、どちらも S に戻る（出典: atwiki/page-799 コメント・page-1186）", () => {
    let s = after(st({ player1: { rush: [inst("RS-558", "a"), inst("RS-558", "b")] }, player2: { battle: [L_UNIT()] } }));
    expect(s.players.player1.rush.map((c) => c.sizeOverride)).toEqual(["L", "L"]);
    s = after({ ...s, players: { ...s.players, player2: { ...s.players.player2, battle: [] } } });
    expect(s.players.player1.rush.map((c) => c.sizeOverride)).toEqual([undefined, undefined]);
  });

  it("場を離れたガンマジンは L のまま残らない（山札・手札では「Sユニットのカード」: atwiki/page-1186 Q4）", () => {
    const s = after(st({ player1: { hand: [{ ...inst("RS-558", "h"), sizeOverride: "L", sizeFromSync: true }], rush: [] }, player2: { battle: [L_UNIT()] } }));
    expect(s.players.player1.hand[0]!.sizeOverride).toBeUndefined();
  });

  it("実際の行動で: L ユニットをラッシュした後、ガンマジンは L になっていて、M ユニットの追加条件に使えない", () => {
    const s0 = st({
      phase: "rush",
      player1: {
        hand: [inst("RS-559", "u"), inst("RK-148", "rk")],
        rush: [...GAO(), inst("RS-558", "gm")],
        command: [...releasedN(2), ...releasedCat("OT", 2)],
        power: powerCards(12),
        deck: deckCards(5),
      },
      player2: { deck: deckCards(3, "e") },
    });
    expect(canStartRush(s0, "player1", "RK-148:rk")).toBe(true);
    const s = resolveAll(rushFromHand(s0, "player1", "RS-559:u").state);
    expect(zoneOf(s, "player1", "RS-559:u")).toBe("rush");
    expect(s.players.player1.rush.find((c) => c.instanceId === "RS-558:gm")?.sizeOverride).toBe("L");
    expect(canStartRush(s, "player1", "RK-148:rk")).toBe(false);
  });
});
