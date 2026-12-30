/**
 * どの出し方で出たユニットにも、「ユニットをラッシュしたとき」「ユニットがラッシュされたとき」の全カードが反応することの確認（R-RUSH-01・R-RUSH-02・R-RUSH-22・R-REPL-04）。
 *
 * 2026-12-29 報告（?s=PpAAhnZk。モーフで出たユニットに RK-012 宏のオルゴール時計が使えない）の横展開。カウンター以外でも、
 *  - 【カメンライド】等で直接バトルエリアに出たユニットに、RK-160・RK-293・RM-028・RS-299・RS-318・XG1-055・XG3-008・XG7-018・XG7-020・XG7-056
 *    が反応せず（RS-299 と RS-528 は、モーフでバトルエリアに出たときも）、出たユニット自身の「ラッシュしたとき」も発動しなかった（出し方ごとに反応するカードを個別に呼んでいた）。
 *  - モーフの処理の間だけ手番が入れ替わっていて、「自軍（敵軍）…フェイズ中」の条件を持つ XG2-063 が反応せず、RK-236・RS-433 が逆の番で発動した。
 *
 * 1. ほかのユニットに反応するカードを文面から全部集め、文面にある場所に置く。どのカードの条件にも合うように大きさ・カテゴリ・特徴・名前を
 *    変えたユニットを、同じ盤面・同じ番で、効果でラッシュエリアに出したとき（基準）と、モーフ・置き換えで出したときとで、反応するカードを比べる。
 *    （「ユニットがバトルエリアに出たとき」は enterBattleEveryRouteAllCards・swapEntersBattleAllCards が見る。）
 * 2. 「これをラッシュしたとき」を持つ全ユニットを同じように出して、自身の効果が発動することを見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { DEFS, inst, released, specState } from "../cardSpec/RS1-001-023.helpers";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import { applyAction, getLegalActions } from "../index";
import { getActionPlayerId } from "../core/legalActions";
import { beginKamenRideMorphChoice } from "../keywords/activeMorph";
import { openMorphReactionWindow } from "../keywords/morphReaction";
import { allEffectUnits, hasOnRushTrigger } from "./effectBoard";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";

const REAL = /^(RS|RK|RM|XG\d|XP|SR|PR|SX|PK|SK|BK)-/;
const cards = Object.values(DEFS).filter((d) => REAL.test(d.id));
const text = (d: CardDefinition) => String(d.text ?? "").normalize("NFKC");
const allFeatures = [...new Set(cards.flatMap((d) => d.features ?? []))].filter((f) => !/メカ|ロボ|車両|ビークル/.test(f));
const MORPH = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";

type Variant = Partial<CardDefinition> & { text?: string };
const VARIANTS: Record<string, Variant> = {
  "S・DA": { size: "S", category: "DA", categories: ["DA", "OT"], powerCost: 1 },
  "S・WB（ウイング）": { size: "S", category: "WB", categories: ["WB"], powerCost: 1, text: "※ウイング" },
  "S・必要パワー「＋」": { size: "S", category: "OT", categories: ["OT"], powerCost: "1+" as never },
  "M・DA": { size: "M", category: "DA", categories: ["DA", "OT"], powerCost: 1 },
  "L・メカ": { size: "L", category: "WB", categories: ["WB", "OT", "MA"], powerCost: 1, features: ["メカ", "激気"], name: "ゴセイ" },
};
type Side = "own" | "foe";
type Zone = "rush" | "battle" | "power" | "hand" | "command" | "operation";
type Route = "基準" | "モーフ・ラッシュエリア" | "モーフ・バトルエリア" | "置き換え・ラッシュエリア" | "置き換え・バトルエリア";
const ROUTES: Route[] = ["モーフ・ラッシュエリア", "モーフ・バトルエリア", "置き換え・ラッシュエリア", "置き換え・バトルエリア"];
/** 出すユニットの持ち主の番か、相手の番か。ターンプレイヤーはいつも player1。 */
type When = { ownTurn: boolean; phase: "rush" | "battle" };
const WHENS: When[] = [true, false].flatMap((ownTurn) => (["rush", "battle"] as const).map((phase) => ({ ownTurn, phase })));
const TURN: PlayerId = "player1";
const E = "TST-UNIT-0:E";
const M = "SWAP:m";
const MA_OP = cards.find((d) => d.type === "operation" && d.category === "MA")!.id;
const CATEGORIES = ["WB", "MA", "OT", "ET", "DA"] as const;

