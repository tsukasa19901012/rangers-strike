/**
 * 「これをホールドしてもよい」「これをホールドして次の効果を発動できる」は、これがホールド状態なら使えないことの網羅テスト（逆向きの確認）。
 *
 * 2026-12-30「全て横展開確認と網羅テストの追加を行って」。報告 ?s=dZsuWX67 の調査で、ホールド状態のままでも発動してしまうカード
 * （XG2-050【ギルススティンガー】・XG3-072【誘いの罠】・XG3-101【逆転チェスト】）が見つかったので、文面が該当する全カードを確かめる。
 *
 * - SCENES: 発動できる場面をリリース状態で作り、その効果が使えることを確かめてから、同じ場面をホールド状態で作って使えないことを確かめる
 * - 文面が「これ（このユニット・このカード）をホールド」のカードは、SCENES か、下の「ほかのテスト」の一覧に必ずある（新しいカードで落ちる）
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { commandOpsWithOffer } from "../rules/commandOpReoffer";
import { WAKE_UP_FIRST_CARD_IDS } from "../rules/rk/rk12UnitEffects";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { SEATS, all, boardOf, card, enterBattle, held, plain, play, real, step, toNextChoice } from "./heldEntryBoard";

type Scene = (seat: PlayerId, h: boolean) => GameState;
const must = (s: GameState | null): GameState => {
  if (!s) throw new Error("場面を作れない");
  return s;
};
const enter = (s: GameState, id: string, vehicle?: string) => must(enterBattle(s, id, { vehicle }));
const commands = (...ids: string[]) => ids.map((id, i) => card(id, `k${i}`));
const handOf = (feature: string) => all.filter((d) => real(d) && d.type === "unit" && (d.features ?? []).includes(feature)).slice(0, 4).map((d, i) => card(d.id, `h${i}`));

/** これ（"me"）を使う手か、これの効果の選択。答えに "hold" があるもの（XG5-056）は、その答えだけを見る。 */
function usesMe(s: GameState): boolean {
  const p = s.pendingEffectChoice;
  if (p?.sourceInstanceId === "me") return !p.validInstanceIds.includes("destroy") || p.validInstanceIds.includes("hold");
  return getLegalActions(s).some(
    (a) =>
      (a.type === "activate_field_unit_ability" && a.unitInstanceId === "me") ||
      (a.type === "initiate_command_payment" && a.sourceInstanceId !== "me" && JSON.stringify(a).includes('"me"')) ||
      (a.type === "resolve_command_payment" && JSON.stringify(a).includes('"me"')),
  );
}

/** ほかの選択・割り込みを進めながら、これを使える場面が来るかを見る。ほかの効果は使わない（必要なら use で答える）。 */
function offered(start: GameState, use: (a: GameAction) => boolean = () => false): boolean {
  let s = start;
  for (let i = 0; i < 30; i++) {
    if (usesMe(s)) return true;
    const legal = getLegalActions(s);
    const busy = s.pendingEffectChoice || s.pendingBattle || s.pendingStrike || s.pendingRegister || s.pendingLeave || s.pendingDamagePayment || s.pendingRideOffChoice;
    if (!busy) return false;
    const a = legal.find(use) ?? legal.find((x) => x.type === "skip_effect_choice") ?? legal.find((x) => /^(pass|decline|skip)/.test(x.type)) ?? legal[0];
    if (!a) return false;
    const r = applyAction(s, a);
    if (!r.ok) return false;
    s = r.state!;
  }
  return false;
}

const rush = (id: string, enemy: Parameters<typeof boardOf>[2] = {}, own: Parameters<typeof boardOf>[1] = {}): Scene => (seat, h) =>
  boardOf(seat, { ...own, rush: [card(id, "me", held(h)), ...(own.rush ?? [])] }, enemy, { phase: "rush" });
const enemyAttacks = (id: string, attacker: string): Scene => (seat, h) => {
  return declareAttack(boardOf(seat, { battle: [card(id, "me", held(h))] }, { rush: [card(attacker, "foe")] }, { enemyTurn: true }));
};
function declareAttack(s: GameState): GameState {
  return must(play(enter(s, "foe"), (a) => a.type === "battle" && a.attackerInstanceId === "foe"));
}
const combo = (id: string): Scene => (seat, h) =>
  enter(boardOf(seat, { battle: [card(id, "me", held(h))], rush: [card(plain(1), "next")] }, { battle: [card(plain(2), "foe"), card("XG1-072", "foe2")] }), "next");
