/**
 * 「このとき出したユニットの効果は発動しない」で止まるのは、出したユニット自身の「ラッシュしたとき」だけ（R-RUSH-24。XG2-055 変身一発 公式 Q1
 * 「それ以外は有効です」）。両側から全カードで見る。
 *
 * 2026-12-30: 変身一発だけ、超電子レーダーなどほかのカードの「ラッシュしたとき」まで止めていた。逆に、RS-188 アチャとコチャ・XG1-026 ヤミマル・
 * XG6-044 NEW電王SF の※は、止まるはずのときも働いていた。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { updatePlayer } from "../core/helpers";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import { CHOICE_RESOLVERS } from "../rules/xg7/xg7Registry";
import { onRushDeclaration } from "../rules/onRushDeclaration";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { allCards } from "./allTriggers";
import { allFieldCards, mk, ownTurnBoard } from "./effectBoard";
import { allUnitCards } from "./rushBoard";

const HERO = "TST-SILENT-HERO";
const allFeatures = [...new Set(allFieldCards.flatMap((d) => d.features ?? []))];
/** 効果を持たず、どの「…をラッシュしたとき」の条件にも合う S ユニット。 */
const heroDef = {
  ...allUnitCards.find((d) => d.size === "S" && !d.rushAdditionalCondition)!,
  id: HERO,
  name: "何の効果も持たないユニット",
  text: "",
  features: allFeatures,
  category: ["DA", "WB", "OT", "ET", "MA"],
  powerCost: 1,
  bp: 3000,
} as unknown as CardDefinition;

/** player1 のラッシュフェイズに、変身一発で手札の1枚を選ぶところ。 */
function choosing(unit: string, tweak: (s: GameState) => GameState): { state: GameState; id: string } {
  const card = mk(unit);
  const op = mk("XG2-055");
  const s = tweak({ ...ownTurnBoard("rush", { hand: [card] }, 6), definitions: { ...ownTurnBoard("rush", {}, 0).definitions, [HERO]: heroDef } });
  const p1 = s.players.player1;
  const choice: PendingEffectChoice = {
    playerId: "player1",
    phasePlayerId: "player1",
    sourceCardId: "XG2-055",
    sourceInstanceId: op.instanceId,
    effectId: "xg2_055_henshin_ippatsu",
    kind: "select_unit",
    validInstanceIds: [card.instanceId],
    selectedInstanceIds: [],
    selectCount: 1,
    optional: true,
  };
  return { state: { ...s, players: { ...s.players, player1: { ...p1, discard: [...p1.discard, op] } }, pendingEffectChoice: choice }, id: card.instanceId };
}

const byHenshin = ({ state, id }: { state: GameState; id: string }): GameState => {
  const r = applyAction(state, { type: "resolve_effect_choice", playerId: "player1", instanceId: id });
  if (!r.ok) throw new Error(`変身一発: ${r.error}`);
  return r.state;
};
/** 「効果は発動しない」の付かない効果で出したとき（同じ場面・同じ操作で、効果だけが違う）。 */
const PLAIN_EFFECT = "tst_plain_deploy";
CHOICE_RESOLVERS[PLAIN_EFFECT] = (state, _playerId, instanceId) => {
  const p1 = state.players.player1;
  const card = p1.hand.find((c) => c.instanceId === instanceId)!;
  const placed: GameState = {
    ...state,
    pendingEffectChoice: undefined,
    ...updatePlayer(state, "player1", { ...p1, hand: p1.hand.filter((c) => c !== card), rush: [...p1.rush, card] }),
  };
  const out = finalizeEffectRush(placed, "player1", [instanceId], "player1");
  return { state: { ...out.state, log: [...out.state.log, ...out.logs] }, log: "player1|tst_plain_deploy" };
};
const byPlainEffect = ({ state, id }: { state: GameState; id: string }): GameState =>
  byHenshin({ state: { ...state, pendingEffectChoice: { ...state.pendingEffectChoice!, effectId: PLAIN_EFFECT } }, id });

