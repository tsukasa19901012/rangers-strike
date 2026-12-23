/**
 * RS-347・SR-002 スーパーフォーメーション × 特徴「メカ」の合体ユニットの全ての合体の組み合わせ（2026-12-22 の報告
 * 「スーパーフォーメーションでどうやってマックスビクトリーロボ出す？」）。
 *
 * 「X（または、A＋B＋…）」のある合体ユニットは、選んだ組み合わせの合体ユニットの数で「5体以上」を数える（grnrngr/faq-card-8 RS-565 Q1・
 * RS-569 Q2、atwiki/page-1841「実際に使う組み合わせで参照しなければならない」）。XG3-005 マックスビクトリーロボは「ビクトリーロボ＋ライナーボーイ」
 * なら2体、「レッドラダー＋ブルースローワー＋グリーンホバー＋イエローアーマー＋ピンクエイダー＋ライナーボーイ」なら6体で、XG3-006 ビクトリーウォーカーは
 * そのうち3体分になる（atwiki/page-388 Q1 はビクトリーロボの同じ形）。ビクトリーウォーカーを使うときだけ「または」の前の2体で数えていたため、
 * コマンドゾーンのビクトリーウォーカーや、場のビクトリーウォーカーとコマンドゾーンの残りの素材でマックスビクトリーロボをラッシュできなかった。
 *
 * 組み合わせごとに、
 *  - 5体以上なら、どの枠の素材がコマンドゾーン（リリース状態）にあってもラッシュでき、全部コマンドゾーンでもよいこと、
 *  - 4体以下なら、コマンドゾーンのカードでは補えないこと、
 *  - 1枚で複数の合体ユニットとしてつかえるカードを、場・コマンドゾーンのどちらに置いても同じ数え方になること、
 *  - ホールド状態のカードは使えず、スーパーフォーメーションを使っていなければ補えないこと
 * を確かめる。
 */
import { describe, expect, it } from "vitest";
import { canonicalCardName, fusionMaterialAliasNames } from "@rangers-strike/cards";
import type { CardInstance, GameState } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getFusionPickActions } from "../core/legalActions";
import { resolveZordFusionRoutes } from "../dsl/zordBridge";
import { requiresAllFusionPartners, SUPER_FORMATION_RULE } from "../rules/zord";
import { DEFS, canStartRush, held, inst, powerCards, released, rushBoard, rushFromHand, settle, zoneOf, type Cat } from "../cardSpec/XG6-001-022.helpers";

type Def = { name: string; text?: string; features?: string[]; category?: string | string[]; powerCost?: string | number; rushAdditionalCondition?: { conditionId?: string } };
const def = (id: string) => DEFS[id] as unknown as Def;
const cats = (id: string): Cat[] => {
  const c = def(id).category;
  return (Array.isArray(c) ? c : [c]).filter((x): x is Cat => ["WB", "MA", "OT", "ET", "DA"].includes(x as string));
};
const cost = (id: string): number => Number(String(def(id).powerCost ?? 0).replace(/[^0-9]/g, "")) || 0;
/** 支払いにだけ使えるコマンド（合体の素材にならない）。 */
const payCards = (id: string): CardInstance[] => cats(id).map((c) => released(c === "WB" ? "TST-OP" : `TST-OP-${c}`, `pay-${c}`));

const UNITS = Object.keys(DEFS)
  .filter((id) => requiresAllFusionPartners(id) && def(id).rushAdditionalCondition?.conditionId === "discard_fusion_unit" && (def(id).features ?? []).includes("メカ"))
  .sort();

const MULTI_ALIAS = Object.keys(DEFS).flatMap((id) => {
  const names = fusionMaterialAliasNames(def(id).text)
    .map((a) => a.split(/[＋+]/).map((n) => canonicalCardName(n)))
    .find((parts) => parts.length >= 2);
  return names ? [{ id, names }] : [];
});

const SF = { kind: "rule", ruleId: SUPER_FORMATION_RULE, scope: "turn", sourceCardId: "SR-002" } as const;

