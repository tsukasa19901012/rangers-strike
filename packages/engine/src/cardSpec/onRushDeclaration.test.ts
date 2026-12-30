/**
 * 相手の「ラッシュしたとき」を止めるカードを聞く時点（RK-208 クレインオルフェノク激情態【迎撃の毒矢】・XG7-059 トリガー・ドーパント【ゲームスタート……】）と、
 * XG2-055 変身一発で止まる範囲。
 *
 * 出典: faq-rider-3 RK-208 Q1・Q2（相手が効果の発動を宣言した後。宣言がなければ出せない）、atwiki/page-2379（XG7-059 本文「その効果を発動するとき、
 *       それを実行する前に」）、atwiki/page-1764 XG2-055 Q1（「ラッシュしたとき」に発動する効果だけが発動しない。それ以外は有効）、R-RUSH-24。
 * 全カードは sweep/onRushDeclarationAllCards.test.ts・sweep/silentRushAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import { allUnitCards } from "../sweep/rushBoard";
import { checkOnRush, mk, type Tweak } from "../sweep/effectBoard";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { choiceIds, confirm, inst, legal, pick, playOp, powerCards, releasedCat, rushBoard, rushFromHand, settle, skip, sUnit, zoneOf } from "./XG3-063-083.helpers";

const CRANE = "rk208_crane_window";
const START = "xg7059_game_start";
const effect = (s: GameState) => s.pendingEffectChoice?.effectId;
const crane = () => inst("RK-208", "cr");
const trigger = () => ({ ...inst("XG7-059", "tg"), faceDown: false });
const target = () => inst("SPEC-C1", "v");
const EXTRA = [sUnit("SPEC-C1", { bp: 1000, powerCost: 1 })];

/** 宇宙忍デモスト（XG3-083【暗黒剣】「自軍捨札の枚数を数えてもよい」）をラッシュした直後。 */
function demost(stoppers: { crane?: boolean; start?: boolean }): GameState {
  const r = rushFromHand(
    rushBoard(
      { hand: [inst("XG3-083", "u")], command: [...releasedCat("MA", 1), ...releasedCat("OT", 1)], power: powerCards(8), discard: [inst("RS-001", "d1"), inst("RS-001", "d2")] },
      { battle: [target()], rush: stoppers.crane ? [crane()] : [], power: stoppers.start ? [trigger()] : [] },
      EXTRA,
    ),
    "player1",
    "XG3-083:u",
  );
  expect(r.ok, r.error).toBe(true);
  return r.state;
}
/** 使うと決める（最初の選択に答える）。 */
const use = (s: GameState) => {
  expect(s.pendingEffectChoice).toMatchObject({ playerId: "player1", sourceCardId: "XG3-083" });
  return legal(s).some((a: GameAction) => a.type === "confirm_effect_choice") ? confirm(s) : pick(s, choiceIds(s).includes("SPEC-C1:v") ? "SPEC-C1:v" : choiceIds(s)[0]!);
};
const finish = (s: GameState) => {
  const end = settle(s);
  expect(end.pendingEffectChoice).toBeFalsy();
  expect(end.effectRushTriggerQueue ?? []).toEqual([]);
  return end;
};

describe("宇宙忍デモスト（任意の「ラッシュしたとき」）× 止めるカード", () => {
  it("RK-208: 使わないなら、クレインを出すかを聞かない（faq-rider-3 RK-208 Q2）", () => {
    const s = skip(demost({ crane: true }));
    expect(effect(s)).not.toBe(CRANE);
    expect(zoneOf(finish(s), "player2", "RK-208:cr")).toBe("rush");
  });

  it("RK-208: 使うと決めた後に聞く。出せば【暗黒剣】は無効になり、デモストとバトルする（同 Q1）", () => {
    const s = use(demost({ crane: true }));
    expect(effect(s)).toBe(CRANE);
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    const end = finish(confirm(s));
    expect(zoneOf(end, "player2", "SPEC-C1:v")).toBe("battle");
    // バトルしたので、どちらかは撃破されている。
    expect([zoneOf(end, "player2", "RK-208:cr"), zoneOf(end, "player1", "XG3-083:u")]).toContain("discard");
  });

  it("RK-208: 出さなければ、選んだとおりに【暗黒剣】が働く", () => {
    let s = skip(use(demost({ crane: true })));
    if (s.pendingEffectChoice?.sourceCardId === "XG3-083") s = pick(s, "SPEC-C1:v");
    expect(zoneOf(finish(s), "player2", "SPEC-C1:v")).toBe("discard");
  });

  it("XG7-059: 使うと決めた後に聞く。使わないなら聞かない", () => {
    expect(effect(skip(demost({ start: true })))).not.toBe(START);
    const s = use(demost({ start: true }));
    expect(effect(s)).toBe(START);
    const end = finish(pick(s, "XG7-059:tg"));
    expect(zoneOf(end, "player2", "XG7-059:tg")).toBe("rush");
    expect(zoneOf(end, "player2", "SPEC-C1:v")).toBe("battle");
    expect(zoneOf(end, "player1", "XG3-083:u")).toBe("rush");
  });

  it("2枚とも出ていれば、毒矢を見送った後にゲームスタートを聞く。どちらも見送れば効果が働く", () => {
    let s = skip(use(demost({ crane: true, start: true })));
    expect(effect(s)).toBe(START);
    s = skip(s);
    if (s.pendingEffectChoice?.sourceCardId === "XG3-083") s = pick(s, "SPEC-C1:v");
    expect(zoneOf(finish(s), "player2", "SPEC-C1:v")).toBe("discard");
  });
});

