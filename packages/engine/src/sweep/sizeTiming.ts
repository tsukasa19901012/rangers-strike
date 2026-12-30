/**
 * 1つの操作の中で場のユニットのサイズが変わるとき、そのあとの処理が変わったあとのサイズを見るか — 全カードの比較（sizeTimingAllCards*.test.ts）。
 *
 * ?s=KNFJqY3M（2026-12-29 報告）の横展開。「自分か相手のLユニットがあれば、これはLユニットになる」（RS-558 ガンマジン等）のように場の状況で
 * 決まるサイズは、場のカードに書いておく（rules/sizeSync.ts）。書き直しがいちばん外側の操作の後だけだと、同じ操作の中で開く選択・誘発・
 * 出方の判定が、変わる前のサイズを見る。
 *
 * やり方: そのユニット（COND）を両軍に置いた盤面 A と、同じ場所に「印刷で、変わったあとのサイズを持つ」ユニットを置いた盤面 B を、同じ手で進める。
 *   arrive: 場に L ユニットがない盤面で始める。B は印刷 L。L ユニットが場にいる間は、A も B も同じになるはず。
 *   leave:  敵軍に L ユニットが1体だけいる盤面で始める。B は印刷 S。L ユニットがいなくなったあとは、同じになるはず。
 * 条件を満たす前（arrive なら L ユニットが出る前）に違いが出た組は、サイズが実際に違うので比べない（skipped に数える）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { effectiveBp, unitOnlySize } from "../core/catalog";
import { isLargeUnitOnField } from "../rules/unitNow";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { runAllWays, type Way } from "./allTriggers";
import { mk, ownTurnBoard, type ChoicePolicy, type Probe, type Tweak } from "./effectBoard";

export type Direction = "arrive" | "leave";
const COND = "TWIN-COND";
const COND_TEXT = "※自分か相手のLユニットがあれば、これはLユニットになる。";
const PLAYERS = ["player1", "player2"] as const;

const condDef = (size: "S" | "L", text: string): CardDefinition =>
  ({ id: COND, name: COND, type: "unit", size, category: ["OT", "ET", "MA", "WB", "DA"], bp: 3000, sp: undefined, powerCost: 3, features: ["メカ", "人型", "男", "仮面ライダー", "怪人"], text, rarity: "N", expansion: "twin" }) as unknown as CardDefinition;
/** 1体だけの L ユニット。撃破・手札に戻す等の条件（BP・必要パワー・特徴・カテゴリ）に当たりやすくする。 */
const BIG = "TWIN-BIG";
const bigDef = { ...condDef("L", ""), id: BIG, name: BIG, bp: 2000, powerCost: 2, features: ["メカ", "人型", "男", "女", "仮面ライダー", "怪人", "ドラゴン", "航空機", "改造人間"] } as CardDefinition;
const definitionsOf = new Map<string, GameState["definitions"]>();
function withCond(definitions: GameState["definitions"], direction: Direction, side: "A" | "B"): GameState["definitions"] {
  const key = `${direction}${side}`;
  let d = definitionsOf.get(key);
  if (!d) definitionsOf.set(key, (d = { ...definitions, [BIG]: bigDef, [COND]: side === "A" ? condDef("S", COND_TEXT) : condDef(direction === "arrive" ? "L" : "S", "") }));
  return d;
}

const isL = (s: GameState, c: CardInstance) => c.cardId !== COND && isLargeUnitOnField(s, c);
const hasL = (s: GameState) => PLAYERS.some((p) => [...s.players[p].rush, ...s.players[p].battle].some((c) => isL(s, c)));

/** 場に L ユニットを置かない（leave は敵軍バトルエリアの先頭に1体だけ置く）。COND を両軍に置く。 */
export function tweakFor(direction: Direction, side: "A" | "B", self: string): Tweak {
  return (s) => {
    const definitions = withCond(s.definitions, direction, side);
    const keep = (cards: GameState["players"]["player1"]["rush"]) => cards.filter((c) => c.cardId === self || !isL(s, c));
    const p1 = s.players.player1;
    const p2 = s.players.player2;
    const cond = (tag: string) => mk(COND, { instanceId: `cond-${tag}` });
    const large = direction === "leave" ? [mk(BIG, { instanceId: "large" })] : [];
    return settle({
      ...s,
      definitions,
      players: {
        player1: { ...p1, rush: [...keep(p1.rush), cond("or")], battle: keep(p1.battle) },
        player2: { ...p2, rush: [cond("er"), ...keep(p2.rush)], battle: [...large, cond("eb"), ...keep(p2.battle).slice(0, direction === "leave" ? 1 : 4)] },
      },
    });
  };
}
// 始めの盤面のサイズを合わせる（いまの版の後処理を通した盤面と同じ形にする）。
let settle: (s: GameState) => GameState = (s) => s;
export function useSettle(f: (s: GameState) => GameState): void {
  settle = f;
}

