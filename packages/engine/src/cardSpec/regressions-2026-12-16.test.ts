/**
 * 2026-12-16 の報告の回帰テスト。
 * - ブラックコンドル（2nd）RS-685 がウイングで BP500 の敵軍ユニットを撃破しても「下三桁が500を撃破したとき1点」が出なかった
 *   （アタッカーをバトルエリアだけで探していた）。同じ探し方をしていた「アタックした／撃破した」効果も、ウイング（ラッシュエリアから
 *   アタック）で発動する。
 * - 花忍者ラン RS-460【忍法花爆弾】で宣言した必要パワーが、ゲキバイオレット RS-499【狼狼蹴】の合計に使われなかった
 *   （印刷された必要パワーを読んでいた）。必要パワーを読むほかの効果も、変わった数字を読む（rules/fieldUnitPowerCost.ts）。
 */
import { describe, expect, it } from "vitest";
import {
  act,
  attack,
  choiceIds,
  damageOf,
  deckCards,
  enter,
  fill,
  inst,
  legal,
  resolveAll,
  settle,
  st,
  sUnit,
  zoneOf,
} from "./RS9-670-690.helpers";
import { applyFlowerBombDeclaredNumber } from "../rules/legend1/coreGapEffects";
import { fieldUnitPowerCost, powerCostOf } from "../rules/fieldUnitPowerCost";
import { addTurnRuleModifier } from "../core/scopedModifiers";
import type { CardInstance, GameState } from "../types/game";
import { boardChangesSelections } from "../testing/selectionAudit";

const E500 = sUnit("SPEC-E500", { bp: 500, sp: undefined, powerCost: 2 });
const E1000 = sUnit("SPEC-E1000", { bp: 1000, sp: undefined, powerCost: 2 });
const C3 = sUnit("SPEC-C3", { bp: 1000, sp: undefined, powerCost: 3 });
const C5 = sUnit("SPEC-C5", { bp: 1000, sp: undefined, powerCost: 5 });
const L5 = sUnit("SPEC-L5", { bp: 1000, sp: undefined, powerCost: 5, size: "L" });
const RESIST_TEXT = "※レジスト(これがバトルで撃破されたとき、捨札にするかわりにこれをホールドしてその場に留めてもよい)";
const R500 = sUnit("SPEC-R500", { bp: 500, sp: undefined, powerCost: 2, text: RESIST_TEXT } as never);
const R1000 = sUnit("SPEC-R1000", { bp: 1000, sp: undefined, powerCost: 2, text: RESIST_TEXT } as never);
const DEFS = [E500, E1000, C3, C5, L5, R500, R1000];

/** 自軍バトルフェイズ（3ターン目）。 */
function battleState(p1: Partial<GameState["players"]["player1"]>, p2: Partial<GameState["players"]["player2"]>): GameState {
  return st({ phase: "battle", turn: 3, player1: { deck: deckCards(3), ...p1 }, player2: { deck: deckCards(3, "e"), ...p2 } }, DEFS);
}

/** ラッシュエリアの attacker でウイングのアタックをする。 */
function wingAttack(s: GameState, attacker: string, defender: string): GameState {
  const held = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: attacker });
  return resolveAll(settle(attack(held, attacker, defender)));
}

