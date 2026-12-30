/**
 * 置き換えなどで出たユニットへの「ラッシュされたとき」の窓（カウンター・敵軍のモーフ）。
 *
 * 2026-12-29 報告（?s=PpAAhnZk）: 敵軍ターン中に XG3-048 仮面ライダーBLACK RX を BP4000 の S ユニットとモーフしても、
 * RK-012 宏のオルゴール時計が使えなかった。モーフのあとは、元のラッシュへの窓（R-TIME-03 の制限つき）しか開いていなかった。
 *
 * 根拠:
 * - atwiki/page-1413「置き換えでエリアに出ることはラッシュに含まれる」（R-REPL-04）
 * - atwiki/page-1828「このタイミング中に別のBP4000以上のSユニットのラッシュが起きれば、新たにタイミングが発生するため、それに対し
 *   オルゴール時計を発動できる」（R-TIME-04）
 * - atwiki/page-198 カード評価「敵軍ターン中にメカニック忍者やモーフで自軍ユニットをラッシュしたときでも…使用できる」・Q1（公式。XG7-055 の置き換え）
 *
 * モーフで出る全ユニットは sweep/morphEnteredCounterAllCards.test.ts、ほかの出し方の全カードは sweep/rushCounterEveryRouteAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction, getLegalActions } from "../index";
import { freezeProblems } from "../testing/noFreeze";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId, PlayerState } from "../types/game";
import { inst, released, specState } from "./RS1-001-023.helpers";

const sUnit = (id: string, bp: number, extra: Partial<CardDefinition> = {}): CardDefinition =>
  ({ id, name: id, type: "unit", category: "WB", rarity: "N", expansion: "test", powerCost: 0, bp, sp: 1, size: "S", ...extra }) as CardDefinition;
const FORM = ["仮面ライダー", "テストフォーム"];
const MORPH_TEXT = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";
/** ET のモーフ持ち（置き換わるとコマンドゾーンの ET になる）と、置き換え先。 */
const EXTRA = [
  sUnit("U-3000", 3000),
  sUnit("U-5000", 5000),
  sUnit("ET-MORPH", 2000, { category: "ET", features: FORM, text: MORPH_TEXT }),
  sUnit("F-4000", 4000, { features: FORM }),
  sUnit("F-3500", 3500, { features: FORM }),
  sUnit("F-M4000", 4000, { features: FORM, size: "M" }),
];

