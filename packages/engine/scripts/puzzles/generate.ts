// 「このターンに勝てる」コンボのパズルを作る。
//   npx tsx scripts/puzzles/generate.ts --out .cache/puzzles/raw-0.jsonl --seed 1 --minutes 9 --kind zord|nc|ride|effect|any
// 1. CPU 同士の対戦から、自分のラッシュフェイズの始まりの盤面を取る。
// 2. デッキの中のコンボの部品（合体と素材・ナンバーの揃うユニット等）を手札や場に配り替え、相手の手札は山札に戻す。
// 3. このターンに与えられる最大のダメージを探し、ちょうどその点数で勝てるように相手のダメージを決める。
// 4. 勝つ手順の中の出来事（NC・合体のラッシュ・オペレーション等）を 1 つずつ封じて探し直し、封じると勝てなくなるもの（必要な部品）を調べる。
// 5. 山札を混ぜ直しても同じ手順で勝てるもの（引きの運に頼らないもの）だけを残す。
import { appendFileSync } from "node:fs";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState } from "../../src/types/game";
import { resolveDeckList } from "../arenaDecks";
import { clearEnemyHand, dealIn, harvest, newGame, replay, reshuffle, rng, setDamage, solveTurn, type Rng, type Want } from "./lib";
import { keyEvents, eventId, type KeyEvent } from "./events";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
};
const out = arg("out", "");
const seed0 = Number(arg("seed", "1"));
const minutes = Number(arg("minutes", "9"));
const kind = arg("kind", "any") as "zord" | "nc" | "ride" | "effect" | "any";
const rand = rng(seed0 * 7919);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
const decks = resolveDeckList(arg("decks", "starters,rstournament,records,shared,custom"));
const foes = resolveDeckList("starters,rstournament");

function wantsFor(defs: CardDefinition[], what: string, r: Rng): Want[] | null {
  const one = <T>(l: T[]): T | undefined => l[Math.floor(r() * l.length)];
  const units = defs.filter((d) => d.type === "unit");
  const place = (d: CardDefinition): Want => ({ zone: r() < 0.5 ? "rush" : "hand", cardId: d.id });
  if (what === "zord") {
    const zord = one(units.filter((d) => d.rushAdditionalCondition));
    if (!zord) return null;
    const text = `${zord.rushAdditionalCondition?.text ?? ""} ${(zord.text ?? "").split("※")[0]}`;
    const partners = defs.filter((d) => d !== zord && text.includes(d.name)).slice(0, 5);
    // 「Sユニットを捨札にする」等、名前のない素材は S ユニットを置いておく。
    const s = partners.length === 0 ? units.filter((d) => d.size === "S" && d !== zord).slice(0, 20) : [];
    const mats = partners.length > 0 ? partners : [one(s), one(s)].filter((d): d is (typeof s)[number] => !!d);
    return [{ zone: "hand", cardId: zord.id }, ...mats.map((d) => ({ zone: r() < 0.7 ? "rush" : "hand", cardId: d.id }) as Want)];
  }
  if (what === "nc") {
    const nc = units.filter((d) => typeof d.comboNumber === "number");
    const by = new Map<number, typeof nc>();
    for (const d of nc) by.set(d.comboNumber as number, [...(by.get(d.comboNumber as number) ?? []), d]);
    const chosen = [1, 2, 3, 4, 5].flatMap((n) => (by.has(n) && r() < 0.8 ? [one(by.get(n)!)!] : []));
    return chosen.length >= 2 ? chosen.slice(0, 4).map(place) : null;
  }
  if (what === "ride") {
    const riders = units.filter((d) => ["RC", "L", "R"].includes(String(d.comboNumber)));
    if (riders.length === 0) return null;
    const vehicles = defs.filter((d) => String(d.type) === "vehicle" || /ビークル/.test((d as { text?: string }).text ?? ""));
    const w = [one(riders)!, one(riders)!, ...(vehicles.length ? [one(vehicles)!, one(vehicles)!] : [])];
    return [...new Set(w)].map((d) => (d.type === "operation" ? { zone: "hand", cardId: d.id } : place(d)));
  }
  const fx = defs.filter((d) => d.type === "operation" || /山札|捨札|置き換え|重ね|リリース|戻/.test(d.text ?? ""));
  const w = [one(fx), one(fx), one(fx), one(units)].filter((d): d is CardDefinition => !!d);
  return w.length >= 3 ? [...new Set(w)].map((d) => (d.type === "operation" ? { zone: "hand", cardId: d.id } : place(d))) : null;
}

