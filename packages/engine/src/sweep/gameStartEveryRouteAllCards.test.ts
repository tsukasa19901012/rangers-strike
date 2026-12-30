/**
 * XG7-059 トリガー・ドーパント【ゲームスタート……】「効果に「ラッシュしたとき」とある敵軍ユニットがその効果を発動するとき、それを実行する前に」を、
 * 効果・モーフ・置き換えで出たユニットにも聞く。文面に「手札から」は無い（RK-208 の文面にはある）。
 *
 * 2026-12-30: 手札からラッシュしたユニットにだけ聞いていた。手札からと効果からは sweep/onRushDeclarationAllCards.test.ts が、ここではモーフ・置き換えを見る。
 * どちらの番でも、ラッシュエリアでもバトルエリアでも、
 *  - 自身の「ラッシュしたとき」が発動するときに1回だけ聞く（発動しないなら聞かない）。RK-208 には聞かない
 *  - 見送れば、XG7-059 が無いときと同じ結果になる。使えば、その効果は働かない
 *  - どの場合も止まらない
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { onRushDeclaration } from "../rules/onRushDeclaration";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameState } from "../types/game";
import { allEffectUnits } from "./effectBoard";
import { enter, ROUTES, text, type Entering, type Route, type Watcher, WHENS } from "./rushRoutes";

const START = "xg7059_game_start";
const TRIGGER: Watcher = { id: "XG7-059", side: "foe", zone: "power", held: false };
/** 同じ場所に置く、効果の働かないカード（聞かれなかったときの比較用）。 */
const INERT: Watcher = { ...TRIGGER, id: "XG7-058" };
const units = allEffectUnits.filter((d) => onRushDeclaration(d.id) !== "none" && (d.features ?? []).length > 0);
const handOnly = (d: CardDefinition) => /これを手札からラッシュした(とき|時)/.test(text(d));

/** 「ラッシュしたとき」ではない自身の選択（モーフの窓、「バトルエリアに出たとき」、「ストライクするとき」等）。 */
const NOT_ON_RUSH_CHOICE = /^(morph_replacement|rk185_absorb|counter_strike_reveal|xg7001_ranger_key)$/;

type Seen = { windows: number; crane: boolean; declared: boolean; ownAfterStop: string[]; error?: string; end?: string };
function run(d: CardDefinition, when: (typeof WHENS)[number], route: Route, w: Watcher, use: boolean, stop: boolean): Seen {
  const seen: Seen = { windows: 0, crane: false, declared: false, ownAfterStop: [] };
  let stopped = false;
  const u: Entering = { id: d.id, variant: {} };
  /** 自身の「ラッシュしたとき」の選択。 */
  const own = (s: GameState) => s.pendingEffectChoice?.sourceCardId === d.id && !NOT_ON_RUSH_CHOICE.test(s.pendingEffectChoice.effectId);
  const r = enter(u, when, route, w, false, [], {
    pick: (s, legal) => {
      const c = s.pendingEffectChoice;
      if (c?.effectId === START) return stop ? legal.find((a) => a.type === "resolve_effect_choice") : undefined;
      if (use && (c?.sourceCardId === d.id || s.pendingCommandPayment)) return legal.find((a) => !/^(skip|pass|decline)/.test(a.type));
      return undefined;
    },
    after: (before: GameState, after: GameState, action) => {
      const c = after.pendingEffectChoice;
      if (own(before) && action && /^(resolve|confirm)_/.test(action.type)) seen.declared = true;
      if (c?.effectId === "rk208_crane_window") seen.crane = true;
      if (c?.effectId === START && before.pendingEffectChoice?.effectId !== START) seen.windows += 1;
      if (before.pendingEffectChoice?.effectId === START && action?.type === "resolve_effect_choice") stopped = true;
      if (stopped && own(after)) seen.ownAfterStop.push(c!.effectId);
    },
  });
  seen.error = r.error;
  seen.end = r.end;
  return seen;
}

describe("XG7-059【ゲームスタート……】は、モーフ・置き換えで出たユニットの「ラッシュしたとき」にも聞く", () => {
  const SHARDS = 3;
  for (let shard = 0; shard < SHARDS; shard += 1) {
    it(`「ラッシュしたとき」を持つ全ユニット × 出し方4通り × 番（${shard + 1}/${SHARDS}）`, async () => {
      const bad: string[] = [];
      let asked = 0;
      for (const d of units.filter((_, i) => i % SHARDS === shard)) {
        await yieldToEventLoop();
        for (const when of WHENS)
          for (const route of ROUTES) {
            const at = `${d.id} ${d.name} ${when.ownTurn ? "自軍" : "敵軍"}ターン ${when.phase} ${route}`;
            const plain = run(d, when, route, INERT, true, false);
            if (plain.error === "置き換えられない") continue;
            const pass = run(d, when, route, TRIGGER, true, false);
            const mandatory = onRushDeclaration(d.id) === "mandatory";
            // 山札を見る効果は、止められるカードがあると、対象が無くても見る前に発動するかを聞く（rules/rk/rk10UnitEffects.ts openRushUse）。
            const want = handOnly(d) ? 0 : mandatory || pass.declared ? 1 : 0;
            const problems: string[] = [];
            if (plain.error || pass.error) problems.push(`止まる: ${plain.error ?? pass.error}`);
            if (pass.windows !== want) problems.push(`聞いた回数 ${pass.windows}（${want} のはず）`);
            if (plain.declared && !pass.declared) problems.push("自身の選択が出なかった");
            if (pass.crane) problems.push("RK-208 に聞いた");
            if (pass.end !== plain.end) problems.push(`見送ったのに結果が違う\n    ${pass.end}\n    ${plain.end}`);
            if (want === 1) {
              asked += 1;
              const stop = run(d, when, route, TRIGGER, true, true);
              if (stop.error) problems.push(`使うと止まる: ${stop.error}`);
              if (stop.windows !== 1) problems.push(`使ったとき、聞いた回数 ${stop.windows}`);
              if (stop.ownAfterStop.length > 0) problems.push(`止めたのに自身の選択が出た: ${stop.ownAfterStop.join()}`);
              if (!mandatory) {
                const unused = run(d, when, route, TRIGGER, false, false);
                if (unused.windows > 0) problems.push("使わないのに聞いた");
              }
            }
            if (problems.length > 0) bad.push(`${at}: ${problems.join("、")}`);
          }
      }
      console.log(`game start: ${asked} entries asked`);
      expect(bad).toEqual([]);
      expect(asked).toBeGreaterThan(150);
    }, 300_000);
  }
});
