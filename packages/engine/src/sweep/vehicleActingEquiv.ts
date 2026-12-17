/**
 * ビークルとして扱うユニットのカードが、本物のビークルと同じに扱われるか — 全カードの比較（2026-12-18 ユーザー報告 ?s=HpgUBGJd の横展開）。
 *
 * RK-280 ダークレイダー・RK-281・XG2-082 は「自軍エリアでホールド状態かライドされている間、S(L)ビークルとして扱う」。
 * 両軍のバトルエリア・ラッシュエリアにホールド状態のこれらを置いた盤面（A）と、同じ場所に本物のビークル（RK-045・RS-570）を
 * 置いた盤面（B）で、カードごとにラッシュ・バトルエリアに出す・起動・NC・アタック・撃破・ターン終了・効果で出たとき・
 * オペレーションを進め、最後の盤面（置いたカードがどこにあるか・各ゾーンの枚数・数値）が同じかを比べる。
 * 違えば、「ユニット」の効果がビークルとして扱っているカードを数えたり選んだりしている（ビークルはユニットではない）。
 *
 * 違っても正しいもの（KNOWN_DIFFERENCES）:
 * - 本物のビークルの側だけの事情（カード名・必要パワーが違うので、名前や必要パワーを見る効果で結果が変わる）。
 * - 「ビークル」を選ぶ・数える効果（ビークルとして扱うカードも選べるべき側。別の対応）。
 */
import type { CardInstance, GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type DriveResult, type Tweak } from "./effectBoard";
import { checkAttack, checkDestroyed, checkEnteredByEffect, checkNumberCombo, checkTurnEnd } from "./triggerBoard";

type Slot = { zone: "battle" | "rush"; a: string; b: string; tag: string };
const SLOTS_ALL: Record<"o" | "e", Slot[]> = {
  o: [
    { zone: "battle", a: "RK-281", b: "RK-045", tag: "ob" },
    { zone: "rush", a: "RK-280", b: "RK-045", tag: "or" },
    { zone: "rush", a: "XG2-082", b: "RS-570", tag: "ol" },
  ],
  e: [
    { zone: "battle", a: "RK-281", b: "RK-045", tag: "eb" },
    { zone: "rush", a: "RK-280", b: "RK-045", tag: "er" },
    { zone: "rush", a: "XG2-082", b: "RS-570", tag: "el" },
  ],
};
const mkTweak = (side: "a" | "b", keepOwnBattle: boolean): Tweak => (s) => {
  const add = (pid: "player1" | "player2", k: "o" | "e") => {
    const p = s.players[pid];
    const battle = [...p.battle];
    const rush = [...p.rush];
    for (const sl of SLOTS_ALL[k]) {
      const c = mk(side === "a" ? sl.a : sl.b, { instanceId: `X~V${sl.tag}`, commandHeld: true });
      if (sl.zone === "battle" && !(keepOwnBattle && k === "o")) battle.push(c);
      else rush.push(c);
    }
    return { ...p, battle, rush };
  };
  return { ...s, players: { ...s.players, player1: add("player1", "o"), player2: add("player2", "e") } };
};

const ZONES = ["hand", "deck", "battle", "rush", "power", "command", "discard", "removed", "resident"] as const;
function sig(r: DriveResult): string {
  if (r.kind === "error" || !r.state) return `ERR ${r.kind === "error" ? (r as { why: string }).why : ""}`;
  const s: GameState = r.state;
  const out: string[] = [`w=${s.winner ?? ""}`];
  for (const pid of ["player1", "player2"] as const) {
    const p = s.players[pid] as unknown as Record<string, unknown>;
    for (const z of ZONES) {
      const arr = (p[z] as CardInstance[] | undefined) ?? [];
      const tagged = arr.filter((c) => c.instanceId.startsWith("X~V")).map((c) => c.instanceId.slice(3));
      const rest = arr.filter((c) => !c.instanceId.startsWith("X~V")).length;
      if (tagged.length || rest) out.push(`${pid}.${z}=${rest}${tagged.length ? "+" + tagged.join(",") : ""}`);
    }
    for (const [k, v] of Object.entries(p)) if (typeof v === "number") out.push(`${pid}.${k}=${v}`);
  }
  return out.join(" ");
}

