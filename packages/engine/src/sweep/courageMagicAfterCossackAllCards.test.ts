/**
 * 2026-12-18 ユーザー報告「常駐勇気の魔法によるコマンドリリース、通常時は問題ないのですが コサックダンスで再ラッシュした(S)ユニットだとできない事があります」。
 * RS-029 勇気の魔法（常駐）×RS-003 バトルダンス×RS-441 マジレッド【コサックダンス】で、バトルエリアのユニットを手札に戻して
 * S ユニットをホールドで再ラッシュし、そのユニットをバトルエリアに出したとき、勇気の魔法の選択が開き、ホールド中の自軍コマンドを
 * どれでもリリースできることを全 S ユニットで見る（コマンドの枚数・選択の答え方を変えて）。
 * 通常のラッシュ（コサックダンスなし）で勇気の魔法が使えるユニットは、コサックダンスのあとでも使える。
 * 例外: ラッシュしたターンにバトルエリアに出られないユニット（no_move）、ラッシュエリアを経ずバトルエリアに出るユニット（RS-090。出たときに選択が開く）。
 */
import { describe, expect, it } from "vitest";
import { DEFS, inst, released, specState } from "../cardSpec/RS1-001-023.helpers";
import { applyAction, getLegalActions } from "../index";
import type { GameState } from "../types/game";