/** met: 比べる条件を満たしているか／action: この盤面にした手／view: 比べるもの全部／start: この手を打つ前の盤面のカードの場所。 */
type Snap = { met: boolean; action: string; view: string; start: string };

const ZONES = ["rush", "battle", "hand", "command", "power", "discard", "deck"] as const;
const named = (a: GameAction, ids: Map<string, string>): string => JSON.stringify(a).replace(/"([^"]*)"/g, (_, id: string) => `"${ids.get(id) ?? id}"`);

const places = (s: GameState, ids: Map<string, string>): string =>
  PLAYERS.flatMap((p) => ZONES.map((z) => `${p}.${z}:${s.players[p][z].map((c) => (ids.get(c.instanceId) ?? c.instanceId) + (c.commandHeld ? "h" : "")).join(",")}`)).join("\n");

/** その時点の盤面のうち、比べるもの（カードの場所・サイズ・BP・開いている選択の候補・合法手）。 */
function snap(s: GameState, ids: Map<string, string>): string {
  const n = (id: string) => ids.get(id) ?? id;
  const out: string[] = places(s, ids).split("\n");
  for (const p of PLAYERS) {
    const pl = s.players[p];
    for (const c of [...pl.rush, ...pl.battle]) out.push(`${n(c.instanceId)}=${unitOnlySize(s.definitions, c)}/${effectiveBp(s, p, c)}`);
  }
  const c = s.pendingEffectChoice;
  if (c) out.push(`choice ${c.playerId} ${c.effectId} ${c.kind} ${[...c.validInstanceIds].map(n).join(",")}`);
  const pending = Object.entries(s).filter(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0)).map(([k]) => k);
  out.push(`pending ${pending.join(",")}`);
  const acts = getLegalActions(s).map((a) => named(a, ids));
  out.push(`acts ${acts.sort().join("\n")}`);
  return out.join("\n");
}

/** 盤面のカードの並びの番号（盤面を作るたびに通し番号が進むので、始めの場所で比べる）。 */
function indexIds(t: GameState): Map<string, string> {
  const ids = new Map<string, string>();
  for (const p of PLAYERS) {
    const pl = t.players[p];
    for (const z of ["rush", "battle", "hand", "command", "power", "discard", "deck", "operation"] as const) for (const [i, c] of pl[z].entries()) ids.set(c.instanceId, `${p}.${z}${i}:${c.cardId}`);
  }
  return ids;
}

function trace(card: CardDefinition, direction: Direction, side: "A" | "B", policy: ChoicePolicy, only?: ReadonlySet<Way>): Map<string, Snap[]> {
  const out = new Map<string, Snap[]>();
  let nth = 0;
  const base = tweakFor(direction, side, card.id);
  let ids = new Map<string, string>();
  const tweak: Tweak = (s) => {
    const t = base(s);
    ids = indexIds(t);
    return t;
  };
  const probe = (way: string): Probe => {
    const snaps: Snap[] = [];
    out.set(`${way}#${nth++}`, snaps);
    return {
      // 1体だけの L ユニットを選べる選択では、それを選ぶ（場からいなくなるように）。
      pick: direction === "leave" ? (_s, actions, actor) => (actor === "player1" ? actions.find((a) => JSON.stringify(a).includes('"large"')) : undefined) : undefined,
      afterAction: (start, after, action) => {
        snaps.push({ met: direction === "arrive" ? hasL(after) : !hasL(after), action: named(action, ids), view: snap(after, ids), start: places(start, ids) });
      },
    };
  };
  runAllWays(card, policy, tweak, probe, only);
  return out;
}

export type TimingReport = { compared: number; skipped: number; diffs: string[] };

