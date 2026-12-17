/**
 * 「ユニット」を選ぶ効果で、ビークルとして扱っているユニットのカードを選べない（ビークルはユニットではない。R-TGT-01）。
 * 2026-12-18 ユーザー報告（?s=HpgUBGJd）「ディケイドキバの能力でSビークルのハズのダークレイダーが選べちゃってる」:
 * RK-280 ダークレイダー・RK-281・XG2-082 はホールド状態の間ビークルとして扱う（unitNow.ts actsAsVehicleNow）。
 * vehicleNotUnitAllCards.test.ts（本物のビークル RK-045・RM-024）と同じ全カードの効果・タイミングで、両軍のバトルエリアに
 * ホールド中の RK-280、ラッシュエリアにホールド中の XG2-082・RK-281 を置いて進め、効果の選択の合法手に入らないかを見る。
 * 選択の時点でもう場（バトルエリア・ラッシュエリア）にないカード（効果でパワーゾーン・捨札に移ったもの）は見ない。
 * 選択の絞り込みは rules/pendingChoices.ts withoutVehicleActingUnits でまとめて行う。
 * 4 分ほどかかるので npm run test:sim:vehicle で回す（test:unit からは外す）。結果が同じかの比較は actingEquiv1/2。
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { getLegalActions } from "../core/legalActions";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type Probe, type Tweak } from "./effectBoard";
import { checkAttack, checkDestroyed, checkEnteredByEffect, checkNumberCombo, checkTurnEnd } from "./triggerBoard";
import { unitTargetCards } from "./vehicleTargets";

/** 選択画面まで届いた「ユニット」を選ぶカードの数の下限（減ったら盤面の組み方が崩れている）。 */
const COVERED_MIN = 400;

const V = (id: string, tag: string, extra: Partial<CardInstance> = {}) => mk(id, { instanceId: `${id}~V${tag}`, ...extra });

const addVehicles: Tweak = (s) => {
  const add = (pid: "player1" | "player2", side: string) => {
    const p = s.players[pid];
    return { ...p, battle: [...p.battle, V("RK-280", `${side}b`, { commandHeld: true })], rush: [...p.rush, V("XG2-082", `${side}r`, { commandHeld: true }), V("RK-281", `${side}s`, { commandHeld: true })] };
  };
  return { ...s, players: { ...s.players, player1: add("player1", "o"), player2: add("player2", "e") } };
};

/** 自軍バトルエリアの並び（NC のナンバー）を変えないよう、自軍はラッシュエリアにだけ足す。 */
const addVehiclesKeepOwnBattle: Tweak = (s) => {
  const p1 = s.players.player1;
  const p2 = s.players.player2;
  return {
    ...s,
    players: {
      ...s.players,
      player1: { ...p1, rush: [...p1.rush, V("RK-280", "ora", { commandHeld: true }), V("XG2-082", "orb", { commandHeld: true })] },
      player2: { ...p2, battle: [...p2.battle, V("RK-280", "eb", { commandHeld: true })], rush: [...p2.rush, V("XG2-082", "er", { commandHeld: true }), V("RK-281", "es", { commandHeld: true })] },
    },
  };
};

/** 選択の時点で場（両軍のバトルエリア・ラッシュエリア）にあるか。 */
const onField = (s: GameState, id: string) =>
  (["player1", "player2"] as const).some((pid) => [...s.players[pid].battle, ...s.players[pid].rush].some((c) => c.instanceId === id));

/** 本文で「ビークル」や「カード」（種類を問わない）を選ぶ効果。 */
const mayPickVehicle = (text: string) => /ビークル/.test(text);
/** 選んでいない効果（バトルエリアの並べ替え。ビークルも場所を持つ）。 */
const NOT_CHOOSING = new Set(["RS-397"]);

