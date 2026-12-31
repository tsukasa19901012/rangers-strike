/**
 * コンボ一覧の 3 段目: 「X があると効果が変わる」組み合わせ。選ぶ窓を通らない条件（「○○」からコンビネーションしたとき、
 * 自軍捨札に「○○」があれば、特徴「○○」を持つ自軍ユニットの BP+ 等）を、X を置いた盤面と、代わりに無関係のカードを置いた盤面の
 * 動きの差で見つける。本文から取るのは「」の中の名前・特徴だけで、条件かどうかはエンジンの結果で決める。
 *
 *   npx tsx scripts/combos/conditions.ts --out .cache/combos/conditions-0.jsonl --shard 0 --shards 4 [--ids RK-069]
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CardDefinition } from "@rangers-strike/cards";
import { getLegalActions } from "../../src/core/legalActions";
import { effectiveBp } from "../../src/core/catalog";
import { strikeDamageFor } from "../../src/rules/combo";
import { allCards, mayWorkAt, runAllWays, type Way } from "../../src/sweep/allTriggers";
import type { DriveResult } from "../../src/sweep/effectBoard";
import { movesBetween } from "../../src/sweep/effectResult";
import { buildRushBoard, plainUnits } from "../../src/sweep/rushBoard";
import type { CardInstance, GameState, PlayerId } from "../../src/types/game";
import { arg } from "./args";

/** left: バトルエリアの直前（これからコンビネーションする相手）。field: 自軍ラッシュエリア。 */
const PLACES = ["left", "field", "discard", "power", "command", "hand"] as const;
type Place = (typeof PLACES)[number];
const WAYS: Way[] = ["rush", "enter", "act", "nc", "attack", "op"];

export type Condition = { a: string; kind: "condition"; word: string; wordKind: "name" | "feature"; place: Place; way: string; ids: string[]; rep: string; diff: string[] };

const out = arg("out", ".cache/combos/conditions.jsonl");
const shard = Number(arg("shard", "0"));
const shards = Number(arg("shards", "1"));
const only = arg("ids", "").split(",").filter(Boolean);
const fieldCards = allCards.filter((c) => c.type !== "operation");
const KEY = "KEY~X";
const nfkc = (s: string) => s.normalize("NFKC");

const put = (cardId: string, place: Place) => (s: GameState): GameState => {
  const p = s.players.player1;
  const card: CardInstance = { instanceId: KEY, cardId, ...(place === "power" ? { faceDown: false } : place === "command" ? { commandHeld: false } : {}) };
  const zone = place === "left" ? "battle" : place === "field" ? "rush" : place;
  // left は最後の 1 体と入れ替える（並びの番号を変えない）。1 体もいなければ足す。
  const cards = place === "left" && p.battle.length > 0 ? [...p.battle.slice(0, -1), card] : place === "command" ? [card, ...p.command.slice(0, 4)] : [...p[zone], card];
  return { ...s, players: { ...s.players, player1: { ...p, [zone]: cards } } };
};

const SKIP = new Set(["log", "definitions", "deck", "hand", "discard", "power", "command", "rush", "battle", "operation", "exile", "rngState", "seed", "players"]);

/** 置き場所と数値に出ない違い（与えられた能力・追加のアタック・「このターン」の印）。盤面の、カードのゾーン以外の中身を平らにして比べる。 */
function marks(r: DriveResult): string[] {
  const s = r.state!;
  const order = new Map<string, string>();
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = s.players[pid];
    for (const z of ["battle", "rush", "command", "power", "hand", "discard", "operation", "deck"] as const) p[z].forEach((c, i) => order.set(c.instanceId, c.instanceId === KEY ? "X" : c.instanceId === r.source ? "A" : `${pid}.${z}${i}`));
  }
  const lines: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (v === null || v === undefined || v === false) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, `${path}[]`));
    if (typeof v === "object") return Object.entries(v).forEach(([k, x]) => (SKIP.has(k) ? undefined : walk(x, `${path}.${order.get(k) ?? k}`)));
    const str = String(v);
    // 盤面ごとに変わる番号は、置き場所の名前に直す。カードの番号（X と無地で必ず違う）は数えない。
    if (/^[A-Z]+\d*-\d+$/.test(str)) return;
    lines.push(`印${path}=${order.get(str) ?? str.replace(/~\d+/g, "~")}`);
  };
  for (const [k, v] of Object.entries(s)) if (!SKIP.has(k)) walk(v, k);
  for (const pid of ["player1", "player2"] as PlayerId[]) walk(s.players[pid], pid);
  return lines;
}

/** 部品 X 自身のもともとの違い（BP 等）を除いた、動きと数値。 */
function signature(r: DriveResult, x: CardDefinition): string[] {
  if (!r.state || !r.start) return [`結果:${r.kind}`];
  const place = (p?: { owner: string; zone: string; held: boolean }) => (p ? `${p.owner === "player1" ? "" : "敵"}${p.zone}${p.held ? "H" : ""}` : "-");
  const sig = movesBetween(r.start, r.state, new Set()).map((m) => `${m.id === KEY ? "X" : m.id === r.source ? "A" : ""}:${place(m.from)}>${place(m.to)}`);
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    const p = r.state.players[pid];
    for (const [i, c] of [...p.battle, ...p.rush].entries()) {
      const def = r.state.definitions[c.cardId]!;
      const who = c.instanceId === KEY ? "X" : c.instanceId === r.source ? "A" : `${pid === "player1" ? "味方" : "敵"}${i}`;
      if (def.type !== "unit") continue;
      const bp = effectiveBp(r.state, pid, c) - (c.instanceId === KEY ? (x.bp ?? 0) : (def.bp ?? 0));
      if (bp !== 0) sig.push(`${who}:BP${bp > 0 ? "+" : ""}${bp}`);
      if (c.instanceId === r.source) sig.push(`${who}:SP${strikeDamageFor(r.state.definitions, c, r.state, pid)}`);
    }
  }
  sig.push(...marks(r));
  sig.push(`結果:${r.kind === "not-offered" ? "使えない" : "使える"}`);
  return sig;
}

