/**
 * 全ての合体ユニット × 全ての合体の組み合わせ（2026-12-16 の要望「全ての合体ユニットに対して、全ての合体組み合わせパターン
 * （括弧で括られてるものや、これは〇〇として使える等）のテストを追加して。」）。
 *
 * 合体―行の枠ごとに、使えるカード（同名の別収録・「または」・「これは〇〇として使える」の別名）を1枚ずつ入れかえてラッシュできること、
 * 「X（または、A＋B＋…）」はかわりの素材でもラッシュできること、1枠でも欠ければラッシュできないことを確かめる。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { getFusionPickActions } from "../core/legalActions";
import { resolveZordFusionPartnerSlots, resolveZordFusionSlotAlternatives } from "../dsl/zordBridge";
import { requiresAllFusionPartners } from "../rules/zord";
import { getCardDocument } from "../dsl/dslCatalog";
import { parseZordFusionLine } from "../../../cards/src/pipeline/fusionPartners";
import { applyAction } from "../core/applyAction";
import { resolveZordFusionRoutes } from "../dsl/zordBridge";
import { startEffectRush } from "../rules/effectRush";
import { DEFS, choiceIds, inst, pick, playOp, powerCards, releasedCat, rushBoard, rushFromHand, settle, sUnit, zoneOf, type Cat } from "./XG6-001-022.helpers";

type Def = { name: string; type: string; category: string | string[]; powerCost: string | number; size?: string; text?: string; rushAdditionalCondition?: { conditionId?: string } };
const def = (id: string) => DEFS[id] as unknown as Def;

/** 手札からふつうにラッシュする合体ユニット（追加条件が「自軍合体ユニットを捨札にする」）。 */
const FUSION_UNITS = Object.keys(DEFS)
  .filter((id) => requiresAllFusionPartners(id) && def(id).rushAdditionalCondition?.conditionId === "discard_fusion_unit")
  .sort();

const cats = (id: string): Cat[] => {
  const c = def(id).category;
  return (Array.isArray(c) ? c : [c]).filter((x): x is Cat => ["WB", "MA", "OT", "ET", "DA"].includes(x));
};
const cost = (id: string): number => Number(String(def(id).powerCost).replace(/[^0-9]/g, "")) || 0;

/** 素材 cardIds（と、もう1組の素材 extra）をフィールドに置いて、手札の unitId をラッシュする盤面。 */
function board(unitId: string, materials: string[], extra: string[] = []): GameState {
  const field = [...materials.map((id, i) => inst(id, `m${i}`)), ...extra.map((id, i) => inst(id, `n${i}`))];
  return rushBoard({
    hand: [inst(unitId, "u")],
    rush: field.slice(0, 6),
    battle: field.slice(6),
    command: cats(unitId).flatMap((c) => releasedCat(c, 2)),
    power: powerCards(cost(unitId) + 2),
  });
}

/** ラッシュできたか（ラッシュしたユニットがラッシュエリアにいて、素材が全部フィールドを離れた）。 */
function rushes(unitId: string, materials: string[]): { ok: boolean; why?: string } {
  const s = board(unitId, materials);
  const r = rushFromHand(s, "player1", `${unitId}:u`);
  if (!r.ok) return { ok: false, why: r.error ?? "rush failed" };
  const at = zoneOf(r.state, "player1", `${unitId}:u`);
  if (at !== "rush" && at !== "battle") return { ok: false, why: `unit in ${at}` };
  const left = materials.map((id, i) => [id, zoneOf(r.state, "player1", `${id}:m${i}`)] as const).filter(([, z]) => z === "rush" || z === "battle");
  if (left.length) return { ok: false, why: `still on field: ${left.map(([id]) => id).join(",")}` };
  return { ok: true };
}

/**
 * 効果で（必要パワーと追加条件を満たして）手札の unitId を出す（パーツキャリアー・ゴーゴーチェンジ等。rules/effectRush.ts）。
 * pickers: 素材を選ぶ窓を開くプレイヤー（GameState.fusionPickPlayers。CPU 戦の人の側）。
 */
