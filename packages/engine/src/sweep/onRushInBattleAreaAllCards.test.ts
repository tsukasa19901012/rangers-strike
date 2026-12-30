/**
 * 効果で直接バトルエリアに出るのもラッシュ（R-RUSH-02）なので、自身の「ラッシュしたとき」は、ラッシュエリアに出たときと同じに働く。
 * 「ラッシュしたとき」を持つ全ユニットを、同じ盤面でラッシュエリアと直接バトルエリアに出し、開いた選択（候補の数も）と結果が同じかを比べる。
 *
 * 2026-12-30: XG7-001〜005 ゴーカイジャーの置き換えは、ラッシュエリアにいるときしか働かなかった。逆に「ラッシュエリアに出すかわりに」の
 * XG2-060 スカラベアンデッドは、バトルエリアに出ても使えた。RS-547【守護獣の使徒】のただし書き（ホールドする）も、ラッシュエリアだけを見ていた。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { listDslEffectsForTrigger } from "../dsl/effectLookup";
import { onRushDeclaration } from "../rules/onRushDeclaration";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { checkDeploy, type DeployWay, withOnRushTargets } from "./deployByEffect";
import { type ChoicePolicy, mk, type Probe, type Tweak } from "./effectBoard";
import { allUnitCards } from "./rushBoard";

/** 出た場所で働きが違ってよいもの（カードID → 理由）。 */
const DIFFERS: Record<string, string> = {
  "RK-205": "「バトルエリアに出してもよい」なので、もう出ていれば何もしない",
  "XG4-037": "「バトルエリアに出す」なので、もう出ていれば動かない",
  "XG2-060": "「ラッシュエリアに出すかわりに」なので、バトルエリアに出たときは使えない",
  "XG5-061": "「ラッシュエリアに出すかわりに」なので、バトルエリアに出たときは使えない",
  "XG5-062": "「ラッシュエリアに出すかわりに」なので、バトルエリアに出たときは使えない",
  "XG5-063": "「ラッシュエリアに出すかわりに」なので、バトルエリアに出たときは使えない",
};
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const targets = allUnitCards.filter((d) => onRushDeclaration(d.id) !== "none" || listDslEffectsForTrigger(d.id, "on_rush").length > 0);

/** 記録の行から、場所と通し番号の違いを消す。結果の項目は、書かれる順が場の並びで変わるので並べ直す。 */
const plainLine = (l: string) => {
  const [body, res = ""] = l.replace(/~\d+/g, "").replace(/(player\d)\.(rush|battle)/g, "$1.場").split("|res=");
  return `${body}|${res.split(";").sort().join(";")}`;
};
function trace(unit: CardDefinition, way: DeployWay, policy: ChoicePolicy, tweak: Tweak = withOnRushTargets(unit)): { seen: string[]; error?: string; held?: boolean } {
  const seen: string[] = [];
  const probe: Probe = {
    afterAction: (_before, after) => {
      const c = after.pendingEffectChoice;
      if (c && c.sourceCardId === unit.id && !onEnter(c.effectId)) seen.push(`${c.effectId}（候補${c.validInstanceIds.length}）`);
    },
  };
  const r = checkDeploy(unit, way, tweak, probe, policy);
  if (!("state" in r)) return { seen, error: r.kind === "error" ? r.why : r.kind };
  // 出したこと・「バトルエリアに出たとき」の行は比べない。
  seen.push(...r.state.log.filter((l) => l.includes(`|${unit.id}|`) && !/tst_deploy|\|(enter_battle|move_to_battle)\|/.test(l) && !onEnter(l)).map(plainLine));
  const self = [...r.state.players.player1.rush, ...r.state.players.player1.battle].find((c) => c.instanceId === r.source);
  return { seen, held: self?.commandHeld === true };
}
/** RK-185 レッドドラス【合体吸収】は「バトルエリアに出たとき」の効果。 */
const onEnter = (s: string) => s.includes("rk185_absorb");

describe("自身の「ラッシュしたとき」は、直接バトルエリアに出ても、ラッシュエリアに出たときと同じに働く（全ユニット）", () => {
  for (const policy of ["first", "decline"] as const)
    it(`選び方: ${policy}`, async () => {
      const different = new Set<string>();
      const errors: string[] = [];
      let prompted = 0;
      for (const unit of targets) {
        await yieldToEventLoop();
        const rush = trace(unit, "効果", policy);
        const battle = trace(unit, "効果・バトルエリア", policy);
        for (const r of [rush, battle]) if (r.error) errors.push(`${unit.id}: ${r.error}`);
        if (battle.seen.some((x) => x.includes("（候補"))) prompted += 1;
        if (JSON.stringify(rush.seen) !== JSON.stringify(battle.seen)) different.add(unit.id);
      }
      expect(errors).toEqual([]);
      expect([...different].sort()).toEqual(Object.keys(DIFFERS).sort());
      // 見たつもりで見ていない、を防ぐ。
      expect(prompted).toBeGreaterThan(80);
    }, 120_000);

  it("「ラッシュエリアに出すかわりに」の全カードは、直接バトルエリアに出たときは使えない", () => {
    const instead = allUnitCards.filter((d) => /ラッシュエリアに出すかわりに/.test(text(d)));
    expect(instead.map((d) => d.id).sort()).toEqual(["XG2-060", "XG5-061", "XG5-062", "XG5-063"]);
    for (const d of instead) {
      expect([d.id, trace(d, "効果", "first").seen.some((x) => x.includes("（候補"))]).toEqual([d.id, true]);
      expect([d.id, trace(d, "効果・バトルエリア", "first").seen.some((x) => x.includes("（候補"))]).toEqual([d.id, false]);
    }
  });
});

describe("RS-547 獣騎神キングブラキオン【守護獣の使徒】: 「ラッシュしたとき」を発動した WB の M ユニットは、どちらのエリアでもホールドされる", () => {
  const medium = targets.filter((d) => d.size === "M" && [d.category].flat().includes("WB") && !(d.id in DIFFERS) && listDslEffectsForTrigger(d.id, "on_rush").length > 0);
  const withApostle = (unit: CardDefinition): Tweak => (s) => {
    const board = withOnRushTargets(unit)(s);
    const p = board.players.player1;
    return { ...board, players: { ...board.players, player1: { ...p, rush: [...p.rush, mk("RS-547")] } } };
  };
  it("WB の M ユニット全部", () => {
    expect(medium.length).toBeGreaterThan(3);
    let held = 0;
    for (const unit of medium)
      for (const policy of ["first", "decline"] as const) {
        const rush = trace(unit, "効果", policy, withApostle(unit));
        const battle = trace(unit, "効果・バトルエリア", policy, withApostle(unit));
        expect([unit.id, policy, battle.error, battle.held]).toEqual([unit.id, policy, rush.error, rush.held]);
        if (battle.held) held += 1;
      }
    expect(held).toBeGreaterThan(0);
  });
});
