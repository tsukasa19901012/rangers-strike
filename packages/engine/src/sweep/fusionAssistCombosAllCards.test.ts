/**
 * 合体の素材を補うカード（合体補助カード）の併用 × 合体ユニット全部（2026-12-26 の質問「合体補助カードっていくつかあるけど、
 * それを併用するテストケースってある？」）。
 *
 * 1回のラッシュの追加条件に一緒に使えるのは、次の3種類と、1枚で複数の合体ユニットとしてつかえるカード。
 *  - 山札: RS-359 デンジ犬アイシー【最後の手段】（OT の L ユニット。1体で1枚。公式Q&A Q1）
 *  - コマンドゾーン: RS-347・SR-002 スーパーフォーメーション（特徴「メカ」・5体以上の合体。リリース状態のカード。公式Q&A）
 *  - 手札: XG4-008 メガシルバー【I.N.E.T.特別開発班チーフ】（ET・特徴「メカ」の L ユニット。1枚ごとに ET のコマンドを1つホールド。公式Q&A Q2）
 * XP-006 侍合体・XP-027 ダイノミッション・XG6-002 銀河超越・三神合体は、追加条件を満たさずに自分の効果で出すので、上の3種類とは重ならない
 * （1枚で複数の合体ユニットとしてつかえるカードとの組み合わせは cardSpec/XP-001-016.b・XP-017-032.c）。
 *
 * 素材1体ごとに「場・山札・コマンドゾーン・手札」のどこにあるかを変えた全ての置き方で、
 *  - 自動（素材の組が1通り）でも、最後までラッシュでき、素材・アイシー・ET のコマンドがちょうど使った分だけ動くこと、
 *  - アイシーか ET のコマンドが1つ足りなければ、ラッシュできないこと、
 *  - どこにも同じカードがあるとき、素材を選ぶ窓で選んだとおりの組で出せること、
 *  - CPU も、始めたラッシュを同じ形で終えられること
 * を確かめる。素材が多い組は、置き方を等間隔に選んで確かめる（sample）。
 */
import { describe, expect, it } from "vitest";
import { canonicalCardName, fusionMaterialAliasNames } from "@rangers-strike/cards";
import type { GameState } from "../types/game";
import type { GameAction } from "../types/actions";
import { pickCpuAction } from "../ai/level1";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getFusionPickActions, getLegalActions } from "../core/legalActions";
import { resolveZordFusionRoutes } from "../dsl/zordBridge";
import { fusionMaterialsGoToPower, requiresAllFusionPartners, SUPER_FORMATION_RULE } from "../rules/zord";
import { DEFS, inst, powerCards, released, rushBoard, zoneOf, type Cat } from "../cardSpec/XG6-001-022.helpers";

const P = "player1";
type Def = { name: string; type?: string; size?: string; text?: string; features?: string[]; category?: string | string[]; powerCost?: string | number; rushAdditionalCondition?: { conditionId?: string } };
const def = (id: string) => DEFS[id] as unknown as Def;
const cats = (id: string): Cat[] => [def(id).category].flat().filter((x): x is Cat => ["WB", "MA", "OT", "ET", "DA"].includes(x as string));
const cost = (id: string): number => Number(String(def(id).powerCost ?? 0).replace(/[^0-9]/g, "")) || 0;
const payCard = (c: Cat) => (c === "WB" ? "TST-OP" : `TST-OP-${c}`);

/** 素材の置き場所: f=場、d=山札（アイシー）、c=コマンドゾーン（スーパーフォーメーション）、h=手札（メガシルバー）。 */
type Src = "f" | "d" | "c" | "h";
const LABEL: Record<Src, string> = { f: "場", d: "アイシー", c: "スーパーフォーメーション", h: "メガシルバー" };

/** 1つの枠（素材1枚）。n は、その1枚が満たす合体ユニットの数。 */
type Route = { cards: string[]; units: number; alias?: string };

const MULTI_ALIAS = Object.keys(DEFS).flatMap((id) => {
  const names = fusionMaterialAliasNames(def(id).text).map((a) => a.split(/[＋+]/).map((n) => canonicalCardName(n))).find((p) => p.length >= 2);
  return names ? [{ id, names }] : [];
});

/** 合体の組み合わせ（「または」の組も）と、その一部を1枚で複数の合体ユニットとしてつかえるカードに代えた組。 */
function routesOf(unit: string): Route[] {
  return resolveZordFusionRoutes(unit).flatMap((route) => {
    const cards = route.map((slot) => slot[0]!);
    const out: Route[] = [{ cards, units: cards.length }];
    for (const alias of MULTI_ALIAS) {
      const covered = alias.names.map((name) => route.findIndex((slot) => slot.some((id) => canonicalCardName(def(id).name) === name)));
      if (covered.some((i) => i < 0)) continue;
      out.push({ cards: [alias.id, ...cards.filter((_, i) => !covered.includes(i))], units: cards.length, alias: alias.id });
    }
    return out;
  });
}