function effectRushBoard(unitId: string, base: string[], extra: string[], pickers: ("player1" | "player2")[]): GameState {
  const s = { ...board(unitId, base, extra), fusionPickPlayers: pickers };
  return startEffectRush(s, {
    playerId: "player1",
    phasePlayerId: "player1",
    effectId: "test_effect_rush",
    sourceCardId: unitId,
    fromZone: "hand",
    candidates: [`${unitId}:u`],
    maxCount: 1,
    requireConditions: true,
    mandatory: true,
    forced: true,
  });
}

/** 効果で出したあとの結果: 出したユニットがラッシュエリアにいて、used の素材だけがフィールドを離れたか。 */
function effectRushResult(s: GameState, unitId: string, used: string[], kept: string[]): { ok: boolean; why?: string } {
  const done = settle(s);
  // 出したユニットの「ラッシュしたとき」の窓（天雷旋風神の並べ替え等）は開いていてよい。素材を選ぶ窓だけは閉じていること。
  if (done.pendingEffectChoice?.effectId === "fusion_material_pick") return { ok: false, why: "pick window still open" };
  if (zoneOf(done, "player1", `${unitId}:u`) !== "rush") return { ok: false, why: `unit in ${zoneOf(done, "player1", `${unitId}:u`)}` };
  const onField = (iid: string) => ["rush", "battle"].includes(zoneOf(done, "player1", iid) ?? "");
  const stay = used.filter(onField);
  const gone = kept.filter((iid) => !onField(iid));
  if (stay.length || gone.length) return { ok: false, why: `not used ${stay.join(",")} / used ${gone.join(",")}` };
  return { ok: true };
}

/** 効果で出すとき、素材を選ぶ窓で extra の組を選んで確定すると、extra の素材だけを使って出す（2026-12-16「効果の合体でも出す」）。 */
function effectRushPicksExtra(unitId: string, base: string[], extra: string[]): { ok: boolean; why?: string } {
  let s = effectRushBoard(unitId, base, extra, ["player1"]);
  if (s.pendingEffectChoice?.effectId !== "fusion_material_pick") return { ok: false, why: "no pick window" };
  if (s.pendingEffectChoice.optional) return { ok: false, why: "forced effect rush should not be skippable" };
  for (const [i, id] of extra.entries()) {
    const iid = `${id}:n${i}`;
    if (!s.pendingEffectChoice?.validInstanceIds.includes(iid)) return { ok: false, why: `${iid} not selectable` };
    const r = applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: iid });
    if (!r.ok) return { ok: false, why: `choose ${iid}: ${r.error}` };
    s = r.state!;
  }
  const r = applyAction(s, { type: "confirm_effect_choice", playerId: "player1" });
  if (!r.ok) return { ok: false, why: `confirm: ${r.error}` };
  return effectRushResult(
    r.state!,
    unitId,
    extra.map((id, i) => `${id}:n${i}`),
    base.map((id, i) => `${id}:m${i}`),
  );
}

/** 効果で出すとき、窓を出さずに素材を自動で決めて出す（組み合わせが1通り、または CPU・対人戦）。 */
function effectRushAuto(unitId: string, base: string[], extra: string[], pickers: ("player1" | "player2")[]): { ok: boolean; why?: string } {
  const s = effectRushBoard(unitId, base, extra, pickers);
  if (s.pendingEffectChoice?.effectId === "fusion_material_pick") return { ok: false, why: "pick window opened" };
  const done = settle(s);
  if (zoneOf(done, "player1", `${unitId}:u`) !== "rush") return { ok: false, why: `unit in ${zoneOf(done, "player1", `${unitId}:u`)}` };
  const onField = (iid: string) => ["rush", "battle"].includes(zoneOf(done, "player1", iid) ?? "");
  const all = [...base.map((id, i) => `${id}:m${i}`), ...extra.map((id, i) => `${id}:n${i}`)];
  const used = all.filter((iid) => !onField(iid)).length;
  if (used !== base.length) return { ok: false, why: `used ${used} materials, expected ${base.length}` };
  return { ok: true };
}

/**
 * 2組の素材がフィールドにあるとき、素材を選ぶ窓で extra の組を選んで確定すると、extra の素材だけを使ってラッシュする
 * （2026-12-16 の要望「正しく合体できるものが選択されてるかのチェックもお願い。」）。
 */
