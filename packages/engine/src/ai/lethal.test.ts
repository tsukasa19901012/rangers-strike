import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cpuTurn, newGame, reshuffle } from "../../scripts/puzzles/lib";
import { withSearchCache } from "../core/searchCache";
import type { GameState } from "../types/game";
import { pickLethal } from "./lethal";
import { getCpuLevelConfig } from "./types";

const puzzles = readFileSync(new URL("../../scripts/puzzles/combo-puzzles.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l) as { id: string; deck: string; foe: string; seed: number; state: GameState });
const board = (id: string): GameState => {
  const p = puzzles.find((x) => x.id === id)!;
  return { ...p.state, definitions: newGame(p.deck, p.foe, p.seed).definitions };
};
const CONFIG = { work: 1200, minDamage: 4, checks: 5, minWin: 0.6 };

describe("このターンに勝てるかの探索（ai/lethal.ts）", () => {
  it("Lv7 は、前に見落としていたコンボの手順で勝つ（獣装光ギンガグリーン・仮面ライダークウガRT）", () => {
    expect(getCpuLevelConfig(7).lethal).toBeTruthy();
    for (const id of ["record-dmxohx1ofk4-21137-14", "record-dmxk3pqmq2c-21092-15"]) {
      expect(cpuTurn(reshuffle(board(id), 11), "player1", 7).end.winner, id).toBe("player1");
    }
  }, 120_000);

  it("複数枚を 1 枚ずつ選ぶ効果の途中でも、見つけた手順から外れない（アルティメットダイボウケンの効果で、1 枚目を選ばずに飛ばしていた）", () => {
    expect(cpuTurn(reshuffle(board("record-dmxiyessq8f-23136-15"), 11), "player1", 7).end.winner).toBe("player1");
  }, 60_000);

  it("勝てない小さな盤面では、計算の上限が大きくても探し終わる（計算の使い回しで上限に届かず、止まらなくなっていた）", () => {
    const s = board("rstournament-39552365-1-13024-21");
    const me = s.players.player1;
    const small: GameState = { ...s, players: { ...s.players, player1: { ...me, hand: [], operation: [], rush: me.rush.slice(0, 2) } } };
    expect(withSearchCache(() => pickLethal(small, "player1", { ...CONFIG, work: 1_000_000 }))).toBeNull();
  }, 60_000);

  it("相手のダメージが少ないとき・相手のターンには探さない", () => {
    const s = board("record-dmxohx1ofk4-21137-14");
    const early = { ...s, players: { ...s.players, player2: { ...s.players.player2, damage: 3 } } };
    expect(withSearchCache(() => pickLethal(early, "player1", CONFIG))).toBeNull();
    expect(withSearchCache(() => pickLethal(s, "player2", CONFIG))).toBeNull();
  });
});
