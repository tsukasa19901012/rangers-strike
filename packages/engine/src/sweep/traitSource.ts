/**
 * 「印刷で持つ」と「効果で得た」を比べる確認（traitSourceXg.test.ts）の盤面と進め方。
 *
 * 文面に「本来の」と無い「特徴「○」を持つ」「○○を持つコマンド」「Lユニット」「BP4000以下」は、効果で変わったいまの値で見る。
 * そこで、そのカードの文面に出る特徴・カテゴリ・サイズ・BP を持つカードを両軍に並べた盤面を2つ作る。
 *   A: その性質を印刷で持つ　B: 印刷では持たず、効果で得ている（RS-206・RS-524・XG6-060・RS-255 等と同じ記録）
 * 2つの盤面は instanceId もカード ID も同じなので、同じ手を打てば、合法手・選択の候補・BP・SP・結果が最後まで同じになるはず。
 * 違えば、そのカードの処理が印刷の値を見ている。
 *
 * SP は2通り: spLeave は「SP1になる」（場を離れるまで。spUntilLeave）、spMod は「SP+1」（spModifier）で得たもの（2026-12-15 #164）。
 * twin は同じ盤面を「同じカードが2枚ずつ」と「中身は同じで番号が違うカード」で比べる。選んだ1枚だけに働く効果が、カード番号で
 * 探してもう1枚にも働いていたら違いが出る（2026-12-15 #178・#184）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { effectiveBp } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { KIRIGAKURE_RULE_ID, addTurnFeatureModifier } from "../rules/addedFeatures";
import { addSet8Category } from "../rules/legend1/set8TurnGrants";
import { strikeDamageFor } from "../rules/combo";
import { XG6_CANDROID_RULE_ID } from "../rules/xg6/xg6Fields";
import { addTurnRuleModifier } from "../core/scopedModifiers";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { all, base } from "./rushBoard";

export type Trait = "features" | "category" | "size" | "bp" | "spLeave" | "spMod" | "twin";
export type Diff = { where: string; what: string; printed: unknown; granted: unknown };

const CATS = ["OT", "ET", "MA", "WB", "DA"];
/** 条件に使われない値（B の盤面で印刷しておく値）。 */
const HIDDEN_BP = 60000;
const SPS = [1, 0, 2, 1, 3];

type Carrier = { id: string; def: CardDefinition; hidden: CardDefinition };

/** 文面に出る特徴（「特徴「○」」「特徴に「○」「△」」等の 「」の中。カード名も混ざるが、余分な特徴になるだけで害はない）。 */
export function featuresIn(text: string): string[] {
  const known = knownFeatures();
  return [...new Set([...text.matchAll(/「([^「」]+)」/g)].map((m) => m[1]!).filter((f) => known.has(f)))];
}
let known: Set<string> | undefined;
const knownFeatures = () => (known ??= new Set(all.flatMap((d) => d.features ?? [])));
const categoriesIn = (text: string) => CATS.filter((c) => text.includes(c));
const bpLimitsIn = (text: string) => [...new Set([...text.matchAll(/BP(\d{4,5})(?:以下|以上)/g)].map((m) => Number(m[1])))];

const isSp = (trait: Trait) => trait === "spLeave" || trait === "spMod";
/** B の盤面で印刷しておく、条件に使われない値。 */
function hiddenPrint(trait: Trait, def: CardDefinition): Partial<Record<keyof CardDefinition, unknown>> {
  switch (trait) {
    case "features":
      return { features: [] };
    case "category":
      return { category: [] };
    case "size":
      return { size: def.size === "S" ? "L" : "S" };
    case "bp":
      return { bp: HIDDEN_BP };
    case "spLeave":
    case "spMod":
      return { sp: 0 };
    case "twin":
      return {};
  }
}

function makeCarriers(card: CardDefinition, trait: Trait): Carrier[] {
  const text = card.text ?? "";
  const features = featuresIn(text);
  const cats = categoriesIn(text);
  const limits = bpLimitsIn(text);
  const bps = limits.length > 0 ? limits.flatMap((b) => [b, b + 1000]) : [1500, 3000];
  const out: Carrier[] = [];
  const add = (over: Partial<Record<keyof CardDefinition, unknown>>) => {
    const i = out.length;
    const def = { id: `SRC-${trait}-${card.id}-${i}`, name: `SRC-${i}`, type: "unit", size: "S", category: cats[i % (cats.length || 1)] ?? "WB", bp: bps[i % bps.length], sp: isSp(trait) ? SPS[i % SPS.length] : 1, powerCost: 1 + (i % 3), features: ["見張り用"], text: "", rarity: "N", expansion: "src", ...over } as unknown as CardDefinition;
    const hidden = { ...def, ...hiddenPrint(trait, def) } as unknown as CardDefinition;
    out.push({ id: def.id, def, hidden });
  };
  for (const f of features.length > 0 ? features : ["見張り用"]) {
    add({ features: [f] });
    add({ features: [f], size: /Mユニット/.test(text) ? "M" : "L" });
  }
  add({ features: [...features, "メカ", "人型"], category: cats.length > 1 ? cats : "WB" });
  if (cats.length > 1) add({ category: cats, size: "L", features });
  add({ size: "M", features });
  return out;
}

