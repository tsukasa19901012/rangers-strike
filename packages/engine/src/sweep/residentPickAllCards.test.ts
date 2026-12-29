/**
 * 「常駐置き場からカードを1枚選び…」の効果は、常駐オペレーションに重ねたカード（ウラ向きも）を選べる。
 *
 * 2026-12-29 報告: RS-417 冥府神サイクロプスで、常駐オペレーションカードしか選べず、重ねたカードが使えなかった。sweep/residentStackAllCards は
 * 「常駐3枚」と「1枚に2枚重ね」を全カードで比べるが、相手のユニットが戻る・冥府神がアタックされる・相手の NC・自分が戻る・ホールドされる
 * きっかけは通らず、同じ形の RS-414・RS-418・RK-157・RK-184 も漏れていた。ここではその5枚を、それぞれのきっかけで確かめる。
 * 文面に「常駐置き場…選」とあるカードが増えたら、下のどちらかの一覧に足す（一覧の照合が落ちる）。
 *
 * 出典: atwiki/page-149（重ねたカードも常駐置き場にある）、faq-card-6 RS-417 Q3（常駐置き場の3枚を1枚ずつ捨札にして3体を撃破できる）。
 */
import { describe, expect, it } from "vitest";
import { pickCpuAction } from "../ai/index";
import { act, canSkip, choiceIds, deckCards, enter, inst, pick, resolveAll, skip, st, zoneOf } from "../cardSpec/XG1-041-060.helpers";
import { DOWN, enemyReturns, LAW, MIRROR_WORLD, RESIDENT_PICK_BOARDS, SECOND, stackedOn, UP } from "../testing/residentPickBoards";
import type { CardInstance, GameState, PlayerState } from "../types/game";
import { allCards } from "./allTriggers";

const under = (s: GameState) => (s.players.player1.operation[0]?.stackedCards ?? []).map((c) => c.instanceId);

/** 重ねたカードを選べることを、ほかの見張り・カード別スペックで確かめているカード。 */
const CHECKED_ELSEWHERE = [
  "BK-011", "BK-012", "BK-018", // cardSpec/BK1-001-019
  "RK-140", // cardSpec/RK7-127-147.b（オモテ向きの DEN-O だけ）
  "RS-645", "XG1-002", // sweep/residentStackAllCards・cardSpec
  "XG1-051", // cardSpec/XG1-041-060.b
  "XG6-048", // cardSpec/XG6-045-065.a
];
/** 「常駐置き場」と「選」が同じ文にあるが、常駐置き場のカードを選ぶ効果ではないもの。 */
const NOT_A_PICK = [
  "RK-102", "RK-227", // 枚数だけを数える
  "RS-435", // 離れるときに撃破するユニットを選ぶ
  "XG1-081", // 相手に選ばれない
  "XG2-070", // モーフの選び先
];

