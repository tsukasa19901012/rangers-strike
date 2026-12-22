/**
 * RS 以外のライン（XG・XP・SK）のカード固有の効果（rules/legend1/otherLinesNamedEffects.ts）。
 * 出典: atwiki/page-1411（SK-004）・page-2257（XP-026）。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance } from "./types/game";
import { act, attackedInEnemyTurn, canStartRush, choiceIds, deckCards, inst, pick, playOp, powerCards, releasedCat, skip, st, zoneOf } from "./cardSpec/RS8-560-581.helpers";

const faceDown = (id: string, tag: string): CardInstance => ({ ...inst(id, tag), faceDown: true });

describe("SK-004 仮面ライダークウガUF【凄まじき戦士】（後半）", () => {
  it("ユニットでなくなるとき（バトルで撃破されるとき）、重ねたウラ向きのカードを1枚捨札にしてその場に留める（出典: atwiki/page-1411）", () => {
    const kuuga = { ...inst("SK-004", "k"), stackedCards: [faceDown("TST-OP", "u1")] };
    const s = attackedInEnemyTurn({ battle: [kuuga] }, "SK-004:k");
    expect(zoneOf(s, "player1", "SK-004:k")).toBe("battle");
    expect(s.players.player1.discard.map((c) => c.instanceId)).toEqual(["TST-OP:u1"]);
    // 捨札は公開情報なのでオモテ向き（R-ZONE-10・atwiki/page-425 A6）。前はウラ向きの印が残り、捨札の一覧でも何のカードか分からなかった。
    expect(s.players.player1.discard[0]?.faceDown).toBeFalsy();
  });

  it("重ねたウラ向きのカードが2枚以上なら、捨札にするカードを選ぶ（出典: atwiki/page-1411「1枚選び」）", () => {
    const kuuga = { ...inst("SK-004", "k"), stackedCards: [faceDown("TST-OP", "u1"), faceDown("TST-OP", "u2")] };
    let s = attackedInEnemyTurn({ battle: [kuuga] }, "SK-004:k");
    expect(s.pendingEffectChoice?.playerId).toBe("player1");
    expect(choiceIds(s).sort()).toEqual(["TST-OP:u1", "TST-OP:u2"]);
    s = pick(s, "TST-OP:u2");
    expect(zoneOf(s, "player1", "SK-004:k")).toBe("battle");
    expect(zoneOf(s, "player1", "TST-OP:u2")).toBe("discard");
  });

  it("重ねたウラ向きのカードがなければ留まらない（出典: atwiki/page-1411）", () => {
    const s = attackedInEnemyTurn({ battle: [inst("SK-004", "k")] }, "SK-004:k");
    expect(zoneOf(s, "player1", "SK-004:k")).toBe("discard");
  });
});

describe("XP-026 仮面ライダーアクセル ※（自分がターンを終えるとき）", () => {
  const board = () =>
    st({
      phase: "battle",
      player1: {
        battle: [inst("XP-026", "accel")],
        command: [inst("RK-054", "kasoku"), inst("TST-OP-ET", "et")],
        deck: deckCards(5),
      },
      player2: { battle: [inst("TST-UNIT-0", "e")], deck: deckCards(5, "e") },
    });

  it("特徴「加速」の自軍コマンドをホールドしてラッシュエリアに戻すと、【アクセルグランツァー】を発動できる（出典: atwiki/page-2257）", () => {
    let s = act(board(), { type: "end_phase", playerId: "player1" });
    for (let i = 0; i < 3 && s.pendingEffectChoice?.effectId !== "xp026_accel_return"; i++) {
      if (s.pendingEffectChoice || s.phase === "end") break;
      s = act(s, { type: "end_phase", playerId: "player1" });
    }
    expect(s.pendingEffectChoice?.effectId).toBe("xp026_accel_return");
    expect(choiceIds(s)).toEqual(["RK-054:kasoku"]);
    s = pick(s, "RK-054:kasoku");
    expect(zoneOf(s, "player1", "XP-026:accel")).toBe("rush");
    expect(s.players.player1.command.find((c) => c.instanceId === "RK-054:kasoku")?.commandHeld).toBe(true);
    // 戻ったので【アクセルグランツァー】: ET を手札に戻し、ET を持たない敵軍 S ユニットを捨札にする。
    expect(s.pendingEffectChoice?.effectId).toBe("xp026_accel_granzer");
    s = pick(s, "TST-OP-ET:et");
    expect(zoneOf(s, "player1", "TST-OP-ET:et")).toBe("hand");
    s = pick(s, "TST-UNIT-0:e");
    expect(zoneOf(s, "player2", "TST-UNIT-0:e")).toBe("discard");
  });

  it("戻さないことを選べる（出典: atwiki/page-2257「戻してよい」）", () => {
    let s = act(board(), { type: "end_phase", playerId: "player1" });
    for (let i = 0; i < 3 && s.pendingEffectChoice?.effectId !== "xp026_accel_return"; i++) {
      if (s.pendingEffectChoice || s.phase === "end") break;
      s = act(s, { type: "end_phase", playerId: "player1" });
    }
    expect(s.pendingEffectChoice?.effectId).toBe("xp026_accel_return");
    s = skip(s);
    expect(zoneOf(s, "player1", "XP-026:accel")).toBe("battle");
    expect(s.players.player1.command.find((c) => c.instanceId === "RK-054:kasoku")?.commandHeld ?? false).toBe(false);
  });
});

describe("XG6-018 アバレキラー ※（自軍Lユニットがなければ「爆竜トップゲイラー＋爆竜ステゴスライドン」としてつかえる）", () => {
  const board = (rush: CardInstance[]) =>
    st({
      phase: "rush",
      player1: { rush, hand: [inst("RS-226", "ko")], command: releasedCat("WB", 1), power: powerCards(6), deck: deckCards(5) },
      player2: { deck: deckCards(5, "e") },
    });

  it("自軍 L ユニットがなければ、キラーオー（RS-226）の合体ユニットとして捨札にしてラッシュできる（出典: atwiki/page-2334）", () => {
    expect(canStartRush(board([inst("XG6-018", "ak")]), "player1", "RS-226:ko")).toBe(true);
  });

  it("自軍 L ユニットがあれば、合体ユニットとしてつかえない（出典: atwiki/page-2334「自軍Lユニットがなければ」）", () => {
    expect(canStartRush(board([inst("XG6-018", "ak"), inst("RS-226", "other")]), "player1", "RS-226:ko")).toBe(false);
  });
});

describe("XG1-078 コピーベント", () => {
  it("2体目はナンバーの有無が1体目と同じ S ユニットだけ選べ、使ったカードは1枚だけ捨札になる（出典: atwiki/page-1608）", () => {
    let s = st({
      phase: "rush",
      player1: {
        hand: [inst("XG1-078", "cv")],
        // XG4-088（ナンバー L）・RS-405（ナンバーあり）・TST-UNIT-0（ナンバーなし）
        rush: [inst("XG4-088", "w"), inst("RS-405", "x"), inst("TST-UNIT-0", "plain")],
        command: releasedCat("WB", 2),
        power: powerCards(5),
        deck: deckCards(5),
      },
      player2: { deck: deckCards(5, "e") },
    });
    const r = playOp(s, "player1", "XG1-078:cv");
    expect(r.ok).toBe(true);
    s = pick(r.state, "XG4-088:w");
    expect(choiceIds(s)).toContain("RS-405:x");
    expect(choiceIds(s)).not.toContain("TST-UNIT-0:plain");
    s = pick(s, "RS-405:x");
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(s.players.player1.discard.filter((c) => c.instanceId === "XG1-078:cv")).toHaveLength(1);
  });
});
