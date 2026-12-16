/**
 * 「ユニット」を選ぶ効果でビークルを選べない（ビークルはユニットではない。R-TGT-01）。
 * ユーザー報告（2026-12-10）「ガオメインバスターでビークルが倒せる」（RS-245。DSL の select_unit × zones の絞り込み漏れ）、
 * 続けて「RS-448 ダイナイエローでも選べた」（rules/legend1/set7NamedEffectsA.ts の候補づくり）から、全カードの効果を
 * 敵軍・自軍のバトルエリア・ラッシュエリアにビークル（RK-045 オートバジンVM S・RM-024 ギャビオン M）を足した盤面で進め、
 * 効果の選択の合法手にビークルが入らないかを見る。本文に「ビークル」「カード」とある効果（ビークルを選ぶ・場のカードを選ぶ）は除く。
 * 2026-12-14「レジェンドマジピンクの効果でコマンドアタッカーがバウンスされた」（RS-336【マジボルト】。NC の効果）から、
 * NC の効果・撃破されたとき・アタックするときも見る（triggerBoard.ts）。同日の隠流忍術の報告のあと、ターン終了時と
 * 敵軍ターン中に効果でバトルエリアに出されたときも足した（カウンターは vehicleNotUnitCounters、タイミングを問わない確認は vehicleNotUnitMonkey）。
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { getLegalActions } from "../core/legalActions";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type Probe, type Tweak } from "./effectBoard";
import { checkAttack, checkDestroyed, checkEnteredByEffect, checkNumberCombo, checkTurnEnd } from "./triggerBoard";
import { ALLCARDS_COVERED_MIN, unitTargetCards } from "./vehicleTargets";

const V = (id: string, tag: string, extra: Partial<CardInstance> = {}) => mk(id, { instanceId: `${id}~V${tag}`, ...extra });

const addVehicles: Tweak = (s) => {
  const add = (pid: "player1" | "player2", side: string) => {
    const p = s.players[pid];
    return { ...p, battle: [...p.battle, V("RK-045", `${side}b`)], rush: [...p.rush, V("RM-024", `${side}r`)] };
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
      player1: { ...p1, rush: [...p1.rush, V("RK-045", "ora"), V("RM-024", "orb")] },
      player2: { ...p2, battle: [...p2.battle, V("RK-045", "eb")], rush: [...p2.rush, V("RM-024", "er")] },
    },
  };
};

/** 本文で「ビークル」や「カード」（種類を問わない）を選ぶ効果。 */
const mayPickVehicle = (text: string) => /ビークル/.test(text);
/** 選んでいない効果（バトルエリアの並べ替え。ビークルも場所を持つ）。 */
const NOT_CHOOSING = new Set(["RS-397"]);

describe("「ユニット」を選ぶ効果でビークルを選べない", () => {
  it("全カードの効果の選択にビークルが入らない", async () => {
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
    if (process.env.VEHICLE_COVERAGE_OUT) writeFileSync(`${process.env.VEHICLE_COVERAGE_OUT}/allcards.json`, JSON.stringify([...covered]));
    expect([...hits].sort()).toEqual([]);
    // 「ユニット」を選ぶ対象カード（vehicleTargets.ts）のうち、選択画面まで届いた数が減っていない
    const targetIds = new Set(unitTargetCards().map((d) => d.id));
    expect([...covered].filter((id) => targetIds.has(id)).length).toBeGreaterThanOrEqual(ALLCARDS_COVERED_MIN);
  }, 900_000);
});