type Entering = { id: string; variant: Variant };
type Watcher = { id: string; side: Side; zone: Zone; held: boolean };
function board(u: Entering, when: When, route: Route, w?: Watcher): { s: GameState; X: PlayerId; uid: string } {
  const X: PlayerId = when.ownTurn ? "player1" : "player2";
  const Y: PlayerId = when.ownTurn ? "player2" : "player1";
  const side = (k: string): Partial<PlayerState> & Record<Zone, CardInstance[]> => ({
    operation: [], battle: [], rush: [],
    hand: [inst("DA-S", `${k}h1`), inst("DA-S", `${k}h2`), inst("TST-UNIT-0", `${k}h3`)],
    power: Array.from({ length: 9 }, (_, i) => ({ ...inst("TST-OP-ET", `${k}p${i}`), faceDown: false })),
    command: [released("TST-OP-ET", `${k}c1`), released("RS-374", `${k}c2`), released("RS-035", `${k}c3`), released(MA_OP, `${k}c4`)],
    deck: Array.from({ length: 10 }, (_, i) => inst(i % 2 ? "TST-UNIT-0" : "TST-OP-ET", `${k}d${i}`)),
    discard: [],
    hasChargedThisTurn: true,
  });
  const own = side("x");
  const foe = side("y");
  foe.rush.push(inst("TST-UNIT-0", "E"));
  // 5カテゴリの「忍者」（RM-007 世界忍者戦）。敵軍より多いユニット（RS-490【予言】）。
  own.rush.push(...CATEGORIES.map((c) => inst(`NINJA-${c}`, "n")));
  const entering = { ...inst(u.id, "u"), faceDown: false };
  own.power[0] = entering;
  own[route.endsWith("バトルエリア") ? "battle" : "rush"].push(inst("SWAP", "m"));
  if (w) {
    const zone = (w.side === "own" ? own : foe)[w.zone];
    const card = inst(w.id, "w");
    zone.push(w.zone === "power" ? { ...card, faceDown: false } : w.zone === "command" ? released(w.id, "w") : w.held ? { ...card, commandHeld: true } : card);
  }
  const s = specState([], { phase: when.phase, activePlayer: TURN, [X]: own, [Y]: foe } as never);
  const base = DEFS["TST-UNIT-0"]!;
  const real = DEFS[u.id];
  const features = u.variant.features ?? real?.features ?? allFeatures;
  const def = { ...base, ...real, bp: real?.bp ?? 6500, ...u.variant, id: u.id, name: u.variant.name ?? real?.name ?? "出すユニット", features, text: `${real?.text ?? u.variant.text ?? ""}【アタックライド】` } as CardDefinition;
  const definitions: Record<string, CardDefinition> = {
    ...s.definitions,
    "TST-UNIT-0": { ...base, powerCost: 1 } as CardDefinition,
    SWAP: { ...base, id: "SWAP", name: "置き換えるユニット", features, bp: 1000, size: "S", text: MORPH } as CardDefinition,
    "DA-S": { ...base, id: "DA-S", name: "DA S", category: "DA", categories: ["DA"], size: "S", powerCost: 1, bp: 1000 } as CardDefinition,
    ...Object.fromEntries(CATEGORIES.map((c) => [`NINJA-${c}`, { ...base, id: `NINJA-${c}`, name: `忍者${c}`, category: c, categories: [c], features: ["忍者"], size: "S", bp: 1000 } as CardDefinition])),
    [u.id]: def,
  };
  return { s: { ...s, turn: 6, definitions }, X, uid: entering.instanceId };
}

