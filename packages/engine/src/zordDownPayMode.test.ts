/**
 * 必要パワー「－」（「自軍「…MF」1体をパワーゾーンに送れば必要パワー0になる」等）のカードを効果で出すとき、
 * 必要パワーも満たしていれば、追加条件を使う（素材を送って必要パワー0）か使わないかを選べる。
 *
 * 2026-11-29 報告: パワー7で XG3-063 ドレイクMF【キャストオフ】から XG3-064 ドレイクRF（必要パワー7-）を出すと、
 * パワーを満たしているのにドレイクMFが必ずパワーゾーンに送られた（rules/castoff.ts が素材を固定で使っていた）。
 * 逆に、ほかの効果ラッシュ（rules/effectRush.ts planEffectRush）は必要パワーを満たしていると追加条件を使えなかった。
 * 追加条件は「すれば」の任意なので、どちらの経路も両方を選べるようにした。CPU は両方の局面を評価して選ぶ（ai/helpers.ts）。
 */
import { describe, expect, it } from "vitest";
import { pickEffectChoice } from "./ai/helpers";
import { pickCpuAction } from "./ai";
import { applyAction } from "./core/applyAction";
import { getLegalActions } from "./core/legalActions";
import { EFFECT_RUSH_PAY_MODE, startEffectRush } from "./rules/effectRush";
import { CASTOFF_PAY_MODE_EFFECT_ID } from "./rules/castoff";
import type { GameState } from "./types/game";
import {
  deckCards,
  inst,
  powerCards,
  releasedCat,
  rushBoard,
  rushFromHand,
  useRef,
  zoneOf,
} from "./cardSpec/XG3-063-083.helpers";

const MASKED = [
  { mf: "XG3-063", rf: "XG3-064", name: "ドレイク" },
  { mf: "XG2-064", rf: "XG2-066", name: "カブト" },
  { mf: "XG3-061", rf: "XG3-062", name: "ガタック" },
  { mf: "XG3-065", rf: "XG3-066", name: "サソード" },
];

function resolve(s: GameState, instanceId: string): GameState {
  const p = s.pendingEffectChoice!;
  const r = applyAction(s, { type: "resolve_effect_choice", playerId: p.playerId, instanceId });
  expect(r.ok, r.error).toBe(true);
  return r.state;
}

/** MF をラッシュし、キャストオフでコマンドをホールドして、山札の RF を選んだところ。 */
function castoffPicked(mf: string, rf: string, power: number): GameState {
  const s0 = rushFromHand(
    rushBoard({ hand: [inst(mf, "m")], power: powerCards(power), command: releasedCat("OT", 2), deck: [inst(rf, "rf"), inst("TST-UNIT-0", "u"), ...deckCards(3)] }),
    "player1",
    `${mf}:m`,
  ).state;
  expect(s0.pendingEffectChoice?.sourceCardId).toBe(mf);
  let s = useRef(s0, `${mf}:m`);
  expect(s.pendingEffectChoice?.effectId).toBe("castoff_deck_rush");
  s = resolve(s, `${rf}:rf`);
  return s;
}

