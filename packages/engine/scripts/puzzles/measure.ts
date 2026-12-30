// コンボのパズルを CPU に解かせる（このターンに勝てたか）。山札を混ぜ直した 5 通りで指させ、勝てた回数を記録する。
//   npx tsx scripts/puzzles/measure.ts --in scripts/puzzles/combo-puzzles.jsonl --out .cache/puzzles/lv7.jsonl --levels 7 [--shard 0 --shards 4]
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { setCpuLevelOverrides } from "../../src/ai/index";
import type { CpuLevel } from "../../src/ai/types";
import type { GameState } from "../../src/types/game";
import { eventId, keyEvents } from "./events";
import { cpuTurn, newGame, reshuffle } from "./lib";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
};
const out = arg("out", "");
const levels = arg("levels", "7").split(",").map(Number) as CpuLevel[];
const [shard, shards] = [Number(arg("shard", "0")), Number(arg("shards", "1"))];
// --over: そのレベルの設定の上書き（JSON、例 {"turnPlanSteps":600}）。読みを増やせば解けるかを見る。
const over = JSON.parse(arg("over", "{}"));
setCpuLevelOverrides(Object.fromEntries(levels.map((l) => [l, over])));
const SHUFFLES = [11, 12, 13, 14, 15];
const done = new Set(existsSync(out) ? readFileSync(out, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: string; level: number }).map((r) => `${r.id}/${r.level}`) : []);
const rows = readFileSync(arg("in", ""), "utf8").split("\n").filter(Boolean);
rows.forEach((row, i) => {
  if (i % shards !== shard) return;
  const p = JSON.parse(row);
  const state: GameState = { ...p.state, definitions: newGame(p.deck, p.foe, p.seed).definitions };
  const gated = new Set(Object.values(state.definitions).filter((d) => d.type === "unit" && d.rushAdditionalCondition && !d.rushAdditionalCondition.conditionId.startsWith("zord_down")).map((d) => d.id));
  for (const level of levels) {
    if (done.has(`${p.id}/${level}`)) continue;
    const t = performance.now();
    const runs = SHUFFLES.map((k) => {
      const line = cpuTurn(reshuffle(state, k), "player1", level);
      const seen = new Set(keyEvents(line.end.log, gated).map(eventId));
      return { win: line.end.winner === "player1", damage: line.end.winner === "player1" ? 7 : line.end.players.player2.damage, missed: p.required.map((e: { kind: string; cardId: string }) => `${e.kind}:${e.cardId}`).filter((e: string) => !seen.has(e)), actions: line.actions };
    });
    appendFileSync(out, JSON.stringify({ id: p.id, level, wins: runs.filter((r) => r.win).length, ms: Math.round(performance.now() - t), runs }) + "\n");
  }
});