function picksExtra(unitId: string, base: string[], extra: string[]): { ok: boolean; why?: string } {
  let s = board(unitId, base, extra);
  const pick = { type: "pick_fusion_materials", playerId: "player1", instanceId: `${unitId}:u` } as const;
  if (!getFusionPickActions(s).some((a) => a.type === pick.type && a.instanceId === pick.instanceId)) return { ok: false, why: "no pick window" };
  let r = applyAction(s, pick);
  if (!r.ok) return { ok: false, why: `open: ${r.error}` };
  s = r.state!;
  for (const [i, id] of extra.entries()) {
    const iid = `${id}:n${i}`;
    if (!s.pendingEffectChoice?.validInstanceIds.includes(iid)) return { ok: false, why: `${iid} not selectable` };
    r = applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: iid });
    if (!r.ok) return { ok: false, why: `choose ${iid}: ${r.error}` };
    s = r.state!;
  }
  r = applyAction(s, { type: "confirm_effect_choice", playerId: "player1" });
  if (!r.ok) return { ok: false, why: `confirm: ${r.error}` };
  for (let i = 0; i < 4 && r.state!.pendingCommandPayment; i++) {
    const p = r.state!.pendingCommandPayment!;
    r = applyAction(r.state!, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: p.validInstanceIds.slice(0, p.totalNeeded) });
    if (!r.ok) return { ok: false, why: `pay: ${r.error}` };
  }
  const done = settle(r.state!);
  if (zoneOf(done, "player1", `${unitId}:u`) !== "rush") return { ok: false, why: "unit not in rush" };
  const onField = (iid: string) => ["rush", "battle"].includes(zoneOf(done, "player1", iid) ?? "");
  const usedBase = base.map((id, i) => `${id}:m${i}`).filter((iid) => !onField(iid));
  const leftExtra = extra.map((id, i) => `${id}:n${i}`).filter(onField);
  if (usedBase.length || leftExtra.length) return { ok: false, why: `used base ${usedBase.join(",")} / left extra ${leftExtra.join(",")}` };
  return { ok: true };
}

const label = (ids: string[]) => ids.map((id) => `${id} ${def(id)?.name}`).join(" ＋ ");

/** 合体ユニットごとの組み合わせ（名前つき）。 */
function patterns(unitId: string): { name: string; materials: string[] }[] {
  const slots = resolveZordFusionPartnerSlots(unitId);
  const alts = resolveZordFusionSlotAlternatives(unitId);
  const base = slots.map((s) => s[0]!);
  const out: { name: string; materials: string[] }[] = [{ name: `基本: ${label(base)}`, materials: base }];
  slots.forEach((slot, i) => {
    for (const c of slot.slice(1)) {
      const m = [...base];
      m[i] = c;
      out.push({ name: `枠${i + 1}を ${c} ${def(c)?.name}`, materials: m });
    }
  });
  const altSlots = [...alts.keys()];
  for (const i of altSlots) {
    const sub = alts.get(i)!;
    const replaced = (subPick: string[]) => [...base.slice(0, i), ...subPick, ...base.slice(i + 1)];
    out.push({ name: `枠${i + 1}のかわり: ${label(sub.map((x) => x[0]!))}`, materials: replaced(sub.map((x) => x[0]!)) });
    sub.forEach((subSlot, j) => {
      for (const c of subSlot.slice(1)) {
        const p = sub.map((x) => x[0]!);
        p[j] = c;
        out.push({ name: `枠${i + 1}のかわりの${j + 1}枚目を ${c} ${def(c)?.name}`, materials: replaced(p) });
      }
    });
  }
  if (altSlots.length > 1) {
    const all = slots.flatMap((s, i) => (alts.has(i) ? alts.get(i)!.map((x) => x[0]!) : [s[0]!]));
    out.push({ name: `全部の枠をかわりの素材で: ${label(all)}`, materials: all });
  }
  return out;
}

/** カード名（ふりがな・空白などをそろえる）。 */
const nameKey = (n: string) => n.normalize("NFKC").replace(/\s/g, "");

/**
 * 1枚で複数の枠を満たすカード: 「※これは「A＋B＋…」としてつかえる」（XG3-006 ビクトリーウォーカー・XG6-018 アバレキラー・
 * XG7-016 黒獅子リオ×スーパーゲキレッド・XG7-022 マジピンク×マジブルー）。noOwnL は「自軍Lユニットがなければ」。
 */