describe("「ユニット」を選ぶ効果でビークルとして扱っているユニットを選べない", () => {
  it("全カードの効果の選択に、ホールド中の RK-280・RK-281・XG2-082 が入らない", async () => {
    const hits = new Set<string>();
    const covered = new Set<string>();
    const probe = (d: { id: string; name: string; type: string; text?: string }, where: string): Probe => ({
      see: (s: GameState) => {
        if (mayPickVehicle(d.text ?? "") || NOT_CHOOSING.has(d.id)) return;
        const c = s.pendingEffectChoice;
        if (!c) return;
        covered.add(d.id);
        for (const a of getLegalActions(s)) {
          if (/^(battle|attack|strike|ride|move_to_battle)/.test(a.type)) continue;
          for (const id of JSON.stringify(a).match(/"[A-Z0-9]+-\d+~V[a-z]+"/g) ?? []) {
            if (!onField(s, id.slice(1, -1))) continue;
            hits.add(`${d.id} ${d.name} (${where}, ${c.effectId}) ${a.type} ${id}`);
          }
        }
      },
    });
    const targets = [...allFieldCards, ...allOperations];
    for (const d of targets) {
      // カード 1 枚ごとに処理を返す（vitest の onTaskUpdate の時間切れを避ける。morphOnEffectEntryAllCards.test.ts と同じ）。
      await new Promise((resolve) => setImmediate(resolve));
      for (const policy of ["first", "last"] as const) {
        if (d.type === "operation") {
          // 使うときに先に選ぶ対象（play_operation / initiate_command_payment の targetInstanceId）にもビークルが入らない
          // （2026-12-10: RS-245 は解決時の選択は直ったが、使用時の対象にビークルが残っていた。core/legalActions.ts）。
          const atPlay: Tweak = (s0) => {
            const s1 = addVehicles(s0);
            if (!mayPickVehicle(d.text ?? "")) {
              for (const a of getLegalActions(s1)) {
                const target = (a as { targetInstanceId?: string }).targetInstanceId;
                if (target) covered.add(d.id);
                if (target && /~V[a-z]+$/.test(target)) hits.add(`${d.id} ${d.name} (play target) ${a.type} "${target}"`);
              }
            }
            return s1;
          };
          checkOperation(d, policy, undefined, atPlay, probe(d, "op"));
          continue;
        }
        checkOnRush(d, policy, undefined, addVehicles, probe(d, "rush"));
        await new Promise((resolve) => setImmediate(resolve));
        checkEnterBattle(d, policy, undefined, addVehicles, probe(d, "enter"));
        checkActivations(d, policy, addVehicles, () => probe(d, "act"));
        if (d.type !== "unit") continue;
        // NC・アタック・撃破も1つずつ処理を返す（CI の onTaskUpdate 時間切れ。2026-12-14 の追加で1枚あたりの処理が長くなった）。
        await new Promise((resolve) => setImmediate(resolve));
        checkNumberCombo(d, policy, addVehiclesKeepOwnBattle, probe(d, "nc"));
        await new Promise((resolve) => setImmediate(resolve));
        checkAttack(d, policy, addVehiclesKeepOwnBattle, probe(d, "attack"));
        await new Promise((resolve) => setImmediate(resolve));
        checkDestroyed(d, policy, undefined, addVehicles, probe(d, "destroyed"));
        // ターン終了時（バトルエリア・ラッシュエリア）と、敵軍ターン中に効果でバトルエリアに出されたとき（2026-12-14 追加）。
        await new Promise((resolve) => setImmediate(resolve));
        checkTurnEnd(d, policy, "battle", addVehiclesKeepOwnBattle, probe(d, "turn-end battle"));
        await new Promise((resolve) => setImmediate(resolve));
        checkTurnEnd(d, policy, "rush", addVehicles, probe(d, "turn-end rush"));
        await new Promise((resolve) => setImmediate(resolve));
        checkEnteredByEffect(d, policy, "player2", addVehicles, probe(d, "entered in enemy turn"));
      }
    }
    if (process.env.VACT_COV_OUT) writeFileSync(process.env.VACT_COV_OUT, String([...covered].filter((id) => new Set(unitTargetCards().map((d) => d.id)).has(id)).length));
    expect([...hits].sort()).toEqual([]);
    // 「ユニット」を選ぶ対象カード（vehicleTargets.ts）のうち、選択画面まで届いた数が減っていない
    const targetIds = new Set(unitTargetCards().map((d) => d.id));
    expect([...covered].filter((id) => targetIds.has(id)).length).toBeGreaterThanOrEqual(COVERED_MIN);
  }, 900_000);
});