describe("RS-685 ブラックコンドル（2nd）: ウイングで撃破したときも1点（2026-12-16 報告）", () => {
  it("RS-685: ウイング（ラッシュエリアからのアタック）で BP500 の敵軍ユニットを撃破すると、相手に1点ダメージを与える（出典: カード本文「自軍ターン中、これがBPの下三桁が500の敵軍ユニットを撃破したとき、相手に1点ダメージを与える」）", () => {
    const s = battleState({ rush: [inst("RS-685", "w")] }, { battle: [inst("SPEC-E500", "e")] });
    const before = damageOf(s, "player2");
    const after = wingAttack(s, "RS-685:w", "SPEC-E500:e");
    expect(zoneOf(after, "player2", "SPEC-E500:e")).toBe("discard");
    expect(damageOf(after, "player2")).toBe(before + 1);
  });

  it("RS-685: 報告の盤面 — スカイライダーで BP-500 されて BP500 になったゲキブルー（BP1000）をウイングで撃破しても1点を与える（出典: 2026-12-16 報告の盤面・XG4-087 本文「ウイングを持たない S ユニットは BP-500」）", () => {
    const s = battleState({ rush: [inst("RS-685", "w"), inst("XG4-087", "sky")] }, { battle: [inst("RS-341", "blue")] });
    const before = damageOf(s, "player2");
    const after = wingAttack(s, "RS-685:w", "RS-341:blue");
    expect(zoneOf(after, "player2", "RS-341:blue")).toBe("discard");
    expect(damageOf(after, "player2")).toBe(before + 1);
  });

  it("RS-685: ウイングでも BP の下三桁が500でない敵軍ユニットを撃破したときは与えない（出典: カード本文「BPの下三桁が500の敵軍ユニット」）", () => {
    const s = battleState({ rush: [inst("RS-685", "w")] }, { battle: [inst("SPEC-E1000", "e")] });
    const before = damageOf(s, "player2");
    const after = wingAttack(s, "RS-685:w", "SPEC-E1000:e");
    expect(zoneOf(after, "player2", "SPEC-E1000:e")).toBe("discard");
    expect(damageOf(after, "player2")).toBe(before);
  });

  it("RS-685: バトルエリアからのアタックでも、これまでどおり1点を与える（出典: カード本文）", () => {
    const s = battleState({ battle: [inst("RS-685", "w")] }, { battle: [inst("SPEC-E500", "e")] });
    const before = damageOf(s, "player2");
    const after = resolveAll(settle(attack(s, "RS-685:w", "SPEC-E500:e")));
    expect(damageOf(after, "player2")).toBe(before + 1);
  });
});

describe("ウイングのアタックで発動する「アタックした・撃破した」効果（横展開）", () => {
  it("XG1-003 バルイーグル【新飛羽返し】: ウイングで撃破したとき、同じカード名の敵軍ユニットもすべて撃破する（出典: カード本文「この効果はこれがウイングでアタックするときはナンバーに関係なく発動する」）", () => {
    const s = battleState({ rush: [inst("XG1-003", "w")] }, { battle: [inst("SPEC-E500", "e1"), inst("SPEC-E500", "e2")] });
    const after = wingAttack(s, "XG1-003:w", "SPEC-E500:e1");
    expect(zoneOf(after, "player2", "SPEC-E500:e2")).toBe("discard");
  });

  it("XG7-025 ゴーオンシルバー×ゴーオンゴールド【正義のツバサ】: ウイングで撃破したとき、隣り合う S ユニットを選べる（出典: カード本文「これがアタックして敵軍ユニットを撃破したとき、そのユニットと隣り合うSユニットを1体選び撃破してもよい」）", () => {
    const s = battleState({ rush: [inst("XG7-025", "w")] }, { battle: [inst("SPEC-E500", "e0"), inst("SPEC-E500", "e1"), inst("SPEC-E500", "e2")] });
    const held = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: "XG7-025:w" });
    const after = settle(attack(held, "XG7-025:w", "SPEC-E500:e1"));
    expect(after.pendingEffectChoice?.sourceCardId).toBe("XG7-025");
    expect(choiceIds(after).sort()).toEqual(["SPEC-E500:e0", "SPEC-E500:e2"]);
  });
});