/** 開いた選択をすべて「する」で進め、開いた選択と記録を返す。 */
function settle(start: GameState): { state: GameState; opened: string[]; stuck: string | null } {
  let s = start;
  const opened: string[] = [];
  for (let step = 0; step < 60; step += 1) {
    const waiting = Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));
    if (!waiting) return { state: s, opened, stuck: null };
    if (s.pendingEffectChoice) opened.push(`${s.pendingEffectChoice.sourceCardId}:${s.pendingEffectChoice.effectId}`);
    const actor = getActionPlayerId(s);
    const legal = getLegalActions(s).filter((a) => a.playerId === actor && !/cancel|end_phase|end_turn/.test(a.type));
    const a = legal.find((x) => !/^(skip|pass|decline)/.test(x.type)) ?? legal[0];
    if (!a) return { state: s, opened, stuck: `${s.pendingEffectChoice?.effectId ?? "選択以外の待ち"} で手が無い` };
    const r = applyAction(s, a);
    if (!r.ok) return { state: s, opened, stuck: `${a.type}: ${r.error}` };
    s = r.state;
  }
  return { state: s, opened, stuck: "終わらない" };
}

/** そのカードを、両軍の働きうる場所に置く。 */
const withPartner = (partner: CardDefinition) => (s: GameState): GameState => {
  const put = (p: PlayerId) => {
    const own = s.players[p];
    const field: CardInstance[] = partner.type === "operation" ? [] : [mk(partner.id)];
    return {
      ...own,
      operation: partner.type === "operation" ? [mk(partner.id)] : own.operation,
      rush: [...own.rush, ...field],
      battle: partner.type === "operation" ? own.battle : [...own.battle, mk(partner.id)],
      power: [...own.power, mk(partner.id, { faceDown: false })],
      hand: [...own.hand, mk(partner.id)],
    };
  };
  return { ...s, players: { player1: put("player1"), player2: put("player2") } };
};

describe("「出したユニットの効果は発動しない」で止まる範囲", () => {
  const PARTS = 4;
  for (let part = 0; part < PARTS; part += 1) {
    it(`変身一発で出しても、ほかのカードの「ラッシュしたとき」「ラッシュされたとき」は、ふつうに効果で出したときと同じに働く（全カード ${part + 1}/${PARTS}）`, async () => {
      const bad: string[] = [];
      let worked = 0;
      for (const [i, partner] of allCards.entries()) {
        if (i % PARTS !== part) continue;
        await yieldToEventLoop();
        const board = choosing(HERO, withPartner(partner));
        const henshin = settle(byHenshin(board));
        const plain = settle(byPlainEffect(board));
        const lines = (r: typeof plain) => r.state.log.filter((l) => l.includes(`|${partner.id}|`) && !l.includes("|resolve_effect_choice|XG2-055|")).join("\n");
        if (henshin.stuck) bad.push(`${partner.id} ${partner.name}: ${henshin.stuck}`);
        if (henshin.opened.join() !== plain.opened.join()) bad.push(`${partner.id} ${partner.name}: 開いた選択 ${henshin.opened.join() || "なし"} ≠ ${plain.opened.join() || "なし"}`);
        else if (lines(henshin) !== lines(plain)) bad.push(`${partner.id} ${partner.name}: 記録が違う\n${lines(henshin)}\n≠\n${lines(plain)}`);
        if (plain.opened.length > 0 || lines(plain)) worked += 1;
      }
      expect(bad).toEqual([]);
      // 見たつもりで何も見ていない、を防ぐ。
      expect(worked).toBeGreaterThan(5);
    }, 120_000);
  }

  it("出したユニット自身の「ラッシュしたとき」は、どの S ユニットでも働かない", async () => {
    const bad: string[] = [];
    let normal = 0;
    for (const unit of allUnitCards.filter((d) => d.size === "S" && onRushDeclaration(d.id) !== "none")) {
      await yieldToEventLoop();
      const board = choosing(unit.id, (s) => s);
      const own = (r: ReturnType<typeof settle>, before: GameState) =>
        [...r.opened.filter((x) => x.startsWith(`${unit.id}:`)), ...r.state.log.slice(before.log.length).filter((l) => l.includes(`|${unit.id}|`))];
      const silent = settle(byHenshin(board));
      if (silent.stuck) bad.push(`${unit.id} ${unit.name}: ${silent.stuck}`);
      const worked = own(silent, board.state);
      if (worked.length > 0) bad.push(`${unit.id} ${unit.name}: ${worked.join("、")}`);
      if (own(settle(byPlainEffect(board)), board.state).length > 0) normal += 1;
    }
    expect(bad).toEqual([]);
    expect(normal).toBeGreaterThan(40);
  }, 120_000);
});
