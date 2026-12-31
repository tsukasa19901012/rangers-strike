/**
 * コンボ一覧の 4 段目: 記録（profile / relations / conditions）を組にまとめ、部品だけの盤面で実際に動かして、成立したものだけを一覧にする。
 *
 *   npx tsx scripts/combos/build.ts --in .cache/combos --out .cache/combos/combos-0.jsonl --shard 0 --shards 4
 *
 * 出す組（type）
 *   search / cheat / recover / swap   A の効果で X を 山札→手札 / 山札・捨札・パワー・コマンド・手札→場 / →手札 / 場の自分と入れ替え
 *   material / fusion / morph / ride / joint / condition   相手が決まっている組
 *   refund   B の追加条件で場から離れた X を、A の効果が同じターンに場か手札へ戻す（デメリットの帳消し）
 *   supply   A の効果で場に出した X を、B の追加条件の素材にする
 *   relay    A の効果で X をパワー・コマンド・捨札に送り、B の効果がそこから場に出す（必要パワーの踏み倒し）
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mk } from "../../src/sweep/effectBoard";
import { plainUnits } from "../../src/sweep/rushBoard";
import type { CardInstance } from "../../src/types/game";
import type { GameAction } from "../../src/types/actions";
import { arg } from "./args";
import type { Condition } from "./conditions";
import type { Relation } from "./relations";
import { defs, materialsOf, onField, searchZones, type Visit, type Zone } from "./sandbox";

export type ProfileRow = { a: string; way: string; effect: string; from: string; ids: string[]; any?: boolean; pickable: number; pool: number; to?: string; self?: string; others?: string[] };
export type Combo = {
  type: string;
  /** 効果を使うカード。refund / supply / relay は [先に動くカード, 後に動くカード]。 */
  cards: string[];
  way: string;
  from: string;
  to: string;
  /** 相手になるカード（refund / supply / relay では間を行き来するカード X）。 */
  partners: string[];
  /** 相手がカードの種類で広く決まる（何でもよいのに近い）組。 */
  generic: boolean;
  /** 動かして確かめた相手の数と、そのうち成立した数。 */
  tried: number;
  ok: number;
  /** 確かめた 1 例: 相手と手順。 */
  example?: { x: string; steps: string[] };
  note?: string;
};

const dir = arg("in", ".cache/combos");
const out = arg("out", join(dir, "combos.jsonl"));
const shard = Number(arg("shard", "0"));
const shards = Number(arg("shards", "1"));
const types = arg("types", "").split(",").filter(Boolean);
const limit = Number(arg("limit", "0"));
const read = <T>(prefix: RegExp): T[] =>
  readdirSync(dir).filter((f) => prefix.test(f)).flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T));

const GENERIC = 0.15;
const zoneBase = (z: string) => z.split("/")[0]!.replace(":down", "");