describe("必要パワーの数字を変える効果は、必要パワーを読むすべての効果に効く（2026-12-16 報告）", () => {
  const units = (): CardInstance[] => [inst("SPEC-C3", "a"), inst("SPEC-C3", "b"), inst("SPEC-C5", "c")];

  /** ゲキバイオレットを2番目に出す（NC 成立で【狼狼蹴】）。敵軍バトルエリアは必要パワー3・3・5の S ユニット。 */
  const enterViolet = (bomb: number | null) => {
    let s = st(
      { player1: { battle: fill(1), rush: [inst("RS-499", "v")], deck: deckCards(3) }, player2: { battle: units(), deck: deckCards(3, "e") } },
      DEFS,
    );
    if (bomb !== null) s = applyFlowerBombDeclaredNumber(s, "player1", "RS-460", bomb);
    return enter(s, "RS-499:v");
  };

  it("RS-499 ゲキバイオレット【狼狼蹴】: 花忍者ランで「1」を宣言したターンは、必要パワー3の敵軍 S ユニットを2体（合計2）撃破できる（出典: RS-460 本文「このターン、すべての敵軍Sユニットの必要パワーは宣言した数字になる」・RS-499 本文「必要パワーの数字の合計が2になるまで」）", () => {
    let s = enterViolet(1);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-499");
    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "RS-499:v" });
    expect(choiceIds(s).sort()).toEqual(["SPEC-C3:a", "SPEC-C3:b", "SPEC-C5:c"]);
    s = resolveAll(s, ["SPEC-C3:a", "SPEC-C3:b"]);
    expect(zoneOf(s, "player2", "SPEC-C3:a")).toBe("discard");
    expect(zoneOf(s, "player2", "SPEC-C3:b")).toBe("discard");
    expect(zoneOf(s, "player2", "SPEC-C5:c")).toBe("battle");
  });

  it("RS-499 ゲキバイオレット【狼狼蹴】: 宣言がなければ印刷どおり（必要パワー3・5は合計2を超えるので選べない）（出典: RS-499 本文）", () => {
    let s = enterViolet(null);
    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "RS-499:v" });
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(s, "player2", "SPEC-C3:a")).toBe("battle");
  });

  it("花忍者ラン: 宣言した数字は敵軍の S ユニットだけに効く（L ユニット・自軍ユニットは印刷どおり）（出典: RS-460 本文「すべての敵軍Sユニットの必要パワー」）", () => {
    const s = applyFlowerBombDeclaredNumber(
      battleState({ battle: [inst("SPEC-C3", "own")] }, { battle: [inst("SPEC-C5", "s"), inst("SPEC-L5", "l")] }),
      "player1",
      "RS-460",
      0,
    );
    expect(fieldUnitPowerCost(s, "player2", { cardId: "SPEC-C5", instanceId: "SPEC-C5:s" })).toBe(0);
    expect(fieldUnitPowerCost(s, "player2", { cardId: "SPEC-L5", instanceId: "SPEC-L5:l" })).toBe(5);
    expect(fieldUnitPowerCost(s, "player1", { cardId: "SPEC-C3", instanceId: "SPEC-C3:own" })).toBe(3);
  });

  it("エリアにないカード（手札）の必要パワーは印刷どおり、エリアのユニットは変わった数字（出典: RS-460 本文「敵軍Sユニット」）", () => {
    const s = applyFlowerBombDeclaredNumber(
      battleState({}, { battle: [inst("SPEC-C5", "s")], hand: [inst("SPEC-C5", "h")] }),
      "player1",
      "RS-460",
      1,
    );
    expect(powerCostOf(s, { cardId: "SPEC-C5", instanceId: "SPEC-C5:s" })).toBe(1);
    expect(powerCostOf(s, { cardId: "SPEC-C5", instanceId: "SPEC-C5:h" })).toBe(5);
    expect(powerCostOf(s, "SPEC-C5")).toBe(5);
  });

  it("ゴーグルブルー【ブルージェットダッシュ】: このターン、敵軍ユニットの必要パワーの数字は1少なくなる（0より少なくならない）（出典: XG5-003 本文・atwiki/page-2185 Q1）", () => {
    let s = battleState({}, { battle: [inst("SPEC-C3", "a"), inst("SPEC-E500", "z")] });
    s = { ...s, players: { ...s.players, player1: addTurnRuleModifier(s.players.player1, "enemy_power_cost_minus", { sourceCardId: "XG5-003" }) } };
    expect(fieldUnitPowerCost(s, "player2", { cardId: "SPEC-C3", instanceId: "SPEC-C3:a" })).toBe(2);
    expect(fieldUnitPowerCost(s, "player1", { cardId: "SPEC-C3" })).toBe(3);
  });

  it("ガンツ先生【採点】: 選んだユニットの必要パワーの数字は、ホールドしたコマンドの必要パワーの数字になる（出典: XG1-099 本文）", () => {
    let s = battleState({}, { battle: [inst("SPEC-C3", "a"), inst("SPEC-C3", "b")] });
    s = {
      ...s,
      players: {
        ...s.players,
        player1: { ...s.players.player1, modifiers: [...(s.players.player1.modifiers ?? []), { kind: "rule", ruleId: "xg1_099_saiten", scope: "turn", sourceCardId: "XG1-099", payload: { instanceId: "SPEC-C3:a", cost: 6 } }] },
      },
    };
    expect(fieldUnitPowerCost(s, "player2", { cardId: "SPEC-C3", instanceId: "SPEC-C3:a" })).toBe(6);
    expect(fieldUnitPowerCost(s, "player2", { cardId: "SPEC-C3", instanceId: "SPEC-C3:b" })).toBe(3);
  });
});

