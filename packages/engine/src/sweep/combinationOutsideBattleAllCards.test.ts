/**
 * コンビネーション（NC・JC・「〜からコンビネーションするとき」）は、自軍バトルフェイズに自軍バトルエリアに出たときだけ成立する（全カード）。
 * R-CN-04・grnrngr/faq-card-3 RS-172 の Q「コンビネーションの効果を発動できるかどうかは、自軍バトルフェイズに自軍ユニットを自軍バトルエリアに
 * 出したとき、その条件を満たしているかどうか」。
 *
 * 2026-12-31: 自軍ラッシュフェイズの置き換え（XG5-078・RK-022 等）や敵軍ターンの効果で出たときに、NC だけは止まっていたが、JC と
 * 「〜からコンビネーションするとき」の33枚が成立していた。
 *
 * 1つ前に並ぶカードが相手のときと、間に無関係のユニットをはさんだときで、出たあとの場が変わるか（＝コンビネーションしたか）を見る。
 * 逆に、「バトルエリアに出たとき」は自軍ラッシュフェイズに出ても、自軍バトルフェイズに出たときと同じに発動する。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { enterBattleByEffect } from "../testing/battleEntry";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { mk, ownTurnBoard } from "./effectBoard";
import { all, allUnitCards, plainUnits, real } from "./rushBoard";

const textOf = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const nameOf = (x: string) => x.normalize("NFKC").replace(/\s/g, "");
const COMBINES = /コンビネーション(する|した|しな)/;
const comboCards = allUnitCards.filter((d) => COMBINES.test(textOf(d)) || (d.comboNumber as unknown) === "L" || (d.comboNumber as unknown) === "R");
const blank = plainUnits.find((d) => !d.text && !d.comboNumber) ?? plainUnits[0]!;
const BOARDS = { battle: ownTurnBoard("battle", {}, 8), rush: ownTurnBoard("rush", {}, 8) };

/** コンビネーションの相手になりそうなカード（本文の「」の名前・特徴、同じカテゴリの L、無関係の S）。 */
function partners(d: CardDefinition): CardDefinition[] {
  const quoted = [...textOf(d).matchAll(/「([^」]+)」/g)].map((m) => nameOf(m[1]!));
  const large = allUnitCards.filter((x) => x.size === "L");
  return [
    ...new Set([
      ...all.filter((x) => real(x) && x.type !== "operation" && quoted.includes(nameOf(x.name))).slice(0, 4),
      ...quoted.flatMap((f) => [...allUnitCards.filter((x) => (x.features ?? []).includes(f)).slice(0, 3), ...large.filter((x) => (x.features ?? []).includes(f)).slice(0, 2)]),
      ...large.filter((x) => JSON.stringify(x.category) === JSON.stringify(d.category)).slice(0, 3),
      ...allUnitCards.filter((x) => x.size === "S" && x.category !== "DA").slice(0, 2),
    ]),
  ];
}

const clean = (x: string) => x.replace(/~\d+/g, "").replace(/\|res=.*/, "");
/** left のすぐ右（adjacent）か、無関係のユニットをはさんで card を出し、出たあとの様子を文字にする。 */
function enter(left: CardDefinition, card: CardDefinition, adjacent: boolean, turn: PlayerId, phase: "battle" | "rush"): string {
  const [l, c, b] = [mk(left.id), mk(card.id), mk(blank.id)];
  const s: GameState = {
    ...BOARDS[phase],
    activePlayer: turn,
    players: { ...BOARDS[phase].players, player1: { ...BOARDS[phase].players.player1, battle: adjacent ? [b, l] : [l, b], rush: [c] } },
  };
  const out = enterBattleByEffect(s, "player1", c.instanceId);
  const p = out.players.player1;
  const at = (x: CardInstance) => {
    const now = p.battle.find((y) => y.instanceId === x.instanceId);
    return now ? clean(JSON.stringify(now)) : "いない";
  };
  return JSON.stringify([out.pendingEffectChoice?.effectId, out.log.slice(s.log.length).map(clean), at(c), at(l), clean(JSON.stringify(p.modifiers ?? []))]);
}

describe("自軍バトルフェイズ以外にバトルエリアに出たとき（全カード）", () => {
  it("コンビネーション（NC・JC・「〜からコンビネーションするとき」）は成立しない", async () => {
    const bad = new Set<string>();
    const combined = new Set<string>();
    for (const d of comboCards) {
      await yieldToEventLoop();
      for (const other of partners(d)) {
        for (const [left, card] of [[other, d], [d, other]] as const) {
          if (card.type !== "unit") continue;
          if (enter(left, card, true, "player1", "battle") === enter(left, card, false, "player1", "battle")) continue;
          combined.add(d.id);
          for (const [turn, phase] of [["player2", "battle"], ["player1", "rush"]] as const) {
            if (enter(left, card, true, turn, phase) !== enter(left, card, false, turn, phase)) bad.add(`${left.id} ${left.name} → ${card.id} ${card.name}: ${turn === "player1" ? "自軍ラッシュフェイズ" : "敵軍ターン"}に成立した`);
          }
        }
      }
    }
    if (process.env.SWEEP_SHOW) console.log("コンビネーションのカード", comboCards.length, "成立を見た", combined.size);
    expect([...bad]).toEqual([]);
    // 自軍バトルフェイズでは成立している（見たつもりで何も見ていない、を防ぐ）。
    expect(combined.size).toBeGreaterThan(80);
  }, 300_000);

  it("「バトルエリアに出たとき」は、自軍ラッシュフェイズに出ても自軍バトルフェイズに出たときと同じに発動する", async () => {
    const bad: string[] = [];
    let fired = 0;
    // 文面が自軍バトルフェイズに限るもの・コンビネーションのものは除く。
    const targets = allUnitCards.filter((d) => /これがバトルエリアに出[たる]とき/.test(textOf(d)) && !/自軍バトルフェイズ/.test(textOf(d)) && !COMBINES.test(textOf(d)));
    for (const d of targets) {
      await yieldToEventLoop();
      const seen = (["rush", "battle"] as const).map((phase) => {
        const card = mk(d.id);
        const s = { ...BOARDS[phase], players: { ...BOARDS[phase].players, player1: { ...BOARDS[phase].players.player1, rush: [card, ...BOARDS[phase].players.player1.rush] } } };
        const out = enterBattleByEffect(s, "player1", card.instanceId);
        const choice = out.pendingEffectChoice?.sourceCardId === d.id ? out.pendingEffectChoice.effectId : "";
        return [choice, ...out.log.slice(s.log.length).filter((l) => l.includes(`|${d.id}|`) && !l.includes("|number_combo|")).map(clean)].join("\n");
      });
      if (seen[0] !== seen[1]) bad.push(`${d.id} ${d.name}: 自軍ラッシュフェイズ ${seen[0] || "なし"} ≠ 自軍バトルフェイズ ${seen[1] || "なし"}`);
      if (seen[1]) fired += 1;
    }
    if (process.env.SWEEP_SHOW) console.log("「バトルエリアに出たとき」", targets.length, "発動を見た", fired);
    expect(bad).toEqual([]);
    expect(fired).toBeGreaterThan(100);
  }, 300_000);
});