function sourcesFor(unit: string, route: Route): Src[] {
  const meka = (def(unit).features ?? []).includes("メカ");
  return [
    "f",
    ...(cats(unit).includes("OT") ? (["d"] as const) : []),
    ...(meka && route.units >= 5 ? (["c"] as const) : []),
    ...(meka && cats(unit).includes("ET") ? (["h"] as const) : []),
  ];
}

/** 1枚で複数の合体ユニットとしてつかえるカードは、山札・手札からは「必要なユニットの1体」なので、場とコマンドゾーンだけに置く。 */
const allowed = (route: Route, card: string, src: Src) => card !== route.alias || src === "f" || src === "c";

function placements(unit: string, route: Route): Src[][] {
  let out: Src[][] = [[]];
  for (const card of route.cards) out = out.flatMap((p) => sourcesFor(unit, route).filter((s) => allowed(route, card, s)).map((s) => [...p, s]));
  // メガシルバーは、自軍Lユニットが1体もないときだけ。
  return out.filter((p) => !(p.includes("h") && p.some((s, i) => s === "f" && def(route.cards[i]!).size === "L")));
}
/** 素材が多い組（10体合体など）は置き方が多すぎるので、端から端まで等間隔に limit 通りを選ぶ。 */
function sample<T>(items: T[], limit: number): T[] {
  return items.length <= limit ? items : Array.from({ length: limit }, (_, i) => items[Math.floor((i * items.length) / limit)]!);
}
const helpers = (p: Src[]) => new Set(p.filter((s) => s !== "f")).size;

const UNITS = Object.keys(DEFS)
  .filter((id) => /^[A-Z]{2}\d?-\d{3}$/.test(id) && def(id).type === "unit" && def(id).size === "L" && requiresAllFusionPartners(id) && def(id).rushAdditionalCondition?.conditionId === "discard_fusion_unit" && !fusionMaterialsGoToPower(DEFS, id))
  .sort();
const CASES = UNITS.flatMap((unit) => routesOf(unit).map((route) => ({ unit, route })))
  // 補い方が2種類以上あるもの、または1枚で複数の合体ユニットとしてつかえるカードと一緒に使うもの。
  .filter(({ unit, route }) => sourcesFor(unit, route).length > (route.alias ? 1 : 2));

type Counts = { icy: number; et: number };
const SF = { kind: "rule", ruleId: SUPER_FORMATION_RULE, scope: "turn", sourceCardId: "SR-002" } as const;

/** 素材 i を places[i] のすべてに1枚ずつ置いた盤面。 */
function board(unit: string, route: Route, places: Src[][], n: Counts): GameState {
  const at = (src: Src) => route.cards.flatMap((id, i) => (places[i]!.includes(src) ? [`${src}${i}`].map((sfx) => [id, sfx] as const) : []));
  const uses = (src: Src) => places.some((p) => p.includes(src));
  const field = at("f").map(([id, sfx]) => inst(id, sfx));
  const s = rushBoard({
    hand: [inst(unit, "u"), ...at("h").map(([id, sfx]) => inst(id, sfx))],
    rush: [
      ...Array.from({ length: n.icy }, (_, i) => inst("RS-359", `ice${i}`)),
      ...(uses("h") ? [inst("XG4-008", "mega")] : []),
      ...field.filter((_, i) => i % 2 === 0),
    ],
    battle: field.filter((_, i) => i % 2 === 1),
    deck: [inst("RS-110", "x"), ...at("d").map(([id, sfx]) => inst(id, sfx)), inst("RS-110", "y")],
    command: [
      released(payCard(payCat(unit)), "pay"),
      ...Array.from({ length: n.et }, (_, i) => released(payCard("ET"), `et${i}`)),
      ...at("c").map(([id, sfx]) => released(id, sfx)),
    ],
    power: powerCards(cost(unit) + 2),
  });
  const p1 = s.players[P];
  return { ...s, players: { ...s.players, [P]: { ...p1, modifiers: uses("c") ? [...(p1.modifiers ?? []), SF] : p1.modifiers } } } as GameState;
}

/** ラッシュのカテゴリの支払いに使うカテゴリ（OT/ET なら OT にして、ET のコマンドをメガシルバーの分だけにする）。 */
const payCat = (unit: string): Cat => cats(unit).find((c) => c !== "ET") ?? "ET";

const count = (p: Src[], src: Src) => p.filter((s) => s === src).length;

