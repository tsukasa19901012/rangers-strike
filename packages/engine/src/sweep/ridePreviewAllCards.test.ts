/**
 * ライドしてバトルエリアに出るときの「出られるか・いくつホールドするか」を、ライドしたあとの性質（サイズ・SP・BP・特徴）で決める網羅テスト。
 *
 * ?s=KNFJqY3M（2026-12-29 報告）の横展開。バルジオンの「Lユニット」だけでなく、ビークルの「BP+○される」「SP1になる」や、ライダー自身の
 * 「ライドしている間」の効果、それで変わる継続効果（XG2-029【災魔ツリー】の BP8000 以上で L 等）でも、出る前の盤面の性質で判定していた。
 *
 * やり方: ライドできるユニット × ビークルの全部の組について、ライドする前の性質と、ライドしてバトルエリアにいる盤面の性質を比べる。出方の制限に
 * 関わる性質（S か／M か／L か・SP1 以上・BP5000 以上・特徴「車両」）が変わる組は全部、変わらない組はビークルごとに数組を対照として、
 * 性質を見る制限（下の RULES）を1つずつ置いた盤面で、合法手の「そのまま出る・ホールドして出る・出られない」を、文面から決めた答えと比べる。
 * カードが増えれば、組も自動で増える。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { effectiveBp, unitOnlySize } from "../core/catalog";
import { canRiderMountVehicle } from "../keywords/ride";
import { unitFeatures } from "../rules/addedFeatures";
import { legend3EffectiveSp } from "../rules/legend3/fieldEffects";
import { settleUnitSizes } from "../rules/sizeSync";
import { rideEntryPaymentNeeds } from "../rules/commandPayment";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { all, base, plainOperations, plainUnits, real } from "./rushBoard";

const mk = (cardId: string, instanceId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId, cardId, ...extra });
const CATS = ["OT", "ET", "MA", "WB", "DA"] as const;
const command = CATS.flatMap((c) => {
  const op = all.find((d) => real(d) && d.type === "operation" && !d.text?.includes("常駐") && d.category === c) ?? plainOperations[0]!;
  return [0, 1].map((i) => mk(op.id, `${c}${i}`, { commandHeld: false }));
});

type Side = { rush?: CardInstance[]; battle?: CardInstance[]; operation?: CardInstance[] };
function board(p1: Side, p2: Side = {}): GameState {
  const side = (id: "player1" | "player2", s: Side) => ({
    ...base.players[id],
    hand: [],
    rush: s.rush ?? [],
    battle: s.battle ?? [],
    operation: s.operation ?? [],
    command: id === "player1" ? command : [],
    power: [],
    discard: [],
    exile: [],
    deck: base.players[id].deck.slice(0, 20),
    hasChargedThisTurn: true,
  });
  return settleUnitSizes({ ...base, turn: 5, phase: "battle", activePlayer: "player1", log: [], players: { player1: side("player1", p1), player2: side("player2", p2) } } as GameState);
}

type Traits = { size: string | undefined; sp1: boolean; bp5000: boolean; car: boolean };
/** 場にいるライダーの、出方の制限に関わる性質。 */
function traitsOf(s: GameState): Traits {
  const p = s.players.player1;
  const c = [...p.rush, ...p.battle].find((x) => x.instanceId === "rider")!;
  return {
    size: unitOnlySize(s.definitions, c),
    sp1: legend3EffectiveSp(s, "player1", c) >= 1,
    bp5000: effectiveBp(s, "player1", c) >= 5000,
    car: unitFeatures(s, "player1", c).includes("車両"),
  };
}

const CHASER = "RM-018"; // 宇宙刑事ギャバン（チェイス）
const isDA = (d: CardDefinition) => ([] as string[]).concat(d.category as string | string[]).includes("DA");
const bang = (d: CardDefinition) => d.sp === "special" || !!d.features?.includes("!");
// SP が空欄のもの（RM-029 ジャスピオンの※「SPが空欄ではない自軍Sユニットがあれば」に当たらない）。
const plainS = plainUnits.find((d) => d.size === "S" && d.category === "WB" && d.sp === undefined)!;
const plainM = all.find((d) => real(d) && d.type === "unit" && d.size === "M" && !/バトルエリア|エリアにある間|※/.test(d.text ?? ""))!;

type Rule = { name: string; own?: Side; enemy?: Side; hold?: (t: Traits, d: CardDefinition) => boolean; block?: (t: Traits, d: CardDefinition) => boolean };
const RULES: Rule[] = [
  { name: "RS-364 ヘルサターン総統", own: { rush: [mk("RS-364", "rule")] }, hold: (t, d) => t.size === "S" && isDA(d) && d.id !== "RS-364" },
  { name: "XG4-062 アクセルメモリ", enemy: { battle: [mk("XG4-062", "rule"), mk(plainS.id, "on", { mountedOnInstanceId: "rule" })] }, hold: (t, d) => t.size === "S" && !d.features?.includes("加速") },
  { name: "RS-097 連獅子", enemy: { battle: [mk("RS-097", "rule")] }, hold: (t, d) => t.sp1 || bang(d) },
  { name: "RS-069 稲妻重力エネルギー", own: { operation: [mk("RS-069", "rule")] }, hold: (t) => t.size === "M" },
  { name: "RS-290 龍星王", enemy: { battle: [mk("RS-290", "rule")] }, block: (t, d) => t.size === "S" && isDA(d) },
  { name: "RS-047 パトシグナー", enemy: { battle: [mk("RS-047", "rule")] }, block: (t) => t.size === "M" && t.bp5000 },
  { name: "RS-086 交通整理（自軍Sユニットの横）", own: { battle: [mk(plainS.id, "ally")] }, enemy: { battle: [mk("RS-086", "rule")] }, block: (t) => t.size !== "S" },
  { name: "RS-086 交通整理（自軍Mユニットの横）", own: { battle: [mk(plainM.id, "ally")] }, enemy: { battle: [mk("RS-086", "rule")] }, block: (t) => t.size !== "M" },
];

