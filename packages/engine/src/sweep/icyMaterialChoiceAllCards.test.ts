/**
 * RS-359 デンジ犬アイシー【最後の手段】で、どの素材を補うかをプレイヤーが選べるか（全カード）。
 *
 * 2026-12-26 の報告（?s=MrWobbMk）: 場にバイオジェット1号、アイシー2体、山札に1号・2号があるとき、バイオロボの素材をアイシー2体で
 * 両方とも補えるはずなのに（grnrngr/faq-card-6 RS-359 Q1）、場の1号が必ず使われ、選ぶ窓も出なかった。
 *
 * OT の L ユニットすべてを、素材が場にそろう／1枚だけ欠ける／1枚だけある × アイシー1・2体の盤面で、画面で選べる手（自動のラッシュを
 * 素材を選ぶ窓に置き換えたもの）を全部たどり、捨札になったカードの組み合わせが「枠ごとに、場のユニットか、アイシー1体＋山札のカード」の
 * すべてと一致することを確かめる。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getFusionPickActions, getLegalActions } from "../core/legalActions";
import { resolveZordFusionPartnerSlots } from "../dsl/zordBridge";
import { fusionMaterialsGoToPower, namedUnitPartnerNames, resolveZordUpCondition } from "../rules/zord";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { DEFS, inst, powerCards, releasedCat, rushBoard, zoneOf, type Cat } from "../cardSpec/XG6-001-022.helpers";

const P = "player1" as const;
type Def = { name: string; type: string; size?: string; category: string | string[]; powerCost: string | number; features?: string[] };
const def = (id: string) => DEFS[id] as unknown as Def;
const cats = (id: string) => [def(id).category].flat() as Cat[];
const cost = (id: string) => Number(String(def(id).powerCost).replace(/[^0-9]/g, "")) || 0;
const idByName = (name: string) => Object.keys(DEFS).find((id) => def(id).name.normalize("NFKC") === name.normalize("NFKC"))!;

const UNITS = Object.keys(DEFS)
  .filter((id) => /^[A-Z]{2}\d?-\d{3}$/.test(id) && def(id).type === "unit" && def(id).size === "L" && cats(id).includes("OT") && resolveZordUpCondition(DEFS, id))
  .sort();

/** 追加条件の素材（枠ごとに1枚）と、アイシーで補えるか。 */
function materialsOf(id: string): { slots: string[]; icy: boolean } | null {
  const condition = resolveZordUpCondition(DEFS, id)!;
  if (condition.conditionId === "discard_fusion_unit") return { slots: resolveZordFusionPartnerSlots(id).map((s) => s[0]!), icy: !fusionMaterialsGoToPower(DEFS, id) };
  if (condition.conditionId === "discard_named_unit") {
    const slot = idByName(namedUnitPartnerNames(condition)[0]!);
    return { slots: [slot], icy: def(slot).type === "unit" };
  }
  if (condition.conditionId === "discard_feature_unit") {
    const c = condition as { requiredFeature?: string; requiredSize?: string };
    const slot = Object.keys(DEFS).find(
      (x) => /^[A-Z]{2}\d?-\d{3}$/.test(x) && def(x).type === "unit" && def(x).size === (c.requiredSize ?? "S") && def(x).features?.includes(c.requiredFeature!),
    )!;
    return { slots: [slot], icy: true };
  }
  return null;
}

/** 画面で選べる手（client-core text/labels.ts isReplacedByFusionPick と同じく、窓を開けるカードの自動のラッシュは出さない）。 */
function humanActions(s: GameState): GameAction[] {
  const picks = getFusionPickActions(s);
  const replaced = new Set(picks.map((a) => a.instanceId));
  const target = (a: GameAction) =>
    a.type === "rush" ? a.instanceId : a.type === "begin_zord_setup" ? a.zordInstanceId : a.type === "initiate_command_payment" ? a.sourceInstanceId : undefined;
  return [...getLegalActions(s).filter((a) => (a as { playerId?: string }).playerId === P && !replaced.has(target(a) ?? "")), ...picks];
}

/** unit をラッシュし終えたときに捨札（またはパワーゾーン）へ動いた、場と山札のカードの組み合わせ。 */
function outcomes(start: GameState, unit: string): string[] {
  const seen = new Set<string>();
  const found = new Set<string>();
  const cards = [...start.players[P].rush, ...start.players[P].battle, ...start.players[P].deck].map((c) => c.instanceId);
  const label = (id: string) => id.split(":")[1]!.replace(/^ice\d$/, "ice");
  const walk = (s: GameState, depth: number): void => {
    const me = s.players[P];
    // 選ぶ順だけが違う手順は1回だけたどる。
    const picked = [...(s.pendingEffectChoice?.selectedInstanceIds ?? [])].sort();
    const key = JSON.stringify([me, s.pendingEffectChoice?.effectId, picked, s.pendingCommandPayment, s.pendingZordSetup]);
    if (seen.has(key)) return;
    seen.add(key);
    expect(depth, "終わらない手順").toBeLessThan(20);
    if (zoneOf(s, P, unit) === "rush" && !s.pendingCommandPayment) {
      expect(JSON.stringify(s.players), "手続きの間だけの印が残った").not.toContain("icyPhantomDeckIndex");
      found.add(cards.filter((id) => zoneOf(start, P, id) !== zoneOf(s, P, id)).map(label).sort().join(" "));
      return;
    }
    for (const a of humanActions(s)) {
      if (/^(end_phase|cancel_|skip_)/.test(a.type)) continue;
      const r = applyAction(s, a);
      expect(r.ok, `${unit} ${JSON.stringify(a)}`).toBe(true);
      if (r.ok) walk(r.state, depth + 1);
    }
  };
  walk(start, 0);
  return [...found].sort();
}