describe("必要パワー「－」を効果で出す: 追加条件を使うか選べる", () => {
  for (const { mf, rf, name } of MASKED) {
    it(`${mf}【キャストオフ】: パワー7なら「${name}RF」を出すときに追加条件を使うか選べる。使わなければ${name}MFはラッシュエリアに残る`, () => {
      const s = castoffPicked(mf, rf, 7);
      expect(s.pendingEffectChoice).toMatchObject({ effectId: CASTOFF_PAY_MODE_EFFECT_ID, kind: "confirm", validInstanceIds: ["zord_down", "pay_power"] });
      // まだ山札にある（選んだだけ）
      expect(zoneOf(s, "player1", `${rf}:rf`)).toBe("deck");

      const power = resolve(s, "pay_power");
      expect(power.pendingEffectChoice?.effectId).not.toBe(CASTOFF_PAY_MODE_EFFECT_ID);
      expect(zoneOf(power, "player1", `${rf}:rf`)).toBe("rush");
      expect(zoneOf(power, "player1", `${mf}:m`)).toBe("rush");
      expect(power.players.player1.power).toHaveLength(7);

      const down = resolve(s, "zord_down");
      expect(zoneOf(down, "player1", `${rf}:rf`)).toBe("rush");
      expect(zoneOf(down, "player1", `${mf}:m`)).toBe("power");
      expect(down.players.player1.power).toHaveLength(8);
    });
  }

  it("XG3-063【キャストオフ】: パワー6なら選択は出ず、ドレイクMFをパワーゾーンに送って出す（今までどおり）", () => {
    const s = castoffPicked("XG3-063", "XG3-064", 6);
    expect(s.pendingEffectChoice?.effectId).not.toBe(CASTOFF_PAY_MODE_EFFECT_ID);
    expect(zoneOf(s, "player1", "XG3-064:rf")).toBe("rush");
    expect(zoneOf(s, "player1", "XG3-063:m")).toBe("power");
  });

  it("XG3-063【キャストオフ】: 選んだ方がログに出る（相手にも分かる選択肢。「→ 選択：…」）", () => {
    const s = resolve(castoffPicked("XG3-063", "XG3-064", 7), "pay_power");
    expect(s.log.some((l) => l.includes("opt=castoff_pay_mode:pay_power"))).toBe(true);
  });

  it("XG3-063【キャストオフ】: CPU は選択を解決する（止まらない）。パワーが増えて得なら追加条件を使う、そうでなければ使わない、のどちらでもよい", () => {
    const s = castoffPicked("XG3-063", "XG3-064", 7);
    const pick = pickEffectChoice(s, s.pendingEffectChoice!, getLegalActions(s));
    expect(pick?.type).toBe("resolve_effect_choice");
    const r = applyAction(s, pick!);
    expect(r.ok).toBe(true);
    expect(zoneOf(r.state, "player1", "XG3-064:rf")).toBe("rush");
    expect(r.state.pendingEffectChoice?.effectId).not.toBe(CASTOFF_PAY_MODE_EFFECT_ID);
  });

  it("XG3-063【キャストオフ】: CPU（Lv1〜5）がキャストオフの選択からループせずに先へ進む", () => {
    for (const level of [1, 2, 3, 4, 5] as const) {
      let s = castoffPicked("XG3-063", "XG3-064", 7);
      for (let i = 0; i < 10 && s.pendingEffectChoice; i++) {
        const action = pickCpuAction(s, "player1", level);
        expect(action, `Lv${level}`).toBeTruthy();
        const r = applyAction(s, action!);
        expect(r.ok, `Lv${level} ${r.error}`).toBe(true);
        s = r.state;
      }
      expect(s.pendingEffectChoice, `Lv${level}`).toBeUndefined();
      expect(zoneOf(s, "player1", "XG3-064:rf")).toBe("rush");
    }
  });

  describe("ほかの効果ラッシュ（rules/effectRush.ts）", () => {
    const rushRf = (power: number, mf = true) =>
      startEffectRush(
        rushBoard({ hand: [inst("XG3-064", "rf")], rush: mf ? [inst("XG3-063", "mf")] : [], power: powerCards(power), deck: deckCards(5) }),
        {
          playerId: "player1",
          phasePlayerId: "player1",
          effectId: "test_rush",
          sourceCardId: "TST-UNIT-0",
          fromZone: "hand",
          candidates: ["XG3-064:rf"],
          maxCount: 1,
          requireConditions: true,
          mandatory: true,
        },
      );

    it("必要パワーも満たしていれば、追加条件を使うか選べる（使う → MF をパワーゾーンへ／使わない → MF は残る）", () => {
      const s = rushRf(7);
      expect(s.pendingEffectChoice).toMatchObject({ effectId: EFFECT_RUSH_PAY_MODE, kind: "confirm", validInstanceIds: ["zord_down", "pay_power"], sourceInstanceId: "XG3-064:rf" });

      const power = resolve(s, "pay_power");
      expect(power.pendingEffectRush).toBeUndefined();
      expect(zoneOf(power, "player1", "XG3-064:rf")).toBe("rush");
      expect(zoneOf(power, "player1", "XG3-063:mf")).toBe("rush");

      const down = resolve(s, "zord_down");
      expect(down.pendingEffectRush).toBeUndefined();
      expect(zoneOf(down, "player1", "XG3-064:rf")).toBe("rush");
      expect(zoneOf(down, "player1", "XG3-063:mf")).toBe("power");
    });

    it("必要パワーが足りなければ選択なしで追加条件を使う。素材がなければ選択なしで出す（今までどおり）", () => {
      const low = rushRf(0);
      expect(low.pendingEffectChoice?.effectId).not.toBe(EFFECT_RUSH_PAY_MODE);
      expect(zoneOf(low, "player1", "XG3-064:rf")).toBe("rush");
      expect(zoneOf(low, "player1", "XG3-063:mf")).toBe("power");

      const noMf = rushRf(7, false);
      expect(noMf.pendingEffectChoice).toBeUndefined();
      expect(zoneOf(noMf, "player1", "XG3-064:rf")).toBe("rush");
    });

    it("CPU は選択を解決し、効果ラッシュを終える（止まらない）", () => {
      for (const level of [1, 2, 3, 4, 5] as const) {
        let s = rushRf(7);
        for (let i = 0; i < 10 && s.pendingEffectChoice; i++) {
          const action = pickCpuAction(s, "player1", level);
          expect(action, `Lv${level}`).toBeTruthy();
          const r = applyAction(s, action!);
          expect(r.ok, `Lv${level} ${r.error}`).toBe(true);
          s = r.state;
        }
        expect(s.pendingEffectChoice, `Lv${level}`).toBeUndefined();
        expect(s.pendingEffectRush, `Lv${level}`).toBeUndefined();
        expect(zoneOf(s, "player1", "XG3-064:rf")).toBe("rush");
      }
    });
  });
});
