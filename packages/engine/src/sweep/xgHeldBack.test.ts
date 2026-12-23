/**
 * カードごとのテストで「盤面を組めない」「確かめる手段がない」として it.todo のまま残っていた XG の文面（2026-12-23 に埋めた）。
 * ほかの it.todo は、XG4-048・XG7-049 のデッキの枚数が packages/cards/src/deckRules.test.ts、「～としてつかえる」が
 * usableAsNameAllCards.test.ts、XG4-091 の※が partnerRcRiding.test.ts、「手札からしかラッシュできない」が handOnlyEffectRushAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { S, k, many, on, op, u, v } from "./xgBoard";

const cmd = (n = 5) => many(n, () => op({ category: ["OT", "ET", "MA", "WB", "DA"] }));
const says = (a: GameAction, id: string) => JSON.stringify(a).includes(`"${id}"`);
function act(s: GameState, want: (a: GameAction) => boolean): GameState {
  const a = getLegalActions(s).find(want);
  if (!a) throw new Error(`手がない: ${[...new Set(getLegalActions(s).map((x) => x.type))].join(",")} ${s.pendingEffectChoice?.effectId ?? ""}`);
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}
/** want を選びながら、止まっている選択と支払いを終える。 */
function finish(s: GameState, want: CardInstance[] = []): GameState {
  for (let i = 0; i < 30 && (s.pendingEffectChoice || getActionPlayerId(s) !== s.activePlayer || Object.entries(s).some(([key, x]) => key.startsWith("pending") && key !== "pendingBattleEntry" && x)); i++) {
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && !/cancel|undo/.test(a.type));
    const next = want.map((c) => legal.find((a) => says(a, c.instanceId))).find(Boolean) ?? legal.find((a) => !/^skip_|^pass_|^end_/.test(a.type)) ?? legal[0]!;
    s = act(s, (a) => a === next || JSON.stringify(a) === JSON.stringify(next));
  }
  return s;
}
const zoneOf = (s: GameState, id: string) => (["player1", "player2"] as const).flatMap((p) => (["battle", "rush", "command", "power", "hand", "deck", "discard", "operation", "exile"] as const).filter((z) => (s.players[p][z] ?? []).some((c) => c.instanceId === id)).map((z) => `${p}.${z}`))[0];

describe("it.todo だった XG の文面", () => {
  it("XG2-070: 常駐置き場を離れるとき、重ねたカードはすべて捨札になる", () => {
    const [a, b] = [u({ text: "※モーフ" }), u({ text: "※モーフ" })];
    const book = k("XG2-070", { stackedCards: [a, b] });
    const self = k("XG5-068");
    const start = S({ battle: [], rush: on(v(), self), command: cmd(), power: cmd() }, { operation: [book], power: cmd(3) });
    const s = finish(act(act(start, (x) => x.type === "move_to_battle" && says(x, self.instanceId)), (x) => x.type === "resolve_ride_off_choice" && x.rideOff), [book]);
    expect([book, a, b].map((c) => zoneOf(s, c.instanceId))).toEqual(["player2.discard", "player2.discard", "player2.discard"]);
  });

  it("XG5-058: 選ばれたユニットの効果名を持たないテキストは無効になる（その場に留まる※・※チェイスでも除外される）", () => {
    const run = (foe: CardInstance[], target: CardInstance) => {
      const royal = k("XG5-058");
      const s = S({ hand: [royal], command: cmd(), power: cmd(8), deck: many(6, () => u({ bp: 3000 })) }, { battle: foe, power: [...cmd(3), u({ features: ["仮面ライダー"] })], discard: many(5, () => op()), operation: [] }, { phase: "rush" });
      return finish(act(s, (x) => says(x, royal.instanceId)), [royal, target]);
    };
    for (const id of ["XG2-042", "XG6-031"]) {
      const target = k(id);
      expect(zoneOf(run([target], target), target.instanceId), id).toBe("player2.exile");
    }
    const chaser = k("XG2-083");
    const car = v();
    expect(zoneOf(run([...on(car, chaser), v()], chaser), chaser.instanceId)).toBe("player2.exile");
  });

  it("XG6-016【爆竜必殺ダブルトルネード】は1ターンに1回だけ（並べ直して2度目のコンビネーションをしても発動しない）", () => {
    const self = k("XG6-016");
    const [first, second] = [k("RS-050"), k("RS-050")];
    const start = S({ battle: [self], rush: [first, second], command: cmd(), power: cmd(8) }, { battle: many(8, () => u({ bp: 4000 })) });
    /** c を出したときに尋ねられた効果と、それを全部使ったあとの盤面。 */
    const enter = (s: GameState, c: CardInstance) => {
      const asked: string[] = [];
      s = act(s, (x) => x.type === "move_to_battle" && says(x, c.instanceId));
      while (s.pendingEffectChoice) {
        asked.push(String(s.pendingEffectChoice.effectId));
        s = act(s, (x) => /^(resolve|confirm)_effect_choice$/.test(x.type));
      }
      return { asked, s };
    };
    const once = enter(start, first);
    expect(once.asked).toContain("xg6016_double_tornado");
    const p = once.s.players.player1;
    const again: GameState = { ...once.s, pendingBattleEntry: undefined, players: { ...once.s.players, player1: { ...p, battle: p.battle.filter((c) => c.instanceId !== first.instanceId) } } };
    expect(enter(again, second).asked).not.toContain("xg6016_double_tornado");
    expect(enter({ ...again, xg6: start.xg6 }, second).asked).toContain("xg6016_double_tornado");
  });

  for (const [id, run] of [
    ["XG7-009", (self: CardInstance) => {
      const vc = u({ name: "Vコマンダー" });
      const deck = [...many(20, () => op()), vc];
      const s = S({ hand: [self], command: cmd(), power: cmd(8), deck }, {}, { phase: "rush" });
      return { before: deck.slice(0, 20), after: finish(act(s, (x) => says(x, self.instanceId)), [self, vc]).players.player1.deck };
    }],
    ["XG7-020", (self: CardInstance) => {
      const ninja = u({ features: ["忍者"] });
      const deck = many(20, () => op());
      const s = S({ hand: [ninja], command: cmd(), power: cmd(8), deck }, { hand: [self], command: cmd(), power: cmd(8) }, { phase: "rush" });
      const done = finish(act(s, (x) => says(x, ninja.instanceId)), [self, ninja]);
      expect(zoneOf(done, self.instanceId)).toBe("player2.rush");
      return { before: [ninja, ...deck], after: done.players.player1.deck };
    }],
  ] as const) {
    it(`${id}: 山札を触ったあとシャッフルする（中身は同じで、並びが変わる）`, () => {
      const { before, after } = run(k(id));
      const ids = (cs: readonly CardInstance[]) => cs.map((c) => c.instanceId);
      expect([...ids(after)].sort()).toEqual([...ids(before)].sort());
      expect(ids(after)).not.toEqual(ids(before));
    });
  }
});