const isPrompt = (k: string, v: unknown) => k.startsWith("pending") && k !== "pendingBattleEntry" && v != null && !(Array.isArray(v) && v.length === 0);
/** 出して、開いた選択・窓を見送りながら最後まで進める。選択を開いたカードと、ログに出たカードを「反応した」とする。 */
function enter(u: Entering, when: When, route: Route, w?: Watcher, use = false): { fired: Set<string>; error?: string; at?: string; end?: string } {
  const { s: start, X, uid } = board(u, when, route, w);
  const fired = new Set<string>();
  const fail = (error: string) => ({ fired, error });
  let s: GameState;
  if (route === "基準") {
    const p = start.players[X];
    const morph = p.rush.find((c) => c.instanceId === M)!;
    const placed: GameState = {
      ...start,
      players: { ...start.players, [X]: { ...p, power: [{ ...morph, faceDown: false }, ...p.power.slice(1)], rush: p.rush.map((c) => (c.instanceId === M ? { instanceId: uid, cardId: u.id } : c)) } },
    };
    const r = finalizeEffectRush(placed, X, [uid], TURN);
    s = { ...r.state, log: [...r.state.log, ...r.logs] };
  } else {
    const opened = route.startsWith("モーフ")
      ? openMorphReactionWindow(start, X === "player1" ? "player2" : "player1", E, TURN)
      : beginKamenRideMorphChoice(start, X, M, "SWAP", "test", TURN);
    const action = opened && getLegalActions(opened).find((a) => a.type === "resolve_effect_choice" && a.instanceId === uid);
    if (!opened || !action) return fail("置き換えられない");
    const r = applyAction(opened, action);
    if (!r.ok) return fail(r.error);
    s = r.state;
  }
  for (let i = 0; Object.entries(s).some(([k, v]) => isPrompt(k, v)); i++) {
    if (i >= 60) return fail("終わらない");
    const choice = s.pendingEffectChoice;
    if (choice && choice.effectId !== "morph_replacement") fired.add(choice.sourceCardId);
    if (s.pendingRush?.rushedInstanceId === uid) fired.add("カウンター");
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && !/cancel/.test(a.type));
    const skip = legal.find((a) => /^(skip|pass|decline)/.test(a.type));
    // use: 見たいカードの効果とカウンターは使う（選ぶものは先頭）。ほかは見送る。
    const using = use && (s.pendingCommandPayment || s.pendingRush?.rushedInstanceId === uid || (choice && (choice.sourceCardId === (w?.id ?? u.id) || choice.kind === "simultaneous_order")));
    const action = (using ? legal.find((a) => a !== skip) : undefined) ?? skip ?? legal[0];
    if (!action) return fail(`止まる ${choice?.effectId}`);
    const r = applyAction(s, action);
    if (!r.ok) return fail(`${action.type}: ${r.error}`);
    s = r.state;
  }
  // 置き換えの行には出たユニット自身のカードが書かれるので、反応に数えない。
  for (const line of s.log.slice(start.log.length).filter((l) => !/\|(morph_swap|kamen_ride_morph)\|/.test(String(l)))) for (const m of String(line).matchAll(/(?:^|[|:,])([A-Z]+\d*-\d{3})(?=$|[|:,~])/g)) fired.add(m[1]!);
  const zone = (["rush", "battle", "hand", "power", "command", "discard", "deck"] as const).find((z) => s.players[X][z].some((c) => c.instanceId === uid));
  const end = (["player1", "player2"] as const).map((pid) => {
    const p = s.players[pid];
    return `場${p.rush.length + p.battle.length} 手${p.hand.length} パ${p.power.length}（ウラ${p.power.filter((c) => c.faceDown).length}） コ${p.command.length}（ホ${p.command.filter((c) => c.commandHeld).length}） 捨${p.discard.length} 山${p.deck.length}`;
  });
  return { fired, at: zone === "rush" || zone === "battle" ? "場" : zone, end: end.join(" / ") };
}