const units = all.filter((d) => real(d) && d.type === "unit");
/** 「Sビークルとして扱う」ユニット（RK-280 ダークレイダー・RK-281 ドラグランザー等）も、ビークルとして扱われる形（ホールド・チェイス持ちの自軍ユニット）で置く。 */
const ACTS = /これは、[^。]*(ホールド状態か|チェイスを持つ自軍ユニットがあるか)[^。]*ビークルとして扱う/;
const vehicles = all.filter((d) => real(d) && (d.type === "vehicle" || (d.type === "unit" && ACTS.test(d.text ?? "")))).sort((a, b) => a.id.localeCompare(b.id));
const needsChaser = (v: CardDefinition) => v.type === "unit" && v.text!.includes("チェイスを持つ自軍ユニットがあるか");

function boards(rider: CardDefinition, vehicle: CardDefinition, rule?: Rule): { before: GameState; after: GameState } {
  const chaser = needsChaser(vehicle) ? [mk(CHASER, "chaser")] : [];
  const rest: Side = { ...rule?.own, rush: [...chaser, ...(rule?.own?.rush ?? [])] };
  const v = mk(vehicle.id, "v", vehicle.type === "unit" ? { commandHeld: true } : {});
  return {
    before: board({ ...rest, rush: [mk(rider.id, "rider"), v, ...(rest.rush ?? [])] }, rule?.enemy),
    after: board({ ...rest, battle: [v, mk(rider.id, "rider", { mountedOnInstanceId: "v" }), ...(rest.battle ?? [])] }, rule?.enemy),
  };
}

/** 合法手で見た、ライドしての出方（出られなければ null、出られればホールドの数）。 */
function entry(s: GameState): number | null {
  const actions = getLegalActions(s);
  if (actions.some((a) => a.type === "mount_ride" && a.riderInstanceId === "rider" && a.vehicleInstanceId === "v")) return 0;
  if (!actions.some((a) => a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === "rider" && a.vehicleInstanceId === "v")) return null;
  return rideEntryPaymentNeeds(s, "player1", s.players.player1.rush.find((c) => c.instanceId === "rider")!, "v")!.totalNeeded;
}

const CONTROLS = 6;
const tally = { pairs: 0, changed: 0, checks: 0, changedBy: new Set<string>() };

describe("ライドして出られるか・ホールドの数は、ライドしたあとの性質で決まる（全ユニット × 全ビークル）", () => {
  for (const vehicle of vehicles) {
    it(`${vehicle.id} ${vehicle.name}`, async () => {
      const bad: string[] = [];
      let controls = 0;
      for (const [i, rider] of units.entries()) {
        if (i % 200 === 0) await yieldToEventLoop();
        const { before, after } = boards(rider, vehicle);
        if (!canRiderMountVehicle(before, "player1", before.players.player1.rush[0]!, "v")) continue;
        tally.pairs++;
        const plain = entry(before);
        // 制限が無くても出られない（ライダー自身の※・相手の番だけ等）組は、制限を足しても変わらない。
        if (plain === null) continue;
        const t0 = traitsOf(before);
        const t1 = traitsOf(after);
        const changed = JSON.stringify(t0) !== JSON.stringify(t1);
        if (changed) {
          tally.changed++;
          for (const k of Object.keys(t0) as (keyof Traits)[]) if (t0[k] !== t1[k]) tally.changedBy.add(k);
        } else if (controls++ >= CONTROLS) continue;
        for (const rule of RULES) {
          // 「自軍ユニットがすべてDAなら」は、DA でないチェイス持ちを置いた盤面では成り立たない。
          if (rule.name.startsWith("RS-364") && needsChaser(vehicle)) continue;
          const b = boards(rider, vehicle, rule);
          const t = traitsOf(b.after);
          const want = rule.block?.(t, rider) ? null : plain + (rule.hold?.(t, rider) ? 1 : 0);
          const got = entry(b.before);
          tally.checks++;
          if (got !== want) bad.push(`${rider.id} ${rider.name} / ${rule.name}: ${got} のはずが ${want}（性質 ${JSON.stringify(t)}）`);
        }
      }
      expect(bad).toEqual([]);
    }, 300_000);
  }

  it("調べた組の数（少なくなっていたら、盤面の作り方が合わなくなっている）", () => {
    expect(vehicles.length).toBeGreaterThanOrEqual(89);
    expect(tally.pairs).toBeGreaterThan(13_000);
    expect(tally.changed).toBeGreaterThan(250);
    expect([...tally.changedBy].sort()).toEqual(expect.arrayContaining(["bp5000", "size", "sp1"]));
    if (process.env.SWEEP_REPORT) console.log(tally);
  });
});
