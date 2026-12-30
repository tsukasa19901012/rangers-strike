/**
 * ほかのユニットのラッシュに反応するカードが、どの出し方でも文面どおりに反応する・しないことを全カードで見る。
 *
 * - #89（RS-180 ライドラプター）: 「ユニットをラッシュしたとき」はビークルのラッシュには反応しない（R-CARD-04）。
 * - #199（XG7-044【風都の護り手】）: 「手札以外からラッシュされたとき」は、効果でラッシュエリアに出たユニットにも反応する（R-RUSH-22）。
 * - #193: ラッシュされたユニットが先に場を離れても、モーフの窓は開く（R-KW-MORPH-03・atwiki/page-1294 A6）。
 *
 * 出すカードは、どのカードの条件にも合うように大きさ・カテゴリ・特徴・名前を変えた写しを使い、反応するカードを場・手札などに1枚ずつ置く。
 */
import { describe, expect, it } from "vitest";
import { DEFS, held, inst, released, specState } from "../cardSpec/RS1-001-023.helpers";
import { applyAction, getLegalActions } from "../index";
import { startEffectRush } from "../rules/effectRush";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";

const REAL = /^(RS|RK|RM|XG\d|XP|SR|PR|SX|PK|SK|BK)-/;
const cards = Object.values(DEFS).filter((d) => REAL.test(d.id));
const allFeatures = [...new Set(cards.flatMap((d) => d.features ?? []))];
const text = (d: { text?: string }) => String(d.text ?? "").normalize("NFKC");
const REACTS = /(ラッシュされた|ラッシュした|ラッシュする)(とき|時|たび)/;
/** 本文が、自分以外のユニットのラッシュに反応するカード。 */
const watchers = cards.filter((d) => text(d).split(/[。】]/).some((part) => REACTS.test(part) && !/^[^、]*(、)?これを(手札から)?ラッシュ/.test(part)));

type Way = "hand" | "effect" | "vehicle";
type Shape = { size: string; category: string; name?: string; bp: number; powerCost: number | string; plain?: boolean };
/** 文面が名前を指定するカード（「自分が「仮面ライダー龍騎」をラッシュしたとき」等）。名前のカードはどれもユニットなので、ビークルでは試さない。 */
const NAMED = ["アルビローチ", ...new Set(watchers.flatMap((d) => [...text(d).matchAll(/自分が「([^」]+)」をラッシュ/g)].map((m) => m[1]!)))];
const SHAPES: Record<string, Shape> = {
  "S・DA": { size: "S", category: "DA", bp: 5000, powerCost: 1 },
  "S・MA（特徴なし）": { size: "S", category: "MA", bp: 4000, powerCost: 1, plain: true },
  "S・必要パワー「＋」": { size: "S", category: "OT", bp: 4000, powerCost: "1+" },
  "M・OT": { size: "M", category: "OT", bp: 5000, powerCost: 1 },
  "L・OT": { size: "L", category: "OT", bp: 7000, powerCost: 1 },
  "L・ET": { size: "L", category: "ET", bp: 7000, powerCost: 1 },
  ...Object.fromEntries(NAMED.map((name) => [`「${name}」`, { size: "S", category: "ET", name, bp: 5000, powerCost: 1 }])),
};
const SELF = "TST-RUSH-ME";
const ID = `${SELF}:u`;