/** 効果で得た記録を付ける。場のカードだけ（コマンドはカテゴリだけ）。 */
function grant(s: GameState, carriers: Carrier[], trait: Trait): GameState {
  const byId = new Map(carriers.map((c) => [c.id, c.def]));
  const definitions: GameState["definitions"] = { ...s.definitions, ...Object.fromEntries(carriers.map((c) => [c.id, c.hidden])) };
  const players = { ...s.players };
  for (const pid of ["player1", "player2"] as const) {
    let p = players[pid];
    const mapField = (f: (c: CardInstance, d: CardDefinition) => CardInstance) => {
      const go = (c: CardInstance) => (byId.has(c.cardId) ? f(c, byId.get(c.cardId)!) : c);
      p = { ...p, battle: p.battle.map(go), rush: p.rush.map(go) };
    };
    if (trait === "size") mapField((c, d) => ({ ...c, sizeOverride: d.size as never }));
    if (trait === "spLeave") mapField((c, d) => ({ ...c, spUntilLeave: d.sp as never }));
    if (trait === "spMod") mapField((c, d) => ({ ...c, spModifier: d.sp as number }));
    if (trait === "bp") mapField((c, d) => ({ ...c, bpModifier: (d.bp as number) - HIDDEN_BP }));
    for (const c of [...p.battle, ...p.rush]) {
      const d = byId.get(c.cardId);
      if (!d) continue;
      if (trait === "features") p = addTurnFeatureModifier(p, KIRIGAKURE_RULE_ID, { instanceId: c.instanceId, features: d.features ?? [] }, "RS-206");
      if (trait === "category") for (const cat of [d.category].flat()) p = addSet8Category(p, c.instanceId, cat as never, "RS-524");
    }
    if (trait === "category") {
      for (const c of p.command) {
        const d = byId.get(c.cardId);
        for (const cat of d ? [d.category].flat() : []) p = addTurnRuleModifier(p, XG6_CANDROID_RULE_ID, { sourceCardId: "XG6-060", payload: { cardId: c.cardId, instanceId: c.instanceId, category: cat } });
      }
    }
    if (trait === "twin") {
      // どのゾーンのカードも、中身が同じで番号だけ違うカードにする。
      const renumber = (c: CardInstance): CardInstance => {
        if (!byId.has(c.cardId.replace(/-off$/, ""))) return c;
        const id = `${c.cardId}-${c.instanceId}`;
        definitions[id] = { ...s.definitions[c.cardId]!, id };
        return { ...c, cardId: id };
      };
      p = { ...p, battle: p.battle.map(renumber), rush: p.rush.map(renumber), power: p.power.map(renumber), hand: p.hand.map(renumber), discard: p.discard.map(renumber), deck: p.deck.map(renumber) };
    }
    players[pid] = p;
  }
  return { ...s, definitions, players };
}

/** 場とコマンド以外に置くカード（どちらの盤面でも印刷のまま）。 */
type Zones = Partial<GameState["players"]["player1"]>;

function board(card: CardDefinition, carriers: Carrier[], trait: Trait, me: Zones, foe: Zones, phase: GameState["phase"], active: PlayerId = "player1"): [GameState, GameState] {
  // 山札・手札・捨札・パワーは別のカード ID（印刷のまま）で置く。
  const off: Record<string, CardDefinition> = Object.fromEntries(carriers.map((c) => [`${c.id}-off`, { ...c.def, id: `${c.id}-off` }]));
  const offIds = Object.keys(off);
  const pile = (tag: string, n: number, at: Partial<CardInstance> = {}) => Array.from({ length: n }, (_, i) => ({ instanceId: `${tag}${i}`, cardId: offIds[i % offIds.length]!, ...at }));
  const player = (pid: PlayerId, z: Zones) => ({
    ...base.players[pid],
    battle: [], rush: [], operation: [], exile: [], modifiers: [], damage: 0,
    hand: pile(`${pid}-h`, 3),
    deck: pile(`${pid}-d`, 12),
    discard: pile(`${pid}-x`, 6),
    power: pile(`${pid}-p`, 9, { faceDown: false }),
    command: [],
    hasChargedThisTurn: true,
    ...z,
  });
  const s = {
    ...base,
    turn: 5,
    phase,
    activePlayer: active,
    log: [],
    definitions: { ...base.definitions, ...off, ...Object.fromEntries(carriers.map((c) => [c.id, c.def])) },
    players: { player1: player("player1", me), player2: player("player2", foe) },
  } as unknown as GameState;
  return [s, grant(s, carriers, trait)];
}