const CS = "RS-441:cs";
function board(unit: string, cossack: boolean, NCMD: number) {
  const c = { ...inst("RS-441", "cs"), battleActed: true, activatedNcEffects: ["kosakudansu"] };
  return specState([], {
    phase: "battle",
    activePlayer: "player1",
    player1: {
      operation: [inst("RS-003", "bd"), inst("RS-029", "cm")],
      modifiers: cossack ? [{ kind: "rule", ruleId: "nc_effect_established:kosakudansu", scope: "turn", sourceCardId: "RS-441", payload: { effectId: "kosakudansu", instanceId: CS } }] as any : [],
      battle: cossack ? [c, { ...inst(unit, "a"), battleActed: true }] : [c],
      rush: cossack ? [] : [inst(unit, "b")],
      hand: cossack ? [inst(unit, "b")] : [],
      command: cossack ? Array.from({ length: NCMD }, (_, i) => released("TST-OP-ET", `r${i}`)) : [{ ...inst("TST-OP-ET", "h"), commandHeld: true }],
      deck: Array.from({ length: 10 }, (_, i) => inst("TST-OP-ET", `d${i}`)),
    },
    player2: { battle: [inst("RS-001", "e1")], deck: Array.from({ length: 10 }, (_, i) => inst("TST-OP-ET", `x${i}`)) },
  });
}
const A = (s: GameState, a: any) => { const r = applyAction(s, a); if (!r.ok) throw new Error(r.error + " " + JSON.stringify(a)); return r.state; };
function run(unit: string, cossack: boolean, NCMD: number, POLICY: "skip" | "resolve"): string {
  let s = board(unit, cossack, NCMD);
  if (cossack) {
    const r = getLegalActions(s).find((a: any) => a.type === "battle_dance_retreat" && a.battleInstanceId === `${unit}:a`);
    if (!r) return "no_retreat";
    s = A(s, r);
    if (s.pendingEffectChoice?.effectId === "rs003_battle_dance_hold") { s = A(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "TST-OP-ET:r0" }); s = A(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "TST-OP-ET:r1" }); }
    // 戻ったユニット自身の「戻るとき」（RK-157・XP-026）は、コサックダンスより先に開く（rules/returnToRush.ts）。
    if (s.pendingEffectChoice?.sourceInstanceId === `${unit}:a`) s = A(s, { type: "skip_effect_choice", playerId: "player1" });
    if (s.pendingEffectChoice?.effectId !== "rs441_cossack_return") return "no_return:" + s.pendingEffectChoice?.effectId;
    s = A(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: `${unit}:a` });
    if (s.pendingEffectChoice?.effectId !== "rs441_cossack_deploy") return "no_deploy:" + s.pendingEffectChoice?.effectId;
    s = A(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: `${unit}:b` });
    if (s.pendingCommandPayment) s = A(s, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: [s.pendingCommandPayment.validInstanceIds[0]] });
  }
  for (let i = 0; i < 12 && s.pendingEffectChoice; i++) {
    if (s.pendingEffectChoice.effectId === "courage_magic") return "DIRECT_CHOICE";
    const sk = getLegalActions(s).find((a: any) => a.type === "skip_effect_choice") ?? getLegalActions(s).find((a: any) => a.type === "resolve_effect_choice");
    if (!sk) return "stuck_before_move:" + s.pendingEffectChoice.effectId;
    s = A(s, sk);
  }
  const mv = getLegalActions(s).find((a: any) => a.type === "move_to_battle" && a.instanceId === `${unit}:b`);
  const inBattle = s.players.player1.battle.some((c) => c.instanceId === `${unit}:b`);
  if (inBattle) return "DIRECT:" + (s.log.some((l) => typeof l === "string" && l.includes("|courage_magic|")) ? "courage_logged" : "no_courage_log");
  if (!mv) return "no_move";
  s = A(s, mv);
  for (let i = 0; i < 15; i++) {
    if (s.pendingEffectChoice?.effectId === "courage_magic") {
      const ids = s.pendingEffectChoice.validInstanceIds ?? [];
      const res: string[] = [];
      for (const id of ids) {
        const r = applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: id } as any);
        const ok = r.ok && r.state.players.player1.command.find((c) => c.instanceId === id)?.commandHeld === false;
        res.push(`${id.slice(-2)}:${ok ? "rel" : r.ok ? "notrel" : r.error}`);
      }
      return "OK[" + res.join(",") + "]";
    }
    if (s.log.some((l) => typeof l === "string" && l.includes("|courage_magic|"))) return "OK(log)";
    if (!s.pendingEffectChoice && !s.pendingCommandPayment && !(s as any).pendingDamagePayment) return "NO_COURAGE";
    const la = getLegalActions(s);
    const sk = POLICY === "skip" ? (la.find((a: any) => a.type === "skip_effect_choice") ?? la.find((a: any) => a.type === "resolve_effect_choice") ?? la[0]) : (la.find((a: any) => a.type === "resolve_effect_choice" || a.type === "confirm_effect_choice") ?? la[0]);
    if (!sk) return "stuck:" + s.pendingEffectChoice?.effectId;
    try { s = A(s, sk); } catch (e) { return "err:" + String(e).slice(0, 80); }
  }
  return "loop";
}
describe("勇気の魔法 × コサックダンスで再ラッシュした S ユニット", () => {
  for (const [n, pol] of [[3, "skip"], [4, "skip"], [5, "resolve"]] as const) {
    it(`ホールドしたコマンド ${n} 枚・選択は ${pol === "skip" ? "見送る" : "答える"}: 通常のラッシュで勇気の魔法が使えるユニットは、コサックダンスのあとでもすべてリリースできる`, async () => {
      const bad: string[] = [];
      let ok = 0;
      for (const d of Object.values(DEFS)) {
        if (d.type !== "unit" || d.size !== "S" || !/^(RS|RK|XG|XP|SR|PR|RM|SX)-/.test(d.id)) continue;
        await new Promise((r) => setImmediate(r));
        const normal = run(d.id, false, n, pol);
        if (!normal.startsWith("OK")) continue;
        const after = run(d.id, true, n, pol);
        if (after === "no_move" || after === "DIRECT_CHOICE") continue;
        if (after.startsWith("OK[") && !after.includes(":notrel") && !/:[a-z_]+\]/.test(after.replace(/:rel/g, ""))) ok++;
        else bad.push(`${d.id} ${d.name}: ${after}`);
      }
      expect(bad).toEqual([]);
      expect(ok).toBeGreaterThanOrEqual(570);
    }, 600_000);
  }
});