function board(shape: Shape, watcher: string, at: string, way: Way): GameState {
  const zones: Record<string, Record<string, ReturnType<typeof inst>[]>> = {
    p1: {
      operation: [], battle: [], rush: [inst("TST-UNIT-0", "r0"), inst("TST-UNIT-0", "r1"), inst("TST-UNIT-0", "r2")],
      hand: [inst("TST-UNIT-0", "h0"), inst("RS-057", "h1"), inst("TST-UNIT-0", "h2")],
      power: Array.from({ length: 9 }, (_, i) => inst("TST-OP-ET", `p${i}`)),
      command: [released("TST-OP-ET", "r1"), released("RS-374", "r2"), released("RS-035", "r3"), released("TST-OP-MA", "r4")],
      deck: Array.from({ length: 10 }, (_, i) => inst(i % 2 ? "TST-UNIT-0" : "TST-OP-ET", `k${i}`)),
      discard: [],
    },
    p2: {
      operation: [], battle: [], rush: [inst("TST-UNIT-0", "e1")],
      hand: [inst("DA-S", "eh"), inst("DA-S", "eh2")],
      power: Array.from({ length: 9 }, (_, i) => inst("TST-OP-ET", `q${i}`)),
      command: [released("RS-374", "x"), released("TST-OP-ET", "x2"), released("TST-OP-MA", "x3"), released("TST-OP-OT", "x4")],
      deck: Array.from({ length: 10 }, (_, i) => inst("TST-OP-ET", `z${i}`)),
      discard: [],
    },
  };
  const [side, zone] = at.split(".") as [string, string];
  // RS-528 バイオハンター・シルバは「これをリリースしてもよい」なので、ホールド状態で置く。
  if (watcher === "RS-528") zones[side]![zone]!.push(held(watcher, "w"));
  else zones[side]![zone]!.push(zone === "command" ? released(watcher, "w") : { ...inst(watcher, "w"), faceDown: false });
  zones.p1![way === "effect" ? "discard" : "hand"]!.unshift(inst(SELF, "u"));
  const s = specState([], { phase: "rush", activePlayer: "player1", player1: { ...zones.p1, hasChargedThisTurn: true }, player2: zones.p2 });
  const base = DEFS["TST-UNIT-0"]!;
  type Def = (typeof DEFS)[string];
  return {
    ...s,
    definitions: {
      ...s.definitions,
      [SELF]: { ...base, id: SELF, type: way === "vehicle" ? "vehicle" : "unit", name: shape.name ?? "ためし", size: shape.size, category: shape.category, categories: [shape.category], powerCost: shape.powerCost, bp: shape.bp, features: shape.plain ? ["ためし"] : allFeatures, text: "", rushAdditionalCondition: undefined } as unknown as Def,
      "DA-S": { ...base, id: "DA-S", name: "DA S", category: "DA", categories: ["DA"], size: "S", powerCost: 1, bp: 1000 } as unknown as Def,
    },
  };
}

const waiting = (s: GameState) => Boolean(s.pendingEffectChoice || s.pendingCommandPayment || s.pendingRush || s.pendingMorph || s.pendingDamagePayment || s.pendingEffectRush);

/** 出して、反応したカード（選択を開いた・反応の窓で使える・ログに出た）を集める。 */
function run(state: GameState, way: Way, watcher: string): { fired: Set<string>; entered: boolean; error?: string } {
  let s = state;
  const fired = new Set<string>();
  const from = s.log.length;
  let action: GameAction | undefined;
  if (way === "effect") {
    s = startEffectRush(s, { playerId: "player1", phasePlayerId: "player1", effectId: "sweep_effect_rush", sourceCardId: "RS-001", fromZone: "discard", candidates: [ID], maxCount: 1, requireConditions: false, alwaysAsk: true });
  }
  action = getLegalActions(s).find((a) => (way === "effect" ? a.type === "resolve_effect_choice" : a.type === "rush" || a.type === "initiate_command_payment") && JSON.stringify(a).includes(`"${ID}"`));
  if (!action) return { fired, entered: false, error: "出せない" };
  let entered = false;
  for (let i = 0; i < 40 && action; i++) {
    const r = applyAction(s, action);
    if (!r.ok) return { fired, entered, error: `${r.error} ${JSON.stringify(action)}` };
    s = r.state;
    entered ||= [...s.players.player1.rush, ...s.players.player1.battle].some((c) => c.instanceId === ID);
    const pending = s.pendingEffectChoice;
    if (pending && pending.sourceCardId !== "RS-001") fired.add(pending.sourceCardId);
    const legal = getLegalActions(s);
    if (s.pendingRush && legal.some((a) => JSON.stringify(a).includes(`"${watcher}:w"`))) fired.add(watcher);
    if (s.pendingMorph || pending?.effectId === "morph_replacement") fired.add("モーフ");
    if (!waiting(s)) break;
    action =
      pending || s.pendingRush || s.pendingMorph
        ? legal.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? legal.find((a) => !/cancel/.test(a.type))
        : legal.find((a) => !/cancel/.test(a.type));
  }
  // ログの「sz,〜」は場の変化でサイズが変わった印（RS-420 大剣人ズバーンの※など）で、ラッシュへの反応ではない。
  for (const line of s.log.slice(from)) for (const m of String(line).replace(/(^|[|=;])sz,[^;|]*/g, "$1").matchAll(/(?:^|[|:,])([A-Z]+\d*-\d{3})(?=$|[|:,~])/g)) fired.add(m[1]!);
  return { fired, entered };
}