/** 文面のうち、自分以外のユニットのラッシュ・バトルエリアに出たことに反応する文。 */
const REACTS = /(ユニット|」)[^。、⇒]*(をラッシュした|がラッシュされた|が新しくラッシュされた|が手札からラッシュされた|をラッシュする|をホールドして[^。]*をラッシュした)(とき|たび)/;
const strip = (t: string) => t.replace(/\([^()]*モーフ以外[^()]*\)/g, "");
const sentences = (d: CardDefinition) => strip(text(d)).split(/(?<=。)|\n|(?=【)|(?=※)/).filter((x) => REACTS.test(x));
const watchers = cards.filter((d) => sentences(d).length > 0);
/** カウンター（RS-026 のように、文面に※の無いものもある）。 */
const isCounter = (d: CardDefinition) => d.type === "operation" && !/※(常駐|タッグ)/.test(text(d));
/** 文面の「これが…にある間」から置く場所を決める。 */
function zonesOf(d: CardDefinition): Zone[] {
  const t = text(d);
  const zones = new Set<Zone>();
  if (d.type === "operation") zones.add(isCounter(d) ? "hand" : "operation");
  if (/手札にある/.test(t)) zones.add("hand");
  if (/コマンドゾーンにある/.test(t)) zones.add("command");
  if (/パワーゾーンでオモテ向き/.test(t)) zones.add("power");
  if (d.type !== "operation" && !/バトルエリアにある間/.test(t)) zones.add("rush");
  if (d.type !== "operation" && !/ラッシュエリアにある間/.test(t)) zones.add("battle");
  return [...zones];
}
/** 「自分が「○○」をラッシュしたとき」の名前。 */
const namesOf = (d: CardDefinition) => sentences(d).flatMap((x) => [...x.matchAll(/「([^」]+)」(?:を|が)ラッシュ/g)].map((m) => m[1]!));
const variantsFor = (d: CardDefinition): [string, Variant][] => [
  ...Object.entries(VARIANTS),
  ...namesOf(d).map((name): [string, Variant] => {
    const real = cards.find((c) => c.name === name);
    return [`「${name}」`, { size: real?.size ?? "S", category: real?.category ?? "DA", categories: real?.categories ?? ["DA"], features: real?.features?.length ? real.features : ["メカ"], name, powerCost: 1 }];
  }),
];

/** 手札以外からラッシュされたことを操作の前後の盤面から見るカード。基準（操作を挟まずに出す）では反応しないので、文面から決める。 */
const SEEN_BY_DIFF = new Set(["XG7-044"]);
/**
 * 効果や置き換えで出たユニットには反応しない（反応しても何も起きない）もの。これ以外は、必ずどれかの盤面で反応する。
 * 新しいカードがここに無く、反応もしなければ失敗する。
 */
const NOT_BY_EFFECT: Record<string, string> = {
  "RK-208": "手札からラッシュされたとき",
  "RK-217": "手札からのラッシュの追加条件",
  "RK-218": "手札からのラッシュの追加条件",
  "RM-019": "手札からのラッシュの追加条件",
  "RS-180": "自軍コマンドをホールドしてラッシュしたとき",
  "RS-223": "コマンドをホールドしてラッシュするとき",
  "RS-242": "手札からのラッシュのコマンド",
  "RS-260": "手札からのラッシュの追加条件",
  "RS-296": "自軍コマンドをホールドしてラッシュしたとき",
  "RS-304": "手札からラッシュするとき",
  "RS-347": "手札からのラッシュの追加条件",
  "SR-002": "手札からのラッシュの追加条件",
  "RS-359": "手札からのラッシュの追加条件",
  "RS-374": "コマンドをホールドしてラッシュしたとき",
  "RS-420": "追加条件で捨札にしたユニットの数だけ",
  "RS-437": "追加条件で捨札にしたユニットを重ねる",
  "RS-586": "手札からラッシュするとき",
  "XG4-008": "手札からのラッシュの追加条件",
  "XG5-074": "これをホールドしてラッシュしたとき",
  "RS-279": "【サイカッター】を発動したターンだけ（cardSpec/rushedMarkByMorph）",
  "RS-367": "これ自身のラッシュ",
};