describe("レジストを持つユニットを撃破しても「撃破したとき」は発動する（2026-12-16 報告: カイザ×ファイズ）", () => {
  /** アタックして、レジストの選択（use_register／pass_register）まで進める。 */
  const toRegister = (atk: string, def: string, wing: boolean, enemyRow: CardInstance[]) => {
    let s = battleState({ [wing ? "rush" : "battle"]: [inst(atk, "a")] }, { battle: enemyRow });
    if (wing) s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: `${atk}:a` });
    s = attack(s, `${atk}:a`, def);
    for (let i = 0; i < 6 && !s.pendingRegister; i++) {
      const p = legal(s).find((a) => a.type === "pass_battle_reaction" || a.type === "pass_leave_reaction");
      if (!p) break;
      s = act(s, p);
    }
    expect(s.pendingRegister?.instanceId).toBe(def);
    return s;
  };
  const hold = (s: GameState) => resolveAll(act(s, { type: "use_register", playerId: "player2" }));
  const pass = (s: GameState) => resolveAll(act(s, { type: "pass_register", playerId: "player2" }));

  it("XG7-037 カイザ×ファイズ: レジストでホールドして残った BP500 のユニットでも、撃破したので1点（出典: R-KW-RESIST-05「レジストで留まっても撃破された」・XG7-037 本文）", () => {
    const after = hold(toRegister("XG7-037", "SPEC-R500:e", false, [inst("SPEC-R500", "e")]));
    expect(zoneOf(after, "player2", "SPEC-R500:e")).toBe("battle");
    expect(damageOf(after, "player2")).toBe(1);
  });

  it("XG7-037 カイザ×ファイズ: レジストを使わず捨札になったときも1点（出典: XG7-037 本文）", () => {
    const after = pass(toRegister("XG7-037", "SPEC-R500:e", false, [inst("SPEC-R500", "e")]));
    expect(zoneOf(after, "player2", "SPEC-R500:e")).toBe("discard");
    expect(damageOf(after, "player2")).toBe(1);
  });

  it("XG7-037 カイザ×ファイズ: BP の下三桁が500でないレジスト持ちなら、ダメージはない（出典: XG7-037 本文）", () => {
    const after = hold(toRegister("XG7-037", "SPEC-R1000:e", false, [inst("SPEC-R1000", "e")]));
    expect(damageOf(after, "player2")).toBe(0);
  });

  it("RS-685 ブラックコンドル（2nd）: ウイングでレジスト持ちの BP500 を撃破し、ホールドして残っても1点（出典: RS-685 本文・R-KW-RESIST-05）", () => {
    const after = hold(toRegister("RS-685", "SPEC-R500:e", true, [inst("SPEC-R500", "e")]));
    expect(zoneOf(after, "player2", "SPEC-R500:e")).toBe("battle");
    expect(damageOf(after, "player2")).toBe(1);
  });

  it("RS-685 ブラックコンドル（2nd）: バトルエリアからアタックしてレジスト持ちを捨札にしたときも1点（出典: RS-685 本文）", () => {
    const after = pass(toRegister("RS-685", "SPEC-R500:e", false, [inst("SPEC-R500", "e")]));
    expect(damageOf(after, "player2")).toBe(1);
  });

  it("XG7-025【正義のツバサ】: ウイングで撃破したレジスト持ちがホールドして残っても、隣り合う S ユニットを選べる（出典: XG7-025 本文・R-KW-RESIST-05）", () => {
    // 「撃破したとき」なので、レジストを聞くより先に選ぶ（2026-12-26。R-KW-RESIST-05）。
    let s = battleState({ rush: [inst("XG7-025", "a")] }, { battle: [inst("SPEC-E500", "e0"), inst("SPEC-R500", "e1"), inst("SPEC-E500", "e2")] });
    s = settle(attack(act(s, { type: "hold_for_wing", playerId: "player1", instanceId: "XG7-025:a" }), "XG7-025:a", "SPEC-R500:e1"));
    expect(s.pendingRegister).toBeUndefined();
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG7-025");
    expect(choiceIds(s).sort()).toEqual(["SPEC-E500:e0", "SPEC-E500:e2"]);
    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "SPEC-E500:e0" });
    expect(s.pendingRegister?.instanceId).toBe("SPEC-R500:e1");
    const after = hold(s);
    expect(zoneOf(after, "player2", "SPEC-E500:e0")).toBe("discard");
    expect(zoneOf(after, "player2", "SPEC-R500:e1")).toBe("battle");
  });
});

