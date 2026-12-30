/**
 * RK-208 クレインオルフェノク激情態【迎撃の毒矢】・XG7-059 トリガー・ドーパント【ゲームスタート……】と、RS-124 超電子レーダーが重なる場面。
 *
 * 2026-12-30: 超電子レーダーがあると、「自身の効果」と「レーダー」の処理の順を選んだところで「手札からラッシュした」ことが失われ、
 * 相手の【迎撃の毒矢】【ゲームスタート……】を使うかが聞かれず、「ラッシュしたとき」がそのまま実行されていた。
 *
 * 出典: 本文（atwiki/page-928・page-2379）、faq-rider-3 RK-208 Q1・Q2（相手が効果の発動を宣言した後に出せる。宣言しなければ出せない）、
 *       faq-card-2 RS-092 Q1（自身の「ラッシュしたとき」とレーダーはターンプレイヤーが順を決める）。
 * 「ラッシュしたとき」を持つ全カードは sweep/rushInterceptAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { choiceIds, confirm, heldUnit, inst, legal, pick, powerCards, releasedCat, rushBoard, rushFromHand, settle, skip, sUnit, zoneOf } from "./XG3-063-083.helpers";

const C1 = sUnit("SPEC-C1", { bp: 1000, powerCost: 1 });
const EXTRA = [C1];
type P2 = Partial<GameState["players"]["player2"]>;
const CRANE = "RK-208:cr";
const TRIGGER = "XG7-059:tg";
const effect = (s: GameState) => s.pendingEffectChoice?.effectId;
const CRANE_WINDOW = "rk208_crane_window";
const START_WINDOW = "xg7059_game_start";
const returned = (s: GameState) => s.players.player1.hand.filter((c) => c.cardId === "TST-P").length;

/** player1 が超電子レーダーを置いて、手札の id をラッシュした直後。player2 が止める側。 */
function rushed(id: string, cat: "ET" | "DA", p2: P2): GameState {
  const r = rushFromHand(
    rushBoard({ hand: [inst(id, "u")], command: releasedCat(cat, 1), power: powerCards(8), operation: [inst("RS-124", "radar")] }, p2, EXTRA),
    "player1",
    `${id}:u`,
  );
  expect(r.ok, r.error).toBe(true);
  expect(effect(r.state)).toBe("rush_trigger_order");
  return r.state;
}

/** レーダーで戻すカードを選ぶ（開いていれば）。 */
const radar = (s: GameState) => (effect(s) === "super_radar_return" ? pick(s, choiceIds(s)[1]!) : s);
const done = (s: GameState) => {
  expect(s.pendingEffectChoice).toBeFalsy();
  expect(s.effectRushTriggerQueue ?? []).toEqual([]);
  expect(returned(s)).toBe(1);
};

