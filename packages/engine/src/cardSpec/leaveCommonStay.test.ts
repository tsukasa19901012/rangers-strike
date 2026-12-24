/**
 * 「ユニットでなくなるとき…その場に留まる」効果（XG2-042 仮面ライダーディケイドCF の※・SK-004 仮面ライダークウガUF【凄まじき戦士】）は、
 * 効果での離れ方に関係なく選べる。
 * 要望（2026-12-17）: ディケイドCF・クウガUF の留まる効果がちゃんと発動できるように。RS-322 ベン・G【人身略取】で留まったあと続行する件も保つ。
 * ルール: 「ユニットで無くなるのはエリアを離れる時全てを指す。」（2026-12-15 ユーザー裁定）
 *
 * 修正前に留まれなかった離れ方:
 *  - カード個別の除外処理（XG3-012 ギンガレッド等）
 *  - まとめて離すときの2体目以降・効果の選択の解決中の離場（RS-095 旋風神等）
 *  - 離場のイベントを出さない移動（RS-565 轟雷旋風神・RS-330 マジレジェンド等。操作の最後に場に戻して共通処理に並べ直す、rules/missedLeaveNet.ts）
 * 全カードでの確認は sweep/stayOnLeaveAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance } from "../types/game";
import { choiceIds, deckCards, enter, expectChoiceFrom, inst, pick, powerCards, releasedCat, rushFromHand, skip, st, zoneOf } from "./XG2-042-061.helpers";

const faceDownStack = (tag: string): CardInstance[] => Array.from({ length: 4 }, (_, i) => ({ instanceId: `TST-OP:fd${tag}${i}`, cardId: "TST-OP", faceDown: true }));
const kuuga = (tag: string): CardInstance => ({ ...inst("SK-004", tag), stackedCards: faceDownStack(tag) });

describe("留まる効果は効果での離れ方に関係なく選べる", () => {
  it("XG3-012 ギンガレッド【閃光星獣剣】の除外でも、クウガUF は重ねたカードを捨札にして留まる", () => {
    let s = st({ activePlayer: "player2", player1: { battle: [kuuga("k")], deck: deckCards(5) }, player2: { rush: [inst("XG3-012", "g")], deck: deckCards(5, "e") } });
    s = enter(s, "XG3-012:g", "player2");
    s = pick(s, "SK-004:k");
    expectChoiceFrom(s, "player1", "SK-004");
    expect(choiceIds(s)).toHaveLength(4);
    s = pick(s, "TST-OP:fdk0");
    expect(zoneOf(s, "player1", "SK-004:k")).toBe("battle");
    expect(zoneOf(s, "player1", "TST-OP:fdk0")).toBe("discard");
    expect(s.players.player1.exile ?? []).toHaveLength(0);
  });

  it("RS-095 旋風神【タテガミハリケーン】でまとめて手札に戻すとき、ディケイドCF が2体いればどちらも留まる効果を選べる", () => {
    let s = st({
      activePlayer: "player2",
      player1: { rush: [inst("XG2-042", "a"), inst("XG2-042", "b")], power: [inst("XG2-043", "p1"), inst("XG2-043", "p2")], deck: deckCards(5) },
      player2: { rush: [inst("RS-095", "h")], deck: deckCards(5, "e") },
    });
    s = enter(s, "RS-095:h", "player2");
    expectChoiceFrom(s, "player1", "XG2-042");
    expect(s.pendingEffectChoice?.sourceInstanceId).toBe("XG2-042:a");
    s = pick(s, "XG2-043:p1");
    expect(s.pendingEffectChoice?.sourceInstanceId).toBe("XG2-042:b");
    expect(choiceIds(s)).toEqual(["XG2-043:p2"]);
    s = pick(s, "XG2-043:p2");
    expect(zoneOf(s, "player1", "XG2-042:a")).toBe("rush");
    expect(zoneOf(s, "player1", "XG2-042:b")).toBe("rush");
    expect(s.players.player1.hand).toHaveLength(0);
  });

  it("RS-565 轟雷旋風神【ローリングサンダーハリケーン】で手札に戻すときも留まる効果を選べる。見送れば手札に戻り、もう一度は聞かず、「そうしたとき」の「手札から1枚山札に戻す」に進む", () => {
    let s = st({
      activePlayer: "player2",
      player1: { rush: [inst("XG2-042", "a")], power: [inst("XG2-043", "p1")], hand: [inst("TST-UNIT-0", "h1")], deck: deckCards(5) },
      player2: { rush: [inst("RS-565", "r")], deck: deckCards(5, "e") },
    });
    s = enter(s, "RS-565:r", "player2");
    s = pick(s, "RS-565:r");
    expectChoiceFrom(s, "player1", "XG2-042");
    s = skip(s);
    expect(zoneOf(s, "player1", "XG2-042:a")).toBe("hand");
    expect(choiceIds(s)).toEqual(["TST-UNIT-0:h1", "XG2-042:a"]);
    s = pick(s, "TST-UNIT-0:h1");
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(s, "player1", "TST-UNIT-0:h1")).toBe("deck");
    expect(zoneOf(s, "player1", "XG2-043:p1")).toBe("power");
  });

  it("RS-565 轟雷旋風神: 留まる効果を使えばディケイドCF は場に残り、パワーの「仮面ライダー」が捨札になる。「そうしたとき」以降（手札から1枚山札に戻す）は起きない（R-RES-06）", () => {
    let s = st({
      activePlayer: "player2",
      player1: { rush: [inst("XG2-042", "a")], power: [inst("XG2-043", "p1")], hand: [inst("TST-UNIT-0", "h1")], deck: deckCards(5) },
      player2: { rush: [inst("RS-565", "r")], deck: deckCards(5, "e") },
    });
    s = enter(s, "RS-565:r", "player2");
    s = pick(s, "RS-565:r");
    s = pick(s, "XG2-043:p1");
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(s, "player1", "TST-UNIT-0:h1")).toBe("hand");
    expect(zoneOf(s, "player1", "XG2-042:a")).toBe("rush");
    expect(zoneOf(s, "player1", "XG2-043:p1")).toBe("discard");
  });
});

describe("離場のイベントを出さない移動でも「ユニットでなくなるとき」の効果が出る", () => {
  it("RS-330 マジレジェンド【ファイヤートルネード】で山札に戻された RS-580 絶対神ン・マの※（互いの捨札を山札に戻してシャッフル）が出る", () => {
    const r = rushFromHand(
      st({
        phase: "rush",
        player1: { hand: [inst("RS-330", "ml")], rush: [inst("RS-331", "fb"), inst("RS-332", "li")], command: releasedCat("MA", 1), power: powerCards(6), deck: deckCards(3), discard: [inst("TST-UNIT-0", "d1")] },
        player2: { battle: [inst("RS-580", "n")], deck: deckCards(2, "e"), discard: [inst("TST-UNIT-0", "ed")] },
      }),
      "player1",
      "RS-330:ml",
    );
    expect(r.ok).toBe(true);
    const s = r.state;
    expect(zoneOf(s, "player2", "RS-580:n")).toBe("deck");
    expect(zoneOf(s, "player1", "TST-UNIT-0:d1")).toBe("deck");
    expect(zoneOf(s, "player2", "TST-UNIT-0:ed")).toBe("deck");
    expect(s.players.player1.discard).toHaveLength(0);
    expect(s.log.some((l) => l.includes("RS-580") && l.includes("hunger_cease_shuffle"))).toBe(true);
  });
});

describe("RS-322 ベン・G【人身略取】とディケイドCF（公式Q&A atwiki/page-1687 Q2）", () => {
  const board = () =>
    st({
      activePlayer: "player2",
      player1: { rush: [inst("XG2-042", "cf")], power: [inst("XG2-043", "pw")], deck: deckCards(5) },
      player2: { rush: [inst("RS-322", "b")], hand: [inst("RS-311", "m")], deck: deckCards(5, "e") },
    });
  const toMaterial = () => pick(enter(board(), "RS-322:b", "player2"), "RS-311:m");

  it("留まったあとも追加条件を満たせるものとして続行し、もう一度選んだときに「仮面ライダー」のパワーがなければ捨札になる", () => {
    let s = pick(toMaterial(), "XG2-042:cf");
    expect(s.pendingEffectChoice?.sourceInstanceId).toBe("XG2-042:cf");
    s = pick(s, "XG2-043:pw");
    expect(zoneOf(s, "player1", "XG2-042:cf")).toBe("rush");
    expectChoiceFrom(s, "player1", "RS-322");
    expect(choiceIds(s)).toEqual(["XG2-042:cf"]);
    s = pick(s, "XG2-042:cf");
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(s, "player1", "XG2-042:cf")).toBe("discard");
  });

  it("留まる効果を見送れば捨札になり、もう一度は聞かない", () => {
    let s = pick(toMaterial(), "XG2-042:cf");
    s = skip(s);
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(s, "player1", "XG2-042:cf")).toBe("discard");
    expect(zoneOf(s, "player1", "XG2-043:pw")).toBe("power");
  });
});