describe("どの出し方で出たユニットにも、ほかのカードの「ラッシュしたとき」「ラッシュされたとき」が反応する", () => {
  const reacted = new Set<string>();
  let runs = 0;
  const SHARDS = 3;
  for (let shard = 0; shard < SHARDS; shard++) {
    it(`文面で反応する全カード × 出し方4通り × 番（${shard + 1}/${SHARDS}）`, async () => {
      const wrong: string[] = [];
      for (const d of watchers.filter((_, i) => i % SHARDS === shard)) {
        const key = isCounter(d) ? "カウンター" : d.id;
        for (const [label, variant] of variantsFor(d)) {
          for (const zone of zonesOf(d)) for (const side of ["own", "foe"] as Side[]) for (const held of zone === "rush" || zone === "battle" ? [false, true] : [false]) {
            const w: Watcher = { id: d.id, side, zone, held };
            const u: Entering = { id: "ENTER", variant };
            for (const when of WHENS) {
              const at = `${d.id} ${d.name} ${side}.${zone}${held ? "（ホールド）" : ""} ${when.ownTurn ? "自軍" : "敵軍"}ターン ${when.phase} ${label}`;
              const ref = enter(u, when, "基準", w);
              const want = SEEN_BY_DIFF.has(d.id) ? side === "foe" && zone === "command" && variant.size === "S" : ref.fired.has(key);
              for (const route of ROUTES) {
                const r = enter(u, when, route, w);
                runs += 1;
                const got = r.fired.has(key);
                if (got && want) reacted.add(d.id);
                if (r.error || ref.error) wrong.push(`${at} ${route}: ${r.error ?? ref.error}`);
                else if (got !== want) wrong.push(`${at} ${route}: ${want ? "反応しない" : "反応した"}`);
              }
            }
          }
          await yieldToEventLoop();
        }
      }
      expect(wrong).toEqual([]);
    }, 300_000);
  }

  it("反応したカードの効果を使っても止まらず、出たユニットの行き先は出し方で変わらない", async () => {
    const wrong: string[] = [];
    let used = 0;
    for (const d of watchers.filter((x) => reacted.has(x.id))) {
      for (const [label, variant] of variantsFor(d)) {
        for (const zone of zonesOf(d)) for (const held of d.id === "RS-528" ? [true] : [false]) for (const side of ["own", "foe"] as Side[]) for (const when of WHENS) {
          const w: Watcher = { id: d.id, side, zone, held };
          const u: Entering = { id: "ENTER", variant };
          const ref = enter(u, when, "基準", w, true);
          if (SEEN_BY_DIFF.has(d.id) || !ref.fired.has(isCounter(d) ? "カウンター" : d.id)) continue;
          for (const route of ROUTES) {
            const r = enter(u, when, route, w, true);
            used += 1;
            if (r.error || r.at !== ref.at) wrong.push(`${d.id} ${d.name} ${side}.${zone} ${when.ownTurn ? "自軍" : "敵軍"}ターン ${when.phase} ${label} ${route}: ${r.error ?? `${r.at}（ラッシュエリアなら ${ref.at}）`}`);
          }
        }
        await yieldToEventLoop();
      }
    }
    console.log(`used: ${used} entries`);
    expect(wrong).toEqual([]);
    expect(used).toBeGreaterThan(300);
  }, 300_000);

  it("反応するはずのカードは、全部どこかで反応した", () => {
    console.log(`rush reactions: ${watchers.length} cards, ${reacted.size} reacted, ${runs} entries: ${[...reacted].join(" ")}`);
    expect(watchers.filter((d) => !reacted.has(d.id) && !(d.id in NOT_BY_EFFECT)).map((d) => `${d.id} ${d.name}`)).toEqual([]);
    expect(Object.keys(NOT_BY_EFFECT).filter((id) => reacted.has(id))).toEqual([]);
    expect(reacted.size).toBeGreaterThan(30);
  });
});

