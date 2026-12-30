/**
 * 選択が重なる場面を、CPU 戦とオンライン対戦の通り道でも確かめる（全カードの重なりは simultaneousChoicesRest.*.test.ts）。
 *  - CPU 戦: 両方の番を CPU（Lv1・Lv3）が指す。全部の選択に答えて、ターンが次へ進む。
 *  - オンライン対戦: 盤面を持つサーバー側の処理（match/match.ts）に、画面に見えている合法手（別 ID）を送って進める。
 *    選ぶ人の画面に、選べるカードが全部出ている。
 */
import { describe, expect, it } from "vitest";
import { pickCpuAction } from "../ai";
import type { CpuLevel } from "../ai/types";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { createMatch, joinMatch, matchAct, matchView, type MatchDeps } from "../match/match";
import type { GameState } from "../types/game";
import { allCards, runAllWays, type Way } from "./allTriggers";
import { withPartner, type Partner } from "./simultaneousChoices";

const at = (id: string, owner: Partner["owner"], zone: Partner["zone"]): Partner => ({ id, owner, zone });

/** 重なる組み合わせと、必ず開く選択。afterUse: ラッシュした側が効果を使うと決めたときだけ、その後に開く相手の窓。 */
const CASES: Array<{ name: string; id: string; way: Way; partner: Partner; also?: Partner; opens: string[]; afterUse?: string }> = [
  { name: "デモスト × 超電子レーダー", id: "XG3-083", way: "rush", partner: at("RS-124", "player1", "operation"), opens: ["rush_trigger_order", "super_radar_return"] },
  { name: "相手が置いた超電子レーダー", id: "XG3-083", way: "rush", partner: at("RS-124", "player2", "operation"), opens: ["rush_trigger_order", "super_radar_return"] },
  { name: "デモスト × 迎撃の毒矢 × 超電子レーダー", id: "XG3-083", way: "rush", partner: at("RS-124", "player1", "operation"), also: at("RK-208", "player2", "rush"), opens: ["rush_trigger_order", "super_radar_return"], afterUse: "rk208_crane_window" },
  { name: "デモスト × ゲームスタート × 超電子レーダー", id: "XG3-083", way: "rush", partner: at("RS-124", "player1", "operation"), also: at("XG7-059", "player2", "power"), opens: ["rush_trigger_order", "super_radar_return"], afterUse: "xg7059_game_start" },
  { name: "ゴーゴージャイロ × 迎撃の毒矢", id: "RS-120", way: "rush", partner: at("RK-208", "player2", "rush"), opens: ["effect_rush_pick"], afterUse: "rk208_crane_window" },
  { name: "カブトMF【キャストオフ】× 迎撃の毒矢 × ゲームスタート", id: "XG2-064", way: "rush", partner: at("RK-208", "player2", "rush"), also: at("XG7-059", "player2", "power"), opens: ["castoff_hold_command"], afterUse: "rk208_crane_window" },
  { name: "変身一発 × 超電子レーダー", id: "XG2-055", way: "op", partner: at("RS-124", "player1", "operation"), opens: ["xg2_055_henshin_ippatsu"] },
  { name: "ゴーカイレッドの置き換え × 超電子レーダー", id: "XG7-003", way: "rush", partner: at("RS-124", "player1", "operation"), opens: ["rush_trigger_order", "super_radar_return"] },
  { name: "アカレンジャー【レッドビュート】× ゲゲル", id: "RS-126", way: "attack", partner: at("RK-081", "player1", "operation"), opens: ["red_boot", "rk081_gegeru_stack"] },
  { name: "オーブルー × 火の山、吠える", id: "RS-211", way: "attack", partner: at("XG6-001", "player2", "operation"), opens: ["chikara_tonfua_command_to_damage", "xg6001_fire_mountain_confirm"] },
  { name: "ピンクマスク × ドラゴンシーザー", id: "RS-371", way: "end", partner: at("RS-288", "player1", "rush"), opens: ["dragon_harley", "rs371_masky_ribbon_deploy"] },
  { name: "大神龍 × ミント", id: "SR-007", way: "end", partner: at("XG3-009", "player2", "rush"), opens: ["sr007_plasma_destroy", "xg3009_battle_record"] },
];

