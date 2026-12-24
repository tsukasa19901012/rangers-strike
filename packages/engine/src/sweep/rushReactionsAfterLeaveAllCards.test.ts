/**
 * ラッシュしたユニットが自分の「ラッシュしたとき」の効果で場を離れても、ほかのカードの「ラッシュしたとき」「ラッシュされたとき」が
 * 失われないことを全カードで見る（R-KW-MORPH-03・atwiki/page-1294 A6: ラッシュされた事実は残る。rules/rushedUnitView.ts）。
 *
 * 動かすのは RS-035 守護獣ティラノザウルス【ティラノソニック】（自軍と敵軍のユニットを1体ずつ撃破する。自分自身も選べる）。
 * どのカードの条件にも合うように、大きさ・カテゴリ・特徴・名前・必要パワーを変えた写しを使う。
 * 場に残した（見送った）ときに反応したカードは、自分自身を撃破したときにも反応しなければならない。
 * XG2-060 スカラベアンデッド等の「ラッシュエリアに出すかわりに…」を発動したときは、ラッシュされていないので反応しない。
 */
import { describe, expect, it } from "vitest";
import { DEFS, inst, released, specState } from "../cardSpec/RS1-001-023.helpers";
import { applyAction, getLegalActions } from "../index";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";

const REAL = /^(RS|RK|RM|XG\d|XP|SR|PR|SX|PK|SK|BK)-/;
const cards = Object.values(DEFS).filter((d) => REAL.test(d.id));
const allFeatures = [...new Set(cards.flatMap((d) => d.features ?? []))].filter((f) => !/メカ|ロボ|車両|ビークル/.test(f));

/** ラッシュされたユニットにしか効かず、いなければ発動しても何も起きないもの。 */
const NEEDS_TARGET = new Set(["RK-053", "RK-293", "RS-528", "XG2-063", "RS-437"]);

type Variant = { size: string; category: string; categories: string[]; name?: string; powerCost: number | string; features?: string[] };
const VARIANTS: Record<string, Variant> = {
  "M・DA": { size: "M", category: "DA", categories: ["DA", "OT"], powerCost: 1 },
  "S・DA": { size: "S", category: "DA", categories: ["DA", "OT"], powerCost: 1 },
  "S・必要パワー「＋」": { size: "S", category: "OT", categories: ["OT"], powerCost: "1+" },
  "S・アルビローチ": { size: "S", category: "DA", categories: ["DA"], name: "アルビローチ", powerCost: 1, features: ["アンデッド"] },
  "M・マックスライナー": { size: "M", category: "ET", categories: ["ET"], name: "マックスライナー", powerCost: 1, features: ["メカ"] },
  "S・航空機": { size: "S", category: "ET", categories: ["ET"], name: "TST 0", powerCost: 1, features: ["航空機"] },
};

function board(v: Variant, self: string, watcher: string, at: string): GameState {
  const zones: Record<string, Record<string, ReturnType<typeof inst>[]>> = {
    p1: {
      operation: [], battle: [], rush: [inst("TST-UNIT-0", "r0")],
      hand: [inst(self, "u"), inst("TST-UNIT-0", "h0"), inst("RS-057", "h1"), inst("TST-UNIT-0", "h2")],
      power: Array.from({ length: 9 }, (_, i) => inst("TST-OP-ET", `p${i}`)),
      command: [released("TST-OP-ET", "r1"), released("RS-374", "r2"), released("RS-035", "r3")],
      deck: Array.from({ length: 10 }, (_, i) => inst(i % 2 ? "TST-UNIT-0" : "TST-OP-ET", `k${i}`)),
      discard: [],
    },
    p2: {
      operation: [], battle: [], rush: [inst("TST-UNIT-0", "e1")],
      hand: [inst("DA-S", "eh"), inst("DA-S", "eh2")],
      power: Array.from({ length: 9 }, (_, i) => inst("TST-OP-ET", `q${i}`)),
      command: [released("RS-374", "x"), released("TST-OP-ET", "x2"), released("TST-OP-ET", "x3")],
      deck: Array.from({ length: 10 }, (_, i) => inst("TST-OP-ET", `z${i}`)),
      discard: [],
    },
  };
  const [side, zone] = at.split(".") as [string, string];
  zones[side]![zone]!.push(inst(watcher, "w"));
  const s = specState([], {
    phase: "rush",
    activePlayer: "player1",
    player1: { ...zones.p1, hasChargedThisTurn: true },
    player2: zones.p2,
  });
  const base = DEFS[self]!;
  const features = [...new Set([...(v.features ?? []), ...(v.features ? [] : allFeatures)])];
  return {
    ...s,
    definitions: {
      ...s.definitions,
      [self]: { ...base, ...v, name: v.name ?? base.name, features, bp: 5000, rushAdditionalCondition: undefined } as (typeof DEFS)[string],
      "DA-S": { ...DEFS["TST-UNIT-0"]!, id: "DA-S", name: "DA S", category: "DA", categories: ["DA"], size: "S", powerCost: 1, bp: 1000 } as (typeof DEFS)[string],
    },
  };
}