/** 2026-12-29 の横展開で直したカード（直す前は、書いてある出し方で反応しなかった）。 */
const FIXED: { id: string; side: Side; zone: Zone; ownTurn: boolean; phase?: When["phase"]; held?: boolean; unit: Variant; routes: Route[] }[] = [
  { id: "RK-160", side: "foe", zone: "rush", ownTurn: true, unit: { category: "DA" }, routes: ["置き換え・バトルエリア"] },
  { id: "RK-220", side: "own", zone: "rush", ownTurn: true, phase: "rush", unit: { category: "DA", name: "アルビローチ" }, routes: ["置き換え・バトルエリア"] },
  { id: "RK-236", side: "foe", zone: "rush", ownTurn: true, phase: "rush", unit: { features: ["警察"] }, routes: ["置き換え・バトルエリア", "モーフ・ラッシュエリア", "モーフ・バトルエリア"] },
  { id: "RK-293", side: "foe", zone: "battle", ownTurn: true, unit: {}, routes: ["置き換え・バトルエリア"] },
  { id: "RM-007", side: "own", zone: "operation", ownTurn: true, phase: "rush", unit: { features: ["忍者"] }, routes: ["置き換え・バトルエリア"] },
  { id: "RM-028", side: "own", zone: "power", ownTurn: true, unit: { features: ["宇宙刑事"] }, routes: ["置き換え・バトルエリア"] },
  { id: "RS-299", side: "own", zone: "rush", ownTurn: true, unit: {}, routes: ["置き換え・バトルエリア", "モーフ・バトルエリア"] },
  { id: "RS-318", side: "foe", zone: "rush", ownTurn: true, unit: { category: "DA" }, routes: ["置き換え・バトルエリア"] },
  { id: "RS-433", side: "own", zone: "operation", ownTurn: true, phase: "rush", unit: { features: ["忍者"] }, routes: ["置き換え・バトルエリア"] },
  { id: "RS-490", side: "foe", zone: "rush", ownTurn: true, unit: {}, routes: ["置き換え・バトルエリア"] },
  { id: "RS-528", side: "foe", zone: "rush", ownTurn: true, held: true, unit: { category: "OT" }, routes: ["置き換え・バトルエリア", "モーフ・バトルエリア"] },
  { id: "RS-656", side: "own", zone: "rush", ownTurn: true, phase: "rush", unit: { features: ["人型"] }, routes: ["置き換え・バトルエリア"] },
  { id: "XG1-055", side: "foe", zone: "hand", ownTurn: true, unit: { powerCost: "1+" as never }, routes: ["置き換え・バトルエリア"] },
  { id: "XG2-063", side: "foe", zone: "rush", ownTurn: false, unit: {}, routes: ["モーフ・ラッシュエリア", "置き換え・バトルエリア"] },
  { id: "XG3-008", side: "own", zone: "rush", ownTurn: true, unit: { size: "M", name: "マックスライナー" }, routes: ["置き換え・バトルエリア"] },
  { id: "XG3-088", side: "foe", zone: "hand", ownTurn: true, unit: { text: "※ウイング" }, routes: ["置き換え・バトルエリア"] },
  { id: "XG7-018", side: "foe", zone: "rush", ownTurn: true, unit: { features: ["レッド"] }, routes: ["置き換え・バトルエリア"] },
  { id: "XG7-020", side: "foe", zone: "hand", ownTurn: true, unit: { features: ["忍者"] }, routes: ["置き換え・バトルエリア"] },
  { id: "XG7-056", side: "foe", zone: "hand", ownTurn: true, unit: { features: ["男"] }, routes: ["置き換え・バトルエリア"] },
];

describe("直したカード", () => {
  it.each(FIXED.flatMap((f) => f.routes.map((route) => ({ ...f, name: DEFS[f.id]!.name, route }))))("$id $name: $route", ({ id, side, zone, ownTurn, phase, held, unit, route }) => {
    const r = enter({ id: "ENTER", variant: { size: "S", category: "WB", features: ["仮面ライダー"], powerCost: 1, ...unit } }, { ownTurn, phase: phase ?? "battle" }, route, { id, side, zone, held: held ?? false });
    expect(r.error).toBeUndefined();
    expect(r.fired.has(id)).toBe(true);
  });

  it.each(["RK-236", "RS-433"])("%s: 相手の番のモーフでは「自軍（敵軍）ラッシュフェイズ中」ではないので反応しない", (id) => {
    const w: Watcher = id === "RK-236" ? { id, side: "foe", zone: "rush", held: false } : { id, side: "own", zone: "operation", held: false };
    const u: Entering = { id: "ENTER", variant: { size: "S", category: "WB", features: [id === "RK-236" ? "警察" : "忍者"], powerCost: 1 } };
    for (const route of ROUTES) expect(enter(u, { ownTurn: false, phase: "rush" }, route, w).fired.has(id), route).toBe(false);
  });
});

