/**
 * cardSpec XG4-103 ギンクロン（Sビークル）。
 * 2026-12-20 報告「ギンクロン（XG4弾のビークル）をデッキ作成時に検索しても見つかりませんでした」: atwiki の XG4 一覧（page 1996）で
 * カード番号が「XG3-103」と誤記されていて、取り込みで同じ番号の XG3-103 ライジンゴーとぶつかり、カタログに入っていなかった。
 * 出典: atwiki/page-2088（docs/wiki/sources/atwiki/page-2088-XG4-103.md）。
 * 公開エンジン API（createTestState / applyAction / getLegalActions）だけを使う。
 */
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import type { GameState } from "../types/game";
import {
  activate,
  bpOf,
  canActivate,
  cardIn,
  choiceIds,
  damageOf,
  deckCards,
  expectCatalogText,
  expectChoiceFrom,
  expectRarityIn,
  expectVehicle,
  inst,
  mount,
  p1Battle,
  pick,
  resolveAll,
  rideOff,
  ridingPair,
  st,
  sUnit,
  zoneOf,
} from "./XG4-084-102.helpers";

const OT_S = sUnit("SPEC-OT-S", { category: "OT", bp: 1000, sp: undefined, features: ["男"] });
const WB_S = sUnit("SPEC-WB-S", { category: "WB", bp: 1000, sp: undefined, features: ["男"] });
const OT_M = sUnit("SPEC-OT-M", { category: "OT", bp: 3000, sp: undefined, size: "M", features: ["男"] });
const EXTRA = [OT_S, WB_S, OT_M];

const battle = (p1: Partial<GameState["players"]["player1"]> = {}, p2: Partial<GameState["players"]["player2"]> = {}) => p1Battle(p1, p2, EXTRA);

const TEXT =
  "これにライドしているユニットはBP+500される。 【ブレーザーカノン】これにライドしているユニットは次の能力を得る⇒自軍ターン中、OTを持つライドしていないSユニットからコンビネーションするとき、ライドオフしなくてもＲＣの効果を発動できる。";

describe("XG4-103 ギンクロン", () => {
  it("XG4-103: デッキ構築・対戦のカタログ（full-playable）にあり、本文・スペックが出典と一致（出典: atwiki/page-2088）", () => {
    expect(getFullPlayableCardById("XG4-103")?.name).toBe("ギンクロン");
    expectCatalogText("XG4-103", TEXT);
    expectVehicle("XG4-103", { name: "ギンクロン", category: "OT", powerCost: 4, size: "S", features: ["メカ", "車両"] });
    expectRarityIn("XG4-103", ["N"]);
  });

  it("XG4-103: ※ — これにライドしているユニットは BP+500 される（出典: atwiki/page-2088「これにライドしているユニットはBP+500される」）", () => {
    const riding = st({ phase: "battle", player1: { battle: ridingPair("XG4-101", "gin", "XG4-103", "gk"), deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } }, EXTRA);
    const alone = st({ phase: "battle", player1: { battle: [inst("XG4-101", "gin")], deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } }, EXTRA);
    expect(bpOf(riding, "player1", "XG4-101:gin")).toBe(bpOf(alone, "player1", "XG4-101:gin") + 500);
  });

  /** 自軍バトルフェイズ、バトルエリアの from の次に、XG4-101 バイクロッサー・ギン（RC【ブレーザーカノン】: ライドしていれば相手に1点）がこれにライドして出る。 */
  const riding = (from: GameState["players"]["player1"]["battle"]) =>
    mount(battle({ battle: from, rush: [inst("XG4-101", "gin"), inst("XG4-103", "gk")] }), "XG4-101:gin", "XG4-103:gk");

  it("XG4-103:【ブレーザーカノン】— OT を持つライドしていない S ユニットからコンビネーションし、ライドしたまま進んでも RC の効果を発動する（出典: atwiki/page-2088「ライドオフしなくてもＲＣの効果を発動できる」）", () => {
    const s0 = riding([inst("SPEC-OT-S", "ot")]);
    const before = damageOf(s0, "player2");
    const s = resolveAll(rideOff(s0, false));
    expect(cardIn(s, "player1", "XG4-101:gin")?.mountedOnInstanceId).toBe("XG4-103:gk");
    expect(damageOf(s, "player2")).toBe(before + 1);
  });

  it("XG4-103:【ブレーザーカノン】— コンビネーションの元が OT を持たないユニットなら、ライドしたままでは RC の効果を発動しない（出典: atwiki/page-2088「OTを持つ」）", () => {
    const s0 = riding([inst("SPEC-WB-S", "wb")]);
    const before = damageOf(s0, "player2");
    expect(damageOf(resolveAll(rideOff(s0, false)), "player2")).toBe(before);
  });

  it("XG4-103:【ブレーザーカノン】— コンビネーションの元が S ユニットでなければ発動しない（出典: atwiki/page-2088「Sユニット」）", () => {
    const s0 = riding([inst("SPEC-OT-M", "m")]);
    const before = damageOf(s0, "player2");
    expect(damageOf(resolveAll(rideOff(s0, false)), "player2")).toBe(before);
  });

  it("XG4-103:【ブレーザーカノン】— コンビネーションの元がライドしているユニットなら発動しない（出典: atwiki/page-2088「ライドしていないSユニット」）", () => {
    const s0 = riding(ridingPair("SPEC-OT-S", "ot", "XG4-102", "kl"));
    const before = damageOf(s0, "player2");
    expect(damageOf(resolveAll(rideOff(s0, false)), "player2")).toBe(before);
  });

  it("XG4-103:【ブレーザーカノン】— ふつうにライドオフしたときは RC を1回だけ発動する（ライドしていないのでバイクロッサー・ギンはダメージを与えない）（出典: atwiki/page-2110）", () => {
    const s0 = riding([inst("SPEC-OT-S", "ot")]);
    const before = damageOf(s0, "player2");
    const s = resolveAll(rideOff(s0, true));
    expect(cardIn(s, "player1", "XG4-101:gin")?.mountedOnInstanceId).toBeUndefined();
    expect(damageOf(s, "player2")).toBe(before);
  });

  it("XG4-102 ケンローダーの【ギンクロン発進】で、山札のギンクロンを選んで自軍ラッシュエリアに出せる（出典: R-ERR-XG4-102「「ケンローダー」以外のＯＴを持つＳビークル」）", () => {
    let s = st({ phase: "rush", player1: { rush: [inst("XG4-102", "kl")], deck: [inst("XG4-103", "gk"), ...deckCards(3)] }, player2: { deck: deckCards(3, "e") } }, EXTRA);
    expect(canActivate(s, "XG4-102:kl")).toBe(true);
    s = activate(s, "XG4-102:kl");
    expectChoiceFrom(s, "player1", "XG4-102");
    expect(choiceIds(s)).toContain("XG4-103:gk");
    s = resolveAll(pick(s, "XG4-103:gk"));
    expect(zoneOf(s, "player1", "XG4-103:gk")).toBe("rush");
  });
});
