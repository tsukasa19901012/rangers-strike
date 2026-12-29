/**
 * 「手札からラッシュしたとき」「自軍コマンドをホールドして…ラッシュしたとき」は、モーフ・置き換えで出たときには発動しない（全カード）。
 *
 * 2026-12-30: XG7-049 仮面ライダーオーズ・ガタキリバコンボ【分身体】が、モーフで出たときにも発動していた。モーフで出るのはコマンドゾーン・
 * パワーゾーンのカードなので、手札からのラッシュではない（atwiki/page-2443 カード評価「手札以外からのラッシュではSP2は得られない」。XG7-041）。
 * 同じ所を通る RS-296 バラクティカ【編隊出撃】（自軍コマンドをホールドしてラッシュしたとき）も、モーフで発動していた。
 */
import { describe, expect, it } from "vitest";
import { DEFS } from "../cardSpec/RS1-001-023.helpers";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { allEffectUnits, checkOnRush, mk } from "./effectBoard";
import { cards, enter, ROUTES, text, VARIANTS, WHENS, type Entering, type Route, type Side, type Watcher, type When, type Zone } from "./rushRoutes";

/** 自身の「これを手札からラッシュしたとき」。 */
const own = allEffectUnits.filter((d) => /これを手札からラッシュした(とき|時)/.test(text(d)));
/** 同じ大きさ・BPで効果の無いユニットを、同じように出したときの盤面の枚数。 */
const quiet = (when: When, route: Route) => enter({ id: "ENTER", variant: { size: "S", category: "WB", features: ["仮面ライダー"], powerCost: 1 } }, when, route, undefined, true).end;
/** 「※これは手札からしかラッシュできない」。 */
const handOnly = allEffectUnits.filter((d) => /手札からしかラッシュできない/.test(text(d)));
/** ほかのユニットが、手札から・コマンドをホールドしてラッシュされたときだけ反応するカード。 */
const reactors = cards.filter((d) => /手札からラッシュされたとき|手札から[^。]*をラッシュする(とき|たび)|ホールドして[^。]*をラッシュした(とき|たび)/.test(text(d)));

type Board = Parameters<NonNullable<Parameters<typeof checkOnRush>[3]>>[0];

describe("「手札からラッシュしたとき」は、手札からのラッシュだけで発動する（全カード）", () => {
  it.each(own.map((d) => [d.id, d.name] as const))("%s %s: 手札からラッシュすれば発動する（RS-124 超電子レーダーがあっても）", (id) => {
    // XG6-046【ゲキジョウバン】が選べるように、山札の上に「仮面ライダー」を持つ DA のユニットを置く。
    const riders = (s: Board) => ({ ...s, players: { ...s.players, player1: { ...s.players.player1, deck: [mk(cards.find((d) => d.type === "unit" && d.category === "DA" && d.size === "S" && d.features?.includes("仮面ライダー") && !d.rushAdditionalCondition)!.id), ...s.players.player1.deck] } } });
    const radar = (s0: Board) => {
      const s = riders(s0);
      return { ...s, players: { ...s.players, player2: { ...s.players.player2, operation: [mk("RS-124")] } } };
    };
    for (const tweak of [riders, radar]) for (const policy of ["first", "last"] as const) {
      const r = checkOnRush(DEFS[id]!, policy, undefined, tweak);
      expect(r.kind, `${tweak === radar ? "レーダーあり" : "レーダーなし"} ${policy}`).toMatch(/prompted|logged/);
      expect(r.state!.log.some((l) => /\|named_effect\||\|resolve_effect_choice\|/.test(l) && l.includes(`|${id}|`)), policy).toBe(true);
    }
  });

  it.each(own.map((d) => [d.id, d.name] as const))("%s %s: 効果のラッシュ・モーフ・置き換えでは発動しない（自軍の番・敵軍の番）", (id) => {
    const wrong: string[] = [];
    for (const when of WHENS) for (const route of ["基準", ...ROUTES] as const) {
      const r = enter({ id, variant: {} }, when, route, undefined, true);
      if (r.error || r.fired.has(id) || r.end !== quiet(when, route)) wrong.push(`${when.ownTurn ? "自軍" : "敵軍"}ターン ${when.phase} ${route}: ${r.error ?? `発動した ${r.end}`}`);
    }
    expect(wrong).toEqual([]);
  });

  it("「手札からしかラッシュできない」カードは、モーフの相手に選べない", () => {
    for (const d of handOnly) for (const when of WHENS) for (const route of ["モーフ・ラッシュエリア", "モーフ・バトルエリア"] as const) {
      expect(enter({ id: d.id, variant: {} }, when, route).error, `${d.id} ${route}`).toBe("置き換えられない");
    }
    expect(handOnly.length).toBeGreaterThanOrEqual(3);
  });

  it("手札からのラッシュ・コマンドをホールドしたラッシュに反応するカードは、モーフ・置き換えで出たユニットに反応しない", async () => {
    const wrong: string[] = [];
    let count = 0;
    const units: Entering[] = [
      ...Object.values(VARIANTS).map((variant) => ({ id: "ENTER", variant })),
      { id: "ENTER", variant: { size: "M", category: "ET", features: ["航空機"], powerCost: 1 } },
      { id: "ENTER", variant: { size: "S", category: "WB", features: ["恐竜"], powerCost: 1 } },
      // 「ラッシュしたとき」の効果を持つユニット（RK-208【迎撃の毒矢】・XG7-059）
      { id: "RS-035", variant: {} },
    ];
    for (const d of reactors) {
      const zones: Zone[] = d.type === "operation" ? ["operation"] : ["rush", "battle", "power"];
      for (const u of units) for (const zone of zones) for (const side of ["own", "foe"] as Side[]) for (const when of WHENS) for (const route of ROUTES) {
        const w: Watcher = { id: d.id, side, zone, held: false };
        // RS-296 は同じカード名のカードが手札にあるときだけ反応する。
        const r = enter(u, when, route, w, false, [u.id]);
        count += 1;
        if (r.error || r.fired.has(d.id)) wrong.push(`${d.id} ${d.name} ${side}.${zone} ${when.ownTurn ? "自軍" : "敵軍"}ターン ${when.phase} ${route}: ${r.error ?? "反応した"}`);
      }
      await yieldToEventLoop();
    }
    console.log(`hand rush only: own ${own.map((d) => d.id).join(" ")} / hand-only ${handOnly.map((d) => d.id).join(" ")} / reactors ${reactors.map((d) => d.id).join(" ")} / ${count} entries`);
    expect(wrong).toEqual([]);
    expect(reactors.length).toBeGreaterThan(5);
  }, 300_000);
});
