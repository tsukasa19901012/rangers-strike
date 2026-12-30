/**
 * 常駐を置く経路の見張り（2026-12-30「全て横展開確認と網羅テストの追加を行って」）。
 *
 * 全カードを、ありうるきっかけ全部（ラッシュ・出たとき・起動・NC・アタック・撃破・ターンの終わり・オペレーション）で動かし、
 * 新しい常駐が常駐置き場に置かれるたびに、置き方（testing/residentZone.ts）を確かめる。盤面は、どちらの軍にも常駐が2枚あり、
 * 手札・パワー・コマンド・捨札・山札に各カテゴリの常駐とタッグを足したもの。
 *
 * 常駐を置くカードの一覧も確かめるので、新しいカードが常駐を置くようになったら、ここが落ちて気づける。
 */
import { afterAll, describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { isPermanentOperation } from "../core/catalog";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { residentArrivals, residentZoneProblems } from "../testing/residentZone";
import type { CardInstance, GameState, PlayerState } from "../types/game";
import { allCards, cardsOfPart, laterWaysOf, runAllWays, type Way } from "./allTriggers";
import { mk } from "./effectBoard";

const N = "RS-434"; // ライフバード（常駐）
const T1 = "RS-521"; // スーパー戦隊魂（タッグ）
const T2 = "RS-525"; // 頼もしい相棒（タッグ）
/** 各カテゴリの常駐とタッグ（効果で「…を持つ常駐オペレーションを選ぶ」ときの候補）。 */
const spare = ["RK-242", "RK-248", "RK-170", "RK-244", "RK-253", "RS-256", "RS-435", "RK-021"];
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");

/** 効果で常駐を置くカード（手札から使う常駐オペレーションのほか）。 */
const PLACES_BY_EFFECT = ["RS-411", "XG5-051"];

const withResidents = (zone: string[]) => (s: GameState): GameState => {
  const cards = (ids: string[], extra: Partial<CardInstance> = {}) => ids.map((id) => mk(id, extra));
  const side = (p: PlayerState): PlayerState => ({
    ...p,
    operation: cards(zone),
    hand: [...p.hand, ...cards(spare.slice(0, 3))],
    power: [...p.power, ...cards(spare, { faceDown: false })],
    discard: [...p.discard, ...cards(spare)],
    deck: [...p.deck, ...cards(spare)],
  });
  return { ...s, players: { player1: side(s.players.player1), player2: side(s.players.player2) } };
};

const EARLY: ReadonlySet<Way> = new Set(["rush", "enter", "act", "op"]);
const PARTS = 8;
const placers = new Set<string>();
let ran = 0;

describe("全カード: 常駐が置かれるときは、残す常駐を選べて、常駐は1枚かタッグを含む2枚", () => {
  for (let part = 0; part < PARTS; part++) {
    it(`${part + 1}/${PARTS}`, async () => {
      const problems: string[] = [];
      for (const d of cardsOfPart(part, PARTS)) {
        await yieldToEventLoop();
        const probe = (way: string) => ({
          afterAction: (before: GameState, after: GameState, action: Parameters<typeof residentZoneProblems>[1]) => {
            for (const a of residentArrivals(before, after)) if (a.card.cardId !== d.id) placers.add(before.pendingEffectChoice?.sourceCardId ?? d.id);
            problems.push(...residentZoneProblems(before, action, after).map((p) => `${d.id} ${d.name}［${way}］${p}`));
          },
        });
        const ways = new Set<Way>([...EARLY, ...laterWaysOf(d)]);
        // 常駐・オペレーションに触れるカードは、置き方の違う盤面と選び方も回す。
        const close = /常駐|オペレーション/.test(text(d));
        for (const zone of close ? [[N, T1], [T1, N], [T1, T2]] : [[N, T1]]) {
          for (const policy of close ? (["first", "last"] as const) : (["first"] as const)) runAllWays(d, policy, withResidents(zone), probe, ways);
        }
        ran++;
      }
      expect(problems).toEqual([]);
    });
  }

  afterAll(() => {
    // 一部だけを回したときは比べない。
    if (ran === allCards.length) expect([...placers].sort()).toEqual(PLACES_BY_EFFECT);
  });

  it("文面で「常駐置き場に配置」するカードは、確かめた一覧のとおり", () => {
    const own = (d: CardDefinition) => text(d).replace(/※タッグ\s*(\([^)]*\))?/g, "").replace(/\s/g, "");
    expect(allCards.filter((d) => /常駐置き場に配置(してもよい|する)/.test(own(d))).map((d) => d.id).sort()).toEqual(PLACES_BY_EFFECT);
    expect(allCards.filter((d) => isPermanentOperation(d)).length).toBeGreaterThanOrEqual(74);
  });
});