/** sweep の盤面で id をラッシュし、窓が出たら stop どおりに答える。 */
function onBoard(id: string, stop: boolean, tweak: Tweak = (s) => s) {
  const seen: string[] = [];
  const result = checkOnRush(
    allUnitCards.find((d) => d.id === id)!,
    "first",
    undefined,
    (s) => tweak({ ...s, players: { ...s.players, player2: { ...s.players.player2, rush: [...s.players.player2.rush, mk("RK-208")] } } }),
    {
      pick: (s, actions) => (s.pendingEffectChoice?.effectId === CRANE ? actions.find((a) => (a.type === "skip_effect_choice") !== stop) : undefined),
      afterAction: (before, after) => {
        const now = after.pendingEffectChoice?.effectId;
        if (now && now !== before.pendingEffectChoice?.effectId) seen.push(now);
      },
    },
  );
  if (!("state" in result) || !result.state) throw new Error(`${id}: ${JSON.stringify(result)}`);
  return { seen, state: result.state, start: result.start! };
}
const deck = (s: GameState) => s.players.player1.deck.map((c) => c.instanceId);

describe("止めるカードを聞く時点（形の違うカード）", () => {
  it("RS-120 ゴーゴージャイロ: 出すユニットを選んだ後に止めても、対戦が続く（出す途中の記録が残ると、だれの手番でもなくなって固まる）", () => {
    const { state, seen } = onBoard("RS-120", true);
    expect(seen).toContain(CRANE);
    expect(state.pendingEffectRush).toBeUndefined();
    expect(state.pendingEffectChoice).toBeFalsy();
  });

  it("XG2-064 カブトMF【キャストオフ】: コマンドをホールドして使うと決めたところで聞く。止めればコマンドはホールドされない", () => {
    const { state, seen, start } = onBoard("XG2-064", true);
    expect(seen.slice(0, 2)).toEqual(["castoff_hold_command", CRANE]);
    // 止められたので、キャストオフのコマンドは払っていない（ホールドはラッシュの分だけ）。
    const declined = onBoard("XG2-064", false).state;
    const held = (s: GameState) => s.players.player1.command.filter((c) => c.commandHeld).length;
    expect(held(state)).toBe(held(declined) - 1);
    expect(deck(state)).toEqual(deck(start));
  });

  for (const id of ["RS-411", "RS-667", "XG2-087"])
    it(`${id}: 山札を見る前に、使うかと、止めるかを聞く。止められたら山札はそのまま（見ていない・シャッフルしていない）`, () => {
      const { state, seen, start } = onBoard(id, true);
      expect(seen.slice(0, 2)).toEqual(["rush_effect_use", CRANE]);
      expect(deck(state)).toEqual(deck(start));
    });

  it("RS-188 アチャとコチャ: 止めたら、※のパワーを捨てる効果も働かない", () => {
    const { state, seen, start } = onBoard("RS-188", true, (s) => ({
      ...s,
      players: { ...s.players, player1: { ...s.players.player1, power: Array.from({ length: 9 }, () => mk("RK-096", { faceDown: false })) } },
    }));
    expect(seen).toEqual([CRANE]);
    expect(state.players.player1.power.length).toBe(start.players.player1.power.length);
  });

  it("RS-397 タイムジェット1: 並び替えると決めた後に聞く。止めたら並びは変わらない", () => {
    const { state, seen, start } = onBoard("RS-397", true);
    expect(seen.slice(0, 2)).toEqual(["reorder_enemy_battle", CRANE]);
    const line = (s: GameState) => s.players.player2.battle.map((c) => c.cardId).filter((id) => id !== "RK-208");
    expect(line(start).filter((id) => line(state).includes(id))).toEqual(line(state));
  });

  it("RS-085 ファイヤーファイター: 見送った後、オモテにしたカードの公開は、毒矢ではなく消火作業の効果として出る", () => {
    const { state, seen } = onBoard("RS-085", false, (s) => ({
      ...s,
      players: { ...s.players, player1: { ...s.players.player1, power: [...s.players.player1.power, mk("RS-006", { faceDown: true })] } },
    }));
    expect(seen).toContain(CRANE);
    expect(state.lastReveal).toMatchObject({ sourceCardId: "RS-085", playerId: "player1" });
  });
});

describe("XG2-055 変身一発（Q1: 発動しないのは、出したユニットの「ラッシュしたとき」だけ）", () => {
  const played = (unit: string, p1: Partial<GameState["players"]["player1"]> = {}) => {
    const r = playOp(rushBoard({ hand: [inst("XG2-055", "ip"), inst(unit, "u")], command: releasedCat("ET", 1), power: powerCards(4), ...p1 }, {}, EXTRA), "player1", "XG2-055:ip");
    expect(r.ok, r.error).toBe(true);
    return pick(r.state, `${unit}:u`);
  };

  it("RS-124 超電子レーダー: 出したユニットの分も発動し、戻すカードを選べる", () => {
    const s = played("XG2-042", { operation: [inst("RS-124", "ra")] });
    expect(effect(s)).toBe("super_radar_return");
    const back = choiceIds(s)[1]!;
    expect(zoneOf(finish(pick(s, back)), "player1", back)).toBe("hand");
  });

  it("RS-299 VRVマスター【乗ってみないか？】: 出したユニットの分も働く", () => {
    const s = finish(played("XG2-042", { rush: [inst("RS-299", "vrv")] }));
    expect(s.log.some((l) => l.includes("|RS-299|"))).toBe(true);
  });
});
