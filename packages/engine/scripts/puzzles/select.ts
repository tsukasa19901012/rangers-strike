// generate.ts の出力から、パズル集を作る: 今のエンジンで解けること・相手の選び方によらず解けることを確かめ、同じコンボの重複を除いて型を付ける。
//   npx tsx scripts/puzzles/select.ts --in .cache/puzzles/raw-zord.jsonl,.cache/puzzles/raw-nc.jsonl --out scripts/puzzles/combo-puzzles.jsonl
import { readFileSync, writeFileSync } from "node:fs";
import { applyAction } from "../../src/core/applyAction";
import { getLegalActions, isLegalAction } from "../../src/core/legalActions";
import type { GameAction } from "../../src/types/actions";
import type { GameState } from "../../src/types/game";
import { eventId, type KeyEvent } from "./events";
import { newGame, replay, reshuffle, rng } from "./lib";

const arg = (name: string) => process.argv[process.argv.indexOf(`--${name}`) + 1]!;
const TYPES: Record<KeyEvent["kind"], string | null> = { ZORD: "合体・追加条件", RC: "ライド・ジョイント", JC: "ライド・ジョイント", NC: "ナンバーコンビネーション", OP: "効果の連携", RESIDENT: "効果の連携", ABILITY: "効果の連携", MORPH: "効果の連携", RUSH: null };

/** 相手の選択だけを無作為にして、自分の手は手順のまま指す。 */
function replayRandomEnemy(root: GameState, actions: GameAction[], seed: number): boolean {
  const rand = rng(seed);
  const own = actions.filter((a) => a.playerId === "player1");
  let state = root;
  let i = 0;
  for (let n = 0; n < 400 && !state.winner; n++) {
    const legal = getLegalActions(state);
    if (legal.length === 0) return false;
    let action: GameAction | undefined;
    if (legal[0]!.playerId === "player2") action = legal[Math.floor(rand() * legal.length)];
    else action = own[i++];
    if (!action || !isLegalAction(state, action)) return false;
    const r = applyAction(state, action);
    if (!r.ok) return false;
    state = r.state;
  }
  return state.winner === "player1";
}

const rows = arg("in").split(",").flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean)).map((l) => JSON.parse(l));
const seen = new Set<string>();
const ids = new Set<string>();
const dropped: Record<string, number> = {};
const drop = (k: string) => (dropped[k] = (dropped[k] ?? 0) + 1);
const kept: Record<string, unknown>[] = [];
for (const p of rows) {
  const definitions = newGame(p.deck, p.foe, p.seed).definitions;
  const state: GameState = { ...p.state, definitions };
  if (![11, 12, 13, 14, 15].every((k) => replay(reshuffle(state, k), p.solution).end.winner === "player1")) { drop("手順で勝てない"); continue; }
  const required: KeyEvent[] = p.required.map((e: KeyEvent) => {
    const c = definitions[e.cardId];
    const cond = c?.type === "unit" ? c.rushAdditionalCondition?.conditionId : undefined;
    return e.kind === "RUSH" && cond && !cond.startsWith("zord_down") ? { ...e, kind: "ZORD" } : e;
  });
  const enemyWins = Array.from({ length: 12 }, (_, k) => replayRandomEnemy(state, p.solution, k + 1)).filter(Boolean).length;
  if (enemyWins < 12) { drop("相手の選び方に頼る"); continue; }
  const key = required.map(eventId).sort().join(",");
  if (seen.has(key) || ids.has(p.id)) { drop("同じコンボ"); continue; }
  seen.add(key);
  ids.add(p.id);
  const kinds = [...new Set(required.map((e) => TYPES[e.kind]).filter((t): t is string => !!t))];
  kept.push({ id: p.id, type: kinds.length > 1 ? "複合" : kinds[0], deck: p.deck, foe: p.foe, seed: p.seed, damage: p.damage, required, state: p.state, solution: p.solution });
}
writeFileSync(arg("out"), kept.map((p) => JSON.stringify(p)).join("\n") + "\n");
const byType: Record<string, number> = {};
for (const p of kept) byType[p.type as string] = (byType[p.type as string] ?? 0) + 1;
console.log({ read: rows.length, kept: kept.length, dropped, byType });