const places = (d: { type: string }) => (d.type === "operation" ? ["p1.operation", "p2.operation", "p2.hand"] : ["p1.rush", "p1.battle", "p1.power", "p1.hand", "p2.rush", "p2.battle", "p2.hand", "p2.command", "p2.power"]);

/** コマンドをホールドして（手札から）ラッシュしたときだけ反応するもの。効果で出たときは反応しない。 */
const HAND_ONLY = /コマンドをホールドして[^。】]*ラッシュ(した|する)|手札から[^。】]*ラッシュする(とき|時)/;
const NOT_HAND = /手札以外から[^。】]*ラッシュされた/;

describe("ほかのユニットのラッシュに反応するカードは、どの出し方でも文面どおりに反応する", () => {
  const reacted = new Set<string>();
  for (const [label, shape] of Object.entries(SHAPES)) {
    it(label, async () => {
      const problems: string[] = [];
      for (const w of watchers) {
        await yieldToEventLoop();
        for (const at of places(w)) {
          const hand = run(board(shape, w.id, at, "hand"), "hand", w.id);
          const effect = run(board(shape, w.id, at, "effect"), "effect", w.id);
          const vehicle = run(board(shape, w.id, at, "vehicle"), "vehicle", w.id);
          const label2 = `${w.id} ${w.name}@${at}`;
          for (const [k, r] of Object.entries({ hand, effect, vehicle })) if (r.error && !(k !== "effect" && r.error === "出せない")) problems.push(`${label2} ${k}: ${r.error}`);
          if (hand.fired.has(w.id) || effect.fired.has(w.id)) reacted.add(w.id);
          if (!shape.name && vehicle.fired.has(w.id)) problems.push(`${label2}: ビークルのラッシュに反応した`);
          if (hand.error || effect.error) continue;
          if (HAND_ONLY.test(text(w))) {
            if (effect.fired.has(w.id)) problems.push(`${label2}: 効果で出たのに反応した`);
          } else if (NOT_HAND.test(text(w))) {
            if (hand.fired.has(w.id)) problems.push(`${label2}: 手札からのラッシュに反応した`);
          } else if (hand.fired.has(w.id) !== effect.fired.has(w.id)) problems.push(`${label2}: 手札から ${hand.fired.has(w.id) ? "反応" : "反応なし"}・効果で ${effect.fired.has(w.id) ? "反応" : "反応なし"}`);
        }
      }
      expect(problems).toEqual([]);
    }, 300_000);
  }

  it("反応したカードが十分にある", () => {
    if (process.env.SWEEP_SHOW) console.log(reacted.size, [...reacted].join(" "), "／反応しない:", watchers.filter((w) => !reacted.has(w.id)).map((w) => w.id).join(" "));
    expect(reacted.size).toBeGreaterThan(30);
  });
});
