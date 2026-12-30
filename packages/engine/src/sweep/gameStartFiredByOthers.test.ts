/**
 * ほかのカードが「そのラッシュしたときの効果を発動する」とき（RS-428 スーパーゲキブルー・XG5-010 恐竜剣ゴッドホーン・XG3-009 ミント）も、相手は
 * XG7-059 トリガー・ドーパント【ゲームスタート……】を使える（atwiki/page-2277 XG5-010 Q2「自身の…効果を発動したとして扱われるので、
 * ユニットの効果であるとして【ゲームスタート……】の対象となります」）。選べる全ユニットで見る。
 *
 * 2026-12-30: XG5-010 だけが聞いていて、同じ文面の RS-428・XG3-009 では聞いていなかった。
 */
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { listDslEffectsForTrigger } from "../dsl/effectLookup";
import { onRushDeclaration } from "../rules/onRushDeclaration";
import type { GameAction } from "../types/actions";
import type { GameState, PendingEffectChoice } from "../types/game";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { mk, ownTurnBoard } from "./effectBoard";
import { allUnitCards } from "./rushBoard";

const START = "xg7059_game_start";
const effect = (s: GameState) => s.pendingEffectChoice?.effectId;
const act = (s: GameState, find: (a: GameAction) => boolean): GameState => {
  const actor = getActionPlayerId(s);
  const a = getLegalActions(s).find((x) => x.playerId === actor && find(x));
  if (!a) throw new Error(`手が無い: ${effect(s)}`);
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state;
};
/** 窓には stop で答え、ほかの選択は「する」の先頭で進める。 */
function finish(start: GameState, stop: boolean): { state: GameState; asked: number } {
  let s = start;
  let asked = 0;
  for (let i = 0; i < 60; i += 1) {
    if (!Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0))) return { state: s, asked };
    const window = effect(s) === START;
    if (window) asked += 1;
    s = act(s, (a) => !/cancel/.test(a.type) && (window && !stop ? a.type === "skip_effect_choice" : !/^(skip|pass|decline)/.test(a.type) || getLegalActions(s).filter((x) => !/cancel/.test(x.type)).every((x) => /^(skip|pass|decline)/.test(x.type))));
  }
  throw new Error(`終わらない: ${effect(s)}`);
}
/** 盤面だけを比べる（XG7-059 と、同じ場所に置いた効果の働かないカードを同じとみなす）。 */
const boardOf = (s: GameState) => {
  const { log: _l, definitions: _d, ...rest } = s;
  return JSON.parse(JSON.stringify(rest).replaceAll("TST-INERT", "XG7-059")) as unknown;
};

/** 「そのラッシュしたときの効果を発動する」カードの、発動するユニットを選ぶところ。 */
const FIRING: { id: string; name: string; choice: Partial<PendingEffectChoice>; targets: string[] }[] = [
  { id: "RS-428", name: "スーパーゲキブルー【ファンタスティック・テクニック】", choice: { effectId: "fuantasuteikutekuniku" }, targets: wbM() },
  { id: "XG5-010", name: "恐竜剣ゴッドホーン", choice: { effectId: "xg5_010_god_horn" }, targets: wbM() },
  {
    id: "XG3-009",
    name: "ミント【戦いの記録】",
    choice: { effectId: "xg3009_battle_record_pick" },
    targets: allUnitCards.filter((d) => onRushDeclaration(d.id) !== "none" && listDslEffectsForTrigger(d.id, "on_rush").some((e) => !!e.name && (e.text ?? "").includes("これをラッシュしたとき"))).map((d) => d.id),
  },
];
function wbM(): string[] {
  return allUnitCards.filter((d) => d.size === "M" && [d.category].flat().includes("WB") && onRushDeclaration(d.id) !== "none").map((d) => d.id);
}
function firing(f: (typeof FIRING)[number], target: string, trigger: string): GameState {
  const unit = mk(target);
  const b = ownTurnBoard("rush", { rush: [unit], discard: ["RS-006", "RS-057", "RS-001"].map((id) => mk(id)) }, 7);
  const p2 = b.players.player2;
  return {
    ...b,
    definitions: { ...b.definitions, "TST-INERT": { ...b.definitions["XG7-059"]!, id: "TST-INERT", text: "" } },
    players: { ...b.players, player2: { ...p2, rush: [...p2.rush, { instanceId: "RK-208:cr", cardId: "RK-208" }], power: [...p2.power, { instanceId: "XG7-059:tg", cardId: trigger, faceDown: false }] } },
    pendingEffectChoice: { playerId: "player1", phasePlayerId: "player1", sourceCardId: f.id, kind: "select_unit", validInstanceIds: [unit.instanceId], selectedInstanceIds: [], selectCount: 1, optional: true, ...f.choice } as PendingEffectChoice,
  };
}

describe("ほかのカードが発動した「ラッシュしたとき」にも、【ゲームスタート……】を使える（atwiki/page-2277 XG5-010 Q2）", () => {
  it.each(FIRING.map((f) => [f.id, f.name, f] as const))("%s %s: 選べる全ユニット", async (_id, _name, f) => {
    const bad: string[] = [];
    for (const target of f.targets) {
      await yieldToEventLoop();
      const start = firing(f, target, "XG7-059");
      const s = act(start, (a) => a.type === "resolve_effect_choice");
      if (effect(s) !== START || s.pendingEffectChoice?.playerId !== "player2") {
        bad.push(`${target}: 聞かない（${effect(s)}）`);
        continue;
      }
      const inert: GameState = { ...start, players: { ...start.players, player2: { ...start.players.player2, power: start.players.player2.power.map((c) => (c.instanceId === "XG7-059:tg" ? { ...c, cardId: "TST-INERT" } : c)) } } };
      const plain = finish(act(inert, (a) => a.type === "resolve_effect_choice"), false).state;
      const passed = finish(s, false);
      if (passed.asked !== 1) bad.push(`${target}: ${passed.asked}回聞いた`);
      if (!isDeepStrictEqual(boardOf(passed.state), boardOf(plain))) bad.push(`${target}: 見送ったのに結果が違う`);
      const stopped = finish(s, true).state;
      if (!stopped.players.player2.rush.some((c) => c.instanceId === "XG7-059:tg")) bad.push(`${target}: 出ていない`);
      const own = stopped.log.slice(s.log.length).filter((l) => l.includes(`|${target}|`));
      if (own.length > 0) bad.push(`${target}: 止めたのに働いた ${own.join()}`);
    }
    expect(bad).toEqual([]);
    expect(f.targets.length).toBeGreaterThanOrEqual(10);
  });
});