const diffOf = (a: string[], b: string[]): string[] => {
  const rest = [...b];
  return a.filter((x) => {
    const i = rest.indexOf(x);
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
};

/** 「…がある」だけの追加条件（state_gate）: 素材をどけた盤面に X を置いて、ラッシュできるようになるか。 */
function opensGate(card: CardDefinition, cardId: string, place: Place): boolean {
  const b = buildRushBoard(card, { commands: "operation", extraPower: 2 });
  const p1 = { ...b.players.player1, rush: [], battle: [], discard: [], operation: [], hand: b.players.player1.hand.slice(0, 1) };
  const me = p1.hand[0]!.instanceId;
  const s = put(cardId, place)({ ...b, players: { player1: p1, player2: { ...b.players.player2, battle: [], rush: [] } } });
  return getLegalActions(s).some((a) => JSON.stringify(a).includes(`"${me}"`));
}

function words(card: CardDefinition): { word: string; wordKind: "name" | "feature"; ids: string[]; reps: CardDefinition[] }[] {
  const text = nfkc(`${card.text ?? ""} ${card.rushAdditionalCondition?.conditionId === "state_gate" ? card.rushAdditionalCondition.text : ""}`);
  const got = [];
  for (const w of new Set([...text.matchAll(/「([^」]+)」/g)].map((m) => m[1]!))) {
    const named = fieldCards.filter((d) => nfkc(d.name) === w);
    if (named.length) got.push({ word: w, wordKind: "name" as const, ids: named.map((d) => d.id), reps: named.slice(0, 1) });
    const featured = fieldCards.filter((d) => (d.features ?? []).includes(w));
    if (featured.length) {
      const reps = (["S", "L"] as const).map((z) => featured.find((d) => d.size === z && d.type === "unit")).filter((d): d is CardDefinition => !!d);
      got.push({ word: w, wordKind: "feature" as const, ids: featured.map((d) => d.id), reps: reps.length ? reps : featured.slice(0, 1) });
    }
  }
  return got;
}

/** 本文に出る特徴・名前を持たない、同じ大きさの無地のカード。 */
function control(card: CardDefinition, rep: CardDefinition): CardDefinition {
  const text = nfkc(card.text ?? "");
  const clean = (d: CardDefinition) => d.type === rep.type && !text.includes(`「${nfkc(d.name)}」`) && !(d.features ?? []).some((f) => text.includes(`「${f}」`));
  const cats = (d: CardDefinition) => JSON.stringify([d.category].flat());
  return plainUnits.find((d) => rep.size === "S" && clean(d) && cats(d) === cats(rep)) ?? fieldCards.find((d) => d.size === rep.size && clean(d) && cats(d) === cats(rep) && !d.rushAdditionalCondition) ?? fieldCards.find((d) => d.size === rep.size && clean(d)) ?? plainUnits.find(clean) ?? plainUnits[0]!;
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, "");
const t0 = performance.now();
const targets = allCards.filter((c, i) => (only.length ? only.includes(c.id) : i % shards === shard));
let errors = 0;
for (const [n, card] of targets.entries()) {
  const ways = new Set(WAYS.filter((w) => mayWorkAt(card, w)));
  const rows: Condition[] = [];
  for (const w of words(card)) {
    for (const rep of w.reps) {
      if (card.rushAdditionalCondition?.conditionId === "state_gate") {
        for (const place of PLACES) {
          if (place === "left") continue;
          try {
            if (opensGate(card, rep.id, place) && !opensGate(card, control(card, rep).id, place)) rows.push({ a: card.id, kind: "condition", word: w.word, wordKind: w.wordKind, place, way: "gate", ids: w.ids, rep: rep.id, diff: ["+ラッシュできる"] });
          } catch {
            errors++;
          }
        }
      }
      const plain = control(card, rep);
      for (const place of PLACES) {
        for (const way of ways) {
          if (place === "left" && way !== "nc" && way !== "attack") continue;
          try {
            const withX = runAllWays(card, "first", put(rep.id, place), () => ({}), new Set([way]));
            const without = runAllWays(card, "first", put(plain.id, place), () => ({}), new Set([way]));
            const sig = (runs: typeof withX, x: CardDefinition) => runs.flatMap((r) => signature(r.outcome, x).map((l) => `${r.way}/${l}`));
            const gained = diffOf(sig(withX, rep), sig(without, plain));
            const lost = diffOf(sig(without, plain), sig(withX, rep));
            if (gained.length + lost.length === 0) continue;
            rows.push({ a: card.id, kind: "condition", word: w.word, wordKind: w.wordKind, place, way, ids: w.ids, rep: rep.id, diff: [...gained.map((g) => `+${g}`), ...lost.map((l) => `-${l}`)].slice(0, 12) });
          } catch {
            errors++;
          }
        }
      }
    }
  }
  if (rows.length) appendFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  if (n % 50 === 0) console.log(`${n}/${targets.length} ${Math.round((performance.now() - t0) / 1000)}s`);
}
console.log(`done ${targets.length} cards, ${Math.round((performance.now() - t0) / 1000)}s, errors ${errors}`);