const power = (k: string) => Array.from({ length: 9 }, (_, i) => inst("TST-UNIT-0", `${k}${i}`));
const deck = (k: string) => Array.from({ length: 8 }, (_, i) => inst("TST-UNIT-0", `${k}d${i}`));
function board(phase: GameState["phase"], turn: PlayerId, p1: Partial<PlayerState>, p2: Partial<PlayerState>): GameState {
  const s = specState([], {
    phase,
    activePlayer: turn,
    player1: { hasChargedThisTurn: true, hand: [], power: power("p"), deck: deck("a"), ...p1 },
    player2: { hasChargedThisTurn: true, hand: [], power: power("q"), deck: deck("b"), ...p2 },
  });
  return { ...s, definitions: { ...s.definitions, ...Object.fromEntries(EXTRA.map((d) => [d.id, d])) } };
}
function act(s: GameState, f: (a: GameAction) => boolean): GameState {
  const a = getLegalActions(s).find(f);
  if (!a) throw new Error(`手が無い: ${JSON.stringify(getLegalActions(s)).slice(0, 600)}`);
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${r.error} ${JSON.stringify(a)}`);
  return r.state;
}
const pick = (id: string) => (a: GameAction) => a.type === "resolve_effect_choice" && a.instanceId === id;
const skip = (a: GameAction) => /^(skip|pass)_/.test(a.type);
/** 手札のカウンターを使う（コマンドの支払いも済ませる）。 */
function counter(s0: GameState, id: string): GameState {
  let s = act(s0, (a) => (a.type === "initiate_command_payment" && a.sourceInstanceId === id) || (a.type === "play_counter" && a.instanceId === id));
  if (s.pendingCommandPayment) s = act(s, (a) => a.type === "resolve_command_payment");
  if (s.players.player1.hand.concat(s.players.player2.hand).some((c) => c.instanceId === id)) s = act(s, (a) => a.type === "play_counter" && a.instanceId === id);
  return s;
}
const offered = (s: GameState, id: string) =>
  getLegalActions(s).some((a) => (a.type === "initiate_command_payment" && a.sourceInstanceId === id) || (a.type === "play_counter" && a.instanceId === id));
/** 敵軍（player2）がユニットをラッシュする（支払いも済ませる）。 */
function enemyRush(s0: GameState, id: string): GameState {
  let s = act(s0, (a) => a.playerId === "player2" && ((a.type === "rush" && a.instanceId === id) || (a.type === "initiate_command_payment" && a.sourceInstanceId === id)));
  while (s.pendingCommandPayment) s = act(s, (a) => a.type === "resolve_command_payment");
  return s;
}
const ET = (k: string) => released("TST-OP-ET", k);
const inZone = (s: GameState, pid: PlayerId, zone: "battle" | "rush" | "command" | "deck" | "discard" | "hand", id: string) =>
  s.players[pid][zone].some((c) => c.instanceId === id);

/** 敵軍ラッシュフェイズ。自軍にモーフ持ち、敵軍の手札に unit。 */
const morphBoard = (p1: Partial<PlayerState>, unit: string, p2: Partial<PlayerState> = {}) =>
  board("rush", "player2", { hand: [inst("RK-012", "mb")], ...p1 }, { hand: [inst(unit, "e")], command: [released(unit, "ec")], ...p2 });

describe("敵軍ターン中のモーフで出たユニットに、カウンターを使える（R-REPL-04・R-TIME-04）", () => {
  it("報告の形: XG3-048 を BP4000 の RK-262 ロボライダーとモーフして RK-012 宏のオルゴール時計を使うと、敵軍はバトルフェイズに入れない", () => {
    let s = enemyRush(morphBoard({ battle: [inst("XG3-048", "rx")], command: [released("RK-262", "robo"), ET("c")] }, "U-3000"), "U-3000:e");
    // BP3000 のラッシュには使えない（モーフの選択だけが開く）
    expect(s.pendingEffectChoice?.effectId).toBe("morph_replacement");
    s = act(s, pick("RK-262:robo"));
    expect(inZone(s, "player1", "battle", "RK-262:robo")).toBe(true);
    expect(s.pendingRush).toMatchObject({ rusherPlayerId: "player1", rushedInstanceId: "RK-262:robo", reactorPlayerId: "player1" });
    s = counter(s, "RK-012:mb");
    expect(inZone(s, "player1", "discard", "RK-012:mb")).toBe(true);
    expect(s.pendingRush).toBeUndefined();
    expect(s.deferredMorphContinuation).toBeUndefined();
    expect(s.activePlayer).toBe("player2");
    s = act(s, (a) => a.type === "end_phase");
    expect(s.phase).not.toBe("battle");
  });

  it("ラッシュエリアのユニットのモーフでも、パワーゾーンのカードとのモーフでも使える", () => {
    let s = enemyRush(morphBoard({ rush: [inst("ET-MORPH", "m")], power: [...power("p"), inst("F-4000", "f")], command: [ET("c")] }, "U-3000"), "U-3000:e");
    s = act(s, pick("F-4000:f"));
    expect(inZone(s, "player1", "rush", "F-4000:f")).toBe(true);
    expect(offered(s, "RK-012:mb")).toBe(true);
  });

  it.each(["F-3500", "F-M4000"])("出たのが BP4000 以上の S ユニットでなければ、オルゴール時計の窓は開かない（%s）", (id) => {
    let s = enemyRush(morphBoard({ rush: [inst("ET-MORPH", "m")], command: [released(id, "f"), ET("c")] }, "U-3000"), "U-3000:e");
    s = act(s, pick(`${id}:f`));
    expect(inZone(s, "player1", "rush", `${id}:f`)).toBe(true);
    expect(s.pendingRush).toBeUndefined();
    expect(s.activePlayer).toBe("player2");
  });

  it("モーフでコマンドになった ET を、出たユニットへのオルゴール時計のためにホールドできる（atwiki/page-198 コメント 2020-02-28）", () => {
    let s = enemyRush(morphBoard({ rush: [inst("ET-MORPH", "m")], command: [released("F-4000", "f")] }, "U-3000"), "U-3000:e");
    s = act(s, pick("F-4000:f"));
    s = counter(s, "RK-012:mb");
    expect(s.players.player1.command.find((c) => c.instanceId === "ET-MORPH:m")?.commandHeld).toBe(true);
  });

  it("R-TIME-03 はそのまま: モーフでコマンドになった ET で、元のラッシュ（BP5000）へのオルゴール時計は使えない", () => {
    let s = enemyRush(morphBoard({ rush: [inst("ET-MORPH", "m")], command: [released("F-3500", "f")] }, "U-5000"), "U-5000:e");
    s = act(s, pick("F-3500:f"));
    expect(offered(s, "RK-012:mb")).toBe(false);
    expect(s.pendingRush).toBeUndefined();
  });

  it("出たユニットへの窓を見送っても、モーフの前から使えたカウンターは、元のラッシュへの窓で使える", () => {
    let s = enemyRush(morphBoard({ rush: [inst("ET-MORPH", "m")], command: [released("F-4000", "f"), ET("c")] }, "U-5000"), "U-5000:e");
    s = act(s, pick("F-4000:f"));
    expect(s.pendingRush?.rushedInstanceId).toBe("F-4000:f");
    s = act(s, (a) => a.type === "pass_rush_reaction");
    expect(s.pendingRush?.rushedInstanceId).toBe("U-5000:e");
    expect(offered(s, "RK-012:mb")).toBe(true);
    s = act(s, (a) => a.type === "pass_rush_reaction");
    expect(s.pendingRush).toBeUndefined();
    expect(s.activePlayer).toBe("player2");
  });

  it("元のラッシュへの窓では、元のユニットのラッシュされた時点の BP で判定する（【覚醒】で BP6000 になった XG3-076 には使えない。atwiki/page-198 Q6）", () => {
    const male = sUnit("MALE", 1000, { features: ["男"] });
    const b = morphBoard({ rush: [inst("ET-MORPH", "m")], command: [released("F-3500", "f"), ET("c")] }, "XG3-076", { rush: [inst("MALE", "em")], command: [released("XG3-076", "ec"), released("RS-026", "ma")] });
    let s = enemyRush({ ...b, definitions: { ...b.definitions, MALE: male } }, "XG3-076:e");
    s = act(s, pick("MALE:em"));
    s = act(s, pick("F-3500:f"));
    expect(inZone(s, "player1", "rush", "F-3500:f")).toBe(true);
    expect(offered(s, "RK-012:mb")).toBe(false);
  });

  it("モーフが2体続くとき、1体目へのカウンター → 2体目のモーフ → 2体目へのカウンターの順に進む", () => {
    let s = enemyRush(
      morphBoard({ hand: [inst("RK-012", "mb"), inst("RS-026", "sp")], rush: [inst("ET-MORPH", "m1"), inst("ET-MORPH", "m2")], power: [...power("p"), inst("F-4000", "f1"), inst("F-4000", "f2")], command: [ET("c"), released("RS-026", "ma")] }, "U-3000"),
      "U-3000:e",
    );
    s = act(s, (a) => a.type === "select_morph_unit" && a.morphUnitInstanceId === "ET-MORPH:m1");
    s = act(s, pick("F-4000:f1"));
    expect(s.pendingRush?.rushedInstanceId).toBe("F-4000:f1");
    // 疾風流超忍法は、出た自軍ユニットを山札の上に戻す（faq-card-1 RS-026 Q2）
    s = counter(s, "RS-026:sp");
    expect(s.players.player1.deck[0]?.instanceId).toBe("F-4000:f1");
    if (s.pendingRush?.rushedInstanceId === "F-4000:f1") s = act(s, (a) => a.type === "pass_rush_reaction");
    expect(s.pendingEffectChoice?.effectId).toBe("morph_replacement");
    s = act(s, pick("F-4000:f2"));
    expect(s.pendingRush?.rushedInstanceId).toBe("F-4000:f2");
    s = counter(s, "RK-012:mb");
    expect(s.pendingRush).toBeUndefined();
    expect(s.activePlayer).toBe("player2");
    expect(getLegalActions(s).some((a) => a.type === "end_phase" && a.playerId === "player2")).toBe(true);
  });

  it("自軍ターン中のモーフ（敵軍ユニットが効果で出た）では、相手がカウンターを使える", () => {
    // RS-284【スワンウィング】で敵軍コマンドのユニットを敵軍ラッシュエリアに出し、自軍のモーフ持ちが反応する。
    let s = board(
      "battle",
      "player1",
      { battle: [inst("TST-UNIT-0", "b1"), inst("TST-UNIT-0", "b2")], rush: [inst("RS-284", "sw"), inst("ET-MORPH", "m")], command: [released("F-4000", "f"), released("RS-026", "ma")] },
      { hand: [inst("RK-012", "mb")], command: [released("U-3000", "e"), ET("ec")] },
    );
    s = act(s, (a) => a.type === "move_to_battle" && a.instanceId === "RS-284:sw");
    s = act(s, pick("swan_wing_deploy_enemy_command_s"));
    expect(s.pendingEffectChoice).toMatchObject({ effectId: "morph_replacement", playerId: "player1" });
    s = act(s, pick("F-4000:f"));
    expect(s.pendingRush).toMatchObject({ rusherPlayerId: "player1", rushedInstanceId: "F-4000:f", reactorPlayerId: "player2" });
    expect(offered(s, "RK-012:mb")).toBe(true);
  });

  it("フリーズ・ループの回帰: 窓が続いても、CPU Lv1/Lv3/Lv5・いつも最初の手・いつも最後の手で止まらず、同じ局面に戻り続けない", () => {
    const start = () =>
      enemyRush(
        morphBoard({ hand: [inst("RK-012", "mb"), inst("RS-026", "sp")], rush: [inst("ET-MORPH", "m1"), inst("ET-MORPH", "m2")], power: [...power("p"), inst("F-4000", "f1"), inst("F-4000", "f2")], command: [ET("c"), released("RS-026", "ma")] }, "U-5000"),
        "U-5000:e",
      );
    expect(freezeProblems(start)).toEqual([]);
  });
});

describe("ほかの置き換えで出たユニットへの窓", () => {
  /** 自軍バトルフェイズ、XG2-077 がライドオフして【カメンライド】で XG4-083 ディケイド ファイズ（BP4000）と置き換える。 */
  const kamenBoard = (card: string, p2: Partial<PlayerState>, more: PlayerState["rush"] = []) =>
    board("battle", "player1", { rush: [inst(card, "dc"), inst("RK-030", "tr"), ...more], command: [released("XG4-083", "fz")] }, p2);
  function kamenRide(card: string, p2: Partial<PlayerState>): GameState {
    let s = kamenBoard(card, p2);
    s = act(s, (a) => a.type === "mount_ride");
    for (let i = 0; i < 6 && s.pendingEffectChoice?.effectId !== "kamen_ride_morph"; i++) {
      s = act(s, (a) => (a.type === "resolve_ride_off_choice" ? a.rideOff : skip(a)));
    }
    s = act(s, pick("XG4-083:fz"));
    for (let i = 0; i < 6 && s.pendingEffectChoice?.playerId === "player1"; i++) s = act(s, (a) => skip(a) || a.type === "resolve_effect_choice" || a.type === "confirm_effect_choice");
    return s;
  }

  it.each(["XG2-077", "XP-004"])("%s【カメンライド】: 出たユニットに相手が RK-012 宏のオルゴール時計を使え、アタックせずにバトルフェイズを終える", (card) => {
    let s = kamenRide(card, { hand: [inst("RK-012", "mb")], battle: [inst("TST-UNIT-0", "e")], command: [ET("ec")] });
    expect(s.pendingRush).toMatchObject({ rushedInstanceId: "XG4-083:fz", reactorPlayerId: "player2" });
    s = counter(s, "RK-012:mb");
    expect(getLegalActions(s).some((a) => a.type === "battle" || a.type === "strike")).toBe(false);
    if (s.pendingBattleEntry) s = act(s, (a) => a.type === "pass_battle_entry");
    expect(getLegalActions(s).map((a) => a.type)).toEqual(["end_phase"]);
  });

  it("XG2-077【カメンライド】: モーフではないので、相手のモーフも反応する。見送ればその場のアタックに戻る", () => {
    let s = kamenRide("XG2-077", { rush: [inst("ET-MORPH", "m")], battle: [inst("TST-UNIT-0", "e")], command: [released("F-3500", "f")] });
    expect(s.pendingEffectChoice).toMatchObject({ effectId: "morph_replacement", playerId: "player2" });
    s = act(s, skip);
    expect(s.pendingBattleEntry?.instanceId).toBe("XG4-083:fz");
    expect(getLegalActions(s).some((a) => a.type === "battle" && a.attackerInstanceId === "XG4-083:fz")).toBe(true);
  });

  /** 敵軍ターン、RK-126 がアタックされ、RK-188 ベリーで手札の RK-210 ギャレンJF（BP4500・S）を出したところ。 */
  function berry(hand = [inst("RK-012", "mb")], attacker = "U-5000"): GameState {
    const s = act(
      board("battle", "player2", { hand: [...hand, inst("RK-210", "jf")], battle: [inst("RK-126", "g")], rush: [inst("RK-188", "be")], command: [ET("c")] }, { battle: [inst(attacker, "atk")] }),
      (a) => a.type === "battle" && a.defenderInstanceId === "RK-126:g",
    );
    return act(s, pick("RK-210:jf"));
  }

  it("RK-188 ベリー【地空人のエージェント】: 出したユニットに RK-012 を使え、かわりのバトルを行ってから敵軍バトルフェイズを終える", () => {
    let s = berry([inst("RK-012", "mb")], "U-3000");
    expect(s.pendingRush).toMatchObject({ rushedInstanceId: "RK-210:jf", reactorPlayerId: "player1" });
    expect(inZone(s, "player1", "discard", "RK-126:g")).toBe(true);
    s = counter(s, "RK-012:mb");
    expect(s.deferredAttack).toBeUndefined();
    expect(inZone(s, "player1", "battle", "RK-210:jf")).toBe(true);
    expect(inZone(s, "player2", "discard", "U-3000:atk")).toBe(true);
    expect(getLegalActions(s).map((a) => a.type)).toEqual(["end_phase"]);
  });

  it("RK-188 ベリー: 使えるカウンターが無ければ、そのままバトルする", () => {
    const s = berry([]);
    expect(s.pendingRush).toBeUndefined();
    expect(inZone(s, "player1", "discard", "RK-210:jf")).toBe(true);
  });

  it("XG7-055【神出鬼没の疾風】: 見送ったカウンターの窓は、もう一度開かない", () => {
    let s = act(
      board("battle", "player2", { hand: [inst("RK-012", "mb")], battle: [inst("TST-UNIT-0", "d")], rush: [inst("RK-099", "ap")], command: [released("XG7-055", "cy"), ET("c")] }, { battle: [inst("U-3000", "atk")] }),
      (a) => a.type === "battle" && a.defenderInstanceId === "TST-UNIT-0:d",
    );
    s = act(s, pick("XG7-055:cy"));
    expect(s.pendingRush?.rushedInstanceId).toBe("XG7-055:cy");
    s = act(s, (a) => a.type === "pass_rush_reaction");
    expect(s.pendingRush).toBeUndefined();
    expect(s.deferredAttack).toBeUndefined();
    expect(inZone(s, "player2", "discard", "U-3000:atk")).toBe(true);
  });

  it("フリーズ・ループの回帰: ベリー・カメンライドの窓", () => {
    expect(freezeProblems(() => berry())).toEqual([]);
    // 2026-12-29 の横展開で反応するようになったカードが、両軍に並んでいるとき。
    const crowded = kamenBoard("XG2-077", {
      hand: [inst("RK-012", "mb"), inst("XG7-056", "ln"), inst("RK-154", "dz")],
      rush: [inst("ET-MORPH", "m"), inst("RK-160", "jg"), inst("RS-318", "dk"), { ...inst("RS-528", "sv"), commandHeld: true }],
      battle: [inst("TST-UNIT-0", "e"), inst("RK-293", "cp"), inst("RK-053", "gt")],
      command: [ET("ec"), released("F-3500", "f"), released("XG7-044", "ac")],
    }, [inst("RS-299", "vr")]);
    expect(freezeProblems(() => crowded)).toEqual([]);
    expect(freezeProblems(() => kamenRide("XG2-077", { hand: [inst("RK-012", "mb")], rush: [inst("ET-MORPH", "m")], battle: [inst("TST-UNIT-0", "e")], command: [ET("ec"), released("F-3500", "f")] }))).toEqual([]);
  });
});