describe("RK-208【迎撃の毒矢】× RS-124 超電子レーダー", () => {
  // RK-207 ホースオルフェノク激情態【悲哀と絶望】は強制（ラッシュしたとき、ホールド状態の敵軍ユニットを撃破…）。実行する前に窓が開く。
  const horse = () => rushed("RK-207", "DA", { rush: [inst("RK-208", "cr"), heldUnit("TST-UNIT-0", "h")] });

  for (const order of ["super_radar", "RK-207:u"]) {
    const label = order === "super_radar" ? "レーダー" : "自身の効果";

    it(`強制の効果（RK-207）・${label}が先: 実行する前にクレインを出せ、出せば無効になってバトルする`, () => {
      let s = radar(pick(horse(), order));
      expect(effect(s)).toBe(CRANE_WINDOW);
      expect(s.pendingEffectChoice?.playerId).toBe("player2");
      s = settle(radar(settle(confirm(s))));
      expect(zoneOf(s, "player2", "TST-UNIT-0:h")).toBe("rush");
      // RK-207 とのバトルで、BP の低いクレインが撃破される。
      expect(zoneOf(s, "player2", CRANE)).toBe("discard");
      done(s);
    });

    it(`強制の効果（RK-207）・${label}が先: 出さなければ、効果は1回だけ実行され、順もレーダーも繰り返さない`, () => {
      let s = skip(radar(pick(horse(), order)));
      expect(effect(s)).not.toBe("rush_trigger_order");
      s = settle(radar(s));
      expect(zoneOf(s, "player2", "TST-UNIT-0:h")).toBe("discard");
      expect(zoneOf(s, "player2", CRANE)).toBe("rush");
      done(s);
    });

    it(`任意の効果（RK-205 サイガ）・${label}が先: 発動を宣言した後に出せる（faq-rider-3 RK-208 Q1）`, () => {
      let s = radar(pick(rushed("RK-205", "ET", { rush: [inst("RK-208", "cr")], battle: [inst("SPEC-C1", "a")] }), order === "super_radar" ? order : "RK-205:u"));
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RK-205");
      s = confirm(s);
      expect(effect(s)).toBe(CRANE_WINDOW);
      s = settle(radar(settleUntilRadar(confirm(s))));
      expect(zoneOf(s, "player2", CRANE)).not.toBe("rush");
      done(s);
    });

    it(`任意の効果（RK-205 サイガ）・${label}が先: 発動しなければ出せない（faq-rider-3 RK-208 Q2）`, () => {
      let s = radar(pick(rushed("RK-205", "ET", { rush: [inst("RK-208", "cr")], battle: [inst("SPEC-C1", "a")] }), order === "super_radar" ? order : "RK-205:u"));
      s = skip(s);
      expect(effect(s)).not.toBe(CRANE_WINDOW);
      s = settle(radar(s));
      expect(zoneOf(s, "player2", CRANE)).toBe("rush");
      done(s);
    });
  }

  it("クレインがいなければ、窓は開かない", () => {
    const s = settle(radar(pick(rushed("RK-207", "DA", { rush: [heldUnit("TST-UNIT-0", "h")] }), "RK-207:u")));
    expect(zoneOf(s, "player2", "TST-UNIT-0:h")).toBe("discard");
    done(s);
  });
});

describe("XG7-059【ゲームスタート……】× RS-124 超電子レーダー", () => {
  const horse = (rush = [heldUnit("TST-UNIT-0", "h")]) => rushed("RK-207", "DA", { rush, power: [{ ...inst("XG7-059", "tg"), faceDown: false }] });

  for (const order of ["super_radar", "RK-207:u"]) {
    for (const use of [true, false]) {
      it(`${order === "super_radar" ? "レーダー" : "自身の効果"}が先: ${use ? "出せば効果は無効になる" : "出さなければ効果は1回だけ実行される"}`, () => {
        let s = radar(pick(horse(), order));
        expect(effect(s)).toBe(START_WINDOW);
        expect(s.pendingEffectChoice?.playerId).toBe("player2");
        s = use ? pick(s, TRIGGER) : skip(s);
        expect(effect(s)).not.toBe("rush_trigger_order");
        s = settle(radar(s));
        expect(zoneOf(s, "player2", TRIGGER)).toBe(use ? "rush" : "power");
        expect(zoneOf(s, "player2", "TST-UNIT-0:h")).toBe(use ? "rush" : "discard");
        done(s);
      });
    }
  }

  it("クレインを見送ったら、続けてトリガー・ドーパントを出すかも聞く（どちらも「出してもよい」）", () => {
    let s = radar(pick(horse([inst("RK-208", "cr"), heldUnit("TST-UNIT-0", "h")]), "super_radar"));
    expect(effect(s)).toBe(CRANE_WINDOW);
    s = skip(s);
    expect(effect(s)).toBe(START_WINDOW);
    s = settle(pick(s, TRIGGER));
    expect(zoneOf(s, "player2", "TST-UNIT-0:h")).toBe("rush");
    done(s);
  });
});

/** レーダーで戻すカードを選ぶところ（または終わり）まで進める。 */
function settleUntilRadar(s: GameState): GameState {
  let next = s;
  for (let i = 0; i < 12 && effect(next) !== "super_radar_return" && next.pendingEffectChoice; i++) next = pickAny(next);
  return next;
}
function pickAny(s: GameState): GameState {
  return legal(s).some((a) => a.type === "skip_effect_choice") ? skip(s) : pick(s, choiceIds(s)[0]!);
}