/** card を全部のきっかけで進め、条件を満たしている間の盤面が A と B で同じかを比べる。 */
export function compareSizeTiming(card: CardDefinition, direction: Direction, policy: ChoicePolicy = "first", only?: ReadonlySet<Way>): TimingReport {
  const report: TimingReport = { compared: 0, skipped: 0, diffs: [] };
  // L ユニット自身の「出たとき」等は、その L ユニットが場にいる間の処理なので、いなくなったあとの盤面では比べられない。
  if (direction === "leave" && card.type === "unit" && card.size === "L") return report;
  const a = trace(card, direction, "A", policy, only);
  const b = trace(card, direction, "B", policy, only);
  // leave: L ユニットを選ぶ選択は、候補が1体なら開かずに決まることがあるので、いなくなった盤面どうしをそろえて比べる。
  const from = (snaps: Snap[]) => (direction === "leave" ? snaps.slice(Math.max(0, snaps.findIndex((x) => x.met))) : snaps);
  // いなくなるまでの手のうち、L ユニットを選ぶほかの手が違えば、サイズの違いで別のカードを選んだので比べられない。
  // 比べ始める前に進めた分（アタックのために先にバトルエリアに出した等）の盤面も、始めの手に含めて見る。
  // L ユニットがいる間に、選ぶ手なしで動いたカード（「…Sユニットをすべて撃破する」等）が違うときも比べられない。
  const before = (snaps: Snap[]) => (snaps.find((x) => x.met)?.start ?? "") + snaps.slice(0, snaps.findIndex((x) => x.met) + 1).map((x) => x.action).filter((x) => !x.includes('"large"')).join("\n");
  for (const [way, sa] of a) {
    const sb = b.get(way) ?? [];
    if (direction === "leave" ? before(sa) !== before(sb) : sa[0]?.start !== sb[0]?.start) {
      report.skipped++;
      continue;
    }
    compareSnaps(`${card.id} ${card.name} ${way}`, from(sa), from(sb), report, direction === "leave");
  }
  return report;
}

function compareSnaps(label: string, sa: Snap[], sb: Snap[], report: TimingReport, aligned = false): void {
  for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
    const x = sa[i];
    const y = sb[i];
    if (!x || !y || x.met !== y.met) {
      if (sa.slice(0, i).some((q) => q.met)) report.diffs.push(`${label} ${i + 1}手目: 進み方が違う`);
      else report.skipped++;
      break;
    }
    // 条件を満たす前の盤面で、サイズの違いで別の手を選んだ（L ユニットを出す追加条件の素材など）組は、このあとを比べられない。
    if (!aligned && x.action !== y.action && !sa.slice(0, i).some((q) => q.met)) {
      report.skipped++;
      break;
    }
    if (!x.met) continue;
    report.compared++;
    if (x.view === y.view) continue;
    const la = x.view.split("\n");
    const lb = y.view.split("\n");
    const at = la.findIndex((l, k) => l !== lb[k]);
    report.diffs.push(`${label} ${i + 1}手目: 「${(la[at] ?? "").slice(0, 160)}」 のはずが 「${(lb[at] ?? "").slice(0, 160)}」`);
    break;
  }
}

/** 見張るカード（observer）を場・常駐・手札に置いて、ほかのカードの行動に反応させる。 */
export type Event =
  /** 場に L ユニットがいないところへ、相手（または自分）が L ユニットをラッシュする。 */
  | "bigRushed"
  /** L ユニットがいるところへ、条件つきのユニットをラッシュする（ラッシュした時点で L ユニット）。 */
  | "condRushed"
  /** 条件つきのユニットがバトルエリアに出る。 */
  | "condEntered"
  /** 1体だけの L ユニットが、敵軍の効果で撃破される。 */
  | "bigDestroyed"
  /** L ユニットがいるまま、ターンが終わって相手のターンになる（「このターン」の効果が消えるとき）。 */
  | "turnChanged";
export const EVENTS: Event[] = ["bigRushed", "condRushed", "condEntered", "bigDestroyed", "turnChanged"];

/** 敵軍Lユニットを1体選んで撃破するオペレーション（パワーバズーカ）。 */
const BAZOOKA = "RS-009";