describe("どの出し方で出ても、出たユニット自身の「ラッシュしたとき」が発動する", () => {
  /** 効果を使った結果が、文面や置いたカードの並びのために出し方で変わるもの。 */
  const differsByRule = (d: CardDefinition, route: Route) =>
    (route.endsWith("バトルエリア") && /ホールドしなければバトルエリアに出られない|バトルエリアに出たとき撃破される/.test(text(d))) ||
    // 選べる先頭のパワーカードが、置き換えの前後で違う
    (route.startsWith("置き換え") && ["SR-005", "XP-003"].includes(d.id));
  /** 2026-12-29 の横展開で直したカード（直す前は、モーフ・置き換えでバトルエリアに出たとき発動しなかった）。 */
  const FIXED_OWN = ["RS-035", "RS-036", "RS-084", "RS-085", "RS-088", "RS-092", "RS-098", "RS-120", "RS-128", "RS-129", "RS-144", "RS-169", "RS-175", "RS-177", "RS-404"];
  it.each(FIXED_OWN.map((id) => [id, DEFS[id]!.name]))("%s %s: バトルエリアに出たときも発動する", (id) => {
    for (const route of ["モーフ・バトルエリア", "置き換え・バトルエリア"] as Route[]) expect(enter({ id, variant: {} }, { ownTurn: true, phase: "battle" }, route).fired.has(id), route).toBe(true);
  });

  /** 「手札からラッシュしたとき」は、効果で出したときには発動しない。 */
  const own = allEffectUnits.filter((d) => hasOnRushTrigger(d) && (d.features ?? []).length > 0 && !/手札から(?:これを)?ラッシュ/.test(text(d)));
  it("「これをラッシュしたとき」を持つ全ユニット × 出し方4通り × 番", async () => {
    const wrong: string[] = [];
    let count = 0;
    for (const d of own) {
      const u: Entering = { id: d.id, variant: {} };
      for (const when of WHENS) {
        const ref = enter(u, when, "基準");
        for (const route of ROUTES) {
          const r = enter(u, when, route);
          const at = `${d.id} ${d.name} ${when.ownTurn ? "自軍" : "敵軍"}ターン ${when.phase} ${route}`;
          if (r.error === "置き換えられない") continue;
          if (r.error || ref.error) wrong.push(`${at}: ${r.error ?? ref.error}`);
          else if (ref.fired.has(d.id)) {
            count += 1;
            if (!r.fired.has(d.id)) wrong.push(`${at}: 発動しない`);
          }
        }
      }
      await yieldToEventLoop();
    }
    console.log(`own on-rush: ${own.length} cards, ${count} entries`);
    expect(wrong).toEqual([]);
    expect(count).toBeGreaterThan(200);
  }, 300_000);

  it("効果を使っても止まらず、結果は出し方で変わらない", async () => {
    const wrong: string[] = [];
    let count = 0;
    for (const d of own) {
      const u: Entering = { id: d.id, variant: {} };
      for (const when of WHENS) {
        const ref = enter(u, when, "基準", undefined, true);
        for (const route of ROUTES) {
          const r = enter(u, when, route, undefined, true);
          if (r.error === "置き換えられない" || (!r.error && differsByRule(d, route))) continue;
          count += 1;
          if (r.error || r.end !== ref.end) wrong.push(`${d.id} ${d.name} ${when.ownTurn ? "自軍" : "敵軍"}ターン ${when.phase} ${route}: ${r.error ?? `${r.end}\n    ラッシュエリア: ${ref.end}`}`);
        }
      }
      await yieldToEventLoop();
    }
    expect(wrong).toEqual([]);
    expect(count).toBeGreaterThan(1500);
  }, 300_000);
});
