/**
 * cardSpec XG4-078〜XG4-083（仮面ライダー龍騎〜ディケイド ファイズ）。
 * 出典の優先順（docs/rules/README.md §1.2）:
 *  1. docs/rules/08-errata.md（該当なし）・grnrngr FAQ（XG4 のカード別 Q&A なし）・atwiki に転記された公式Q&A
 *  2. atwiki のカード本文（docs/wiki/sources/atwiki/page-N-XG4-NNN.md）
 *  3. atwiki のカード評価・コメント
 * 公開エンジン API（createTestState / applyAction / getLegalActions）だけを使う。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { enterBattleByEffect } from "../testing/battleEntry";
import {
  act,
  attack,
  attackUntilRegister,
  bpOf,
  callTests,
  canSkip,
  canStrike,
  choiceIds,
  damageOf,
  deckCards,
  enterKeep,
  endTurn,
  enterNow,
  expectCatalogText,
  expectChoiceFrom,
  expectRarityIn,
  expectUnit,
  faceUp,
  fill,
  inst,
  isDamage,
  morphTests,
  p1Battle,
  pick,
  pickThrough,
  rcRideOff,
  registerOffered,
  resolveAll,
  settle,
  spOf,
  st,
  strike,
  sUnit,
  targetsOf,
  vehicleCard,
  zoneOf,
} from "./XG4-064-083.helpers";

const E_S = sUnit("SPEC-E-S", { bp: 1000, sp: undefined });
const E_1500 = sUnit("SPEC-E-1500", { bp: 1500, sp: undefined });
const E_2000 = sUnit("SPEC-E-2000", { bp: 2000, sp: undefined });
const P1 = sUnit("SPEC-P1", { bp: 1000, powerCost: 1 });
const P2 = sUnit("SPEC-P2", { bp: 1000, powerCost: 2 });
const P3 = sUnit("SPEC-P3", { bp: 1000, powerCost: 3 });
const P6 = sUnit("SPEC-P6", { bp: 1000, powerCost: 6 });
const BIKE = vehicleCard("SPEC-BIKE", { category: "ET" });
const E_ATK_S = sUnit("SPEC-E-ATK-S", { bp: 20000, sp: 1 });
const E_ATK_M = sUnit("SPEC-E-ATK-M", { bp: 20000, sp: 1, size: "M" });
const BIKE_MA = vehicleCard("SPEC-BIKE-MA", { category: "MA" });
const EXTRA = [E_S, E_1500, E_2000, P1, P2, P3, P6, BIKE, BIKE_MA, E_ATK_S, E_ATK_M];

const battle = (p1: Partial<GameState["players"]["player1"]> = {}, p2: Partial<GameState["players"]["player2"]> = {}) => p1Battle(p1, p2, EXTRA);

// ===========================================================================
describe("XG4-078 仮面ライダー龍騎（XG4）", () => {
  it("XG4-078: カタログ本文・スペックが出典と一致（出典: atwiki/page-2053）", () => {
    expectCatalogText("XG4-078", "※コールWB");
    expectUnit("XG4-078", { name: "仮面ライダー龍騎", category: "WB", size: "S", bp: 3000, sp: "1/2", powerCost: 4, comboNumber: undefined, features: ["仮面ライダー", "男", "ミラーライダー"] });
    expectRarityIn("XG4-078", ["N"]);
  });

  callTests("XG4-078", "WB", "atwiki/page-2053");
});

// ===========================================================================
describe("XG4-079 ディケイド カブトRF（XG4）", () => {
  const TEXT =
    "※モーフ ※これは「仮面ライダーカブトRF」としてつかえる。 ※これは敵軍Sユニットにアタックされない。 【アタックライド】自軍ターン中、これがバトルエリアに出たとき、必要パワーの数字が「1」「2」「3」のオモテ向きの自軍パワーがそれぞれあるなら、その中から1枚選び捨札にしてもよい。そうしたとき、このターン、これは次の能力を得る⇒「SP1」";

  it("XG4-079: カタログ本文・スペックが出典と一致（出典: atwiki/page-2059）", () => {
    expectCatalogText("XG4-079", TEXT);
    expectUnit("XG4-079", { name: "ディケイド カブトRF", category: "OT", size: "S", bp: 2000, sp: "special", powerCost: 5, comboNumber: undefined, features: ["仮面ライダー", "男", "ディケイドライバー"] });
    expectRarityIn("XG4-079", ["N"]);
  });

  morphTests("XG4-079", "XG4-083", "XG4-073", "atwiki/page-2059");

  it.todo("XG4-079: ※ — 「仮面ライダーカブトRF」としてつかえる（出典: atwiki/page-2059「これは「仮面ライダーカブトRF」としてつかえる」）（未対応の理由: 「仮面ライダーカブトRF」の名前を参照するカード（追加条件・効果）と組み合わせた盤面がこのバッチの範囲で決められない）");

  const attackedBy = (attacker: string) =>
    st({ activePlayer: "player2", player1: { battle: [inst("XG4-079", "kb")], deck: deckCards(3) }, player2: { battle: [inst(attacker, "atk")], deck: deckCards(3, "e") } }, EXTRA);

  it("XG4-079: ※ — 敵軍 S ユニットにアタックされない（M ユニットにはアタックされる）（出典: atwiki/page-2059「これは敵軍Sユニットにアタックされない」）", () => {
    expect(targetsOf(attackedBy("SPEC-E-ATK-S"), "SPEC-E-ATK-S:atk", "player2")).toEqual([]);
    expect(targetsOf(attackedBy("SPEC-E-ATK-M"), "SPEC-E-ATK-M:atk", "player2")).toEqual(["XG4-079:kb"]);
  });

  const entered = (power: ReturnType<typeof inst>[]) => settle(enterNow(battle({ rush: [inst("XG4-079", "kb")], power }), "XG4-079:kb"));
  const all3 = () => [faceUp("SPEC-P1", "p1"), faceUp("SPEC-P2", "p2"), faceUp("SPEC-P3", "p3"), faceUp("SPEC-P6", "p6")];

  it("XG4-079:【アタックライド】— 自軍ターン中にバトルエリアに出たとき、必要パワー「1」「2」「3」のオモテ向きの自軍パワーがそれぞれあれば、その中から1枚選べる（「6」は選べない。任意）（出典: atwiki/page-2059「その中から1枚選び捨札にしてもよい」）", () => {
    const s = entered(all3());
    expectChoiceFrom(s, "player1", "XG4-079");
    expect(choiceIds(s)).toEqual(["SPEC-P1:p1", "SPEC-P2:p2", "SPEC-P3:p3"]);
    expect(canSkip(s)).toBe(true);
  });

  it("XG4-079:【アタックライド】— 捨札にすると、このターン「SP1」になる（出典: atwiki/page-2059「このターン、これは次の能力を得る⇒「SP1」」）", () => {
    let s = entered(all3());
    expectChoiceFrom(s, "player1", "XG4-079");
    s = resolveAll(pick(s, "SPEC-P2:p2"));
    expect(zoneOf(s, "player1", "SPEC-P2:p2")).toBe("discard");
    expect(spOf(s, "player1", "XG4-079:kb")).toBe(1);
  });

  it("XG4-079:【アタックライド】— 「3」のオモテ向きパワーがなければ発動しない（出典: atwiki/page-2059「それぞれあるなら」）", () => {
    const s = entered([faceUp("SPEC-P1", "p1"), faceUp("SPEC-P2", "p2"), faceUp("SPEC-P6", "p6")]);
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("XG4-079");
  });
});

// ===========================================================================
describe("XG4-080 ロボライダー（XG4）", () => {
  const TEXT =
    "※モーフ ※レジスト 【ハードショット】これがストライクしてダメージを与えるとき、かわりに敵軍ラッシュエリアからSユニットを1体選び、持ち主のパワーゾーンにダメージにして置いてもよい。";

  it("XG4-080: カタログ本文・スペックが出典と一致（出典: atwiki/page-2071）", () => {
    expectCatalogText("XG4-080", TEXT);
    expectUnit("XG4-080", { name: "ロボライダー", category: "MA", size: "S", bp: 4000, sp: "1/3", powerCost: 6, comboNumber: "RC", features: ["仮面ライダー", "男", "改造人間", "ハイブリッドエネルギー"] });
    expectRarityIn("XG4-080", ["N"]);
  });

  morphTests("XG4-080", "XG4-082", "XG4-073", "atwiki/page-2071");

  it("XG4-080: ※レジスト — バトルで撃破されたとき、捨札にするかわりにホールドしてその場に留められる（出典: atwiki/page-2071 ※レジスト・R-KW-RESIST-01）", () => {
    expect(registerOffered(attackUntilRegister({ battle: [inst("XG4-080", "rr")] }, "XG4-080:rr"))).toBe(true);
  });

  // CN が RC なので、【ハードショット】はライドオフしたターンだけ（docs/rules/07-keywords.md「RC は…ライドオフしたときに発動」。XG4-judgments.md）。
  // ビークルにライドしてバトルエリアの2番目に出てライドオフし（これはビークルの次の3番目）、分数 SP（1/3）でストライクする。
  const struck = () =>
    settle(
      strike(
        settle(rcRideOff(battle({ battle: fill(1), rush: [inst("XG4-080", "rr"), inst("SPEC-BIKE-MA", "bk")] }, { rush: [inst("SPEC-E-S", "r"), inst("TST-UNIT-2", "m")], battle: [inst("SPEC-E-S", "b")], deck: deckCards(3, "e") }), "XG4-080:rr", "SPEC-BIKE-MA:bk")),
        "XG4-080:rr",
      ),
    );

  it("XG4-080:【ハードショット】— ライドオフしていなければ（RC が成立していなければ）選択は開かない（出典: atwiki/page-2071「CN：RC」）", () => {
    const s = settle(strike(enterKeep(battle({ battle: fill(2), rush: [inst("XG4-080", "rr")] }, { rush: [inst("SPEC-E-S", "r")], deck: deckCards(3, "e") }), ["XG4-080:rr"]), "XG4-080:rr"));
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("XG4-080");
  });

  it("XG4-080:【ハードショット】— ストライクしてダメージを与えるとき、かわりに敵軍ラッシュエリアの S ユニットを1体選べる（バトルエリア・M ユニットは選べない。任意）（出典: atwiki/page-2071「かわりに敵軍ラッシュエリアからSユニットを1体選び…置いてもよい」）", () => {
    const s = struck();
    expectChoiceFrom(s, "player1", "XG4-080");
    expect(choiceIds(s)).toEqual(["SPEC-E-S:r"]);
    expect(canSkip(s)).toBe(true);
  });

  it("XG4-080:【ハードショット】— 選ぶと、そのユニットがダメージとして置かれ、山札からのダメージはない（ダメージは1点）（出典: atwiki/page-2071「かわりに…持ち主のパワーゾーンにダメージにして置いてもよい」）", () => {
    let s = struck();
    expectChoiceFrom(s, "player1", "XG4-080");
    s = resolveAll(pick(s, "SPEC-E-S:r"));
    expect(isDamage(s, "player2", "SPEC-E-S:r")).toBe(true);
    expect(damageOf(s, "player2")).toBe(1);
  });
});

// ===========================================================================
describe("XG4-081 仮面ライダーブレイド（XG4）", () => {
  const TEXT =
    "※レジスト ※これはライドオフしたときストライクできない。 【ライトニングスラッシュ】自分の手札を2枚選び、相手に見せてもよい。そうしたとき、敵軍バトルエリアのSユニットを1体選びホールドする。その後、見せたカードの必要パワーの数字が「2」と「6」なら、このターン、このユニットのBPを+3000する。";

  it("XG4-081: カタログ本文・スペックが出典と一致（出典: atwiki/page-2072）", () => {
    expectCatalogText("XG4-081", TEXT);
    expectUnit("XG4-081", { name: "仮面ライダーブレイド", category: "WB", size: "S", bp: 2000, sp: "1/2", powerCost: 3, comboNumber: "RC", features: ["仮面ライダー", "男"] });
    expectRarityIn("XG4-081", ["N"]);
  });

  it("XG4-081: ※レジスト — バトルで撃破されたとき、捨札にするかわりにホールドしてその場に留められる（出典: atwiki/page-2072 ※レジスト・R-KW-RESIST-01）", () => {
    expect(registerOffered(attackUntilRegister({ battle: [inst("XG4-081", "bl")] }, "XG4-081:bl"))).toBe(true);
  });

  const rodeOff = (hand: ReturnType<typeof inst>[]) =>
    settle(
      rcRideOff(
        battle({ battle: fill(1), rush: [inst("XG4-081", "bl"), inst("SPEC-BIKE", "bk")], hand }, { battle: [inst("SPEC-E-S", "b")], rush: [inst("SPEC-E-S", "r")], deck: deckCards(3, "e") }),
        "XG4-081:bl",
        "SPEC-BIKE:bk",
      ),
    );

  it("XG4-081: RC【ライトニングスラッシュ】— ライドオフしたとき、手札を2枚見せるかを選べる（任意）（出典: atwiki/page-2072「自分の手札を2枚選び、相手に見せてもよい」）", () => {
    const s = rodeOff([inst("SPEC-P2", "h2"), inst("SPEC-P6", "h6")]);
    expectChoiceFrom(s, "player1", "XG4-081");
    expect(canSkip(s)).toBe(true);
  });

  it("XG4-081: RC — 見せると、敵軍バトルエリアの S ユニットを1体ホールドし、見せたカードが「2」と「6」なら BP+3000（BP5000）（出典: atwiki/page-2072「敵軍バトルエリアのSユニットを1体選びホールドする。その後、見せたカードの必要パワーの数字が「2」と「6」なら、このターン、このユニットのBPを+3000する」）", () => {
    let s = rodeOff([inst("SPEC-P2", "h2"), inst("SPEC-P6", "h6")]);
    expectChoiceFrom(s, "player1", "XG4-081");
    s = resolveAll(pickThrough(s, "XG4-081", ["SPEC-P2:h2", "SPEC-P6:h6", "SPEC-E-S:b"]));
    expect(s.players.player2.battle.find((c) => c.instanceId === "SPEC-E-S:b")?.commandHeld).toBe(true);
    expect(s.players.player1.battle.find((c) => c.instanceId === "XG4-081:bl")).toBeDefined();
    expect(bp(s)).toBe(5000);
  });

  it("XG4-081: RC — 見せたカードが「2」と「2」なら BP は上がらない（ホールドはする）（出典: atwiki/page-2072「「2」と「6」なら」）", () => {
    let s = rodeOff([inst("SPEC-P2", "h2"), inst("SPEC-P2", "h2b")]);
    expectChoiceFrom(s, "player1", "XG4-081");
    s = resolveAll(pickThrough(s, "XG4-081", ["SPEC-P2:h2", "SPEC-P2:h2b", "SPEC-E-S:b"]));
    expect(s.players.player2.battle.find((c) => c.instanceId === "SPEC-E-S:b")?.commandHeld).toBe(true);
    expect(bp(s)).toBe(2000);
  });

  it("XG4-081: ※ — ライドオフしたときはストライクできない（出典: atwiki/page-2072「これはライドオフしたときストライクできない」）", () => {
    let s = rodeOff([]);
    if (s.pendingEffectChoice?.sourceCardId === "XG4-081") s = settle(s);
    expect(canStrike(s, "XG4-081:bl")).toBe(false);
  });

  const bp = (s: GameState) => bpOf(s, "player1", "XG4-081:bl");
});

// ===========================================================================
describe("XG4-082 バイオライダー（XG4）", () => {
  const TEXT = "※モーフ 【バイオアタック】敵軍ターン中、これがバトルエリアに出たとき、相手は自分自身のSユニットを1体選び撃破するか、これを持ち主の手札に戻すか選ぶ。";

  it("XG4-082: カタログ本文・スペックが出典と一致（出典: atwiki/page-2057）", () => {
    expectCatalogText("XG4-082", TEXT);
    expectUnit("XG4-082", { name: "バイオライダー", category: "MA", size: "S", bp: 1000, sp: undefined, powerCost: 3, comboNumber: undefined, features: ["仮面ライダー", "男", "改造人間", "ハイブリッドエネルギー"] });
    expectRarityIn("XG4-082", ["N"]);
  });

  morphTests("XG4-082", "XG4-080", "XG4-073", "atwiki/page-2057");

  // 敵軍ターン中にバトルエリアに出す盤面: player1 の XG4-082 をラッシュエリアに置いてターンを渡し、player2 のターン中に効果でバトルエリアに出す
  // （testing/battleEntry.ts。モーフで置き換わって出たときが「バトルエリアに出た」に当たるかは出典で決まらないので、効果で出す）。
  const bioBoard = () => p1Battle({ rush: [inst("XG4-082", "bio")] }, { battle: [inst("SPEC-E-S", "a")], rush: [inst("TST-UNIT-2", "m")], deck: deckCards(5, "e") }, EXTRA);
  const enemyTurnEntry = () => {
    const s = settle(endTurn(bioBoard()));
    expect(s.activePlayer).toBe("player2");
    return settle(enterBattleByEffect(s, "player1", "XG4-082:bio"));
  };

  it("XG4-082:【バイオアタック】— 敵軍ターン中にバトルエリアに出たとき、相手が「自分の S ユニットを1体撃破する」か「これを持ち主の手札に戻す」かを選ぶ（M ユニットは選べない）（出典: atwiki/page-2057「相手は自分自身のSユニットを1体選び撃破するか、これを持ち主の手札に戻すか選ぶ」）", () => {
    const s = enemyTurnEntry();
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG4-082");
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    expect([...(s.pendingEffectChoice?.validInstanceIds ?? [])].sort()).toEqual(["SPEC-E-S:a", "return"]);
  });

  it("XG4-082:【バイオアタック】— 相手が S ユニットを選ぶと、そのユニットが撃破され、これは残る（出典: atwiki/page-2057「自分自身のSユニットを1体選び撃破する」）", () => {
    const s = resolveAll(act(enemyTurnEntry(), { type: "resolve_effect_choice", playerId: "player2", instanceId: "SPEC-E-S:a" }));
    expect(zoneOf(s, "player2", "SPEC-E-S:a")).toBe("discard");
    expect(zoneOf(s, "player1", "XG4-082:bio")).toBe("battle");
  });

  it("XG4-082:【バイオアタック】— 相手が手札に戻すことを選ぶと、これは持ち主（自分）の手札に戻る（出典: atwiki/page-2057「これを持ち主の手札に戻す」）", () => {
    const s = resolveAll(act(enemyTurnEntry(), { type: "resolve_effect_choice", playerId: "player2", instanceId: "return" }));
    expect(zoneOf(s, "player1", "XG4-082:bio")).toBe("hand");
    expect(zoneOf(s, "player2", "SPEC-E-S:a")).toBe("battle");
  });

  it("XG4-082:【バイオアタック】— 自軍ターン中にバトルエリアに出ても発動しない（敵軍ユニットは動かない）（出典: atwiki/page-2057「敵軍ターン中、」）", () => {
    const s = settle(enterNow(bioBoard(), "XG4-082:bio"));
    expect(zoneOf(s, "player1", "XG4-082:bio")).toBe("battle");
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("XG4-082");
    expect(zoneOf(s, "player2", "SPEC-E-S:a")).toBe("battle");
    expect(zoneOf(s, "player2", "TST-UNIT-2:m")).toBe("rush");
  });
});

// ===========================================================================
describe("XG4-083 ディケイド ファイズ（XG4）", () => {
  const TEXT = "※モーフ ※これは「仮面ライダーファイズ」としてつかえる。 【アタックライド】このターン、これがバトルで撃破したユニットのBPの下三桁が500だったなら、相手に1点ダメージを与える。";

  it("XG4-083: カタログ本文・スペックが出典と一致（出典: atwiki/page-2068）", () => {
    expectCatalogText("XG4-083", TEXT);
    expectUnit("XG4-083", { name: "ディケイド ファイズ", category: "ET", size: "S", bp: 4000, sp: undefined, powerCost: 4, comboNumber: "RC", features: ["仮面ライダー", "男", "ディケイドライバー"] });
    expectRarityIn("XG4-083", ["N"]);
  });

  morphTests("XG4-083", "XG4-079", "XG4-073", "atwiki/page-2068");

  it.todo("XG4-083: ※ — 「仮面ライダーファイズ」としてつかえる（出典: atwiki/page-2068「これは「仮面ライダーファイズ」としてつかえる」）（未対応の理由: 「仮面ライダーファイズ」の名前を参照するカードと組み合わせた盤面がこのバッチの範囲で決められない）");

  const afterRideOff = () =>
    settle(rcRideOff(battle({ rush: [inst("XG4-083", "dz"), inst("SPEC-BIKE", "bk")] }, { battle: [inst("SPEC-E-1500", "a"), inst("SPEC-E-2000", "b")], deck: deckCards(3, "e") }), "XG4-083:dz", "SPEC-BIKE:bk"));

  it("XG4-083: RC【アタックライド】— ライドオフしたターン、バトルで撃破したユニットの BP の下三桁が500（BP1500）なら相手に1点ダメージ（出典: atwiki/page-2068「このターン、これがバトルで撃破したユニットのBPの下三桁が500だったなら、相手に1点ダメージを与える」）", () => {
    const s = resolveAll(settle(attack(afterRideOff(), "XG4-083:dz", "SPEC-E-1500:a")));
    expect(zoneOf(s, "player2", "SPEC-E-1500:a")).toBe("discard");
    expect(damageOf(s, "player2")).toBe(1);
  });

  it("XG4-083: RC — BP2000 のユニットを撃破してもダメージは与えない（出典: atwiki/page-2068「BPの下三桁が500だったなら」）", () => {
    const s = resolveAll(settle(attack(afterRideOff(), "XG4-083:dz", "SPEC-E-2000:b")));
    expect(zoneOf(s, "player2", "SPEC-E-2000:b")).toBe("discard");
    expect(damageOf(s, "player2")).toBe(0);
  });

  it("XG4-083: ライドオフしていなければ（RC が成立していなければ）BP1500 を撃破してもダメージは与えない（出典: atwiki/page-2068「CN：RC」）", () => {
    const s = resolveAll(settle(attack(battle({ battle: [inst("XG4-083", "dz")] }, { battle: [inst("SPEC-E-1500", "a")], deck: deckCards(3, "e") }), "XG4-083:dz", "SPEC-E-1500:a")));
    expect(zoneOf(s, "player2", "SPEC-E-1500:a")).toBe("discard");
    expect(damageOf(s, "player2")).toBe(0);
  });
});
