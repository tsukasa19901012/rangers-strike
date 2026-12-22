/**
 * 合体の素材にするコマンドゾーンのカード × ラッシュのカテゴリの支払い（2026-12-22 の報告 ?s=fUchUiuG）。
 *
 * RS-347・SR-002 スーパーフォーメーションを使ったターンは、自軍コマンドゾーンのリリース状態のカードも合体の素材にできる
 * （XG3-006 ビクトリーウォーカー「ブルースローワー＋イエローアーマー＋ピンクエイダーとしてつかえる」を含む。atwiki/page-388 Q1）。
 * 素材にするカードがラッシュするユニットと同じカテゴリだと、カテゴリの支払いの候補にも入る。支払いを始められるかの判定が
 * 候補の先頭（素材にするカード）をホールドしたときだけを見ていたため、ほかのリリース状態のコマンドで払えるのにラッシュの手が出なかった。
 *
 * 5体以上の合体ユニットを必要とする特徴「メカ」のユニット全部で、
 *  - 素材にするコマンドゾーンのカードを支払いの候補の先に並べ、支払いに使えるコマンドを1つだけ後ろに置いてもラッシュできること
 *    （素材は捨札、支払いのコマンドはホールド）、
 *  - 1枚で複数の合体ユニットとしてつかえるカード（XG3-006・XG7-022・XG6-018）をコマンドゾーンの先頭に置いても同じこと、
 *  - 素材にするカードのほかに払えるコマンドが無ければラッシュできないこと
 * を確かめる。
 */
import { describe, expect, it } from "vitest";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { resolveZordFusionPartnerSlots } from "../dsl/zordBridge";
import { requiresAllFusionPartners, SUPER_FORMATION_RULE } from "../rules/zord";
import { canonicalCardName, fusionMaterialAliasNames } from "@rangers-strike/cards";
import { DEFS, inst, powerCards, released, rushBoard, zoneOf } from "../cardSpec/XG6-001-022.helpers";

type Cat = "WB" | "MA" | "OT" | "ET" | "DA";
type Def = { name: string; text?: string; features?: string[]; category?: string | string[]; powerCost?: string | number; rushAdditionalCondition?: { conditionId?: string } };
const def = (id: string) => DEFS[id] as unknown as Def;
const cats = (id: string): Cat[] => {
  const c = def(id).category;
  return (Array.isArray(c) ? c : c ? [c] : []).filter((x): x is Cat => ["WB", "MA", "OT", "ET", "DA"].includes(x));
};
const cost = (id: string): number => Number(String(def(id).powerCost ?? 0).replace(/[^0-9]/g, "")) || 0;
/** カテゴリ c のコマンドにだけなるテスト用のカード（ほかのカテゴリの支払いに使えない）。 */
const payCard = (c: Cat): string => (c === "WB" ? "TST-OP" : `TST-OP-${c}`);

/** 5体以上の合体ユニットを必要とする特徴「メカ」のユニット（SR-002 の対象）。 */
const UNITS = Object.keys(DEFS)
  .filter(
    (id) =>
      requiresAllFusionPartners(id) &&
      def(id).rushAdditionalCondition?.conditionId === "discard_fusion_unit" &&
      (def(id).features ?? []).includes("メカ") &&
      resolveZordFusionPartnerSlots(id).length >= 5 &&
      cats(id).length > 0,
  )
  .sort();

/** 1枚で複数の合体ユニットとしてつかえるカード（「※これは「A＋B…」としてつかえる」）。 */
const MULTI_ALIAS = Object.keys(DEFS)
  .map((id) => ({ id, names: fusionMaterialAliasNames(def(id).text).flatMap((a) => (/[＋+]/.test(a) ? [a.split(/[＋+]/).map((n) => canonicalCardName(n))] : []))[0] }))
  .filter((x): x is { id: string; names: string[] } => !!x.names && x.names.length >= 2 && !/Lユニットが(?:無|な)/.test(def(x.id).text ?? ""));

const slotNames = (slot: string[]): Set<string> => new Set(slot.map((id) => canonicalCardName(def(id).name)));

const SF = { kind: "rule", ruleId: SUPER_FORMATION_RULE, scope: "turn", sourceCardId: "SR-002" } as const;

function board(unitId: string, field: string[], command: CardInstance[]): GameState {
  const s = rushBoard({
    hand: [inst(unitId, "u")],
    rush: field.map((id, i) => inst(id, `f${i}`)),
    command,
    power: powerCards(cost(unitId) + 2),
  });
  return { ...s, players: { ...s.players, player1: { ...s.players.player1, modifiers: [...(s.players.player1.modifiers ?? []), SF] } } } as GameState;
}

const startAction = (s: GameState, id: string): GameAction | undefined =>
  getLegalActions(s).find((a) => a.playerId === "player1" && a.type === "initiate_command_payment" && "sourceInstanceId" in a && a.sourceInstanceId === id);

