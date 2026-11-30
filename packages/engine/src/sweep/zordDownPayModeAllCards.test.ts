/**
 * 全カード: 必要パワー「－」（「自軍「X」1体を捨札にすれば／パワーゾーンに送れば必要パワー0になる」等）のユニットを効果で出すとき
 * （rules/effectRush.ts の効果ラッシュ。ランドバルカン・ライドラプター・ラジエッカー等が使う）、
 * - 必要パワーも満たしていれば「追加条件を使う／使わない」を選べる（どちらでも出せて、止まらない）。
 * - 必要パワーが足りなければ選択は出ず、追加条件を使って出す。
 * 2026-11-29 の報告（XG3-063 ドレイクMF【キャストオフ】がパワー7でもドレイクMFを送った）の横展開。
 * パワーのカードを素材にする XG6-032（zord_down_discard_power_cards）は素材の場所が違うので、src/xg6032EffectRush.test.ts で見る。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { parsePowerCost } from "../core/catalog";
import { EFFECT_RUSH_PAY_MODE, startEffectRush } from "../rules/effectRush";
import { collectZordDownMaterials, needsZordDownPayment } from "../rules/zordDown";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState } from "../types/game";
import { deckCards, inst, powerCards, rushBoard, zoneOf } from "../cardSpec/XG3-063-083.helpers";
import { allFieldCards } from "./effectBoard";

const downCards = allFieldCards.filter((d) => d.type === "unit" && needsZordDownPayment(d.id, d.powerCost, d) && d.rushAdditionalCondition?.conditionId !== "zord_down_discard_power_cards");
const units = allFieldCards.filter((d) => d.type === "unit");

/** この「－」カードの追加条件の素材になる、ラッシュエリアに置くユニット（無ければ undefined）。 */
function materialFor(card: CardDefinition): string | undefined {
  const base = rushBoard({ hand: [inst(card.id, "z")], deck: deckCards(5) });
  const text = card.rushAdditionalCondition?.text ?? "";
  const named = [...text.matchAll(/「([^」]+)」/g)].map((m) => m[1]!);
  const ordered = [...units.filter((u) => named.some((n) => u.name === n || (u.features ?? []).includes(n))), ...units];
  for (const u of ordered) {
    if (u.id === card.id) continue;
    const player = { ...base.players.player1, rush: [inst(u.id, "mat")] };
    if (collectZordDownMaterials(player, base.definitions, card.id, `${card.id}:z`).length > 0) return u.id;
  }
  return undefined;
}

function rushIt(card: CardDefinition, material: string, power: number): GameState {
  return startEffectRush(rushBoard({ hand: [inst(card.id, "z")], rush: [inst(material, "mat")], power: powerCards(power), deck: deckCards(5) }), {
    playerId: "player1",
    phasePlayerId: "player1",
    effectId: "sweep_rush",
    sourceCardId: "TST-UNIT-0",
    fromZone: "hand",
    candidates: [`${card.id}:z`],
    maxCount: 1,
    requireConditions: true,
    mandatory: true,
  });
}

/** 残りの選択（送り先・素材など）を先頭の候補で解決する。 */
function finish(s: GameState): GameState {
  for (let i = 0; i < 8 && s.pendingEffectChoice; i++) {
    const p = s.pendingEffectChoice;
    const r = applyAction(s, { type: "resolve_effect_choice", playerId: p.playerId, instanceId: p.validInstanceIds[0]! });
    if (!r.ok) break;
    s = r.state;
  }
  return s;
}

describe("全カード: 必要パワー「－」のユニットを効果で出すとき、必要パワーも満たしていれば追加条件を使うか選べる", () => {
  it("対象のカードがある", () => {
    expect(downCards.length).toBeGreaterThan(90);
  });

  it("どのカードでも、選べる・選んだ方で出せる・足りなければ選択なし", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const card of downCards) {
      const material = materialFor(card);
      if (!material) continue;
      const cost = parsePowerCost(card.powerCost);
      if (!Number.isFinite(cost) || cost <= 0) continue;
      checked++;
      const s = rushIt(card, material, cost);
      const c = s.pendingEffectChoice;
      if (c?.effectId !== EFFECT_RUSH_PAY_MODE || c.validInstanceIds.join() !== "zord_down,pay_power") {
        problems.push(`${card.id}: パワー${cost}で選択が出ない（${c?.effectId ?? "選択なし"}）`);
        continue;
      }
      const power = finish(applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "pay_power" }).state);
      if (zoneOf(power, "player1", `${card.id}:z`) !== "rush" || zoneOf(power, "player1", `${material}:mat`) !== "rush" || power.pendingEffectRush) {
        problems.push(`${card.id}: 使わないを選んで出せない／素材が動いた`);
      }
      const down = finish(applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "zord_down" }).state);
      if (zoneOf(down, "player1", `${card.id}:z`) !== "rush" || zoneOf(down, "player1", `${material}:mat`) === "rush" || down.pendingEffectRush) {
        problems.push(`${card.id}: 使うを選んで出せない／素材が残った`);
      }
      const low = finish(rushIt(card, material, 0));
      if (low.log.some((l) => l.includes(EFFECT_RUSH_PAY_MODE)) || zoneOf(low, "player1", `${card.id}:z`) !== "rush") {
        problems.push(`${card.id}: パワー0で追加条件を使って出せない`);
      }
    }
    expect(checked).toBeGreaterThan(80);
    expect(problems).toEqual([]);
  });
});
