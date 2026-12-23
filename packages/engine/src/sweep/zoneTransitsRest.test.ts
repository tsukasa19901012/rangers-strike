/**
 * 全カードの効果を動かして、1つの操作の中で「離れて戻った」「置かれてすぐ離れた」「バトルエリアに出てすぐ離れた」カードに、
 * その印（rules/zoneTransits.ts）が付いているかを見る。
 *
 * 「置かれたとき」「離れたとき」「出たとき」を操作の前後の盤面の差で数える効果は、印がないとこういうカードを見落とす
 * （2026-12-23 報告: RS-173 ゴーゴーミキサーで山札に戻って置き直されたオーズを、RS-363 バルパンサーで選べなかった）。
 * 山札が1枚の盤面も使う。山札に戻したカードがすぐ引かれて、同じゾーンに置き直されやすい。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { unnotedTransits, zoneRoundTrips } from "../testing/zoneRoundTrips";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { allEffectUnits, allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, hasEnterBattleTrigger, hasOnRushTrigger, type Probe } from "./effectBoard";

const TIMEOUT = 300_000;
/** 何秒もイベントループを止めると、vitest のワーカーの通信が時間切れになるので、カード1枚ごとに処理を返す。 */
const breathe = () => new Promise((resolve) => setImmediate(resolve));

const oneCardDeck = (s: GameState): GameState => ({
  ...s,
  players: { player1: { ...s.players.player1, deck: s.players.player1.deck.slice(0, 1) }, player2: { ...s.players.player2, deck: s.players.player2.deck.slice(0, 1) } },
});
const BOARDS = [undefined, oneCardDeck] as const;

describe("全カードの効果で、途中で通ったゾーンの印（rules/zoneTransits.ts）", () => {
  const problems = new Set<string>();
  let trips = 0;
  const probe = (cardId: string): Probe => ({
    afterAction: (before: GameState, after: GameState, action: GameAction) => {
      trips += zoneRoundTrips(before, after).length;
      for (const p of unnotedTransits(before, after)) problems.add(`${cardId} ${action.type}: ${p}`);
    },
  });
  const run = async (cards: CardDefinition[], check: (c: CardDefinition, twist: (typeof BOARDS)[number]) => void) => {
    for (const card of cards) {
      for (const twist of BOARDS) check(card, twist);
      await breathe();
    }
    expect([...problems]).toEqual([]);
  };

  it("「ラッシュしたとき」のユニット", () => run(allEffectUnits.filter(hasOnRushTrigger), (c, tw) => {
    for (const policy of ["first", "last"] as const) checkOnRush(c, policy, undefined, tw, probe(c.id));
  }), TIMEOUT);

  it("「バトルエリアに出たとき」のユニット", () => run(allEffectUnits.filter(hasEnterBattleTrigger), (c, tw) => {
    for (const policy of ["first", "last"] as const) checkEnterBattle(c, policy, undefined, tw, probe(c.id));
  }), TIMEOUT);

  it("オペレーション", () => run(allOperations, (c, tw) => {
    for (const policy of ["first", "last"] as const) checkOperation(c, policy, undefined, tw, probe(c.id));
  }), TIMEOUT);

  it("起動効果", () => run(allFieldCards, (c, tw) => {
    for (const policy of ["first", "last"] as const) checkActivations(c, policy, tw, () => probe(c.id));
  }), TIMEOUT);

  it("途中で通ったカードが実際に出ている（見張りが空振りしていない）", () => {
    expect(trips).toBeGreaterThan(0);
  });
});