const MULTI_ALIAS = Object.keys(DEFS)
  .map((id) => {
    const m = (def(id).text ?? "").match(/※(自軍Lユニットが(?:なければ|無ければ)、)?これは「([^」]+)」として(?:つかえる|使える)/);
    const parts = m ? m[2]!.split(/[＋+]/).map(nameKey) : [];
    return { id, parts, noOwnL: Boolean(m?.[1]) };
  })
  .filter((a) => a.parts.length > 1)
  .sort((a, b) => a.id.localeCompare(b.id));

/** 合体ユニットの素材の並び方（枠ごとの候補）: ふつうの枠、「X（または、A＋B＋…）」でかわりの素材にしたもの。 */
function routes(unitId: string): { name: string; slots: string[][] }[] {
  const slots = resolveZordFusionPartnerSlots(unitId);
  const alts = resolveZordFusionSlotAlternatives(unitId);
  const out = [{ name: "ふつうの枠", slots }];
  for (const [i, sub] of alts) out.push({ name: `枠${i + 1}をかわりの素材に`, slots: [...slots.slice(0, i), ...sub, ...slots.slice(i + 1)] });
  return out;
}

/** 1枚で複数の枠を満たすカードを使う組み合わせ。expected は、そのカードの「自軍Lユニットがなければ」も見たラッシュの可否。 */
function multiAliasPatterns(unitId: string): { name: string; materials: string[]; expected: boolean }[] {
  const out: { name: string; materials: string[]; expected: boolean }[] = [];
  for (const route of routes(unitId)) {
    for (const a of MULTI_ALIAS) {
      const used = new Set<number>();
      for (const part of a.parts) {
        const i = route.slots.findIndex((slot, j) => !used.has(j) && slot.some((c) => nameKey(def(c)?.name ?? "") === part));
        if (i < 0) break;
        used.add(i);
      }
      if (used.size !== a.parts.length) continue;
      const rest = route.slots.filter((_, j) => !used.has(j)).map((slot) => slot[0]!);
      const restHasL = rest.some((c) => def(c)?.type === "unit" && def(c)?.size === "L");
      out.push({
        name: `${route.name}で、${a.parts.join("＋")} を ${a.id} ${def(a.id).name} 1枚で${a.noOwnL ? (restHasL ? "（自軍Lユニットがいるので使えない）" : "（自軍Lユニットなし）") : ""}`,
        materials: [...rest, a.id],
        expected: !(a.noOwnL && restHasL),
      });
    }
  }
  return out;
}