/** 支払いだけのカードで払って、最後まで進める（素材にするコマンドは支払いに使わない）。 */
function finish(s0: GameState, unit: string, start: GameAction, cpu = false): { s: GameState; error?: string } {
  let r = applyAction(s0, start);
  for (let i = 0; i < 20; i++) {
    if (!r.ok) return { s: s0, error: r.error };
    const s = r.state;
    if (zoneOf(s, P, `${unit}:u`) === "rush" && !s.pendingCommandPayment && !s.pendingZordSetup) return { s };
    const acts = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && !/cancel|end_phase|skip/.test(a.type));
    const pay = acts.filter((a) => a.type === "resolve_command_payment");
    const next = cpu ? pickCpuAction(s, P) : pay.find((a) => ((a as { commandInstanceIds?: string[] }).commandInstanceIds ?? []).every((id) => id.endsWith(":pay"))) ?? pay[0] ?? acts[0];
    if (!next) return { s, error: "手がない" };
    r = applyAction(s, next);
  }
  return { s: s0, error: "終わらない" };
}
const startOf = (s: GameState, unit: string) =>
  getLegalActions(s).find(
    (a) =>
      a.playerId === P &&
      ((a.type === "initiate_command_payment" && a.sourceInstanceId === `${unit}:u`) ||
        (a.type === "rush" && a.instanceId === `${unit}:u`) ||
        (a.type === "begin_zord_setup" && a.zordInstanceId === `${unit}:u`)),
  );

/** 使った素材だけが捨札になり、アイシーと ET のコマンドがちょうど使った分だけ動いたか。 */
function problem(s: GameState, unit: string, route: Route, places: Src[][], used: Src[]): string | undefined {
  const p = s.players[P];
  if (zoneOf(s, P, `${unit}:u`) !== "rush") return "出ていない";
  const inDiscard = p.discard.map((c) => c.instanceId.split(":")[1]!).sort();
  const icy = inDiscard.filter((x) => x.startsWith("ice")).length;
  if (icy !== count(used, "d")) return `捨札のアイシーが${icy}体`;
  const want = used.map((src, i) => `${src}${i}`).sort().join(" ");
  const got = inDiscard.filter((x) => /^[fdch]\d$/.test(x)).join(" ");
  if (got !== want) return `捨札 ${got}（${want} のはず）`;
  const held = p.command.filter((c) => c.commandHeld).map((c) => c.instanceId.split(":")[1]!);
  if (held.length !== count(used, "h") + 1) return `ホールドしたコマンドが${held.length}個（${count(used, "h") + 1}個のはず）`;
  const total = places.flat().length - used.length;
  const left = (["rush", "battle", "deck", "command", "hand"] as const).flatMap((z) => p[z]).filter((c) => /:[fdch]\d$/.test(c.instanceId)).length;
  if (left !== total) return `使っていない素材が${left}枚残った（${total}枚のはず）`;
  if (JSON.stringify(s.players).includes("icyPhantomDeckIndex")) return "手続きの間だけの印が残った";
  return undefined;
}
const show = (p: Src[], route: Route) => p.map((s, i) => `${def(route.cards[i]!).name}=${LABEL[s]}`).join("・");