/** 組み合わせの盤面で、最初の選択が開いたところ。 */
function firstChoice(c: (typeof CASES)[number]): GameState {
  let at: GameState | undefined;
  runAllWays(allCards.find((d) => d.id === c.id)!, "first", (s) => (c.also ? withPartner(c.also)(withPartner(c.partner)(s)) : withPartner(c.partner)(s)), () => ({
    pick: (s) => {
      if (s.pendingEffectChoice) at ??= s;
      return undefined;
    },
  }), new Set([c.way]));
  return at!;
}

describe("選択が重なる場面: CPU 戦", () => {
  for (const c of CASES)
    for (const level of [1, 3] as CpuLevel[])
      it(`${c.name}（Lv${level}）`, () => {
        let s = firstChoice(c);
        const turn = s.turn;
        const opened = new Set<string>();
        let steps = 0;
        let used = false;
        for (; steps < 200 && !s.winner && s.turn <= turn + 1; steps += 1) {
          if (s.pendingEffectChoice) opened.add(s.pendingEffectChoice.effectId);
          const actor = getActionPlayerId(s);
          const action = pickCpuAction(s, actor, level) ?? getLegalActions(s).find((a) => a.playerId === actor);
          expect(action, `${s.phase} ${s.pendingEffectChoice?.effectId ?? ""} で手が無い`).toBeDefined();
          if (s.pendingEffectChoice?.rk10CraneWatch && action!.type !== "skip_effect_choice") used = true;
          const r = applyAction(s, action!);
          expect(r.ok, `${action!.type}: ${r.error}`).toBe(true);
          s = r.state!;
        }
        expect([...opened]).toEqual(expect.arrayContaining(c.opens));
        if (c.afterUse) expect(opened.has(c.afterUse)).toBe(used);
        expect(steps).toBeLessThan(200);
      }, 60_000);
});

describe("選択が重なる場面: オンライン対戦（サーバー側の処理）", () => {
  for (const c of CASES)
    it(c.name, () => {
      let n = 0;
      const deps: MatchDeps = { now: 1_000_000, newAliasBody: () => `${(n++).toString(36)}x`, randomSeed: () => 7 };
      const m = createMatch({ id: "overlap", engineVersion: "test", hostDeck: { starter: "abarenoh" }, firstPlayer: "host", now: deps.now });
      joinMatch(m, { starter: "dekaranger" }, deps);
      m.game = firstChoice(c);
      const opened = new Set<string>();
      const seq = { player1: 1, player2: 1 };
      for (let i = 0; i < 40 && m.game.pendingEffectChoice; i += 1) {
        const choice = m.game.pendingEffectChoice;
        const actor = getActionPlayerId(m.game);
        expect(actor).toBe(choice.playerId);
        opened.add(choice.effectId);
        const view = matchView(m, actor, deps);
        const shown = view.view!.legalActions;
        // 選ぶ人の画面に、本物の盤面の合法手がすべて出ている（自動で決めていない）。
        expect(shown.length).toBe(getLegalActions(m.game).length);
        // 相手の窓が、使うと決めた後に開く効果は使う。ほかは先頭の手。
        const action = choice.rk10CraneWatch ? shown.find((a) => a.type !== "skip_effect_choice") : shown[0];
        const result = matchAct(m, actor, { seq: seq[actor]++, version: view.version, action: action! }, deps);
        expect(result).toMatchObject({ ok: true });
      }
      expect([...opened]).toEqual(expect.arrayContaining([...c.opens, ...(c.afterUse ? [c.afterUse] : [])]));
      expect(m.game.pendingEffectChoice).toBeFalsy();
    });
});