describe("常駐置き場からカードを選ぶ効果は、常駐に重ねたカードも選べる", () => {
  it("文面に「常駐置き場…選」とあるカードは、すべてどれかの一覧にある", () => {
    const found = allCards.filter((d) => /常駐置き場[^。]{0,60}選/.test((d.text ?? "").normalize("NFKC"))).map((d) => d.id);
    expect(found.sort()).toEqual([...Object.keys(RESIDENT_PICK_BOARDS), ...CHECKED_ELSEWHERE, ...NOT_A_PICK].sort());
  });

  for (const [id, driver] of Object.entries(RESIDENT_PICK_BOARDS)) {
    describe(id, () => {
      const open = (operation = [stackedOn(LAW)]) => driver.open(operation);

      it("常駐オペレーションと、重ねたカード（ウラ向きも）がすべて候補になる", () => {
        const s = open();
        expect(s.pendingEffectChoice?.sourceCardId).toBe(id);
        expect(s.pendingEffectChoice?.playerId).toBe("player1");
        expect(choiceIds(s).sort()).toEqual([`${LAW}:op`, UP, DOWN, SECOND].sort());
        expect(canSkip(s)).toBe(true);
      });

      for (const target of [UP, DOWN]) {
        it(`重ねたカード（${target === UP ? "オモテ" : "ウラ"}向き）を選ぶと、その1枚だけが動き、効果が行われる`, () => {
          const s = resolveAll(pick(open(), target));
          expect(zoneOf(s, "player1", target)).toBe(driver.to);
          expect(zoneOf(s, "player1", `${LAW}:op`)).toBe("operation");
          expect(under(s)).toEqual([UP, DOWN, SECOND].filter((x) => x !== target));
          expect(s.players.player1[driver.to].find((c) => c.instanceId === target)?.faceDown).toBeFalsy();
          if (driver.done) expect(driver.done(s)).toBe(true);
        });
      }

      it("常駐オペレーションそのものを選ぶと、重ねたカードはすべて捨札になる", () => {
        const s = resolveAll(pick(open(), `${LAW}:op`));
        expect(zoneOf(s, "player1", `${LAW}:op`)).toBe(driver.to);
        for (const x of [UP, DOWN, SECOND]) expect(s.players.player1.discard.filter((c) => c.instanceId === x)).toHaveLength(1);
        if (driver.done) expect(driver.done(s)).toBe(true);
      });

      it("ミラーワールドそのものを選ぶと、重ねたカードはすべて手札に加わる", () => {
        const s = resolveAll(pick(open([stackedOn(MIRROR_WORLD)]), `${MIRROR_WORLD}:op`));
        expect(zoneOf(s, "player1", `${MIRROR_WORLD}:op`)).toBe(driver.to);
        for (const x of [UP, DOWN, SECOND]) expect(s.players.player1.hand.filter((c) => c.instanceId === x)).toHaveLength(1);
      });

      it("見送れば、重ねたカードはそのまま", () => {
        const s = resolveAll(skip(open()));
        expect(under(s)).toEqual([UP, DOWN, SECOND]);
        if (driver.done) expect(driver.done(s)).toBe(false);
      });

      it("CPU も選べて、常駐オペレーションは残す", () => {
        for (const level of [1, 2, 3] as const) {
          const s = open();
          const action = pickCpuAction(s, "player1", level);
          expect(action).not.toBeNull();
          const next = act(s, action!);
          expect(next.pendingEffectChoice?.sourceCardId === id && choiceIds(next).length === choiceIds(s).length).toBe(false);
          if (driver.to === "discard") expect(zoneOf(next, "player1", `${LAW}:op`)).toBe("operation");
        }
      });
    });
  }

  it("RS-417: 常駐1枚に2枚重ねた「常駐置き場の3枚」を1枚ずつ捨札にして、戻った3体をすべて撃破できる（faq-card-6 RS-417 Q3）", () => {
    const law: CardInstance = { ...inst(LAW, "op"), stackedCards: stackedOn(LAW).stackedCards!.slice(1) };
    let s = enemyReturns([law], 3);
    for (const x of [DOWN, SECOND, `${LAW}:op`]) {
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-417");
      expect(choiceIds(s)).toContain(x);
      s = pick(s, x);
    }
    s = resolveAll(s);
    for (const i of [0, 1, 2]) expect(zoneOf(s, "player2", `TST-UNIT-0:e${i}`)).toBe("discard");
    expect(s.players.player1.operation).toHaveLength(0);
  });

  it("RS-417: 2体いて2体戻るときは、重ねたカードを1枚ずつ使って2体とも撃破できる（faq-card-6 RS-417 Q2）", () => {
    let s = enemyReturns([stackedOn(LAW)], 2, 2);
    s = pick(s, DOWN);
    expect(choiceIds(s)).not.toContain(DOWN);
    s = resolveAll(pick(s, SECOND));
    for (const i of [0, 1]) expect(zoneOf(s, "player2", `TST-UNIT-0:e${i}`)).toBe("discard");
    expect(under(s)).toEqual([UP]);
  });

  it("RS-417: 紐男爵【紐拳】で戻したときも、重ねたカードを選べる", () => {
    const p1: Partial<PlayerState> = {
      battle: [inst("TST-UNIT-0", "f1"), inst("TST-UNIT-2", "f2")],
      rush: [inst("RS-141", "hm"), inst("RS-417", "cy")],
      deck: deckCards(5),
      operation: [stackedOn(LAW)],
    };
    let s = enter(st({ player1: p1, player2: { battle: [inst("TST-UNIT-0", "eb")], rush: [inst("TST-UNIT-2", "er")], deck: deckCards(5, "e") } }), "RS-141:hm");
    for (let i = 0; i < 5 && s.pendingEffectChoice && s.pendingEffectChoice.sourceCardId !== "RS-417"; i++) s = pick(s, "TST-UNIT-0:eb");
    expect(choiceIds(s)).toContain(DOWN);
    s = resolveAll(pick(s, DOWN), ["TST-UNIT-2:er"]);
    expect(zoneOf(s, "player2", "TST-UNIT-0:eb")).toBe("discard");
    expect(zoneOf(s, "player2", "TST-UNIT-2:er")).toBe("battle");
    // 自軍バトルフェイズの撃破なので、闇の戒律「重ねたカードの上から1枚を手札に加える」も働く。
    expect(zoneOf(s, "player1", SECOND)).toBe("hand");
    expect(under(s)).toEqual([UP]);
  });
});
