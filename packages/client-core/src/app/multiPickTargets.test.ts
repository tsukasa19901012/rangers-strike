// 2026-12-24 まで1枚ずつ選んでいた23枚（ユーザー指示「フルブラストアクションのような複数枚選ぶカードは1枚ずつではなく、チェック式で選べた方が楽。」）
// を、実在のカードだけの盤面（engine testing/multiPickBoards.ts）で、画面から選ぶ:
//  - チェックしても何も送らず、外して選び直せる
//  - 選べる枚数の上限と、1枚選ぶごとに変わる候補（組み合わせの条件）は、エンジンで1枚ずつ選んだときと同じ
//  - ちょうどN枚のカードは、N枚になるまで「選択を確定」が出ない
//  - 「選択を確定（N枚）」の結果は、1枚ずつ選んで終えたときと同じ盤面
//  - 相手が選ぶ番なら（両軍を入れ替えた盤面）、CPU が選び終える
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions, type GameAction, type GameState } from "@rangers-strike/engine";
import { MULTI_PICK_BOARDS, openMultiPick } from "../../../engine/src/testing/multiPickBoards";
import { dialogOf, marked, multiPickApp, pressButton, tapCard } from "../testing/multiPickWindowsSuite";
import type { AppController } from "./controller";
import { parseSharePayload } from "./share";

const CONFIRM = /^選択を確定（(\d+)枚）$/;
const bare = (s: GameState) => JSON.stringify({ ...s, log: undefined, definitions: undefined });
const swap = (s: GameState): GameState => {
  const { definitions, ...rest } = s;
  return { ...JSON.parse(JSON.stringify(rest).replace(/player([12])/g, (_m, d) => `player${d === "1" ? 2 : 1}`)), definitions };
};
const start = (app: AppController, state: GameState) => app.startSharedMatch(parseSharePayload({ v: 1, cpuLevel: 1, state })!);
const actionable = (app: AppController) => dialogOf(app)!.cards.filter((x) => x.actionable && !x.checked).map((x) => x.instanceId);
const tap = (app: AppController, id: string) => {
  const d = dialogOf(app)!;
  tapCard(app, d, d.cards.findIndex((x) => x.instanceId === id));
};
const buttons = (app: AppController) => dialogOf(app)!.buttons.map((b) => b.text);

/** エンジンの同じ盤面で、ids を1枚ずつ選んだところ。 */
function pickOneByOne(state: GameState, ids: readonly string[]): GameState {
  return ids.reduce((s, instanceId) => {
    const r = applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId });
    if (!r.ok) throw new Error(r.error);
    return r.state!;
  }, state);
}
const offered = (s: GameState, all: ReadonlySet<string>) =>
  [...new Set(getLegalActions(s).flatMap((a) => (a.type === "resolve_effect_choice" && a.playerId === "player1" && all.has(a.instanceId) ? [a.instanceId] : [])))].sort();

describe("1枚ずつ選んでいたカードを、チェック式の窓で選ぶ", () => {
  it("対象は23枚", () => {
    expect(new Set(MULTI_PICK_BOARDS.map((b) => b.id)).size).toBe(23);
  });

  it.each(MULTI_PICK_BOARDS.map((b) => [`${b.id} ${b.name} ${b.effectId}`, b] as const))("%s", (_name, b) => {
    const opened = openMultiPick(b);
    expect(opened).not.toBeNull();
    const app = multiPickApp();
    start(app, opened!);
    const state = app.session!.state;
    const untouched = bare(state);
    const all = new Set(dialogOf(app)!.cards.map((x) => x.instanceId));

    const picked: string[] = [];
    for (let i = 0; i < 12; i++) {
      const engineSide = pickOneByOne(state, picked);
      const c = engineSide.pendingEffectChoice;
      const stillOpen = c?.playerId === "player1" && (c.effectId === b.effectId || c.continuesPick === b.effectId);
      // 候補は、エンジンで同じだけ選んだときの候補と同じ（上限に届けば空）。
      const next = actionable(app);
      expect(next.slice().sort()).toEqual(stillOpen ? offered(engineSide, all) : []);
      // 確定ボタンの枚数と、ちょうどN枚の条件。
      const confirm = buttons(app).filter((t) => t.startsWith("選択を確定"));
      if (picked.length > 0) expect(confirm).toEqual(b.exact && picked.length < b.limit! ? [] : [`選択を確定（${picked.length}枚）`]);
      if (next.length === 0) break;
      tap(app, next[0]!);
      picked.push(next[0]!);
      expect(marked(dialogOf(app)!).sort()).toEqual(picked.slice().sort());
      expect(bare(app.session!.state)).toBe(untouched);
    }
    expect(picked.length).toBeGreaterThanOrEqual(2);
    if (b.limit !== undefined) expect(picked.length).toBe(b.limit);

    // 1枚目を外して、もう一度選ぶ。
    tap(app, picked[0]!);
    expect(marked(dialogOf(app)!)).not.toContain(picked[0]);
    expect(bare(app.session!.state)).toBe(untouched);
    const order = picked.filter((id) => marked(dialogOf(app)!).includes(id));
    if (actionable(app).includes(picked[0]!)) {
      tap(app, picked[0]!);
      order.push(picked[0]!);
    }
    while (!buttons(app).some((t) => CONFIRM.test(t))) {
      const more = actionable(app)[0]!;
      tap(app, more);
      order.push(more);
    }

    // 確定: 1枚ずつ選んで終えたときと同じ盤面。
    const d = dialogOf(app)!;
    pressButton(app, d, d.buttons.findIndex((x) => CONFIRM.test(x.text)));
    let expected = pickOneByOne(state, order);
    if (expected.pendingEffectChoice?.effectId === b.effectId && expected.pendingEffectChoice.playerId === "player1") {
      const legal = getLegalActions(expected).filter((a) => a.playerId === "player1");
      const finish: GameAction | undefined = legal.find((a) => a.type === "confirm_effect_choice") ?? legal.find((a) => a.type === "skip_effect_choice");
      expected = applyAction(expected, finish!).state!;
    }
    expect(bare(app.session!.state)).toBe(bare(expected));
    expect(bare(app.session!.state)).not.toBe(untouched);
  });

  // 選んだカードのまま効果を行う「選ばない」は、チェックを付けたあとは出さない（2026-12-24 ユーザー指示「選ばないも消して」。XG1-079 アビスラッシャーも同じ）。
  it.each(["XG6-004", "XG6-010", "XG6-046", "XG6-049", "XG6-050", "XG6-056", "XG7-051", "XG1-079"])("%s: チェックしたら「選ばない」は出ない", (id) => {
    const app = multiPickApp();
    start(app, openMultiPick(MULTI_PICK_BOARDS.find((b) => b.id === id)!)!);
    for (let n = 1; actionable(app).length > 0; n++) {
      tap(app, actionable(app)[0]!);
      expect(buttons(app)).toEqual([`選択を確定（${n}枚）`, "選び直す（チェックをすべて外す）"]);
    }
  });

  it.each(MULTI_PICK_BOARDS.map((b) => [`${b.id} ${b.name} ${b.effectId}`, b] as const))("CPU も選び終える: %s", (_name, b) => {
    const app = multiPickApp();
    start(app, swap(openMultiPick(b)!));
    for (let i = 0; i < 400 && app.session!.state.pendingEffectChoice?.playerId === "player2"; i++) app.tick();
    expect(app.session!.state.pendingEffectChoice?.playerId).not.toBe("player2");
  });
});