/** 比べると違うが正しいカード（理由つき）。 */
export const KNOWN_DIFFERENCES: Record<string, string> = {
  "RK-046": "本物のビークル RK-045 の名前を見る（オートバジン）",
  "RS-571": "必要パワー・名前が違う本物のビークルを素材に選ぶ",
  "SX-006": "必要パワーを満たしていない S ビークルを捨札にする（本物のビークルの必要パワーで結果が変わる）",
  "RK-180": "ビークルを選ぶ効果",
  "RK-324": "追加条件の素材がビークル",
  "RM-026": "ビークルを選ぶ効果",
  "RS-387": "ビークルを選ぶ効果",
  "XG2-025": "ビークルを選ぶ効果",
  "XG2-026": "ビークルを選ぶ効果",
  "XG2-027": "ビークルを選ぶ効果",
  "XG2-072": "追加条件の素材がビークル",
  "XG4-013": "ビークルを選ぶ効果",
  "XG4-014": "ビークルを選ぶ効果",
  "XG6-037": "ビークルを選ぶ効果",
};

/** 全カード（場に出るカードとオペレーション）を of 個に分けた part 番目（1 から）を比べ、違ったものを返す。 */
export async function actingEquivDiffs(part: number, of: number, onlyIds?: Set<string>): Promise<string[]> {
  const diffs: string[] = [];
  const cmp = (d: { id: string; name: string }, where: string, run: (t: Tweak) => DriveResult, keep = false) => {
    let ra: string, rb: string;
    try { ra = sig(run(mkTweak("a", keep))); } catch (e) { ra = "THROW " + String(e).slice(0, 80); }
    try { rb = sig(run(mkTweak("b", keep))); } catch (e) { rb = "THROW " + String(e).slice(0, 80); }
    if (ra !== rb) {
      const A = ra.split(" "), B = rb.split(" ");
      const onlyA = A.filter((x) => !B.includes(x)), onlyB = B.filter((x) => !A.includes(x));
      diffs.push(`${d.id} ${d.name} [${where}] A:${onlyA.join(" ")} | B:${onlyB.join(" ")}`);
    }
  };
  const cards = [...allFieldCards, ...allOperations].filter((_, i) => i % of === part - 1);
  for (const d of cards) {
    if (onlyIds && !onlyIds.has(d.id)) continue;
    await new Promise((r) => setImmediate(r));
    for (const policy of ["first", "last"] as const) {
      if (d.type === "operation") { cmp(d, `op ${policy}`, (t) => checkOperation(d, policy, undefined, t)); continue; }
      cmp(d, `rush ${policy}`, (t) => checkOnRush(d, policy, undefined, t));
      cmp(d, `enter ${policy}`, (t) => checkEnterBattle(d, policy, undefined, t));
      {
        const run = (t: Tweak) => checkActivations(d, policy, t).map((x) => `${x.where}: ${sig(x.outcome)}`).join(" ## ");
        let ra: string, rb: string;
        try { ra = run(mkTweak("a", false)); } catch { ra = "THROW"; }
        try { rb = run(mkTweak("b", false)); } catch { rb = "THROW"; }
        if (ra !== rb) diffs.push(`${d.id} ${d.name} [act ${policy}] A:${ra.slice(0, 400)} | B:${rb.slice(0, 400)}`);
      }
      if (d.type !== "unit") continue;
      cmp(d, `nc ${policy}`, (t) => checkNumberCombo(d, policy, t), true);
      cmp(d, `attack ${policy}`, (t) => checkAttack(d, policy, t), true);
      cmp(d, `destroyed ${policy}`, (t) => checkDestroyed(d, policy, undefined, t));
      cmp(d, `turnend-b ${policy}`, (t) => checkTurnEnd(d, policy, "battle", t), true);
      cmp(d, `turnend-r ${policy}`, (t) => checkTurnEnd(d, policy, "rush", t));
      cmp(d, `entered ${policy}`, (t) => checkEnteredByEffect(d, policy, "player2", t));
    }
  }
  return diffs;
}

/** 違ったもののうち、KNOWN_DIFFERENCES にないカードのもの。 */
export function unexpectedDiffs(diffs: string[]): string[] {
  return diffs.filter((line) => !(line.split(" ")[0]! in KNOWN_DIFFERENCES));
}