/** 支払いを始め、合法な選び方で支払い、素材を選ぶ窓・反応はそのまま進めてラッシュを終える。 */
function rush(s0: GameState, id: string): { ok: boolean; state: GameState; why?: string } {
  const start = startAction(s0, id);
  if (!start) return { ok: false, state: s0, why: "no initiate_command_payment" };
  let r = applyAction(s0, start);
  if (!r.ok) return { ok: false, state: s0, why: r.error };
  let s = r.state!;
  for (let i = 0; i < 20; i++) {
    const pending = Object.entries(s).some(([k, v]) => k.startsWith("pending") && k !== "pendingBattleToRushPhasePlayerId" && v != null && !(Array.isArray(v) && v.length === 0));
    if (!pending) break;
    const actor: PlayerId = getActionPlayerId(s);
    const acts = getLegalActions(s).filter((a) => a.playerId === actor && !/cancel|end_phase/.test(a.type));
    const a = acts.find((x) => x.type === "resolve_command_payment" || x.type === "pick_fusion_material" || x.type === "confirm_fusion_material") ?? acts.find((x) => /pass/.test(x.type)) ?? acts[0];
    if (!a) return { ok: false, state: s, why: "stuck" };
    r = applyAction(s, a);
    if (!r.ok) return { ok: false, state: s, why: `${a.type}: ${r.error}` };
    s = r.state!;
  }
  return { ok: true, state: s };
}

describe("SR-002 で合体の素材にするコマンドゾーンのカードが、カテゴリの支払いの候補の先にあってもラッシュできる", () => {
  it("対象のユニットがある（5体以上の合体ユニットを必要とする特徴「メカ」のユニット）", () => {
    expect(UNITS).toContain("RS-382");
    expect(UNITS.length).toBeGreaterThanOrEqual(5);
  });

  for (const unitId of UNITS) {
    const slots = resolveZordFusionPartnerSlots(unitId);
    const pay = cats(unitId)[0]!;
    // 先頭の2枠はラッシュエリア、残りはコマンドゾーン（リリース状態）。支払いに使えるのは最後の1枚だけ。
    const field = slots.slice(0, 2).map((slot) => slot[0]!);
    const fromCommand = slots.slice(2).map((slot) => slot[0]!);

    it(`${unitId} ${def(unitId).name}: 素材3枚をコマンドゾーンの先に置き、支払いのコマンドが後ろに1つだけでもラッシュできる`, () => {
      const s = board(unitId, field, [...fromCommand.map((id, i) => released(id, `m${i}`)), released(payCard(pay), "pay")]);
      const r = rush(s, `${unitId}:u`);
      expect(r.ok, r.why).toBe(true);
      expect(zoneOf(r.state, "player1", `${unitId}:u`)).toBe("rush");
      fromCommand.forEach((id, i) => expect(zoneOf(r.state, "player1", `${id}:m${i}`), id).toBe("discard"));
      field.forEach((id, i) => expect(zoneOf(r.state, "player1", `${id}:f${i}`), id).toBe("discard"));
      const paid = r.state.players.player1.command.find((c) => c.instanceId === `${payCard(pay)}:pay`);
      expect(paid?.commandHeld).toBe(true);
    });

    it(`${unitId} ${def(unitId).name}: 支払いのコマンドを先に置いてもラッシュできる`, () => {
      const s = board(unitId, field, [released(payCard(pay), "pay"), ...fromCommand.map((id, i) => released(id, `m${i}`))]);
      const r = rush(s, `${unitId}:u`);
      expect(r.ok, r.why).toBe(true);
      expect(zoneOf(r.state, "player1", `${unitId}:u`)).toBe("rush");
    });

    const unitCats = new Set(cats(unitId));
    const sharesCat = fromCommand.some((id) => cats(id).some((c) => unitCats.has(c)));
    if (sharesCat) {
      it(`${unitId} ${def(unitId).name}: 素材にするカードのほかに払えるコマンドが無ければラッシュできない`, () => {
        const s = board(unitId, field, fromCommand.map((id, i) => released(id, `m${i}`)));
        expect(startAction(s, `${unitId}:u`)).toBeUndefined();
      });
    }

    for (const alias of MULTI_ALIAS) {
      // 別名の名前をそれぞれ別の枠に割り当てられるか。
      const covered: number[] = [];
      for (const name of alias.names) {
        const i = slots.findIndex((slot, k) => !covered.includes(k) && slotNames(slot).has(name));
        if (i < 0) break;
        covered.push(i);
      }
      if (covered.length !== alias.names.length) continue;
      const rest = slots.flatMap((slot, i) => (covered.includes(i) ? [] : [slot[0]!]));
      it(`${unitId} ${def(unitId).name}: ${alias.id} ${def(alias.id).name}（${alias.names.join("＋")}）をコマンドゾーンの先頭に置いても、後ろのコマンドで払ってラッシュできる`, () => {
        const s = board(unitId, rest, [released(alias.id, "al"), released(payCard(pay), "pay")]);
        const r = rush(s, `${unitId}:u`);
        expect(r.ok, r.why).toBe(true);
        expect(zoneOf(r.state, "player1", `${unitId}:u`)).toBe("rush");
        expect(zoneOf(r.state, "player1", `${alias.id}:al`)).toBe("discard");
        expect(r.state.players.player1.command.find((c) => c.instanceId === `${payCard(pay)}:pay`)?.commandHeld).toBe(true);
      });
    }
  }
});
