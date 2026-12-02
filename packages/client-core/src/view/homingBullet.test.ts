// RM-045 ガンギブソン【ホーミングブリッド】の選択の窓（2026-12-02「相手が選んだユニットが何か分からない」「選択を確定だと何を確定するのか
// 分からない。選び直させる等の効果に最適な文言に」）。
import { describe, expect, it } from "vitest";
import type { GameAction, GameState } from "../engineApi";
import { testEngine } from "../testing/engine";
import { describeAction, indexInstances } from "../text/labels";
import { buildPendingView } from "./board";

/** 自軍バトルフェイズ、バトルエリアのガンギブソンのホーミングブリッドを発動するかの確認（CPU の場に S ユニット3体、自軍コマンド2つ）。 */
function homingBoard(): GameState {
  const base = testEngine.createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 });
  const st = JSON.parse(JSON.stringify(base)) as GameState;
  const proto = st.players.player1.hand[0]!;
  const mk = (cardId: string, instanceId: string, extra: object = {}) => ({ ...proto, cardId, instanceId, ...extra });
  st.turn = 5;
  st.phase = "battle";
  st.activePlayer = "player1";
  st.players.player1.battle = [mk("RM-045", "RM-045-90")];
  st.players.player1.command = [mk("RS-003", "RS-003-95", { commandHeld: false }), mk("RS-004", "RS-004-96", { commandHeld: false })];
  st.players.player2.battle = [mk("RS-040", "RS-040-92"), mk("RS-091", "RS-091-93")];
  st.players.player2.rush = [mk("RS-082", "RS-082-94")];
  st.pendingEffectChoice = {
    playerId: "player1",
    phasePlayerId: "player1",
    sourceCardId: "RM-045",
    sourceInstanceId: "RM-045-90",
    selectedInstanceIds: [],
    effectId: "rm045_homing_bullet",
    kind: "confirm",
    validInstanceIds: [],
    optional: true,
    mayConfirm: true,
  };
  return st;
}

function run(state: GameState, pick: (a: GameAction) => boolean): GameState {
  const action = testEngine.getLegalActions(state).find(pick);
  expect(action).toBeDefined();
  const r = testEngine.applyAction(state, action!);
  expect(r.ok).toBe(true);
  return r.state!;
}

const buttons = (state: GameState) => {
  const index = indexInstances(state);
  const who = state.pendingEffectChoice!.playerId;
  return testEngine.getLegalActions(state).filter((a) => (a as { playerId?: string }).playerId === who && a.type !== "resolve_effect_choice").map((a) => describeAction(state, a, index));
};
const title = (state: GameState) => buildPendingView(testEngine, state)!.title;

describe("RM-045 ホーミングブリッドの窓", () => {
  it("発動するかの確認は「発動する／発動しない」", () => {
    const s = homingBoard();
    expect(title(s)).toBe("ホーミングブリッド: 相手に、相手のSユニットを1体選ばせるか（発動するか）選ぶ（任意）");
    expect(buttons(s).sort()).toEqual(["発動しない", "発動する（相手にSユニットを1体選ばせる）"].sort());
  });

  it("相手が選んだあと、選んだユニットとエリアを題に書き、「選びなおさせる／選びなおさせない（Xを撃破）」を出す", () => {
    let s = run(homingBoard(), (a) => a.type === "confirm_effect_choice");
    s = run(s, (a) => a.type === "resolve_effect_choice" && a.instanceId === "RS-091-93");
    expect(s.pendingEffectChoice?.effectId).toBe("rm045_homing_bullet_repick");
    expect(title(s)).toBe("ホーミングブリッド: 相手は「ゴーレッド」（バトルエリア）を選んだ。選びなおさせるか選ぶ（任意）");
    expect(buttons(s).sort()).toEqual(["選びなおさせない（「ゴーレッド」を撃破）", "選びなおさせる（自軍コマンドを1つホールド）"].sort());
    // 選びなおさせる: ホールドするコマンドを選ぶ窓も、相手が選んでいるユニットを書く。
    s = run(s, (a) => a.type === "confirm_effect_choice");
    expect(title(s)).toBe("ホーミングブリッド: 選びなおさせるためにホールドする自軍コマンドを1つ選ぶ（相手は「ゴーレッド」（バトルエリア）を選んでいる）");
    // ホールドしたあと、相手が選びなおす（同じ選択が残って止まらない）。ログはホールドしたことを「効果を解決」ではなく書く。
    const n = s.log.length;
    s = run(s, (a) => a.type === "resolve_command_payment");
    expect(s.pendingEffectChoice?.effectId).toBe("rm045_homing_bullet_pick");
    expect(s.log.slice(n).map((l) => testEngine.formatGameLog(l, s.definitions))).toEqual(["あなたがホーミングブリッドで選びなおさせるために自軍コマンドを1つホールドした"]);
  });

  it("相手（人）が選ぶ窓は、撃破されるユニットを選ぶことと、前に選んだユニットを書く", () => {
    let s = run(homingBoard(), (a) => a.type === "confirm_effect_choice");
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    expect(title(s)).toBe("ホーミングブリッド（相手の効果）: 撃破されるSユニットを1体選ぶ（相手はコマンドをホールドして選びなおさせることがある）");
    s = run(s, (a) => a.type === "resolve_effect_choice" && a.instanceId === "RS-091-93");
    s = run(s, (a) => a.type === "confirm_effect_choice");
    s = run(s, (a) => a.type === "resolve_command_payment" || a.type === "resolve_effect_choice");
    expect(s.pendingEffectChoice?.effectId).toBe("rm045_homing_bullet_pick");
    expect(title(s)).toBe("ホーミングブリッド（相手の効果）: 選びなおし。撃破されるSユニットを、まだ選んでいないものから1体選ぶ（前に選んだ: 「ゴーレッド」）");
  });
});