describe("ウイングでアタックするユニットにも、アタックの制限が働く（全量テストで見つけた不具合）", () => {
  const W_S = sUnit("SPEC-WS", { bp: 5000, sp: undefined, powerCost: 2, keywords: ["wing"] } as never);
  const canAttack = (s: GameState, attacker: string, defender: string): boolean =>
    legal(s).some((a) => a.type === "battle" && a.attackerInstanceId === attacker && a.defenderInstanceId === defender);

  it("RS-224 トータスハンマー: ウイングの S ユニットでもアタックできない（出典: RS-224 本文「※これはSユニットにアタックされない」）", () => {
    let s = st({ phase: "battle", turn: 3, player1: { rush: [inst("SPEC-WS", "w")], deck: deckCards(3) }, player2: { battle: [inst("RS-224", "t"), inst("SPEC-E500", "e")], deck: deckCards(3, "e") } }, [...DEFS, W_S]);
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: "SPEC-WS:w" });
    expect(canAttack(s, "SPEC-WS:w", "RS-224:t")).toBe(false);
    expect(canAttack(s, "SPEC-WS:w", "SPEC-E500:e")).toBe(true);
  });

  it("RS-405 デカブレイク: ウイングでアタックしても BP1000 以下のユニットにはアタックできない（出典: RS-405 本文「※これはBP1000以下のユニットにアタックできない」）", () => {
    const wingDeka = { ...(st({}).definitions["RS-405"] as object), keywords: ["wing"] } as never;
    let s = st({ phase: "battle", turn: 3, player1: { rush: [inst("RS-405", "d")], deck: deckCards(3) }, player2: { battle: [inst("SPEC-E1000", "e"), inst("SPEC-B2000", "b")], deck: deckCards(3, "e") } }, [...DEFS, wingDeka, sUnit("SPEC-B2000", { bp: 2000, sp: undefined, powerCost: 2 } as never)]);
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: "RS-405:d" });
    expect(canAttack(s, "RS-405:d", "SPEC-E1000:e")).toBe(false);
    expect(canAttack(s, "RS-405:d", "SPEC-B2000:b")).toBe(true);
  });

  it("RS-178 サーガス: ウイングで撃破しても【サガスナイパー】の山札を見る選択が開く（出典: RS-178 本文・全量テスト wingDestroyParity）", () => {
    const wingSagas = { ...(st({}).definitions["RS-178"] as object), keywords: ["wing"] } as never;
    let s = st({ phase: "battle", turn: 3, player1: { rush: [inst("RS-178", "g")], deck: deckCards(3) }, player2: { battle: [inst("SPEC-E500", "e")], deck: deckCards(3, "e") } }, [...DEFS, wingSagas]);
    s = act(s, { type: "hold_for_wing", playerId: "player1", instanceId: "RS-178:g" });
    s = settle(attack(s, "RS-178:g", "SPEC-E500:e"));
    expect(s.pendingEffectChoice?.effectId).toBe("sagas_sniper");
  });
});

