/**
 * 一覧の漏れの確認: CPU どうしの対戦で実際に選ばれた「カード A の効果・追加条件 × 自軍のカード X」の組が、一覧に載っているかを数える。
 *
 *   npx tsx scripts/combos/coverage.ts --in .cache/combos --games 100 [--level 1] [--seed 1] [--minutes 1]
 *
 * --record <出力.jsonl> を付けると、比べるかわりに、開いた窓の候補と選んだカードの行き先を profile と同じ形で書き出す。
 * profile の決まった盤面では条件がそろわない効果（引いたカードから選ぶ・ラッシュエリアに戻るとき等）を、対戦の中の盤面で補う。
 */
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyAction } from "../../src/core/applyAction";
import { getLegalActions, isLegalAction } from "../../src/core/legalActions";
import { pickCpuAction } from "../../src/ai/index";
import type { CpuLevel } from "../../src/ai/types";
import { createStarterGame } from "../../src/verticalSlice/createStarterGame";
import type { GameAction } from "../../src/types/actions";
import type { GameState, PlayerId } from "../../src/types/game";
import { arenaDeck, arenaDeckIds } from "../arenaDecks";
import { arg } from "./args";
import type { Combo } from "./build";
import { defs, zoneOf } from "./sandbox";

const dir = arg("in", ".cache/combos");
const level = Number(arg("level", "1")) as CpuLevel;
const stopAt = performance.now() + Number(arg("minutes", "1")) * 60000;
const known = new Map<string, Set<string>>();
for (const f of readdirSync(dir).filter((x) => /^combos(-\d+)?\.jsonl$/.test(x)))
  for (const l of readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean)) {
    const c = JSON.parse(l) as Combo;
    if (["refund", "supply", "relay"].includes(c.type)) continue;
    const set = known.get(c.cards[0]!) ?? new Set();
    // 何でも選べる組は、相手を問わず載っていることにする
    if (c.generic) set.add(`*${c.from}`);
    for (const x of c.partners) set.add(x);
    known.set(c.cards[0]!, set);
  }

const record = arg("record", "");
/** 効果×ゾーンごとの、候補になったカード・行き先・候補の割合（窓が開いたときのゾーンの枚数に対する）。 */
const windows = new Map<string, { a: string; effect: string; from: string; ids: Set<string>; to: Map<string, number>; valid: number; total: number }>();
const seen = new Map<string, { n: number; hit: boolean; where: string }>();
const note = (a: string, x: string, how: string, zone: string) => {
  const key = `${a}|${x}`;
  const e = seen.get(key) ?? { n: 0, hit: known.get(a)?.has(x) === true || known.get(a)?.has(`*${zone}`) === true, where: `${how}:${zone}` };
  e.n++;
  seen.set(key, e);
};
const swapSides = (s: GameState): GameState => ({ ...s, players: { player1: s.players.player2, player2: s.players.player1 } });

const cardIn = (own: GameState) => (id: string) => {
  const z = zoneOf(own, id);
  if (!z) return null;
  const cards = [...own.players.player1[z.split("/")[0] as "hand"]].flatMap((c) => [c, ...(c.stackedCards ?? [])]);
  const c = cards.find((q) => q.instanceId === id);
  return c ? { x: c.cardId, zone: z } : null;
};
/** 1 手で選ばれた「効果・追加条件・ライド × 自軍のカード」の組を数える。 */
function observe(s: GameState, action: GameAction, actor: PlayerId): void {
  const own = actor === "player1" ? s : swapSides(s);
  const cardId = cardIn(own);
  const c = s.pendingEffectChoice;
  if (action.type === "resolve_effect_choice" && c?.playerId === actor && c.sourceCardId && (!c.sourceInstanceId || zoneOf(own, c.sourceInstanceId)) && !/^battle_entry|^fusion_material/.test(c.effectId ?? "")) {
    const x = cardId(action.instanceId);
    if (x) note(c.sourceCardId, x.x, c.effectId ?? "", x.zone);
  }
  if (action.type === "resolve_zord_setup" && s.pendingZordSetup && action.materialInstanceId) {
    const x = cardId(action.materialInstanceId);
    if (x) note(s.pendingZordSetup.zordCardId, x.x, "zord", x.zone);
  }
  if (action.type === "mount_ride") {
    const [rider, vehicle] = [cardId(action.riderInstanceId), cardId(action.vehicleInstanceId)];
    if (rider && vehicle) note(vehicle.x, rider.x, "ride", "field");
  }
}