function eventBoard(observer: CardDefinition, owner: "player1" | "player2", event: Event, side: "A" | "B"): GameState {
  const b0 = ownTurnBoard(event === "condEntered" || event === "turnChanged" ? "battle" : "rush", {}, 8);
  const direction: Direction = event === "bigDestroyed" ? "leave" : "arrive";
  const small = (cards: CardInstance[], n: number) => cards.filter((c) => !isL(b0, c)).slice(0, n);
  const big = (instanceId: string) => mk(BIG, { instanceId });
  const cond = (instanceId: string) => mk(COND, { instanceId });
  const s: GameState = { ...b0, definitions: withCond(b0.definitions, direction, side) };
  const watch = { rush: [] as CardInstance[], battle: [] as CardInstance[], operation: [] as CardInstance[], hand: [] as CardInstance[] };
  if (observer.type === "operation") {
    watch.operation.push(mk(observer.id, { instanceId: "obs-o" }));
    watch.hand.push(mk(observer.id, { instanceId: "obs-h" }));
  } else {
    watch.rush.push(mk(observer.id, { instanceId: "obs-r" }));
    watch.battle.push(mk(observer.id, { instanceId: "obs-b" }));
  }
  const none = { rush: [], battle: [], operation: [], hand: [] };
  const w1 = owner === "player1" ? watch : none;
  const w2 = owner === "player2" ? watch : none;
  const p1 = s.players.player1;
  const p2 = s.players.player2;
  const actor = event === "bigRushed" ? [big("big")] : event === "condRushed" ? [cond("actor")] : event === "bigDestroyed" ? [mk(BAZOOKA, { instanceId: "actor" })] : [];
  return settle({
    ...s,
    players: {
      player1: {
        ...p1,
        hand: [...actor, ...w1.hand],
        rush: [...(event === "condEntered" ? [cond("actor")] : []), ...w1.rush, ...small(p1.rush, 2)],
        battle: [...w1.battle, ...small(p1.battle, 1)],
        operation: w1.operation,
        discard: p1.discard,
      },
      player2: {
        ...p2,
        hand: [...w2.hand, ...p2.hand.slice(0, 2)],
        rush: [...(event === "condRushed" || event === "condEntered" || event === "turnChanged" ? [big("large")] : []), cond("er"), ...w2.rush, ...small(p2.rush, 1)],
        battle: [...(event === "bigDestroyed" ? [big("large")] : []), ...w2.battle, ...small(p2.battle, 2)],
        operation: w2.operation,
        command: p2.command.map((c) => ({ ...c, commandHeld: false })),
      },
    },
  });
}

/** 見張るカードを置いて event を起こし、反応の窓・選択を順に進めながら比べる。 */
export function compareObserver(observer: CardDefinition, owner: "player1" | "player2", event: Event): TimingReport {
  const report: TimingReport = { compared: 0, skipped: 0, diffs: [] };
  // 見張るカード自身が L ユニットなら、場にいる間はずっと条件を満たす。
  if (observer.type === "unit" && observer.size === "L") return report;
  const run = (side: "A" | "B"): Snap[] => {
    let s = eventBoard(observer, owner, event, side);
    const ids = indexIds(s);
    const snaps: Snap[] = [];
    const note = (start: GameState, after: GameState, action: GameAction) => snaps.push({ start: places(start, ids), met: event === "bigDestroyed" ? !hasL(after) : hasL(after), action: named(action, ids), view: snap(after, ids) });
    const turn = s.turn;
    const actorId = event === "bigRushed" ? "big" : "actor";
    const first = getLegalActions(s).find((a) =>
      event === "turnChanged"
        ? a.type === "end_phase"
        : event === "condEntered"
        ? (a.type === "move_to_battle" && a.instanceId === actorId) || (a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === actorId)
        : JSON.stringify(a).includes(`"${actorId}"`),
    );
    if (!first) return snaps;
    const r0 = applyAction(s, first);
    if (!r0.ok) return snaps;
    note(s, r0.state, first);
    s = r0.state;
    for (let step = 0; step < 25; step++) {
      const waiting = Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));
      // turnChanged は、選択が無い間はフェイズを終えて、相手のラッシュフェイズまで進む。
      if (!waiting && (event !== "turnChanged" || (s.turn !== turn && s.phase === "rush") || s.winner)) break;
      const who = getActionPlayerId(s);
      const actions = getLegalActions(s).filter((a) => a.playerId === who && !/cancel|end_turn/.test(a.type) && (!waiting || a.type !== "end_phase"));
      const use = actions.filter((a) => !/^skip_|^pass_|decline/.test(a.type));
      const pass = waiting ? undefined : (actions.find((a) => a.type === "end_phase") ?? actions.find((a) => /^skip_|^pass_/.test(a.type)));
      const next = pass ?? (event === "bigDestroyed" ? use.find((a) => JSON.stringify(a).includes('"large"')) : undefined) ?? use[0] ?? actions[0];
      if (!next) break;
      const r = applyAction(s, next);
      if (!r.ok) break;
      note(s, r.state, next);
      s = r.state;
    }
    return snaps;
  };
  compareSnaps(`${observer.id} ${observer.name}（${owner === "player1" ? "行動する側" : "相手側"}）${event}`, run("A"), run("B"), report);
  return report;
}
