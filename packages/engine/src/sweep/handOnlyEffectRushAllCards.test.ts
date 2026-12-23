/**
 * ※「これは手札からしかラッシュできない」「これは手札または常駐置場からしかラッシュできない」× 効果でラッシュエリアに出すすべてのカード。
 *
 * 効果でエリアに出すのもラッシュ（R-RUSH-01/02）なので、山札・捨札・パワー・コマンドゾーンからは出せない（XG6-031・XP-017 カード評価
 * 「ファイナルフォームライドは使えない」「仮面ライダーストロンガー（XG3）の効果でラッシュされない」）。モーフと一部の効果しか見ていなかった（2026-12-23）。
 *
 * まず、効果の条件に合う特徴・カテゴリ・サイズを持たせた※の無いカードを手札以外の全ゾーンに置いて、そこから出せる効果を見つける。
 * 見つかった効果で、※を持つ4枚を1枚ずつ同じゾーンの先頭と末尾に置き、場に出ていないことを見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { allEffectUnits, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, hasEnterBattleTrigger, hasOnRushTrigger, type DriveResult, type Tweak } from "./effectBoard";
import { featuresIn } from "./traitSource";

const TEXT = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
/** 手札からしかラッシュできないカード（XG4-052 は常駐置き場からも）。 */
const HAND_ONLY = ["XP-017", "XG4-052", "XG6-031", "XG6-035"];
const ZONES = ["deck", "discard", "power", "command"] as const;

let n = 0;
const at = (zone: string, cardId: string): CardInstance => ({ instanceId: `hand-only-${zone}-${n++}`, cardId });
/** ids のカードを、手札以外の全ゾーンの先頭と末尾に置く。 */
const place = (ids: string[], defs: CardDefinition[] = []): Tweak => (s: GameState) => {
  const p = s.players.player1;
  const zones = Object.fromEntries(ZONES.map((z) => [z, [...ids.map((id) => at(z, id)), ...p[z], ...ids.map((id) => at(z, id))]]));
  return { ...s, definitions: { ...s.definitions, ...Object.fromEntries(defs.map((d) => [d.id, d])) }, players: { ...s.players, player1: { ...p, ...zones } } };
};
/** card の条件に合う中身の、※の無いカード。 */
function plainCards(card: CardDefinition): CardDefinition[] {
  const names = [...TEXT(card).matchAll(/「([^」]+)」/g)].map((m) => m[1]!);
  const features = [...new Set([...featuresIn(card.text ?? ""), "メカ", "人型", "男", "女", "仮面ライダー"])];
  return (["S", "S", "M", "L"] as const).map(
    (size, i) => ({ id: `PLAIN-${i}`, name: names[i] ?? `ふつう${i}`, type: "unit", size, category: ["OT", "ET", "MA", "WB", "DA"], bp: 3000, powerCost: 1, comboNumber: "RC", features, text: "", rarity: "N", expansion: "hand" }) as unknown as CardDefinition,
  );
}

const entered = (out: DriveResult): string[] => (out.state ? [...out.state.players.player1.rush, ...out.state.players.player1.battle].filter((c) => c.instanceId.startsWith("hand-only-")).map((c) => `${c.cardId} ${c.instanceId.split("-")[2]}`) : []);

type Run = { label: string; card: CardDefinition; run: (policy: "first" | "last", tweak: Tweak) => DriveResult[] };
const RUNS: Run[] = [];
const PUTS = (d: CardDefinition) => /ラッシュエリアに出|エリアに出す|置き換え|バトルエリアの最後に出/.test(TEXT(d)) && !HAND_ONLY.includes(d.id);
for (const op of allOperations.filter(PUTS)) RUNS.push({ label: `${op.id} ${op.name}（オペレーション）`, card: op, run: (p, t) => [checkOperation(op, p, undefined, t)] });
for (const u of allEffectUnits.filter(PUTS)) {
  if (hasOnRushTrigger(u)) RUNS.push({ label: `${u.id} ${u.name}（ラッシュしたとき）`, card: u, run: (p, t) => [checkOnRush(u, p, undefined, t)] });
  if (hasEnterBattleTrigger(u)) RUNS.push({ label: `${u.id} ${u.name}（バトルエリアに出たとき）`, card: u, run: (p, t) => [checkEnterBattle(u, p, undefined, t)] });
  RUNS.push({ label: `${u.id} ${u.name}（起動効果）`, card: u, run: (p, t) => checkActivations(u, p, t).map((x) => x.outcome) });
}

describe("手札からしかラッシュできないカードは、効果でも手札以外からは出せない", () => {
  let reached = 0;
  for (const r of RUNS) {
    it(r.label, () => {
      const plain = plainCards(r.card);
      const tweak = place(plain.map((d) => d.id), plain);
      if (!(["first", "last"] as const).some((policy) => r.run(policy, tweak).some((out) => entered(out).length > 0))) return;
      reached++;
      const bad = HAND_ONLY.flatMap((id) => (["first", "last"] as const).flatMap((policy) => r.run(policy, place([id])).flatMap(entered).map((x) => `${policy}: ${x}`)));
      expect(bad).toEqual([]);
    }, 60000);
  }
  it("手札以外から出す効果を十分な数だけ動かしている", () => {
    expect(reached).toBeGreaterThan(35);
  });
});