/** 2つの盤面で同じになるはずのもの。付けた記録そのもの（modifiers・sizeOverride・bpModifier・定義）は比べない。 */
function view(s: GameState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pid of ["player1", "player2"] as const) {
    const p = s.players[pid];
    for (const z of ["battle", "rush", "command", "power", "hand", "discard", "operation", "exile"] as const) {
      out[`${pid}.${z}`] = (p[z] ?? []).map((c) => `${c.instanceId}${c.commandHeld ? "(ホールド)" : ""}${c.faceDown ? "(ウラ)" : ""}${c.mountedOnInstanceId ? `→${c.mountedOnInstanceId}` : ""}`).join(" ");
    }
    out[`${pid}.deck`] = p.deck.length;
    out[`${pid}.damage`] = p.damage;
    for (const c of [...p.battle, ...p.rush]) {
      out[`bp ${c.instanceId}`] = effectiveBp(s, pid, c);
      out[`sp ${c.instanceId}`] = strikeDamageFor(s.definitions, c, s, pid);
    }
  }
  const choice = s.pendingEffectChoice;
  out.choice = choice ? `${choice.playerId} ${choice.effectId} [${[...choice.validInstanceIds].sort().join(" ")}] ${choice.selectCount} ${!!choice.optional}` : "";
  out.winner = s.winner ?? "";
  return out;
}
const key = (a: GameAction) => JSON.stringify(a);

function firstDifference(where: string, a: GameState, b: GameState): Diff | undefined {
  const va = view(a);
  const vb = view(b);
  for (const what of new Set([...Object.keys(va), ...Object.keys(vb)])) if (va[what] !== vb[what]) return { where, what, printed: va[what], granted: vb[what] };
  const la = getLegalActions(a).map(key);
  const lb = getLegalActions(b).map(key);
  const setA = new Set(la);
  const setB = new Set(lb);
  const onlyA = la.filter((x) => !setB.has(x));
  const onlyB = lb.filter((x) => !setA.has(x));
  if (onlyA.length + onlyB.length > 0) return { where, what: "合法手", printed: onlyA.slice(0, 2), granted: onlyB.slice(0, 2) };
  return undefined;
}

const NEVER = /cancel|end_phase|end_turn|undo/;
const DECLINE = /^skip_|^pass_|decline/;
const settled = (s: GameState) => !Object.entries(s).some(([k, v]) => k.startsWith("pending") && v && (!Array.isArray(v) || v.length > 0));

/** 同じ手を両方に打ち、落ち着くまで選択を進めて、1手ごとに比べる。 */
function race(where: string, a0: GameState, b0: GameState, first: GameAction, pickLast: boolean): Diff | undefined {
  let a = a0;
  let b = b0;
  let action: GameAction | undefined = first;
  for (let step = 0; step < 25 && action; step++) {
    const ra = applyAction(a, action);
    const rb = applyAction(b, action);
    const at = `${where} ${step}:${action.type}`;
    if (ra.ok !== rb.ok) return { where: at, what: "通るか", printed: ra.ok || ra.error, granted: rb.ok || rb.error };
    if (!ra.ok || !rb.ok) return undefined;
    // ターンが変わると「このターン」の記録が消えるので、そこまで。
    if (ra.state!.turn !== a0.turn) return undefined;
    a = ra.state!;
    b = rb.state!;
    const d = firstDifference(at, a, b);
    if (d) return d;
    if (settled(a)) return undefined;
    const actor = getActionPlayerId(a);
    const legal = getLegalActions(a).filter((x) => x.playerId === actor && !NEVER.test(x.type));
    const acts = legal.filter((x) => !DECLINE.test(x.type));
    const from = acts.length > 0 ? acts : legal;
    action = pickLast ? from[from.length - 1] : from[0];
  }
  return undefined;
}

/** 文面がその性質に触れているか（触れないカードは比べるものがない）。 */
export function mentions(card: CardDefinition, trait: Trait): boolean {
  const text = card.text ?? "";
  if (trait === "features") return featuresIn(text).length > 0;
  if (trait === "category") return categoriesIn(text).length > 0 || text.includes("カテゴリ");
  if (trait === "size") return /[SML]ユニット/.test(text);
  if (isSp(trait)) return /SP/.test(text.normalize("NFKC"));
  if (trait === "twin") return text.length > 0;
  return /BP/.test(text);
}