/** 反応したカード（選択を開いた・ログに出た）。leave なら自分自身を場から離す。 */
function run(state: GameState, self: string, leave: boolean): { fired: Set<string>; left: boolean; morph?: boolean; error?: string } {
  let s = state;
  const id = `${self}:u`;
  const fired = new Set<string>();
  const from = s.log.length;
  let action: GameAction | undefined = getLegalActions(s).find((a) => (a.type === "rush" || a.type === "initiate_command_payment") && JSON.stringify(a).includes(`"${id}"`));
  if (!action) return { fired, left: false, error: "ラッシュできない" };
  let placed = false;
  let left = false;
  let morph = false;
  for (let i = 0; i < 40; i++) {
    const r = applyAction(s, action);
    if (!r.ok) return { fired, left, error: `${r.error} ${JSON.stringify(action)}` };
    s = r.state;
    const onField = s.players.player1.rush.some((c) => c.instanceId === id);
    if (onField) placed = true;
    else if (placed) left = true;
    const pending = s.pendingEffectChoice;
    if (pending) fired.add(pending.sourceCardId);
    if (s.pendingRush) fired.add("counter");
    if (s.pendingMorph || pending?.effectId === "morph_replacement") morph = true;
    if (!pending && !s.pendingCommandPayment && !s.pendingRush && !s.pendingMorph && !s.pendingDamagePayment && !s.pendingEffectRush) break;
    const legal = getLegalActions(s);
    const own = pending?.sourceCardId === self;
    const resolves = legal.filter((a) => a.type === "resolve_effect_choice" || a.type === "confirm_effect_choice");
    const skip = legal.find((a) => /^(skip|pass|decline)/.test(a.type));
    action = own
      ? leave
        ? resolves.find((a) => "instanceId" in a && a.instanceId === id) ?? resolves[0]
        : skip ?? resolves.find((a) => "instanceId" in a && a.instanceId !== id)
      : pending || s.pendingRush || s.pendingMorph
        ? skip ?? resolves[0]
        : legal.find((a) => !/cancel/.test(a.type));
    action ??= legal[0];
    if (!action) return { fired, left, error: `止まる ${pending?.effectId}` };
  }
  for (const line of s.log.slice(from)) for (const m of String(line).matchAll(/(?:^|[|:,])([A-Z]+\d*-\d{3})(?=$|[|:,~])/g)) fired.add(m[1]!);
  return { fired, left, morph };
}

/** 本文が、自分以外のユニットのラッシュに反応するカード。 */
const watchers = cards.filter((d) =>
  String(d.text ?? "").normalize("NFKC").split(/[。】]/).some((part) => /(ラッシュされた|ラッシュした|ラッシュする)(とき|たび)/.test(part) && !/^[^、]*(、)?これをラッシュ/.test(part)),
);
const places = (type: string) => (type === "operation" ? ["p1.operation", "p2.operation", "p2.hand"] : ["p1.rush", "p1.battle", "p1.power", "p2.rush", "p2.battle", "p2.hand"]);