describe("必要パワーを読む効果の読み漏れ（全量テスト powerCostChangeAllCards で見つけたもの）", () => {
  const saiten = (s: GameState, instanceId: string, cost: number): GameState => ({
    ...s,
    players: {
      ...s.players,
      player1: {
        ...s.players.player1,
        modifiers: [...(s.players.player1.modifiers ?? []), { kind: "rule", ruleId: "xg1_099_saiten", scope: "turn", sourceCardId: "XG1-099", payload: { instanceId, cost } }],
      },
    },
  });

  it("XG1-005 ダイナレッド【ドリームギャラクシー】: 花忍者ランで「6」を宣言したターンは、印刷が必要パワー2の敵軍 S ユニットも選べない（出典: XG1-005 本文「その数以下の必要パワーの数字を持つ敵軍Sユニット」・RS-460 本文）", () => {
    const board = (bomb: number | null) => {
      let s = st(
        {
          player1: { battle: fill(2), rush: [inst("XG1-005", "d")], command: [inst("SPEC-C3", "k1", { commandHeld: false } as never)], deck: deckCards(3) },
          player2: { battle: [inst("SPEC-E500", "a"), inst("SPEC-C3", "b")], deck: deckCards(3, "e") },
        },
        DEFS,
      );
      if (bomb !== null) s = applyFlowerBombDeclaredNumber(s, "player1", "RS-460", bomb);
      return enter(s, "XG1-005:d");
    };
    // 自軍コマンドのカテゴリは1種類 → 必要パワー1以下。印刷は 2・3 なので選べない。
    expect(board(null).pendingEffectChoice?.sourceCardId).not.toBe("XG1-005");
    // 「1」を宣言すると両方とも必要パワー1 → 選べる
    expect(choiceIds(board(1)).sort()).toEqual(["SPEC-C3:b", "SPEC-E500:a"]);
  });

  it("XG3-066 仮面ライダーサソードRF【ライダースラッシュ】: 花忍者ランで「1」を宣言したターンは、敵軍 S ユニットが「必要パワーの数字が1」になって選べる（出典: XG3-066 本文「必要パワーの数字が1か…を持つ敵軍Sユニットを1体選び」・RS-460 本文）", () => {
    boardChangesSelections("RS-460 花忍者ランが必要パワーの数字を変える");
    let s = st(
      { player1: { battle: [], rush: [inst("XG3-066", "s")], deck: deckCards(3) }, player2: { battle: [inst("SPEC-C3", "a")], deck: deckCards(3, "e") } },
      DEFS,
    );
    s = applyFlowerBombDeclaredNumber(s, "player1", "RS-460", 1);
    const r = enter(s, "XG3-066:s");
    expect(r.pendingEffectChoice?.sourceCardId).toBe("XG3-066");
    expect(choiceIds(r)).toContain("SPEC-C3:a");
  });

  it("RS-356 デンジイエロー【ハンマーパンチ】: ガンツ先生【採点】で必要パワーが4になったラッシュエリアのユニットは、必要パワー3以下ではないのでバトルエリアに出られる（出典: RS-356 本文「必要パワーの数字が3以下の敵軍ユニットは…バトルエリアに出られない」・XG1-099 本文）", async () => {
    const { hammerPunchBlocksEntry } = await import("../rules/legend1/set6NamedEffects348");
    let s = st({ player1: { rush: [inst("SPEC-C3", "a")], deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } }, DEFS);
    s = { ...s, players: { ...s.players, player1: addTurnRuleModifier(s.players.player1, "rs356_hammer_punch", { sourceCardId: "RS-356" }) } };
    const unit = s.players.player1.rush[0]!;
    expect(hammerPunchBlocksEntry(s, "player1", unit)).toBe(true);
    expect(hammerPunchBlocksEntry(saiten(s, unit.instanceId, 4), "player1", unit)).toBe(false);
  });

  it("RS-495 重力忍者オモ・カル【宇宙忍法・重力無秩序】: ナンバーになるのは、花忍者ラン等で変わったあとの必要パワーの数字（出典: RS-495 本文「そのユニットのナンバーの数字は、そのユニットの必要パワーの数字になる」）", async () => {
    const { gravityComboNumber } = await import("../rules/legend1/set7NamedEffectsD");
    const NUM = sUnit("SPEC-N2C3", { bp: 1000, sp: undefined, powerCost: 3, comboNumber: 2 } as never);
    let s = st({ player1: { battle: [inst("RS-495", "o")], deck: deckCards(3) }, player2: { battle: [inst("SPEC-N2C3", "a")], deck: deckCards(3, "e") } }, [...DEFS, NUM]);
    const unit = s.players.player2.battle[0]!;
    expect(gravityComboNumber(s, unit, s.definitions["SPEC-N2C3"]!)).toBe(3);
    s = applyFlowerBombDeclaredNumber(s, "player1", "RS-460", 5);
    expect(gravityComboNumber(s, unit, s.definitions["SPEC-N2C3"]!)).toBe(5);
  });

  it("ゴーグルブルー【ブルージェットダッシュ】: 敵軍ラッシュエリアのビークルはユニットではないので、必要パワーは変わらない（出典: 2026-12-16 ユーザー指定「ユニットはバトルエリアとラッシュエリアにいるユニットカードのみ」）", () => {
    const VEH = { id: "SPEC-V4", name: "SPEC-V4", type: "vehicle", category: "OT", powerCost: 4, size: "S" } as never;
    let s = st({ player1: { deck: deckCards(3) }, player2: { rush: [inst("SPEC-V4", "v"), inst("SPEC-C3", "a")], deck: deckCards(3, "e") } }, [...DEFS, VEH]);
    s = { ...s, players: { ...s.players, player1: addTurnRuleModifier(s.players.player1, "enemy_power_cost_minus", { sourceCardId: "XG5-003" }) } };
    expect(powerCostOf(s, s.players.player2.rush[0]!)).toBe(4);
    expect(powerCostOf(s, s.players.player2.rush[1]!)).toBe(2);
  });
});
