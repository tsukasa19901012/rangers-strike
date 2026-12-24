/**
 * 2026-12-11 第2弾以降: ほかの選択の後ろで待っている間に、実戦で新しく条件を満たすカードが来る組み合わせ。
 * 待っていた選択は、開くときの盤面で候補を作り直す（rules/choiceRefreshers.ts registerWaitingChoiceRefresher）。
 *
 * - RM-017 オメデトロフィー（atwiki/page-885。自軍Sユニットがバトルエリアに出たとき、山札の上のカードをコマンドゾーンにホールド状態で置ける）
 *   と同時に誘発する RS-633【シルバブレイザー】・RS-662【火将危願】・XG7-028【アルティメットストライク】。
 * - RM-059 異次元調達屋カブト（WBを持つ自軍Sユニットがバトルエリアに出たとき、常駐オペレーションの下のカードを手札に加えられる）
 *   と同時に誘発する RK-210【バーニングショット】・RK-211【ライトニングスラッシュ】・XG7-038【ライトニングブラスト&バーニングスマッシュ】。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { p1Battle, inst, releasedCat, deckCards } from "./XG7-024-046.helpers";
import { resident } from "./RK4-064-084.helpers";

function step(s: GameState, a: GameAction): GameState {
  const r = applyAction(s, a);
  expect(r.ok, JSON.stringify(a)).toBe(true);
  return r.state;
}
const enter = (s: GameState, id: string) => step(s, { type: "move_to_battle", playerId: "player1", instanceId: id } as GameAction);
const pickId = (s: GameState, id: string) => step(s, { type: "resolve_effect_choice", playerId: s.pendingEffectChoice!.playerId, instanceId: id } as GameAction);
const held = (id: string, suffix: string) => ({ ...inst(id, suffix), commandHeld: true });

describe("RM-017 オメデトロフィーでコマンドゾーンに置いたカードを、後ろで待っていた選択でも数える・選べる", () => {
  it("RS-633【シルバブレイザー】— RM-017 で置いたカードも「自軍コマンドを1つ選び手札に戻す」で選べる（出典: atwiki/page-1529・atwiki/page-885）", () => {
    let s = enter(p1Battle({ rush: [inst("RS-633", "w")], operation: [inst("RM-017", "f")], command: releasedCat("WB", 1, "oc"), deck: [inst("RS-633", "top"), ...deckCards(4)] }, {}), "RS-633:w");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RM-017");
    s = pickId(s, "to_command");
    expect(s.pendingEffectChoice?.effectId).toBe("shirubabureiza");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(expect.arrayContaining(["TST-OP:oc0", "RS-633:top"]));
  });

  it("RS-662【火将危願】— RM-017 で1枚増えたコマンドゾーンの枚数で数え、その数の必要パワーの敵軍コマンドを選べる（出典: atwiki/page-1501・atwiki/page-885）", () => {
    let s = enter(
      p1Battle(
        { rush: [inst("RS-662", "w")], operation: [inst("RM-017", "f")], command: releasedCat("WB", 1, "oc"), deck: [inst("RS-662", "top"), ...deckCards(4)] },
        { battle: [inst("TST-UNIT-0", "e1")], command: [inst("RK-113", "ec1"), inst("RM-057", "ec2")] },
      ),
      "RS-662:w",
    );
    s = pickId(s, "to_command");
    expect(s.pendingEffectChoice?.effectId).toBe("hi");
    // 自軍コマンドは2枚 → 必要パワー2の RM-057 だけ（RK-113 は必要パワー1）。
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["RM-057:ec2"]);
  });

  it("RS-662【火将危願】— 敵軍コマンドを選ぶのはこれを出したプレイヤー（出典: atwiki/page-1501「敵軍コマンドゾーンから1枚選び捨札にしてもよい」）", () => {
    let s = enter(p1Battle({ rush: [inst("RS-662", "w")], command: releasedCat("WB", 1, "oc") }, { battle: [inst("TST-UNIT-0", "e1")], command: [inst("RK-113", "ec1")] }), "RS-662:w");
    expect(s.pendingEffectChoice?.effectId).toBe("hi");
    expect(s.pendingEffectChoice?.playerId).toBe("player1");
    s = pickId(s, "RK-113:ec1");
    expect(s.players.player2.discard.map((c) => c.instanceId)).toContain("RK-113:ec1");
  });

  it("XG7-028【アルティメットストライク】— RM-017 でホールド状態で置いたコマンドもリリースする候補に入る（出典: atwiki/page-2425・atwiki/page-885）", () => {
    let s = enter(
      p1Battle({ rush: [inst("XG7-028", "w")], operation: [inst("RM-017", "f")], command: [held("TST-OP", "h1")], deck: [inst("XG7-028", "top"), ...deckCards(4)] }, { battle: [inst("TST-UNIT-0", "e1")] }),
      "XG7-028:w",
    );
    s = pickId(s, "to_command");
    expect(s.pendingEffectChoice?.effectId).toBe("xg7028_ultimate_strike");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(expect.arrayContaining(["TST-OP:h1", "XG7-028:top"]));
  });
});

describe("RM-059 異次元調達屋カブトで手札に加えたカードを、後ろで待っていた「手札を選び見せる」選択でも選べる", () => {
  const STK = [inst("TST-P", "s1"), inst("TST-P", "s2")];
  const board = (id: string, hand: number) =>
    enter(p1Battle({ rush: [inst(id, "w"), inst("RM-059", "f")], operation: [resident("TST-OP", "res", STK)], hand: deckCards(hand, "h") }, { battle: [inst("TST-UNIT-0", "e1")] }), `${id}:w`);

  for (const [id, effectId, hand, page] of [
    ["RK-210", "rk210_burning_shot", 3, "atwiki/page-1079"],
    ["RK-211", "rk211_lightning_slash", 3, "atwiki/page-1078"],
    ["XG7-038", "xg7038_blast", 2, "atwiki/page-2437"],
  ] as const) {
    it(`${id} — RM-059 で手札に加えたカードも選べる（出典: ${page}・atwiki/page-868 RM-059）`, () => {
      let s = board(id, hand);
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RM-059");
      s = pickId(s, "TST-P:s1");
      expect(s.players.player1.hand.map((c) => c.instanceId)).toContain("TST-P:s1");
      expect(s.pendingEffectChoice?.effectId).toBe(effectId);
      expect(s.pendingEffectChoice?.validInstanceIds).toContain("TST-P:s1");
    });
  }
});

describe("RM-017 オメデトロフィーで山札の上のカードが動いたあと、後ろで待っていた選択が正しく開く（2026-12-24 全カードの見張り）", () => {
  const trophy = (id: string, p1: object = {}, p2: object = {}) =>
    enter(p1Battle({ rush: [inst(id, "w")], operation: [inst("RM-017", "f")], deck: [inst(id, "top"), ...deckCards(5)], ...p1 }, { battle: [inst("TST-UNIT-0", "e1")], ...p2 }), `${id}:w`);

  it("XG6-038【マシンガンスパイク】— 山札の上をコマンドゾーンに置いても、次のカードから捨札にできる（効果が消えない）（出典: atwiki/page-885・R-SIM-01）", () => {
    let s = trophy("XG6-038");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RM-017");
    s = pickId(s, "to_command");
    expect(s.pendingEffectChoice?.effectId).toBe("xg6038_spike");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual([s.players.player1.deck[0]!.instanceId]);
  });

  it("XG6-010【タイタンノバ】— ほかに捨てられるカードがなくても、RM-017 で置いた「タイタン」のコマンドを選べる（出典: atwiki/page-2313・R-SIM-01）", () => {
    let s = trophy("XG6-010");
    s = pickId(s, "to_command");
    expect(s.pendingEffectChoice?.effectId).toBe("xg6010_titan_nova");
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["XG6-010:top"]);
  });

  it("XG6-010【タイタンノバ】— 置かなければ、選べるカードがないので何も開かない", () => {
    const s = pickId(trophy("XG6-010"), "deck_top");
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("XG6-010");
  });

  it("XG1-054【シャイニングカリバー】— RM-017 のあとの山札の上から2枚で選ぶ（出典: atwiki/page-885・R-SIM-01）", () => {
    let s = trophy("XG1-054");
    s = pickId(s, "to_command");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG1-054");
    expect(s.pendingEffectChoice?.xg1Meta?.steps).toEqual(s.players.player1.deck.slice(0, 2).map((c) => c.instanceId));
  });
});