const t0 = performance.now();
const stats: Record<string, number> = {};
const count = (k: string) => (stats[k] = (stats[k] ?? 0) + 1);
let made = 0;
for (let g = 0; performance.now() - t0 < minutes * 60_000; g++) {
  const deck = pick(decks);
  const foe = pick(foes);
  const seed = seed0 * 1000 + g;
  let boards: GameState[];
  try {
    boards = harvest(deck, foe, seed, 2, 22).filter((s) => s.turn >= 9);
  } catch {
    count("harvest_error");
    continue;
  }
  const defs = Object.values(newGame(deck, foe, seed).definitions);
  const mine = new Set([...newGame(deck, foe, seed).players.player1.deck, ...newGame(deck, foe, seed).players.player1.hand].map((c) => c.cardId));
  const own = defs.filter((d) => mine.has(d.id));
  const gated = new Set(own.filter((d) => d.type === "unit" && d.rushAdditionalCondition && !d.rushAdditionalCondition.conditionId.startsWith("zord_down")).map((d) => d.id));
  const what = kind === "any" ? pick(["zord", "nc", "ride", "effect"]) : kind;
  // 1 試合から 2 盤面まで。
  for (const board of [pick(boards), pick(boards)].filter((b, i, l) => b && l.indexOf(b) === i)) {
    const wants = wantsFor(own, what, rand);
    if (!wants) {
      count("no_recipe");
      break;
    }
    const dealt = dealIn(board, "player1", wants, rand);
    if (!dealt) {
      count("no_deal");
      continue;
    }
    // 対戦のここまでのログは要らない（このターンの出来事だけを見る）。
    const root = { ...setDamage(clearEnemyHand(dealt, "player1"), "player2", 0), log: [] as string[] };
    count("board");
    const solve = (s: GameState, ms: number, sd: number, ban?: (l: string) => boolean) => solveTurn(s, "player1", { budgetMs: ms, seed: sd, stopAt: 1e6, ban });
    const max = solve(root, 3500, seed).best;
    const damage = max ? (max.end.winner === "player1" ? 7 : max.end.players.player2.damage) : 0;
    if (damage < 2) {
      count("low_damage");
      continue;
    }
    const puzzle = setDamage(root, "player2", 7 - damage);
    let line = solve(puzzle, 6000, seed + 1).best;
    if (!line || line.end.winner !== "player1") {
      count("no_win");
      continue;
    }
    // 山札の並びに頼る手順なら、混ぜ直した山札で探し直す（2 回まで）。
    const robust = (l: NonNullable<typeof line>) => [11, 12, 13, 14, 15].every((k) => replay(reshuffle(puzzle, k), l.actions).end.winner === "player1");
    for (let k = 0; k < 2 && line && !robust(line); k++) {
      line = solve(reshuffle(puzzle, 50 + k), 4000, seed + 7 + k).best;
      if (line && line.end.winner !== "player1") line = null;
    }
    if (!line || !robust(line)) {
      count("luck");
      continue;
    }
    // 1 つずつ封じる。
    const required: KeyEvent[] = [];
    const events = keyEvents(line.end.log, gated);
    for (const e of events) {
      const id = eventId(e);
      const without = solve(puzzle, 4000, seed + 31, (l) => keyEvents([l], gated).some((x) => eventId(x) === id)).best;
      if (!without || without.end.winner !== "player1") required.push(e);
    }
    const links = required.filter((e) => e.kind !== "RUSH");
    if (links.length === 0 || (new Set(required.map((e) => e.cardId)).size < 2 && !links.some((e) => e.kind === "ZORD"))) {
      count("not_combo");
      continue;
    }
    made++;
    count("made");
    appendFileSync(out, JSON.stringify({ id: `${deck}-${seed}-${board.turn}`, deck, foe, seed, recipe: what, wants, damage, required, state: { ...puzzle, definitions: undefined }, solution: line.actions, log: line.end.log }) + "\n");
  }
}
console.log(JSON.stringify({ kind, seed0, made, ...stats }));
