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
import { DEFS } from "../cardSpec/RS1-001-023.helpers";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { allEffectUnits, hasOnRushTrigger } from "./effectBoard";
import { cards, enter, ROUTES, text, VARIANTS, WHENS, type Entering, type Route, type Side, type Variant, type Watcher, type When, type Zone } from "./rushRoutes";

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
    return [`「${name}」`, { size: real?.size ?? "S", category: real?.category ?? "DA", features: real?.features?.length ? real.features : ["メカ"], name, powerCost: 1 }];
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