describe("全ての合体ユニットの合体の組み合わせ", () => {
  it("1枚で複数の枠を満たすカードがある", () => {
    expect(MULTI_ALIAS.map((a) => a.id)).toEqual(expect.arrayContaining(["XG3-006", "XG6-018", "XG7-016", "XG7-022"]));
  });

  it("対象の合体ユニットがある", () => {
    expect(FUSION_UNITS.length).toBeGreaterThan(80);
  });

  // カードデータに入っている合体―行の枠（と「X（または、A＋B＋…）」のかわりの素材）が、カードの文面から読みとった枠と同じ。
  it("全ての合体ユニットで、カードデータの合体の素材がカードの文面どおり", () => {
    const wrong: string[] = [];
    for (const id of Object.keys(DEFS).filter((x) => requiresAllFusionPartners(x)).sort()) {
      const parsed = parseZordFusionLine(def(id).text ?? "");
      if (!parsed) continue;
      const stored = getCardDocument(id)?.unnamedRules?.find((r) => r.kind === "zord") as
        | { partnerSlotCardIds?: string[][]; partnerSlotAlternatives?: unknown[] }
        | undefined;
      const norm = (slots: string[][] | undefined) => JSON.stringify((slots ?? []).map((s) => [...s].sort()));
      if (norm(stored?.partnerSlotCardIds) !== norm(parsed.partnerSlotCardIds)) wrong.push(`${id} 枠`);
      if (JSON.stringify(stored?.partnerSlotAlternatives ?? []) !== JSON.stringify(parsed.partnerSlotAlternatives ?? [])) wrong.push(`${id} かわりの素材`);
    }
    expect(wrong).toEqual([]);
  });

  for (const unitId of FUSION_UNITS) {
    describe(`${unitId} ${def(unitId).name}`, () => {
      for (const p of patterns(unitId)) {
        it(`ラッシュできる（${p.name}）`, () => {
          expect(rushes(unitId, p.materials)).toEqual({ ok: true });
        });
      }
      const basePattern = patterns(unitId)[0]!.materials;
      it("効果で出すとき（追加条件を満たして）、組み合わせが1通りなら窓を出さずに素材を自動で決める", () => {
        expect(effectRushAuto(unitId, basePattern, [], ["player1"])).toEqual({ ok: true });
      });
      it("効果で出すとき、同じ素材がもう1組あれば素材を選ぶ窓を出し、選んだ組だけを使う", () => {
        expect(effectRushPicksExtra(unitId, basePattern, basePattern)).toEqual({ ok: true });
      });
      it("効果で出すとき、CPU・対人戦（素材を選ぶ側でない）は、素材がもう1組あっても自動で決める", () => {
        expect(effectRushAuto(unitId, basePattern, basePattern, [])).toEqual({ ok: true });
      });
      for (const p of [...patterns(unitId).slice(1), ...multiAliasPatterns(unitId).filter((x) => x.expected)]) {
        it(`基本の素材もあるとき、素材を選ぶ窓で選んだ組だけを使う（${p.name}）`, () => {
          expect(picksExtra(unitId, basePattern, p.materials)).toEqual({ ok: true });
        });
      }
      it("素材の組み合わせが1通りなら、素材を選ぶ窓は出ない（自動で合体する）", () => {
        expect(getFusionPickActions(board(unitId, basePattern)).some((a) => a.type === "pick_fusion_materials")).toBe(false);
      });
      for (const p of multiAliasPatterns(unitId)) {
        it(`${p.expected ? "ラッシュできる" : "ラッシュできない"}（${p.name}）`, () => {
          expect(rushes(unitId, p.materials).ok).toBe(p.expected);
        });
      }
      const base = resolveZordFusionPartnerSlots(unitId).map((s) => s[0]!);
      base.forEach((id, i) => {
        it(`枠${i + 1}（${def(id)?.name}）がなければラッシュできない`, () => {
          expect(rushes(unitId, base.filter((_, j) => j !== i)).ok).toBe(false);
        });
      });
    });
  }
});

// ---------------------------------------------------------------------------
// XP-027 ダイノミッション × 対象になる全ての合体ユニット（2026-12-16 の要望「ダイノミッションも対象の合体ユニット全量で同様のパターンテストを追加して。」）
// 「合体が必要な自軍ユニットが１体もなければ、特徴「メカ」を持たない、５体以上の合体が必要な自分の手札を１枚選び相手に見せる。…その後、見せたカードの
//  ５体以上の合体に必要な、ユニットまたはビークルのカードが自軍捨札にすべてあれば、見せたカードをこのカードに重ねて自軍ラッシュエリアに出す。」
// 5体以上は合体の組み合わせ（「X（または A＋B＋…）」のどちらを選ぶか）の体数で数える（atwiki/page-2370 コメント）。

const isMecha = (id: string) => ((DEFS[id] as { features?: string[] }).features ?? []).includes("メカ");
const dinoRoutes = (id: string) => resolveZordFusionRoutes(id).filter((r) => r.length >= 5);
const NEEDS_FUSION = Object.keys(DEFS).filter((id) => def(id).type === "unit" && resolveZordFusionPartnerSlots(id).length > 0).sort();
const DINO_TARGETS = NEEDS_FUSION.filter((id) => !isMecha(id) && dinoRoutes(id).length > 0);
const L_FIELD = sUnit("SPEC-DINO-L", { size: "L", bp: 9000 } as never);