describe("ラッシュしたユニットが場を離れても、ほかのカードの「ラッシュしたとき／されたとき」は発動する", () => {
  for (const [label, v] of Object.entries(VARIANTS)) {
    it(label, async () => {
      const lost: string[] = [];
      const reacted = new Set<string>();
      for (const w of watchers) {
        for (const at of places(w.type)) {
          await yieldToEventLoop();
          const stay = run(board(v, "RS-035", w.id, at), "RS-035", false);
          if (!stay.fired.has(w.id) && !stay.fired.has("counter")) continue;
          const gone = run(board(v, "RS-035", w.id, at), "RS-035", true);
          reacted.add(w.id);
          if (gone.error) lost.push(`${w.id}@${at} ${gone.error}`);
          else if (!gone.left) lost.push(`${w.id}@${at} 場を離れなかった`);
          else if (NEEDS_TARGET.has(w.id)) continue;
          else for (const f of stay.fired) if (!gone.fired.has(f)) lost.push(`${f}@${at} 出ない（${w.id}）`);
        }
      }
      if (process.env.SWEEP_SHOW) console.log(label, [...reacted].join(" "));
      expect(lost).toEqual([]);
      expect(reacted.size).toBeGreaterThan(0);
    }, 120_000);
  }
});

describe("「ラッシュエリアに出すかわりに…」を発動したら、ラッシュに反応しない", () => {
  for (const self of ["XG2-060", "XG5-061", "XG5-062"]) {
    it(self, async () => {
      const wrong: string[] = [];
      let count = 0;
      for (const w of watchers) {
        for (const at of places(w.type)) {
          await yieldToEventLoop();
          const before = run(board(VARIANTS["S・DA"]!, self, w.id, at), self, false);
          const instead = run(board(VARIANTS["S・DA"]!, self, w.id, at), self, true);
          if (instead.error) wrong.push(`${w.id}@${at} ${instead.error}`);
          // RK-208【迎撃の毒矢】は、このユニットの効果を発動しようとしたことに反応する。
          if (!before.fired.has(w.id) || w.id === "RK-208") continue;
          count += 1;
          if (instead.fired.has(w.id)) wrong.push(`${w.id}@${at} 反応した`);
        }
      }
      expect(wrong).toEqual([]);
      expect(count).toBeGreaterThan(0);
    }, 120_000);
  }
});

/**
 * #193: モーフはラッシュされたユニットを対象にしないので、そのユニットが先に場を離れても発動する。上の確認で反応するのは、モーフの文面に
 * かっこ書きの説明があるカードだけだったので、※モーフを持つ全カードで見る。
 */
describe("ラッシュしたユニットが場を離れても、敵軍のモーフの窓は開く（※モーフを持つ全カード）", () => {
  const morphCards = cards.filter((d) => /※モーフ/.test(String(d.text ?? "").normalize("NFKC")) && d.type === "unit" && (d.features ?? []).length > 0);
  it(`${morphCards.length} 枚`, async () => {
    const lost: string[] = [];
    let opened = 0;
    for (const m of morphCards) {
      await yieldToEventLoop();
      const s0 = board(VARIANTS["S・DA"]!, "RS-035", m.id, "p2.rush");
      const p2 = s0.players.player2;
      const s = { ...s0, players: { ...s0.players, player2: { ...p2, power: [...p2.power, { ...inst(m.id, "mate"), faceDown: false }] } } };
      const morphs = (leave: boolean) => run(s, "RS-035", leave);
      const stay = morphs(false);
      const gone = morphs(true);
      if (stay.error || gone.error) lost.push(`${m.id} ${stay.error ?? gone.error}`);
      if (!stay.morph) continue;
      opened += 1;
      if (!gone.left || !gone.morph) lost.push(`${m.id} ${m.name}: 場を離れると${gone.left ? "モーフの窓が開かない" : "…離れなかった"}`);
    }
    if (process.env.SWEEP_SHOW) console.log("モーフ", opened, morphCards.length);
    expect(lost).toEqual([]);
    expect(opened).toBeGreaterThan(55);
  }, 120_000);
});