function board(unitId: string, field: string[], command: CardInstance[], superFormation = true): GameState {
  const s = rushBoard({
    hand: [inst(unitId, "u")],
    rush: field.map((id, i) => inst(id, `f${i}`)),
    // rushFromHand は支払いの候補の先頭から払うので、支払いだけのコマンドを先に置く（並び順の違いは fusionCommandMaterialPaymentAllCards.test.ts）。
    command: [...payCards(unitId), ...command],
    power: powerCards(cost(unitId) + 2),
  });
  if (!superFormation) return s;
  return { ...s, players: { ...s.players, player1: { ...s.players.player1, modifiers: [...(s.players.player1.modifiers ?? []), SF] } } } as GameState;
}

const cmd = (ids: string[]) => ids.map((id, i) => released(id, `c${i}`));

/** ラッシュでき、素材がすべて場・コマンドゾーンを離れた。 */
function rushes(unitId: string, field: string[], command: string[]): { ok: boolean; why?: string } {
  const r = rushFromHand(board(unitId, field, cmd(command)), "player1", `${unitId}:u`);
  if (!r.ok) return { ok: false, why: r.error ?? "rush failed" };
  const s = settle(r.state);
  if (zoneOf(s, "player1", `${unitId}:u`) !== "rush") return { ok: false, why: `unit in ${zoneOf(s, "player1", `${unitId}:u`)}` };
  const left = [...field.map((id, i) => `${id}:f${i}`), ...command.map((id, i) => `${id}:c${i}`)].filter((iid) =>
    ["rush", "battle", "command"].includes(zoneOf(s, "player1", iid) ?? ""),
  );
  return left.length ? { ok: false, why: `not used: ${left.join(",")}` } : { ok: true };
}

const names = (ids: string[]) => ids.map((id) => def(id).name).join("＋");
const without = (ids: string[], i: number) => ids.filter((_, j) => j !== i);

describe("スーパーフォーメーション × 特徴「メカ」の合体ユニットの全ての組み合わせ", () => {
  it("対象のユニットと、1枚で複数の合体ユニットとしてつかえるカードがある", () => {
    expect(UNITS).toEqual(expect.arrayContaining(["RS-382", "RS-565", "RS-569", "XG3-005", "XG6-020"]));
    expect(MULTI_ALIAS.map((a) => a.id)).toContain("XG3-006");
  });

  for (const unitId of UNITS) {
    describe(`${unitId} ${def(unitId).name}`, () => {
      for (const route of resolveZordFusionRoutes(unitId)) {
        const ids = route.map((slot) => slot[0]!);
        const label = `${ids.length}体: ${names(ids)}`;

        if (ids.length < 5) {
          it(`${label} — 4体以下の組み合わせは、コマンドゾーンのカードで補えない`, () => {
            ids.forEach((id, i) => expect(canStartRush(board(unitId, without(ids, i), cmd([id])), "player1", `${unitId}:u`), id).toBe(false));
          });
          continue;
        }

        it(`${label} — どの1体がコマンドゾーンにあってもラッシュできる`, () => {
          ids.forEach((id, i) => expect(rushes(unitId, without(ids, i), [id]), id).toEqual({ ok: true }));
        });
        it(`${label} — 全部コマンドゾーンにあってもラッシュできる`, () => {
          expect(rushes(unitId, [], ids)).toEqual({ ok: true });
        });

        for (const alias of MULTI_ALIAS) {
          const covered: number[] = [];
          for (const name of alias.names) {
            const i = route.findIndex((slot, k) => !covered.includes(k) && slot.some((id) => canonicalCardName(def(id).name) === name));
            if (i >= 0) covered.push(i);
          }
          if (covered.length !== alias.names.length) continue;
          const rest = ids.filter((_, i) => !covered.includes(i));
          const a = `${label} のうち ${alias.names.join("＋")} を ${alias.id} ${def(alias.id).name} 1枚で`;

          it(`${a} — コマンドゾーンに置き、残りは場`, () => {
            expect(rushes(unitId, rest, [alias.id])).toEqual({ ok: true });
          });
          it(`${a} — 場に置き、残りはどれがコマンドゾーンでもよい`, () => {
            rest.forEach((id, i) => expect(rushes(unitId, [alias.id, ...without(rest, i)], [id]), id).toEqual({ ok: true }));
            expect(rushes(unitId, [alias.id], rest)).toEqual({ ok: true });
          });
          it(`${a} — 全部コマンドゾーン`, () => {
            expect(rushes(unitId, [], [alias.id, ...rest])).toEqual({ ok: true });
          });
          it(`${a} — 残りの1体がどこにもなければラッシュできない`, () => {
            rest.forEach((id, i) => expect(canStartRush(board(unitId, without(rest, i), cmd([alias.id])), "player1", `${unitId}:u`), id).toBe(false));
          });
          it(`${a} — ホールド状態のコマンドは使えない。スーパーフォーメーションを使っていなければコマンドゾーンから出せない`, () => {
            expect(canStartRush(board(unitId, rest, [held(alias.id, "c0")]), "player1", `${unitId}:u`)).toBe(false);
            expect(canStartRush(board(unitId, rest, cmd([alias.id]), false), "player1", `${unitId}:u`)).toBe(false);
          });
        }
      }
    });
  }
});

