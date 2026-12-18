/**
 * 「これが自軍パワーゾーンでオモテ向きになっている間」「これが自分の手札にある間」等、エリアの外にある間だけ働く効果は、
 * そのカードがエリアのユニットとして誘発（バトルエリアに出たとき・NC・撃破されたとき等）しても発動しない（dsl/dslCatalog.ts isOffFieldWhileEffect）。
 *
 * 2026-12-18 報告: イマジン（モモタロス PK-007）がラッシュエリアからバトルエリアに出たとき、パワーゾーンにある間の効果
 * 【最初からクライマックスだぜ】を使ったことになっていた（同じ形の RK-142〜RK-145、RK-303【擬態の解除】、XG3-002【宇宙を走る車】、XP-028【サモン・ワンダーパワー】も同じ）。
 * 本文にこの形の効果を持つすべてのカードを、自軍バトルエリアに置いてその誘発を起こし、その効果のログが出ないことを確かめる。
 */
import { describe, expect, it } from "vitest";
import type { EffectTrigger } from "@rangers-strike/cards";
import { getCardDslDocument } from "../dsl/effectLookup";
import { isOffFieldWhileEffect } from "../dsl/dslCatalog";
import { tryResolveDslTriggeredEffects } from "../dsl/triggerResolver";
import { base } from "./rushBoard";
import { mk } from "./effectBoard";
import type { GameState } from "../types/game";
import { enter, inst, st } from "../cardSpec/RS3-123-150.helpers";

type Hit = { cardId: string; effectId: string; name?: string; trigger: EffectTrigger["type"]; marks: string[] };
const HITS: Hit[] = [];
for (const id of Object.keys(base.definitions).sort()) {
  const doc = getCardDslDocument(id) as
    | { effects?: Array<{ id: string; name?: string; text?: string; trigger?: { type: EffectTrigger["type"] }; effects?: Array<{ keyword?: string }> }> }
    | undefined;
  for (const e of doc?.effects ?? []) {
    if (!e.trigger || e.trigger.type === "while_in_field") continue;
    if (isOffFieldWhileEffect(e)) {
      const marks = [e.id, ...(e.effects ?? []).map((p) => p.keyword).filter((k): k is string => !!k)];
      HITS.push({ cardId: id, effectId: e.id, name: e.name, trigger: e.trigger.type, marks });
    }
  }
}

function onField(cardId: string): GameState {
  const card = mk(cardId);
  return {
    ...base,
    turn: 5,
    phase: "battle",
    activePlayer: "player1",
    log: [],
    players: { ...base.players, player1: { ...base.players.player1, battle: [card], rush: [], hand: [] } },
  } as GameState;
}

describe("エリアの外にある間だけ働く効果は、エリアのユニット自身の誘発では発動しない", () => {
  it(`対象: ${HITS.length} 件（イマジン5枚・RK-303・XG3-002・XP-028 を含む）`, () => {
    const ids = HITS.map((h) => h.cardId);
    for (const id of ["PK-007", "RK-142", "RK-143", "RK-144", "RK-145", "RK-303", "XG3-002", "XP-028"]) expect(ids).toContain(id);
  });

  for (const h of HITS) {
    it(`${h.cardId} ${h.name ? `【${h.name}】` : h.effectId}（${h.trigger}）`, () => {
      const s = onField(h.cardId);
      const card = s.players.player1.battle[0]!;
      const r = tryResolveDslTriggeredEffects({ state: s, cardId: h.cardId, instanceId: card.instanceId, playerId: "player1", phasePlayerId: "player1", triggerType: h.trigger, logAction: "named_effect" });
      for (const m of h.marks) expect(r.logs.join("\n")).not.toContain(m);
      expect(r.state.pendingEffectChoice).toBeUndefined();
      if (h.trigger === "enter_battle" && base.definitions[h.cardId]?.type === "unit") {
        // 実際の手順: 自軍バトルフェイズにラッシュエリアからバトルエリアに出す。
        const moved = enter(st({ phase: "battle", player1: { rush: [inst(h.cardId, "u")] } }), `${h.cardId}:u`);
        for (const m of h.marks) expect(moved.log.join("\n")).not.toContain(m);
      }
    });
  }

  it("報告の手順: 自軍バトルフェイズにモモタロス（PK-007）をラッシュエリアからバトルエリアに出す → 【最初からクライマックスだぜ】は使われず、※で撃破される", () => {
    let s = st({ phase: "battle", player1: { rush: [inst("PK-007", "mo")] } });
    s = enter(s, "PK-007:mo");
    expect(s.log.join("\n")).not.toContain("power_faceup_feat");
    expect(s.players.player1.discard.map((c) => c.instanceId)).toContain("PK-007:mo");
  });
});