/** 枠ごとに、場のユニット（f）か、アイシー1体と山札のカード（ice d）を使う組み合わせのすべて。 */
function expected(slotCount: number, onField: number[], icy: number): string[] {
  const out: string[] = [];
  for (let mask = 0; mask < 1 << slotCount; mask++) {
    const fromDeck = Array.from({ length: slotCount }, (_, i) => i).filter((i) => (mask >> i) & 1);
    if (fromDeck.length > icy) continue;
    if (Array.from({ length: slotCount }, (_, i) => i).some((i) => !fromDeck.includes(i) && !onField.includes(i))) continue;
    out.push([...Array.from({ length: slotCount }, (_, i) => (fromDeck.includes(i) ? `d${i}` : `f${i}`)), ...fromDeck.map(() => "ice")].sort().join(" "));
  }
  return out.sort();
}

function board(unit: string, slots: string[], onField: number[], icy: number): GameState {
  const field = onField.map((i) => inst(slots[i]!, `f${i}`));
  return rushBoard({
    hand: [inst(unit, "u")],
    // 場の素材はラッシュエリアとバトルエリアに分けて置く。
    rush: [...Array.from({ length: icy }, (_, i) => inst("RS-359", `ice${i}`)), ...field.filter((_, i) => i % 2 === 0)],
    battle: field.filter((_, i) => i % 2 === 1),
    deck: [inst("RS-110", "x"), ...slots.map((id, i) => inst(id, `d${i}`)), inst("RS-110", "y")],
    command: cats(unit).flatMap((c) => releasedCat(c, 1)),
    power: powerCards(cost(unit) + 2),
  });
}

describe("RS-359 デンジ犬アイシー: どの素材を山札から補うかを選べる（OT の L ユニット全部）", () => {
  it("対象のカードがそろっている（アイシーで補えるカードと、補えないカード）", () => {
    const usable = UNITS.filter((id) => materialsOf(id)?.icy);
    // atwiki/page-549「ユニットを捨てる追加条件を持つOTのLユニット」のうち、名前・特徴・合体で素材が決まるもの。
    for (const id of ["RS-127", "PR-015", "RS-042", "PR-005", "RS-084", "RS-262", "RS-301", "RS-352", "RS-394", "RS-395", "RS-396", "RS-473", "RS-515", "RS-591", "RS-596", "RS-620", "RS-655", "RS-656", "RS-665", "RS-686", "XG1-016", "XG1-081", "XG2-004", "XG3-075", "RM-020", "RM-021", "XP-032"])
      expect(usable, id).toContain(id);
    // 「パワーゾーンに送る」追加条件（G12・G9 は変更前）と、素材がビークルの RS-571 デカバイクロボ。
    for (const id of ["RS-569", "RS-592", "RS-663", "RS-664", "XG2-035", "RS-571"]) {
      expect(UNITS, id).toContain(id);
      expect(usable, id).not.toContain(id);
    }
  });

  for (const id of UNITS) {
    const m = materialsOf(id);
    if (!m) continue;
    const n = m.slots.length;
    const all = m.slots.map((_, i) => i);
    it(`${id} ${def(id).name}`, () => {
      for (const icy of [1, 2]) {
        for (const onField of n === 1 ? [all, []] : [all, all.slice(1), all.slice(0, 1)]) {
          expect(outcomes(board(id, m.slots, onField, icy), `${id}:u`), `場 ${onField.join(",")}・アイシー${icy}`).toEqual(expected(n, onField, m.icy ? icy : 0));
        }
      }
    }, 30_000);
  }

  it("候補が12枚を超えるとき（デカレンジャーロボの素材が2組＋山札の5枚）も、アイシーの数までしか補えない", () => {
    const slots = materialsOf("RS-042")!.slots;
    const base = board("RS-042", slots, [0, 1, 2, 3, 4], 2);
    const s: GameState = { ...base, players: { ...base.players, [P]: { ...base.players[P], battle: [...base.players[P].battle, ...slots.map((id, i) => inst(id, `g${i}`))] } } };
    let r = applyAction(s, { type: "pick_fusion_materials", playerId: P, instanceId: "RS-042:u" });
    expect(r.ok).toBe(true);
    const pick = (id: string) => {
      r = applyAction((r as { state: GameState }).state, { type: "resolve_effect_choice", playerId: P, instanceId: id });
      expect(r.ok, id).toBe(true);
    };
    pick(`${slots[0]}:d0`);
    pick(`${slots[1]}:d1`);
    const choice = (r as { state: GameState }).state.pendingEffectChoice!;
    expect(choice.validInstanceIds.filter((x) => x.includes(":d"))).toEqual([]);
    expect(choice.validInstanceIds.length).toBe(6);
  });
});
