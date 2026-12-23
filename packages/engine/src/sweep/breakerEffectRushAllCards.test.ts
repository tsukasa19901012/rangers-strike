/**
 * ブレイカーの同名制限（R-KW-BREAKER-01/02）× 効果でラッシュエリアに出すすべてのカードの網羅テスト。
 *
 * 2026-12-20 報告（共有盤面 ?s=qthyYFhh）: 場にスーパーゴセイレッド（SX-007、※ブレイカー）がいるのに、異次元からの翼（RS-605）で
 * 山札から2体目を出せた。ブレイカーは「本来のカード名がこれと同名の自軍ユニットまたは自軍ビークルがあるとき、これはラッシュすることが
 * できない」。効果でラッシュエリアに出すのもラッシュなので出せない。
 *
 * 本文に「ラッシュエリアに出」を持つすべてのカード（オペレーション・ラッシュしたとき・バトルエリアに出たとき・起動効果）を使う盤面で、
 * 自軍の場（ラッシュエリア）にブレイカーを持つ全カードを1枚ずつ置き、同じカードを手札・山札の上・捨札・オモテ向きのパワーにも置く。
 * 選択は先頭・末尾の両方で進め、場に同名がいるブレイカーのカードが新たに自軍の場に出ていないことを確かめる。
 * 調べるときは BR_DEBUG=1 で、出てしまったカードを表示する。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { all, real } from "./rushBoard";
import { allEffectUnits, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, hasEnterBattleTrigger, hasOnRushTrigger, type DriveResult, type Tweak } from "./effectBoard";

const TEXT = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const BREAKERS = all.filter((d) => real(d) && (d.type === "unit" || d.type === "vehicle") && /※ブレイカー/.test(TEXT(d)));
const BREAKER_IDS = new Set(BREAKERS.map((d) => d.id));
const PUTS_IN_RUSH = (d: CardDefinition) => /ラッシュエリアに出|置き換え/.test(TEXT(d));
const DEBUG = process.env.BR_DEBUG === "1";

let n = 0;
const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `brk-${cardId}-${n++}`, cardId, ...extra });

/** 場に同名のブレイカーを置き、同じカードを手札・山札の上・捨札・パワーにも置く。 */
const tweak: Tweak = (s: GameState) => {
  const p = s.players.player1;
  return {
    ...s,
    players: {
      ...s.players,
      player1: {
        ...p,
        rush: [...p.rush, ...BREAKERS.map((d) => mk(d.id))],
        hand: [...p.hand, ...BREAKERS.map((d) => mk(d.id))],
        deck: [...BREAKERS.map((d) => mk(d.id)), ...p.deck],
        discard: [...BREAKERS.map((d) => mk(d.id)), ...p.discard],
        power: [...p.power, ...BREAKERS.map((d) => mk(d.id, { faceDown: false }))],
      },
    },
  };
};

const fieldBreakers = (s: GameState | undefined): string[] =>
  s ? [...s.players.player1.rush, ...s.players.player1.battle].filter((c) => BREAKER_IDS.has(c.cardId)).map((c) => c.cardId) : [];

/** 最後の盤面の自軍の場で、同じブレイカーが2枚以上あるもの（最初の盤面で1枚ずつ置いている）。 */
function doubled(out: DriveResult): string[] {
  const counts = new Map<string, number>();
  for (const id of fieldBreakers(out.state)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].filter(([, c]) => c >= 2).map(([id]) => id);
}

type Run = { label: string; run: (policy: "first" | "last") => DriveResult[] };
const RUNS: Run[] = [];
for (const op of allOperations.filter(PUTS_IN_RUSH)) RUNS.push({ label: `${op.id} ${op.name}（オペレーション）`, run: (p) => [checkOperation(op, p, undefined, tweak)] });
for (const u of allEffectUnits.filter(PUTS_IN_RUSH)) {
  if (hasOnRushTrigger(u) && !BREAKER_IDS.has(u.id)) RUNS.push({ label: `${u.id} ${u.name}（ラッシュしたとき）`, run: (p) => [checkOnRush(u, p, undefined, tweak)] });
  if (hasEnterBattleTrigger(u)) RUNS.push({ label: `${u.id} ${u.name}（バトルエリアに出たとき）`, run: (p) => [checkEnterBattle(u, p, undefined, tweak)] });
  RUNS.push({ label: `${u.id} ${u.name}（起動効果）`, run: (p) => checkActivations(u, p, tweak).map((x) => x.outcome) });
}

describe("ブレイカーは、同名の自軍ユニット・ビークルがあれば効果でもラッシュエリアに出せない（2026-12-20 報告 ?s=qthyYFhh）", () => {
  it("対象（ブレイカーのカードと、効果でラッシュエリアに出すカード）", () => {
    expect(BREAKERS.map((d) => d.id)).toContain("SX-007");
    expect(RUNS.some((r) => r.label.startsWith("RS-605"))).toBe(true);
  });
  for (const r of RUNS) {
    it(r.label, () => {
      const bad: string[] = [];
      for (const policy of ["first", "last"] as const) {
        for (const out of r.run(policy)) {
          const d = doubled(out);
          if (d.length) bad.push(`${policy}: ${d.join(",")}${DEBUG ? " " + (out.state?.log.slice(-6).join(" / ") ?? "") : ""}`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
});