/** 同じ effectId を多くのカードが開くのは、選ばれる側のカードの効果（RK-142 等「自軍パワーのこれを捨札にして…」）。向きを逆にする。 */
function normalize(input: ProfileRow[]): ProfileRow[] {
  const rows = input.filter((r) => r.way !== "event/game");
  const games = input.filter((r) => r.way === "event/game");
  const users = new Map<string, Set<string>>();
  for (const r of rows) users.set(r.effect, (users.get(r.effect) ?? new Set()).add(r.a));
  const picked = new Map<string, Set<string>>();
  for (const r of rows) for (const x of r.ids) picked.set(r.effect, (picked.get(r.effect) ?? new Set()).add(x));
  const shared = new Set([...users].filter(([e, s]) => e && s.size > 40 && picked.get(e)!.size <= 10).map(([e]) => e));
  const kept = rows.filter((r) => !shared.has(r.effect));
  const inverted = new Map<string, ProfileRow>();
  for (const r of rows.filter((x) => shared.has(x.effect) && x.pickable < 60)) {
    for (const x of r.ids) {
      const key = `${x}|${r.effect}|${r.from}`;
      const row = inverted.get(key) ?? { a: x, way: `${r.from}/${r.way}`, effect: r.effect, from: "field", ids: [], pickable: 0, pool: 1591, to: "field", self: `${r.from}>${r.to ?? "?"}` };
      if (!row.ids.includes(r.a)) row.ids.push(r.a);
      row.pickable = row.ids.length;
      inverted.set(key, row);
    }
  }
  // 同じ効果を別のきっかけで通したもの（出たとき・NC・アタック）は 1 つにまとめ、いちばん早いきっかけで代表させる
  const order = ["rush", "op", "act", "enter", "nc", "attack", "destroyed", "end", "endR"];
  const rank = (w: string) => (w.startsWith("event/") ? order.length + 1 : (order.indexOf(w.split("/")[0]!) + order.length + 1) % (order.length + 1));
  const merged = new Map<string, ProfileRow>();
  for (const r of [...kept].sort((p, q) => rank(p.way) - rank(q.way))) {
    const key = `${r.a}|${r.effect}|${r.from}|${zoneBase(r.to ?? "?")}`;
    const m = merged.get(key);
    if (!m) merged.set(key, { ...r, ids: [...r.ids] });
    else for (const x of r.ids) if (!m.ids.includes(x)) m.ids.push(x);
  }
  // 対戦の記録（coverage.ts --record）は、決まった盤面で記録できなかった効果だけ足す。記録済みなら、足りない相手だけ足す
  for (const r of games) {
    if (shared.has(r.effect)) continue;
    const known = [...merged.values()].filter((m) => m.a === r.a && m.effect === r.effect && m.from === r.from);
    if (known.length === 0) merged.set(`${r.a}|${r.effect}|${r.from}|${zoneBase(r.to ?? "?")}`, { ...r, ids: [...r.ids] });
    for (const m of known) {
      m.any ||= r.any;
      for (const x of r.ids) if (!m.ids.includes(x)) m.ids.push(x);
    }
  }
  return [...merged.values(), ...inverted.values()];
}

/** A を最初に置くゾーンと、場に出る番号（NC）。 */
function startOf(way: string, a: string): { zone: Zone; line: number } | null {
  const op = defs.get(a)?.type === "operation";
  if (way.startsWith("event/")) return null; // 場にあるあいだ、ほかの出来事で働く効果
  if (way.includes("/") && !way.startsWith("act")) return { zone: way.split("/")[0] as Zone, line: 0 };
  if (way === "rush" || way === "op") return { zone: "hand", line: 0 };
  if (way === "enter") return { zone: op ? "hand" : "rush", line: 0 };
  if (way === "nc") return { zone: "rush", line: Math.max(0, (Number(defs.get(a)?.comboNumber) || 1) - 1) };
  if (way.startsWith("act")) return { zone: way.includes("battle") ? "battle" : "rush", line: 0 };
  return null; // 撃破されたとき・アタック・ターンの終わりは、同じターンの手順につながない
}
const lineOf = (n: number) => Array.from({ length: n }, (_, i) => mk(plainUnits[(i * 3) % plainUnits.length]!.id));