describe("合体補助カードの併用", () => {
  it("対象の合体ユニットと、組み合わせの種類がそろっている", () => {
    const pairs = new Set(CASES.map(({ unit, route }) => `${unit} ${sourcesFor(unit, route).slice(1).join("")}${route.alias ?? ""}`));
    // アイシー＋スーパーフォーメーション / アイシー＋メガシルバー / スーパーフォーメーション＋メガシルバー / ビクトリーウォーカーと一緒に。
    for (const x of ["RS-042 dc", "RS-084 dc", "RS-394 dc", "XG2-004 dh", "RS-117 ch", "XG6-020 ch", "RS-382 chXG3-006", "XG3-005 chXG3-006"]) expect([...pairs], x).toContain(x);
  });

  for (const { unit, route } of CASES) {
    const title = `${unit} ${def(unit).name}（${route.cards.map((id) => def(id).name).join("＋")}）`;
    const all = placements(unit, route).filter((p) => helpers(p) >= (route.alias ? 1 : 2));
    const mixed = sample(all, route.cards.length > 6 ? 40 : 120);

    it(`${title}: ${mixed.length}通りの置き方で、併用してちょうどの枚数で出せる。1つ足りなければ出せない`, () => {
      const problems: string[] = [];
      for (const p of mixed) {
        const places = p.map((s) => [s]);
        const n = { icy: count(p, "d"), et: count(p, "h") };
        const s = board(unit, route, places, n);
        const start = startOf(s, unit);
        const r = start ? finish(s, unit, start) : { s, error: "ラッシュの手が出ない" };
        const bad = r.error ?? problem(r.s, unit, route, places, p);
        if (bad) problems.push(`${show(p, route)}: ${bad}`);
        for (const short of [n.icy > 0 && { ...n, icy: n.icy - 1 }, n.et > 0 && { ...n, et: n.et - 1 }]) {
          if (short && startOf(board(unit, route, places, short), unit)) problems.push(`${show(p, route)}: ${JSON.stringify(short)} でも出せてしまう`);
        }
      }
      expect(problems.slice(0, 10), `${problems.length}件`).toEqual([]);
    }, 30_000);

    it(`${title}: CPU も、併用するラッシュを最後まで終えられる`, () => {
      const problems = sample(all, 6).flatMap((p) => {
        const places = p.map((s) => [s]);
        const s = board(unit, route, places, { icy: count(p, "d"), et: count(p, "h") });
        const start = startOf(s, unit);
        const r = start ? finish(s, unit, start, true) : { s, error: "ラッシュの手が出ない" };
        const bad = r.error ?? problem(r.s, unit, route, places, p);
        return bad ? [`${show(p, route)}: ${bad}`] : [];
      });
      expect(problems).toEqual([]);
    });

    it(`${title}: どこにも同じ素材があるとき、窓で選んだ組で出せる`, () => {
      const every = route.cards.map((id) => sourcesFor(unit, route).filter((s) => allowed(route, id, s) && !(s === "f" && def(id).size === "L" && sourcesFor(unit, route).includes("h"))));
      const big = route.cards.length > 5;
      const wanted = sample(all.filter((p) => p.every((s, i) => every[i]!.includes(s))), big ? 2 : 6);
      const problems: string[] = [];
      for (const p of wanted) {
        // 6体以上の合体は、選びたい置き場所と、もう1か所だけに置く（3か所すべてに置くと、実戦にない枚数になる）。
        const places = big ? p.map((s, i) => [s, ...every[i]!.filter((x) => x !== s).slice(0, 1)]) : every;
        const s0 = { ...board(unit, route, places, { icy: route.cards.length, et: route.cards.length }), fusionPickPlayers: [P] } as GameState;
        const open = getFusionPickActions(s0).find((a) => (a as { instanceId?: string }).instanceId === `${unit}:u`);
        if (!open) {
          problems.push("窓が開かない");
          break;
        }
        let r = applyAction(s0, open);
        for (const [i, src] of p.entries()) if (r.ok) r = applyAction(r.state, { type: "resolve_effect_choice", playerId: P, instanceId: `${route.cards[i]}:${src}${i}` });
        if (!r.ok) {
          problems.push(`${show(p, route)}: ${r.error}`);
          continue;
        }
        const done = finish(r.state, unit, { type: "confirm_effect_choice", playerId: P });
        const bad = done.error ?? problem(done.s, unit, route, places, p);
        if (bad) problems.push(`${show(p, route)}: ${bad}`);
      }
      expect(problems.slice(0, 10), `${problems.length}件`).toEqual([]);
    }, 30_000);
  }

  it("メガシルバーでホールドする ET のコマンドに、スーパーフォーメーションで捨札にするカードは数えない（修正前は、ET のコマンドを1つ払わずに出せた）", () => {
    const route: Route = { cards: ["RS-118", "RS-119", "RS-120", "RS-121", "RS-122"], units: 5 };
    const places: Src[][] = [["f"], ["f"], ["f"], ["c"], ["h"]];
    expect(startOf(board("RS-117", route, places, { icy: 0, et: 0 }), "RS-117")).toBeUndefined();
    expect(startOf(board("RS-117", route, places, { icy: 0, et: 1 }), "RS-117")).toBeDefined();
  });

  it("XG2-004 ファイブロボ（OT/ET）は、OT のコマンドでカテゴリを払えば、ET のコマンド1つでメガシルバーを使える（R-CAT-02。修正前は ET がもう1つ要った）", () => {
    const route: Route = { cards: ["XG2-005", "XG2-006", "XG2-007"], units: 3 };
    const places: Src[][] = [["f"], ["f"], ["h"]];
    const s = board("XG2-004", route, places, { icy: 0, et: 1 });
    const start = startOf(s, "XG2-004")!;
    expect(start).toBeDefined();
    // カテゴリの支払いに選べるのは OT だけ（ET で払うと、メガシルバーの分がなくなる）。
    const paying = applyAction(s, start);
    expect(paying.ok && getLegalActions(paying.state).flatMap((a) => (a.type === "resolve_command_payment" ? a.commandInstanceIds : []))).toEqual(["TST-OP-OT:pay"]);
    expect(startOf(board("XG2-004", route, places, { icy: 0, et: 0 }), "XG2-004")).toBeUndefined();
  });
});
