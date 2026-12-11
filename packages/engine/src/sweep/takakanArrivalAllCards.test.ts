/**
 * XG6-060 タカカン「※これが自軍コマンドゾーンに置かれたとき、これを手札に加えてもよい。」が、効果でコマンドゾーンに
 * 置かれたときにも必ず選べるかの確認（2026-12-11 の報告: XG7-037 カイザファイズ【紅と金】でタカカンを置いて回収すると、
 * 2回目が出なかった。その横展開）。
 *
 * effectsAllCards.test.ts と同じ盤面・進め方で、本文に「コマンドゾーンに…置」とあるカードの効果を使う。両軍の手札・山札の
 * 上と下・捨札・パワーゾーンにタカカンを置いておき、効果の途中でタカカンがコマンドゾーンに置かれたら、その持ち主に
 * 「手札に加えてもよい」の確認が一度は開くこと（後ろの選択に積まれて消えない・ターンが渡ってから開かない）を見る。
 */
import { describe, expect, it } from "vitest";
import {
  allEffectUnits,
  allFieldCards,
  allOperations,
  checkActivations,
  checkEnterBattle,
  checkOnRush,
  checkOperation,
  hasEnterBattleTrigger,
  hasOnRushTrigger,
  mk,
  type ChoicePolicy,
  type DriveResult,
  type Probe,
  type Tweak,
} from "./effectBoard";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState, PlayerId } from "../types/game";

const TAKAKAN = "XG6-060";
const TIMEOUT = 180_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));
const POLICIES: ChoicePolicy[] = ["first", "last"];

const placesIntoCommand = (c: CardDefinition) => /コマンドゾーンに[^。]{0,12}置/.test((c.text ?? "").normalize("NFKC"));

/**
 * 両軍の手札（使うカードの後ろ）・山札の上と下・捨札・パワーゾーン（オモテ向き）にタカカンを足す。
 * 盤面のコマンドゾーンは埋まっていることが多いので、置ける空きを作る（両軍とも先頭の4枚だけ残す）。
 */
const withTakakan: Tweak = (s) => {
  const players = { ...s.players };
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = players[pid];
    players[pid] = {
      ...p,
      hand: [...p.hand.slice(0, 1), mk(TAKAKAN), ...p.hand.slice(1)],
      deck: [mk(TAKAKAN), ...p.deck, mk(TAKAKAN)],
      discard: [mk(TAKAKAN), ...p.discard],
      power: [...p.power, mk(TAKAKAN, { faceDown: false })],
      command: p.command.slice(0, 4),
    };
  }
  return { ...s, players };
};

type Watch = Probe & { arrived: Map<string, PlayerId>; offered: Set<string> };
const makeWatch = (): Watch => {
  const w: Watch = {
    arrived: new Map(),
    offered: new Set(),
    afterAction: (before: GameState, after: GameState) => {
      for (const pid of ["player1", "player2"] as PlayerId[]) {
        const had = new Set(before.players[pid].command.map((c) => c.instanceId));
        for (const c of after.players[pid].command) {
          if (c.cardId === TAKAKAN && !had.has(c.instanceId)) w.arrived.set(c.instanceId, pid);
        }
      }
      const pending = after.pendingEffectChoice;
      if (pending?.effectId === "xg6060_to_hand" && pending.sourceInstanceId) {
        // 持ち主に、置かれたそのターンのうちに開くこと。
        if (w.arrived.get(pending.sourceInstanceId) === pending.playerId && after.turn === before.turn) w.offered.add(pending.sourceInstanceId);
      }
    },
  };
  return w;
};
/** タカカンが置かれたのに、確認が開かずに終わった（エラーで止まったものは effectsAllCards.test.ts の担当なので数えない）。 */
const missed = (o: DriveResult, w: Watch) => o.kind !== "error" && [...w.arrived.keys()].some((id) => !w.offered.has(id));

describe("XG6-060 タカカン※は、効果でコマンドゾーンに置かれたときも選べる", () => {
  for (const policy of POLICIES) {
    it(`「ラッシュしたとき」（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const u of allEffectUnits.filter((c) => hasOnRushTrigger(c) && placesIntoCommand(c))) {
        await breathe();
        const w = makeWatch();
        if (missed(checkOnRush(u, policy, undefined, withTakakan, w), w)) bad.push(`${u.id} ${u.name}`);
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);

    it(`「バトルエリアに出たとき」（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const u of allEffectUnits.filter((c) => hasEnterBattleTrigger(c) && placesIntoCommand(c))) {
        await breathe();
        const w = makeWatch();
        if (missed(checkEnterBattle(u, policy, undefined, withTakakan, w), w)) bad.push(`${u.id} ${u.name}`);
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);

    it(`オペレーション（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const op of allOperations.filter(placesIntoCommand)) {
        await breathe();
        const w = makeWatch();
        if (missed(checkOperation(op, policy, undefined, withTakakan, w), w)) bad.push(`${op.id} ${op.name}`);
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);

    it(`起動効果（選び方: ${policy}）`, async () => {
      const bad: string[] = [];
      for (const card of allFieldCards.filter(placesIntoCommand)) {
        await breathe();
        for (const { where, outcome, probe } of checkActivations(card, policy, withTakakan, makeWatch)) {
          if (probe && missed(outcome, probe as Watch)) bad.push(`${card.id} ${card.name} ${where}`);
        }
      }
      expect(bad).toEqual([]);
    }, TIMEOUT);
  }

  // 見張りが働いているか（この盤面で山札の上のタカカンを置くカード: BK-014 ファイズドライバーの「ひいて置く」）。
  it("見張りが働いている（BK-014 でタカカンが置かれ、確認が開いたと数える）", () => {
    const op = allOperations.find((c) => c.id === "BK-014");
    expect(op).toBeDefined();
    const w = makeWatch();
    checkOperation(op!, "last", undefined, withTakakan, w);
    expect(w.arrived.size).toBeGreaterThan(0);
    expect(w.offered.size).toBe(w.arrived.size);
  });
});