/** 捨札に materials を置いてダイノミッションを使い、手札の unitId を見せる。field は自軍ラッシュエリアに置くカード。 */
function dino(unitId: string, materials: string[], field: string[] = []): { shown: boolean; out: boolean } {
  const s0 = rushBoard(
    {
      hand: [inst("XP-027", "dm"), inst(unitId, "u")],
      rush: field.map((id, i) => inst(id, `f${i}`)),
      discard: materials.map((id, i) => inst(id, `m${i}`)),
      command: releasedCat("WB", 1),
      power: powerCards(5),
    },
    {},
    [L_FIELD],
  );
  const r = playOp(s0, "player1", "XP-027:dm");
  if (!r.ok || !choiceIds(r.state).includes(`${unitId}:u`)) return { shown: false, out: false };
  let s = pick(r.state, `${unitId}:u`);
  // 自軍ユニットを捨札にする選択は見送る（場のカードは残す）。
  for (let i = 0; i < 4 && s.pendingEffectChoice?.sourceCardId === "XP-027"; i++) {
    s = applyAction(s, { type: "skip_effect_choice", playerId: "player1" } as never).state ?? s;
  }
  s = settle(s);
  return { shown: true, out: zoneOf(s, "player1", `${unitId}:u`) === "rush" };
}

/** ダイノミッションで出せる組み合わせ（5体以上の組み合わせごとに、枠のカードの入れかえと、1枚で複数の枠を満たすカード）。 */
function dinoPatterns(unitId: string): { name: string; materials: string[] }[] {
  const out: { name: string; materials: string[] }[] = [];
  dinoRoutes(unitId).forEach((route, r) => {
    const base = route.map((slot) => slot[0]!);
    const tag = `${route.length}体の組み合わせ${dinoRoutes(unitId).length > 1 ? r + 1 : ""}`;
    out.push({ name: `${tag}: ${label(base)}`, materials: base });
    route.forEach((slot, i) => {
      for (const c of slot.slice(1)) {
        const m = [...base];
        m[i] = c;
        out.push({ name: `${tag}の${i + 1}体目を ${c} ${def(c)?.name}`, materials: m });
      }
    });
    for (const a of MULTI_ALIAS) {
      const used = new Set<number>();
      for (const part of a.parts) {
        const i = route.findIndex((slot, j) => !used.has(j) && slot.some((c) => nameKey(def(c)?.name ?? "") === part));
        if (i < 0) break;
        used.add(i);
      }
      if (used.size !== a.parts.length) continue;
      out.push({ name: `${tag}で、${a.parts.join("＋")} を ${a.id} ${def(a.id).name} 1枚で`, materials: [...base.filter((_, j) => !used.has(j)), a.id] });
    }
  });
  return out;
}

describe("XP-027 ダイノミッション × 対象の全ての合体ユニット", () => {
  it("対象の合体ユニットがある（キラーアバレンオー・大獣神など）", () => {
    expect(DINO_TARGETS).toEqual(expect.arrayContaining(["XG6-003", "RS-286"]));
    expect(DINO_TARGETS).not.toContain("RS-566"); // 天雷旋風神は「メカ」
  });

  it("「メカ」を持つ、または5体以上の組み合わせがない合体ユニットは、見せるカードに選べない", () => {
    const wrong = NEEDS_FUSION.filter((id) => !DINO_TARGETS.includes(id)).filter((id) => {
      const route = resolveZordFusionRoutes(id)[0]!.map((slot) => slot[0]!);
      return dino(id, route).shown;
    });
    expect(wrong).toEqual([]);
  });

  for (const unitId of DINO_TARGETS) {
    describe(`${unitId} ${def(unitId).name}`, () => {
      for (const p of dinoPatterns(unitId)) {
        it(`捨札にそろっていれば出せる（${p.name}）`, () => {
          expect(dino(unitId, p.materials)).toEqual({ shown: true, out: true });
        });
      }
      const route = dinoRoutes(unitId)[0]!;
      const base = route.map((slot) => slot[0]!);
      it(`捨札に1体足りなければ出せない（${def(base[base.length - 1]!)?.name} がない）`, () => {
        expect(dino(unitId, base.slice(0, -1))).toEqual({ shown: true, out: false });
      });
      it("合体が必要な自軍ユニットが場にあれば、見せられない", () => {
        expect(dino(unitId, base, [unitId]).shown).toBe(false);
      });
      for (const a of MULTI_ALIAS.filter((x) => x.noOwnL)) {
        const p = dinoPatterns(unitId).find((x) => x.materials.includes(a.id));
        if (!p) continue;
        it(`自軍Lユニットがあれば、${a.id} ${def(a.id).name} は ${a.parts.join("＋")} として使えない`, () => {
          expect(dino(unitId, p.materials, ["SPEC-DINO-L"])).toEqual({ shown: true, out: false });
        });
      }
    });
  }
});
