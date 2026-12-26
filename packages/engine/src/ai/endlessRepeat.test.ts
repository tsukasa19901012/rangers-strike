import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { deckCards, inst, st } from "../cardSpec/XG5-061-080.helpers";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { pickCpuAction } from "./index";
import { withoutEndlessChoices, withoutEndlessLosingBattles } from "./level1";

const power = (n: number, tag: string) => Array.from({ length: n }, (_, i) => inst("RS-001", `${tag}${i}`));

/** 条件に合う最初の合法手を打つ。無ければ失敗。 */
function play(s: GameState, what: string, match: (a: GameAction) => boolean): GameState {
  const action = getLegalActions(s).find(match);
  if (!action) throw new Error(`${what} が無い: ${JSON.stringify(getLegalActions(s)).slice(0, 600)}`);
  const r = applyAction(s, action);
  if (!r.ok) throw new Error(`${what}: ${r.error}`);
  return r.state;
}

const pickId = (cardId: string) => (a: GameAction) => a.type === "resolve_effect_choice" && a.instanceId.startsWith(cardId);

describe("CPU が何も進まない効果を永久に繰り返さない（2026-12-26 の自己対戦で見つかったもの）", () => {
  it("XG5-080 マシンディケイダー【アタックライド】: 2 枚を入れ替え続けたら、見送る", () => {
    let s = st({
      phase: "rush",
      player1: { deck: deckCards(8), hand: [inst("XG5-080", "a")], power: [inst("XG5-080", "b"), ...power(4, "p")], command: [inst("XG5-079", "c1"), inst("XG5-079", "c2")] },
      player2: { deck: deckCards(8, "e") },
    });
    s = play(s, "コマンドの支払い", (a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "XG5-080:a");
    for (let i = 0; i < 6 && s.pendingEffectChoice?.effectId !== "xg5_080_attack_ride"; i++) s = play(s, "支払いの続き", (a) => a.type !== "end_phase" && !a.type.startsWith("cancel"));
    for (let i = 0; i < 8; i++) {
      const legal = getLegalActions(s);
      expect(withoutEndlessChoices(s, "player1", legal), `${i} 回入れ替えたあと`).toEqual(legal);
      s = play(s, "入れ替え", pickId("XG5-080"));
    }
    expect(getLegalActions(s).some(pickId("XG5-080"))).toBe(true);
    for (const level of [1, 3, 5, 6] as const) expect(pickCpuAction(s, "player1", level)?.type, `Lv${level}`).toBe("skip_effect_choice");
    expect(withoutEndlessChoices(s, "player1", getLegalActions(s)).map((a) => a.type)).toEqual(["skip_effect_choice"]);
  });

  it("XG2-041 スーパーシンケンイエロー: 負けるアタックと出し直しを繰り返したら、もうアタックしない", () => {
    let s = st({
      phase: "battle",
      player1: { deck: deckCards(8), battle: [inst("RS-001", "x")], rush: [inst("XG2-041", "y")], discard: [inst("RS-678", "z")], power: power(3, "p") },
      player2: { deck: deckCards(8, "e"), battle: [inst("RM-038", "big")] },
    });
    s = { ...s, players: { ...s.players, player1: { ...s.players.player1, battle: [] } } };
    const attack = (a: GameAction) => a.type === "battle" && a.attackerInstanceId === "XG2-041:y";
    for (let i = 0; i < 4; i++) {
      s = play(s, "バトルエリアに出る", (a) => a.type === "move_to_battle" && a.instanceId === "XG2-041:y");
      expect(withoutEndlessLosingBattles(s, "player1", getLegalActions(s)).some(attack), `${i} 回アタックしたあと`).toBe(true);
      s = play(s, "アタック", attack);
      if (s.pendingBattle) s = play(s, "カウンターなし", (a) => a.type === "pass_battle_reaction");
      s = play(s, "シンケンイエローを出す", pickId("RS-678"));
      s = play(s, "手札に戻す", pickId("XG2-041"));
      s = play(s, "出し直す", pickId("XG2-041"));
    }
    s = play(s, "バトルエリアに出る", (a) => a.type === "move_to_battle" && a.instanceId === "XG2-041:y");
    expect(getLegalActions(s).some(attack)).toBe(true);
    expect(withoutEndlessLosingBattles(s, "player1", getLegalActions(s)).some(attack)).toBe(false);
    for (const level of [1, 3, 5, 6] as const) expect(pickCpuAction(s, "player1", level)?.type, `Lv${level}`).not.toBe("battle");
  });
});