describe("XG3-005 マックスビクトリーロボ × XG3-006 ビクトリーウォーカー × スーパーフォーメーション", () => {
  const REST = ["RS-383", "RS-385", "XG3-008"];
  const rush = (s: GameState) => {
    const r = rushFromHand(s, "player1", "XG3-005:u");
    expect(r.ok, r.error).toBe(true);
    return settle(r.state);
  };

  it("場のユニットだけでそろうなら、コマンドゾーンのビクトリーウォーカーは使わない", () => {
    const s = rush(board("XG3-005", ["XG3-006", ...REST], cmd(["XG3-006"])));
    expect(zoneOf(s, "player1", "XG3-006:c0")).toBe("command");
    expect(zoneOf(s, "player1", "XG3-006:f0")).toBe("discard");
  });

  it("ET のコマンドがビクトリーウォーカーしか無ければ、素材と支払いの両方には使えない", () => {
    const s = board("XG3-005", REST, []);
    const p = s.players.player1;
    const only = { ...s, players: { ...s.players, player1: { ...p, command: cmd(["XG3-006"]) } } } as GameState;
    expect(canStartRush(only, "player1", "XG3-005:u")).toBe(false);
  });

  it("素材を選ぶ窓で、コマンドゾーンのビクトリーウォーカーと3体の組を選べる", () => {
    let s = board("XG3-005", [...REST, "RS-384", "RS-386", "RS-387"], cmd(["XG3-006"]));
    const pick = { type: "pick_fusion_materials", playerId: "player1", instanceId: "XG3-005:u" } as const;
    expect(getFusionPickActions(s).some((a) => a.type === pick.type && a.instanceId === pick.instanceId)).toBe(true);
    let r = applyAction(s, pick);
    for (const instanceId of ["XG3-006:c0", "RS-383:f0", "RS-385:f1", "XG3-008:f2"]) {
      expect(r.ok, r.ok ? "" : r.error).toBe(true);
      expect(r.state!.pendingEffectChoice?.validInstanceIds).toContain(instanceId);
      r = applyAction(r.state!, { type: "resolve_effect_choice", playerId: "player1", instanceId });
    }
    r = applyAction(r.state!, { type: "confirm_effect_choice", playerId: "player1" });
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const pay = r.state!.pendingCommandPayment;
    if (pay) r = applyAction(r.state!, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ["TST-OP-ET:pay-ET"] });
    s = settle(r.state!);
    expect(zoneOf(s, "player1", "XG3-005:u")).toBe("rush");
    for (const id of ["XG3-006:c0", "RS-383:f0", "RS-385:f1", "XG3-008:f2"]) expect(zoneOf(s, "player1", id), id).toBe("discard");
    for (const id of ["RS-384:f3", "RS-386:f4", "RS-387:f5"]) expect(zoneOf(s, "player1", id), id).toBe("rush");
  });
});