export type Report = { diffs: Diff[]; runs: number };

/** card を、手札・ラッシュエリア・バトルエリアの各位置・常駐に置き、card に関わる手を全部打って比べる。 */
export function compareTraitSource(card: CardDefinition, trait: Trait): Report {
  const made = makeCarriers(card, trait);
  const carriers = trait === "twin" ? made.slice(0, 2).flatMap((c) => [c, c]) : made;
  const diffs: Diff[] = [];
  let runs = 0;
  let n = 0;
  const inst = (c: Carrier, at: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `c${n++}`, cardId: c.id, ...at });
  const self = (at: Partial<CardInstance> = {}): CardInstance => ({ instanceId: "SELF", cardId: card.id, ...at });
  const held = { commandHeld: true };
  // コマンドが効果で得るのはカテゴリだけ。ほかの性質を比べるときは印刷のままのカードを置く。
  const commands = () => carriers.slice(0, 5).map((c, i) => ({ ...inst(c, i === 1 ? held : {}), ...(trait === "category" ? {} : { cardId: `${c.id}-off` }) }));
  const foeZones = (): Zones => ({ battle: carriers.map((c, i) => inst(c, i % 4 === 3 ? held : {})), rush: carriers.map((c) => inst(c)), command: commands().slice(0, 4) });
  const scan = (where: string, me: Zones, foe: Zones, phase: GameState["phase"], mine: (a: GameAction) => boolean, active: PlayerId = "player1") => {
    const [a, b] = board(card, carriers, trait, me, foe, phase, active);
    runs++;
    const d = firstDifference(where, a, b);
    if (d) {
      diffs.push(d);
      return;
    }
    const actions = getLegalActions(a).filter((x) => !NEVER.test(x.type) && mine(x));
    const seen = new Map<string, number>();
    for (const x of actions) {
      // 同じ種類の手は2つまで（対象違いで似た動きになる）。選択を末尾から選ぶのは1つ目だけ。
      const count = seen.get(x.type) ?? 0;
      if (count >= 2) continue;
      seen.set(x.type, count + 1);
      for (const last of count === 0 ? [false, true] : [false]) {
        runs++;
        const r = race(`${where}${last ? "（末尾）" : ""}`, a, b, x, last);
        if (r) {
          diffs.push(r);
          return;
        }
      }
    }
  };
  const about = (a: GameAction) => key(a).includes('"SELF"');
  const own = () => carriers.map((c) => inst(c));
  if (card.type === "operation") {
    scan("手札から使う", { hand: [self()], battle: own().slice(0, 3), rush: own(), command: commands() }, foeZones(), "rush", about);
    scan("常駐（ラッシュフェイズ）", { operation: [self()], battle: own().slice(0, 3), rush: own(), command: commands() }, foeZones(), "rush", about);
    scan("常駐（バトルフェイズ）", { operation: [self()], battle: own(), rush: own(), command: commands() }, foeZones(), "battle", (a) => about(a) || a.type === "move_to_battle" || key(a).includes("attackerInstanceId"));
    return { diffs, runs };
  }
  scan("手札", { hand: [self()], battle: own().slice(0, 2), rush: own(), command: commands() }, foeZones(), "rush", about);
  scan("ラッシュエリア（ラッシュフェイズ）", { rush: [self(), ...own()], command: commands() }, foeZones(), "rush", about);
  scan("コマンド", { command: [self(), ...commands().slice(0, 4)], rush: own(), battle: own() }, foeZones(), "rush", about);
  scan("バトルエリア", { battle: [...own().slice(0, 2), self(), ...own().slice(2)], rush: own(), command: commands() }, foeZones(), "battle", (a) => about(a) || a.type === "move_to_battle");
  scan("敵軍ターン", { battle: [...own().slice(0, 2), self(), ...own().slice(2)], rush: own(), command: commands() }, foeZones(), "battle", (a) => key(a).includes("attackerInstanceId"), "player2");
  // バトルエリアに出る: ナンバーの位置に、直前のカードを替えながら。
  const number = Number(card.comboNumber);
  const before = Number.isFinite(number) && number > 0 ? number - 1 : 2;
  for (const [i] of carriers.entries()) {
    if (before === 0 && i > 0) break;
    const row = Array.from({ length: before }, (_, j) => inst(carriers[(i + j + 1 + carriers.length * 9 - before) % carriers.length]!));
    if (row.length > 0) row[row.length - 1] = inst(carriers[i]!);
    scan(`バトルエリアに出る（${row.length + 1}番目・直前は ${carriers[i]!.def.size} ${(carriers[i]!.def.features ?? []).join("・")}）`, { battle: row, rush: [self(), ...own()], command: commands() }, foeZones(), "battle", about);
  }
  return { diffs, runs };
}