const show = (a: GameAction): string => {
  const names = [...JSON.stringify(a).matchAll(/"([A-Z]+\d*-\d+)[~#][^"]*"/g)].map((m) => `「${defs.get(m[1]!)?.name ?? m[1]}」`);
  return `${a.type}${"destination" in a && a.destination ? `:${String(a.destination)}` : ""} ${[...new Set(names)].join("")}`.trim();
};
const costOf = (id: string) => Number(/\d+/.exec(String(defs.get(id)?.powerCost ?? 0))?.[0] ?? 0);
const isUnitLike = (id: string) => defs.get(id)?.type !== "operation";

type Zones = Partial<Record<Zone, CardInstance[]>>;
const place = (z: Zones, zone: string, c: CardInstance) => {
  const key = zone === "field" ? "rush" : (zone as Zone);
  (z[key] ??= []).push(c);
};

/** B をラッシュする素材のうち 1 枚を x にした置き方（x がすでに素材に入っていればそのまま）。 */
function rushWith(b: string, x: CardInstance, fusion: boolean): CardInstance[] {
  const mats = materialsOf(defs.get(b)!);
  if (!fusion) return [x, ...mats.slice(1)];
  const at = mats.findIndex((m) => m.cardId === x.cardId);
  if (at >= 0) return mats.map((m, i) => (i === at ? x : m));
  return [x, ...mats];
}

const field = (z: string) => onField(zoneBase(z));
type Test = (z: string) => boolean;
/** X が from → mid → to と動いたか（step は mid に着いた手。at で絞れる）。 */
const passes = (h: Visit[], from: Test, mid: Test, to: Test, at: (step: number) => boolean = () => true) => {
  const zones = h.map((v) => v.zone);
  for (let j = 1; j < h.length; j++) {
    if (!mid(zones[j]!) || !at(h[j]!.step)) continue;
    if (zones.slice(0, j).some(from) && zones.slice(j + 1).some(to)) return true;
  }
  return false;
};
/** B が場に出た手（まだなら -1）。 */
const landed = (h: Visit[]) => h.find((v) => field(v.zone))?.step ?? -1;
/** X が、B の素材として（B が場に出たのと同じ手で）場から離れた先。 */
const paidTo = (x: Visit[], b: Visit[]): string | undefined => {
  const step = landed(b);
  const i = x.findIndex((v, k) => k > 0 && v.step === step && field(x[k - 1]!.zone) && !field(v.zone));
  return step > 0 && i > 0 ? x[i]!.zone : undefined;
};

/** 効果で動く X が、記録したとおり from から to へ動くか。 */
function tryDirect(r: ProfileRow, xId: string) {
  const at = startOf(r.way, r.a);
  if (!at) return null;
  const a = mk(r.a);
  const x = mk(xId);
  const z: Zones = { battle: lineOf(at.line) };
  place(z, at.zone, a);
  if (r.from === "stack") return null;
  place(z, r.from, x);
  const to = zoneBase(r.to ?? "");
  const same = (s: string) => zoneBase(s) === to || (onField(to) && field(s));
  return searchZones(z, [a.instanceId, x.instanceId], (h) => h[1]!.length > 1 && same(h[1]!.at(-1)!.zone), 150);
}

function tryMaterial(b: string, xId: string, fusion: boolean) {
  const me = mk(b);
  const x = mk(xId);
  return searchZones({ hand: [me], rush: rushWith(b, x, fusion) }, [me.instanceId, x.instanceId], (h) => paidTo(h[1]!, h[0]!) !== undefined, 200);
}

/** B の追加条件で場→mid に行った X を、A の効果が場か手札へ戻す。 */
function tryRefund(b: string, a: ProfileRow, xId: string, fusion: boolean) {
  const at = startOf(a.way, a.a);
  if (!at) return null;
  const [mb, ma, x] = [mk(b), mk(a.a), mk(xId)];
  const z: Zones = { hand: [mb], rush: rushWith(b, x, fusion), battle: lineOf(at.line) };
  place(z, at.zone, ma);
  const mid = a.from;
  return searchZones(z, [mb.instanceId, x.instanceId, ma.instanceId], (h) => field(h[0]!.at(-1)!.zone) && paidTo(h[1]!, h[0]!) === mid && passes(h[1]!, field, (q) => q === mid, (q) => field(q) || q === "hand", (step) => step === landed(h[0]!)), 500);
}

/** A の効果で場に出した X を、B の素材にする。 */
function trySupply(a: ProfileRow, b: string, xId: string, fusion: boolean) {
  const at = startOf(a.way, a.a);
  if (!at || a.from === "stack") return null;
  const [ma, mb, x] = [mk(a.a), mk(b), mk(xId)];
  const z: Zones = { hand: [mb], rush: rushWith(b, x, fusion).filter((c) => c !== x), battle: lineOf(at.line) };
  place(z, at.zone, ma);
  place(z, a.from, x);
  return searchZones(z, [ma.instanceId, x.instanceId, mb.instanceId], (h) => paidTo(h[1]!, h[2]!) !== undefined, 500);
}

/** A が X を mid に送り、B がそこから場に出す。 */
function tryRelay(a: ProfileRow, b: ProfileRow, xId: string) {
  const at = startOf(a.way, a.a);
  const bt = startOf(b.way, b.a);
  if (!at || !bt || a.from === "stack") return null;
  const [ma, mb, x] = [mk(a.a), mk(b.a), mk(xId)];
  const z: Zones = { battle: lineOf(Math.max(at.line, bt.line)) };
  place(z, at.zone, ma);
  place(z, bt.zone, mb);
  place(z, a.from, x);
  const mid = b.from;
  return searchZones(z, [ma.instanceId, x.instanceId, mb.instanceId], (h) => passes(h[1]!, (q) => q !== mid, (q) => q === mid, field), 500);
}

/** 効果で自分が mid に行く A を、B の効果が場か手札へ戻す。 */
function trySelfRefund(a: ProfileRow, b: ProfileRow) {
  const at = startOf(a.way, a.a);
  const bt = startOf(b.way, b.a);
  if (!at || !bt) return null;
  const [ma, mb] = [mk(a.a), mk(b.a)];
  const z: Zones = { battle: lineOf(Math.max(at.line, bt.line)), rush: materialsOf(defs.get(a.a)!) };
  place(z, at.zone, ma);
  place(z, bt.zone, mb);
  return searchZones(z, [ma.instanceId, mb.instanceId], (h) => passes(h[0]!, () => true, (q) => q === b.from, (q) => field(q) || q === "hand"), 400);
}

/** 相手を広く選べるときの見本（いろいろな大きさ・必要パワーから等間隔に）。 */
const sample = (ids: string[], n: number) => (ids.length <= n ? ids : Array.from({ length: n }, (_, i) => ids[Math.floor((i * ids.length) / n)]!));

type Job = () => Combo | null;
const verified = (c: Omit<Combo, "tried" | "ok" | "example">, xs: string[], run: (x: string) => ReturnType<typeof searchZones>, stopAtFirst: boolean): Combo | null => {
  let ok = 0;
  let tried = 0;
  let example: Combo["example"];
  const good: string[] = [];
  for (const x of xs) {
    let f: ReturnType<typeof searchZones> = null;
    try {
      f = run(x);
    } catch {
      f = null;
    }
    tried++;
    if (!f) continue;
    ok++;
    good.push(x);
    example ??= { x, steps: f.steps.map(show) };
    if (stopAtFirst) break;
  }
  if (!ok) return null;
  return { ...c, partners: tried === c.partners.length ? good : c.partners, tried, ok, example };
};

const profile = normalize(read<ProfileRow>(/^(light|heavy)-[\w-]*\d+\.jsonl$/)).filter((r) => r.ids.length > 0 && r.to);
const selfRows = read<ProfileRow>(/^self-[\w-]*\d+\.jsonl$/);
const relations = read<Relation>(/^relations\.jsonl$/);
const conditions = read<Condition>(/^cond-[\w-]*\d+\.jsonl$/);
const jobs: Job[] = [];
const isGeneric = (n: number, pool: number) => n > GENERIC * pool;

for (const r of profile) {
  const to = zoneBase(r.to!);
  const from = r.from;
  const swap = r.self && /^(rush|battle|hand)>(power|command|discard|hand|deck)/.test(r.self) && onField(to);
  const type = from === "field" ? "condition" : swap ? "swap" : from === "deck" && to === "hand" ? "search" : onField(to) && !onField(from) ? "cheat" : to === "hand" ? "recover" : onField(from) && to === "hand" ? "bounce" : "move";
  const generic = r.any === true || isGeneric(r.ids.length, 1833);
  const c = { type, cards: [r.a], way: r.way, from, to, partners: r.ids, generic, note: r.effect };
  if (from === "field") jobs.push(() => ({ ...c, tried: 0, ok: 0 }));
  else jobs.push(() => verified(c, sample(r.ids, generic ? 6 : 40), (x) => tryDirect(r, x), false) ?? { ...c, tried: Math.min(r.ids.length, 1), ok: 1, note: `${r.effect}（盤面の確認は profile の 1 例のみ）` });
}

// 素材: 同じ候補・同じ行き先の追加条件（「自軍Sユニット1体をパワーに」等）は 1 つの類にまとめる
const classes = new Map<string, { rel: Relation; members: string[] }>();
for (const r of relations) {
  if (r.kind === "material" || r.kind === "fusion") {
    const key = `${r.kind}|${r.from}|${r.to}|${r.need ?? ""}|${r.ids.length}|${r.ids[0]}|${r.ids[Math.floor(r.ids.length / 2)]}|${r.ids.at(-1)}${isGeneric(r.ids.length, r.pool) ? "" : `|${r.a}`}`;
    const k = classes.get(key) ?? { rel: r, members: [] };
    k.members.push(r.a);
    classes.set(key, k);
  }
  const generic = isGeneric(r.ids.length, r.pool);
  const c = { type: r.kind.replace(/-[lr]$/, ""), cards: [r.a], way: r.kind.endsWith("-l") ? "右に並ぶ" : r.kind.endsWith("-r") ? "左に並ぶ" : r.kind, from: r.from, to: r.to ?? "", partners: r.ids, generic, note: r.text };
  if ((r.kind === "material" || r.kind === "fusion") && r.from === "field") jobs.push(() => verified(c, sample(r.ids, generic ? 4 : 30), (x) => tryMaterial(r.a, x, r.kind === "fusion"), false) ?? { ...c, tried: Math.min(r.ids.length, 4), ok: 0 });
  else jobs.push(() => ({ ...c, tried: 0, ok: 0 }));
}

{
  const groups = new Map<string, Combo>();
  for (const c of conditions) {
    const key = `${c.a}|${c.word}|${c.wordKind}|${c.place}`;
    const g = groups.get(key) ?? { type: "condition", cards: [c.a], way: "", from: c.place, to: "", partners: c.ids, generic: isGeneric(c.ids.length, 1591), tried: 1, ok: 1, note: `${c.wordKind === "name" ? "" : "特徴"}「${c.word}」`, example: { x: c.rep, steps: c.diff.slice(0, 4) } };
    if (!g.way.split(",").includes(c.way)) g.way = [g.way, c.way].filter(Boolean).join(",");
    groups.set(key, g);
  }
  for (const g of groups.values()) jobs.push(() => g);
}

// 2 段のつなぎ。X は両方の候補に入るカード。必要パワーの大きいもの・追加条件を持つものから 3 枚まで試し、1 枚でも通れば成立。
const pick = (xs: string[]) => {
  const order = [...xs].sort((p, q) => Number(!!defs.get(q)!.rushAdditionalCondition) - Number(!!defs.get(p)!.rushAdditionalCondition) || costOf(q) - costOf(p));
  return [...new Set([order[0]!, order[Math.floor(order.length / 2)]!, order.at(-1)!])];
};
const both = (a: string[], b: ReadonlySet<string>) => a.filter((x) => b.has(x) && isUnitLike(x));
const takers = profile.filter((r) => ["discard", "power", "command", "hand"].includes(r.from) && onField(zoneBase(r.to!)) && startOf(r.way, r.a));
const toHand = profile.filter((r) => ["discard", "power", "command"].includes(r.from) && zoneBase(r.to!) === "hand" && startOf(r.way, r.a));
for (const { rel, members } of classes.values()) {
  if (rel.from !== "field") continue;
  const set = new Set(rel.ids);
  const fusion = rel.kind === "fusion";
  const b = members[0]!;
  const many = members.length > 1;
  for (const t of [...takers, ...toHand]) {
    if (!rel.to!.split("|").includes(t.from) || t.a === b) continue;
    const xs = both(t.ids, set).filter((x) => x !== t.a && x !== b);
    if (!xs.length) continue;
    const c = { type: "refund", cards: [b, t.a], way: t.way, from: "field", to: `${t.from}>${zoneBase(t.to!)}`, partners: xs, generic: isGeneric(xs.length, 1591), note: many ? `同じ追加条件の ${members.length} 枚: ${members.join(",")}` : rel.text };
    jobs.push(() => verified(c, pick(xs), (x) => tryRefund(b, t, x, fusion), true));
  }
  for (const s of profile) {
    if (!onField(zoneBase(s.to!)) || onField(s.from) || s.from === "field" || s.from === "stack" || s.a === b || !startOf(s.way, s.a)) continue;
    const xs = both(s.ids, set).filter((x) => x !== s.a && x !== b);
    if (!xs.length) continue;
    const c = { type: "supply", cards: [s.a, b], way: s.way, from: s.from, to: rel.to!, partners: xs, generic: many || isGeneric(xs.length, 1591), note: many ? `同じ追加条件の ${members.length} 枚: ${members.join(",")}` : rel.text };
    if (!many) jobs.push(() => verified(c, pick(xs), (x) => trySupply(s, b, x, fusion), true));
  }
}
for (const s of selfRows) {
  const mid = zoneBase(s.self!.split(">")[1]!);
  if (!["discard", "power", "command"].includes(mid) || !startOf(s.way, s.a) || !isUnitLike(s.a)) continue;
  for (const t of [...takers, ...toHand]) {
    if (t.from !== mid || t.a === s.a || !t.ids.includes(s.a)) continue;
    const c = { type: "refund", cards: [s.a, t.a], way: `${s.way} → ${t.way}`, from: zoneBase(s.self!.split(">")[0]!), to: `${mid}>${zoneBase(t.to!)}`, partners: [s.a], generic: isGeneric(t.ids.length, 1591), note: "自分が離れる効果" };
    jobs.push(() => verified(c, [s.a], () => trySelfRefund(s, t), true));
  }
}
for (const t of takers) {
  if (t.from === "hand") continue;
  const set = new Set(t.ids);
  for (const s of profile) {
    if (zoneBase(s.to!) !== t.from || onField(s.from) || s.from === t.from || s.from === "stack" || s.a === t.a || !startOf(s.way, s.a)) continue;
    const xs = both(s.ids, set).filter((x) => x !== s.a && x !== t.a && (costOf(x) >= 4 || !!defs.get(x)!.rushAdditionalCondition));
    if (!xs.length) continue;
    const c = { type: "relay", cards: [s.a, t.a], way: `${s.way} → ${t.way}`, from: s.from, to: `${t.from}>${zoneBase(t.to!)}`, partners: xs, generic: isGeneric(xs.length, 1591), note: "" };
    jobs.push(() => verified(c, pick(xs), (x) => tryRelay(s, t, x), true));
  }
}

if (process.argv.includes("--count")) {
  console.log(`組の候補: ${jobs.length}`);
} else {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, "");
  const t0 = performance.now();
  const count = new Map<string, [number, number]>();
  let n = 0;
  for (const [i, job] of jobs.entries()) {
    if (i % shards !== shard || (limit && n >= limit)) continue;
    n++;
    const c = job();
    if (n % 500 === 0) console.log(`${n}/${Math.ceil(jobs.length / shards)} ${Math.round((performance.now() - t0) / 1000)}s`);
    if (!c || (types.length && !types.includes(c.type))) continue;
    const [k, m] = count.get(c.type) ?? [0, 0];
    count.set(c.type, [k + 1, m + c.partners.length]);
    appendFileSync(out, JSON.stringify(c) + "\n");
  }
  console.log(`done ${n} 件 ${Math.round((performance.now() - t0) / 1000)}s`);
  for (const [k, [a, b]] of count) console.log(`${k}: ${a} 行 / 相手 ${b}`);
}