const returns = (id: string, own: Parameters<typeof boardOf>[1] = {}, enemy: Parameters<typeof boardOf>[2] = {}): Scene => (seat, h) =>
  must(play(boardOf(seat, { ...own, battle: [card(id, "me", held(h))] }, enemy, { phase: "start" }), (a) => a.type === "return_all_battle_to_rush"));

const small = { rush: [card("RK-197", "foe"), card("XG5-070", "foe2")] };

const SCENES: Record<string, { scene: Scene; use?: (a: GameAction) => boolean }> = {
  // 自軍ラッシュフェイズ中に自分で使う
  "RK-280": { scene: rush("RK-280") },
  "RK-281": { scene: rush("RK-281") },
  "XG3-058": { scene: rush("XG3-058", {}, { rush: [card(plain(1), "other", held(true))] }) },
  "XG4-091": { scene: rush("XG4-091", small) },
  "XG7-063": { scene: rush("XG7-063", small) },
  // コマンドゾーンのこれをホールドして使う
  "XG7-045": { scene: (seat, h) => boardOf(seat, { hand: handOf("ロストドライバー"), command: [...commands("RS-048", "RK-140", "RS-012"), card("XG7-045", "me", held(h))] }, {}, { phase: "rush" }) },
  "XP-015": { scene: (seat, h) => boardOf(seat, { hand: handOf("ダブルドライバー"), command: [...commands("RS-048", "RK-140", "RS-012"), card("XP-015", "me", held(h))] }, {}, { phase: "rush" }) },
  // ラッシュしたとき（ホールド状態でラッシュされるのは、相手の XG3-044【エレクトロファイヤー】で出たとき）
  "RK-191": {
    scene: (seat, h) => {
      if (!h) return must(play(boardOf(seat, { hand: [card("RK-191", "me")], command: commands("RS-167", "RK-197", "RK-197") }, {}, { phase: "rush" }), (a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "me", "h"));
      let s = boardOf(seat, { command: [card("RK-191", "me")] }, { rush: [card("XG3-044", "foe"), card("RK-109", "veh")] }, { enemyTurn: true });
      s = must(play(enter(s, "foe", "veh"), (a) => a.type === "resolve_ride_off_choice"));
      for (let i = 0; i < 4 && s.pendingEffectChoice && s.players[seat].command.length > 0; i++) s = step(s, getLegalActions(s).find((a) => "instanceId" in a && a.instanceId === "me") ?? getLegalActions(s)[0]!);
      const me = s.players[seat].rush.find((c) => c.instanceId === "me");
      if (!me?.commandHeld) throw new Error("ホールド状態でラッシュされていない");
      return s;
    },
  },
  // バトルエリアに出たとき・NC・RC（S ユニットの「出たとき」は wakeUpFirstAllCards）
  "RS-499": { scene: (seat, h) => enter(boardOf(seat, { battle: [card(plain(1), "first")], rush: [card("RS-499", "me", held(h))] }, { battle: small.rush }), "me") },
  "RK-108": {
    scene: (seat, h) => toNextChoice(enter(boardOf(seat, { rush: [card("RK-108", "me", held(h)), card("RK-045", "veh")] }, { battle: [card(plain(1), "foe")] }), "me", "veh")),
  },
  "RS-573": { scene: (seat, h) => enter(boardOf(seat, { command: commands("RS-048", "RK-140"), rush: [card("RS-573", "me", held(h))] }, { battle: [card(plain(1), "foe")] }), "me") },
  "XG1-036": { scene: stacked("XG1-036") },
  "XG3-010": { scene: stacked("XG3-010") },
  // ほかのユニットが出たとき・ラッシュされたとき・発動したとき
  "XG2-063": {
    scene: (seat, h) => enter(boardOf(seat, { battle: [card(plain(1), "a"), card(plain(2), "b")], rush: [card("XG2-063", "me", held(h)), card("RS-284", "swan")] }, { command: [card(plain(1), "foe")] }), "swan"),
    use: (a) => a.type === "resolve_effect_choice",
  },
  "XG2-075": { scene: combo("XG2-075") },
  "XG2-076": { scene: combo("XG2-076") },
  "XG2-078": { scene: combo("XG2-078") },
  "XG4-095": { scene: (seat, h) => enter(boardOf(seat, { rush: [card("XG4-095", "me", held(h)), card("XG2-083", "next")] }, { battle: [card(plain(2), "foe")] }), "next") },
  "XG5-070": { scene: (seat, h) => enter(boardOf(seat, { rush: [card("XG5-070", "me", held(h))], battle: [card(plain(1), "mine")] }, { rush: [card("XG5-037", "foe")] }, { enemyTurn: true }), "foe") },
  "XG5-074": { scene: (seat, h) => { const s = boardOf(seat, { hand: [card("RK-197", "da")], command: commands("RK-197", "RK-191"), rush: [card("XG5-074", "me", held(h))] }, {}, { phase: "rush" }); return step(s, getLegalActions(s).find((a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "da")!); } },
  // 敵軍ターン中
  "XG2-033": {
    scene: (seat, h) => must(play(enter(boardOf(seat, { rush: [card("XG2-033", "me", held(h))] }, { rush: [card("RK-092", "foe")] }, { enemyTurn: true }), "foe"), (a) => a.type === "strike")),
    use: (a) => a.type === "resolve_damage_payment",
  },
  "XG5-056": { scene: enemyAttacks("XG5-056", plain(1)) },
  "XG6-019": { scene: enemyAttacks("XG6-019", plain(1)) },
  "XG7-058": { scene: enemyAttacks("XG7-058", "XG5-056") },
  "XG3-101": {
    // 直前の自軍ターンに RC で【逆転チェスト】を発動した。
    scene: (seat, h) => {
      const s = boardOf(seat, { battle: [card("XG3-101", "me", held(h))] }, { rush: [card("XG5-056", "foe")] }, { enemyTurn: true });
      return declareAttack({ ...s, xg3: { chest: [{ ownerId: seat, instanceId: "me", turn: s.turn - 1 }] } });
    },
  },
  // スタートフェイズに戻ったとき（ホールド状態のユニットはスタートフェイズにもリリースされない。R-HOLD-02）
  "XG3-098": { scene: returns("XG3-098", { deck: [card("XG3-099", "sm"), card(plain(1), "d1"), card(plain(1), "d2")] }) },
  "XG7-033": { scene: returns("XG7-033", {}, { rush: [card(plain(1), "foe")] }) },
};
/** これを下に重ねた自軍 L ユニットがバトルエリアに出る。 */
function stacked(id: string): Scene {
  return (seat, h) => enter(boardOf(seat, { rush: [card("RS-048", "me", { ...held(h), stackedCards: [card(id, "under")] })], command: commands("RS-048", "RK-140") }, { battle: [card(plain(1), "foe")], command: [card("RS-048", "ec")] }), "me");
}

/** ほかのテストで見ているカード。 */
const ELSEWHERE: Record<string, string> = {
  ...Object.fromEntries(WAKE_UP_FIRST_CARD_IDS.map((id) => [id, "sweep/wakeUpFirstAllCards"])),
  ...Object.fromEntries(commandOpsWithOffer().map((id) => [id, "sweep/commandOpReofferAllUnits"])),
  "RK-152": "レジストの文面（rulesSpec/07-resist）",
  "XG2-062": "「ホールドするかリリースしてもよい」= ホールド状態ならリリースを選べる（cardSpec XG2-062）",
  "XG2-082": "下のテスト（ホールド状態のときの手は、文面にあるリリース）",
};

describe("「これをホールド」する効果は、これがホールド状態なら使えない", () => {
  it("文面が該当するカードは、全部どこかで確かめている", () => {
    const targets = all.filter((d) => {
      const text = (d.text ?? "").replace(/レジスト[ 　]*[(（][^)）]*[)）]/g, "");
      return real(d) && /(これ|このユニット|このカード|このビークル)を[ 　]?ホールド(し|す)/.test(text);
    });
    expect(targets.map((d) => d.id).filter((id) => !SCENES[id] && !ELSEWHERE[id])).toEqual([]);
    expect(targets.length).toBeGreaterThanOrEqual(47);
  });

  describe.each(SEATS)("%s", (seat) => {
    it.each(Object.keys(SCENES))("%s: リリース状態なら使え、ホールド状態なら使えない", (id) => {
      const { scene, use } = SCENES[id]!;
      expect(offered(scene(seat, false), use), "リリース状態").toBe(true);
      expect(offered(scene(seat, true), use), "ホールド状態").toBe(false);
    });
  });

  it("XG2-082 電子星獣ドル: ホールド状態で使う手は、文面にあるリリースだけ", () => {
    const s = rush("XG2-082")("player1", true);
    const next = play(s, (a) => a.type === "activate_field_unit_ability" && a.unitInstanceId === "me")!;
    expect(next.players.player1.rush.find((c) => c.instanceId === "me")?.commandHeld ?? false).toBe(false);
  });
});
