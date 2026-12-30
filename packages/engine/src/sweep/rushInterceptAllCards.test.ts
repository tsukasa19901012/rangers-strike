/**
 * 相手の「ラッシュしたとき」を止めるカード（RK-208 クレインオルフェノク激情態【迎撃の毒矢】・XG7-059 トリガー・ドーパント【ゲームスタート……】）が、
 * RS-124 超電子レーダーが出ていても聞かれることを、「ラッシュしたとき」を持つ S ユニット全種で見る。
 *
 * 2026-12-30: レーダーがあると、処理の順を選んだところで「手札からラッシュした」ことが失われ、窓が開かなかった。
 *
 * 見ること（カードごと・処理の順ごと・窓の答え方ごと）
 *  - 窓が開く回数が、レーダーが無い同じ盤面と変わらない（1回のラッシュに1回まで）
 *  - 処理の順は1回だけ聞く。レーダーは1回だけ発動する
 *  - 止めたら、そのユニットの「ラッシュしたとき」の選択は出てこない
 *  - ラッシュの処理が終わり、待ちが残らない（フリーズ・ループの回帰）
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { listDslEffectsForTrigger } from "../dsl/effectLookup";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { radarBoard } from "./radarBoard";
import { allUnitCards, RushBoardSkip } from "./rushBoard";

const RADAR_LOG = "player1|rush_effect|RS-124|";
const WINDOWS = {
  "RK-208": "rk208_crane_window",
  "XG7-059": "xg7059_game_start",
} as const;
type Interceptor = keyof typeof WINDOWS;
type Order = "super_radar" | "self";

/** 「かわりに捨札にする・除外する」を使うとラッシュされたことにならないユニット（レーダーは発動しない）。 */
const NO_RUSH_WHEN_REPLACED = new Set(["XG2-060", "XG5-061", "XG5-062", "XG5-063"]);
/** ※でほかの S ユニットと置き換わるユニット（置き換えで出た分も発動するので2回。R-REPL-04）。 */
const SWAPS_IN_ANOTHER = new Set(["XG7-001", "XG7-002", "XG7-003", "XG7-004", "XG7-005"]);

const targets = allUnitCards.filter((d) => d.size === "S" && listDslEffectsForTrigger(d.id, "on_rush").length > 0);

function board(unit: CardDefinition, interceptor: Interceptor, radar: boolean): GameState {
  const s = radarBoard(unit, radar ? "player1" : "none");
  const card = { instanceId: `${interceptor}:x`, cardId: interceptor };
  const p2 = s.players.player2;
  return {
    ...s,
    players: { ...s.players, player2: interceptor === "RK-208" ? { ...p2, rush: [...p2.rush, card] } : { ...p2, power: [...p2.power, { ...card, faceDown: false }] } },
  };
}

type Result = { problems: string[]; windows: number; ordered: number; radar: number };

function run(start: GameState, interceptor: Interceptor, order: Order, stop: boolean): Result {
  const id = start.players.player1.hand[0]!.instanceId;
  const unitId = start.players.player1.hand[0]!.cardId;
  const res: Result = { problems: [], windows: 0, ordered: 0, radar: 0 };
  const touches = (a: GameAction) =>
    ("sourceInstanceId" in a && a.sourceInstanceId === id) || ("zordInstanceId" in a && a.zordInstanceId === id) || (a.type === "rush" && a.instanceId === id);
  let s = start;
  let rushed = false;
  let stopped = false;
  for (let step = 0; step < 100; step++) {
    const pc = s.pendingEffectChoice;
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && !/^cancel/.test(a.type));
    const waiting = pc || !legal.some((a) => /^(end_phase|end_turn)/.test(a.type));
    if (rushed && !waiting) {
      if (s.effectRushTriggerQueue?.length) res.problems.push("処理の待ちが残った");
      return res;
    }
    let action: GameAction | undefined;
    if (!rushed && !waiting) action = legal.find(touches);
    else if (pc?.effectId === "rush_trigger_order") {
      res.ordered += 1;
      action = { type: "resolve_effect_choice", playerId: pc.playerId, instanceId: order === "self" ? pc.validInstanceIds.find((x) => x !== "super_radar")! : "super_radar" };
    } else if (pc?.effectId === WINDOWS[interceptor]) {
      res.windows += 1;
      if (pc.playerId !== "player2") res.problems.push("止める側が選んでいない");
      action = legal.find((a) => (stop ? /^(resolve|confirm)/ : /^skip/).test(a.type));
      if (stop) stopped = true;
    } else {
      if (stopped && pc?.sourceInstanceId === id) res.problems.push(`止めたのに自身の選択が出た: ${pc.effectId}`);
      action = legal.find((a) => !/^(skip|pass|decline)/.test(a.type)) ?? legal[0];
    }
    if (!action) {
      res.problems.push(rushed ? `止まる: ${pc?.effectId ?? "選択以外の待ち"}` : "ラッシュできない");
      return res;
    }
    const r = applyAction(s, action);
    if (!r.ok) {
      res.problems.push(`${action.type}: ${r.error}`);
      return res;
    }
    const added = r.state.log.slice(s.log.length);
    s = r.state;
    if (added.some((l) => l.startsWith(`player1|rush|${unitId}|`))) rushed = true;
    res.radar += added.filter((l) => l.startsWith(RADAR_LOG)).length;
  }
  res.problems.push("終わらない");
  return res;
}

describe("「ラッシュしたとき」を止めるカードは、超電子レーダーが出ていても聞かれる（全 S ユニット）", () => {
  for (const interceptor of Object.keys(WINDOWS) as Interceptor[]) {
    for (const order of ["super_radar", "self"] as const) {
      for (const stop of [true, false]) {
        it(`${interceptor}: ${order === "self" ? "自身の効果" : "レーダー"}を先に処理・${stop ? "止める" : "見送る"}`, async () => {
          const bad: string[] = [];
          let windows = 0;
          for (const unit of targets) {
            await yieldToEventLoop();
            let boards: [GameState, GameState];
            try {
              boards = [board(unit, interceptor, false), board(unit, interceptor, true)];
            } catch (e) {
              if (e instanceof RushBoardSkip) continue;
              throw e;
            }
            const plain = run(boards[0], interceptor, order, stop);
            const radar = run(boards[1], interceptor, order, stop);
            windows += radar.windows;
            const problems = [...plain.problems.map((p) => `レーダー無し: ${p}`), ...radar.problems];
            if (plain.windows !== radar.windows) problems.push(`窓の回数が違う: レーダー無し ${plain.windows}・あり ${radar.windows}`);
            if (radar.windows > 1) problems.push(`窓が ${radar.windows} 回開いた`);
            if (radar.ordered > 1) problems.push(`処理の順を ${radar.ordered} 回聞いた`);
            const fires = NO_RUSH_WHEN_REPLACED.has(unit.id) ? 0 : SWAPS_IN_ANOTHER.has(unit.id) ? 2 : 1;
            if (![1, fires].includes(radar.radar)) problems.push(`レーダーが ${radar.radar} 回発動した`);
            if (problems.length > 0) bad.push(`${unit.id} ${unit.name}: ${[...new Set(problems)].join("、")}`);
          }
          expect(bad).toEqual([]);
          // 見たつもりで何も見ていない、を防ぐ。
          expect(windows).toBeGreaterThan(10);
        }, 120_000);
      }
    }
  }
});