let games = 0;
const ids = arenaDeckIds();
// --puzzles <combo-puzzles.jsonl>: 対戦のかわりに、コンボのパズル（scripts/puzzles）の解答の手順で数える
const puzzles = arg("puzzles", "");
if (puzzles) {
  for (const l of readFileSync(puzzles, "utf8").split("\n").filter(Boolean)) {
    const p = JSON.parse(l) as { state: GameState; solution: GameAction[] };
    let s: GameState = { ...p.state, definitions: Object.fromEntries(defs) };
    for (const action of p.solution) {
      observe(s, action, action.playerId);
      const r = applyAction(s, action);
      if (!r.ok) break;
      s = r.state;
    }
    games++;
  }
}
for (let seed = puzzles ? Infinity : Number(arg("seed", "1")); Number.isFinite(seed) && games < Number(arg("games", "100")) && performance.now() < stopAt; seed++, games++) {
  const [d1, d2] = [ids[(seed * 7) % ids.length]!, ids[(seed * 13 + 5) % ids.length]!];
  let s = createStarterGame({ player1Starter: d1 as never, player2Starter: d2 as never, player1Deck: arenaDeck(d1), player2Deck: arenaDeck(d2), seed, firstPlayer: seed % 2 ? "player1" : "player2" });
  for (let i = 0; i < 1500 && !s.winner && s.turn < 30; i++) {
    const legal = getLegalActions(s);
    const actor = legal[0]?.playerId;
    if (!actor) break;
    const p = pickCpuAction(s, actor, level);
    const action = p && isLegalAction(s, p) ? p : legal[0]!;
    observe(s, action, actor);
    const r = applyAction(s, action);
    if (!r.ok) break;
    const own = actor === "player1" ? s : swapSides(s);
    const cardId = cardIn(own);
    const c = s.pendingEffectChoice;
    if (record && action.type === "resolve_effect_choice" && c?.playerId === actor && c.sourceCardId && (!c.sourceInstanceId || zoneOf(own, c.sourceInstanceId))) {
      const x = cardId(action.instanceId);
      const from = x && (x.zone.includes("/") ? "stack" : x.zone);
      if (x && from) {
        const key = `${c.sourceCardId}|${c.effectId}|${from}`;
        const w = windows.get(key) ?? { a: c.sourceCardId, effect: c.effectId ?? "", from, ids: new Set(), to: new Map(), valid: 0, total: 0 };
        const valid = c.validInstanceIds.flatMap((id) => {
          const q = cardId(id);
          return q?.zone === x.zone ? [q.x] : [];
        });
        valid.forEach((id) => w.ids.add(id));
        w.valid += valid.length;
        w.total += from === "stack" ? valid.length : own.players.player1[from as "hand"].length;
        const to = zoneOf(actor === "player1" ? r.state : swapSides(r.state), action.instanceId);
        if (to) w.to.set(to, (w.to.get(to) ?? 0) + 1);
        windows.set(key, w);
      }
    }
    s = r.state;
  }
}
if (record) {
  writeFileSync(record, "");
  for (const w of windows.values()) {
    const ids = [...w.ids];
    const to = [...w.to].sort((p, q) => q[1] - p[1])[0]?.[0];
    appendFileSync(record, JSON.stringify({ a: w.a, way: "event/game", effect: w.effect, from: w.from, ids, any: w.total >= 8 && w.valid >= 0.7 * w.total ? true : undefined, pickable: ids.length, pool: 1833, to }) + "\n");
  }
  console.log(`${games} 試合、窓 ${windows.size} 種類`);
  process.exit(0);
}
const all = [...seen.entries()];
const miss = all.filter(([, e]) => !e.hit);
console.log(`${games} 試合、選ばれた組 ${all.length} 種類のうち、一覧にある ${all.length - miss.length}（${((100 * (all.length - miss.length)) / Math.max(1, all.length)).toFixed(1)}%）`);
const by = new Map<string, string[]>();
for (const [k, e] of miss) {
  const [a, x] = k.split("|") as [string, string];
  by.set(`${a} ${defs.get(a)?.name} ${e.where}`, [...(by.get(`${a} ${defs.get(a)?.name} ${e.where}`) ?? []), x]);
}
for (const [k, v] of [...by].sort((p, q) => q[1].length - p[1].length).slice(0, 40)) console.log(`  漏れ ${v.length}: ${k} ← ${v.slice(0, 4).join(",")}`);
