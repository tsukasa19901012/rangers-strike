/**
 * RS-003 バトルダンス × ライド中のユニット × RS-441【コサックダンス】（2026-12-11 ユーザー報告）。
 * 「ジェイクロッサーにライドした状態のブルービートをバトルダンスの効果でラッシュエリアに戻そうとした際に、ライド状態のまま戻らず、
 *  ジェイクロッサーだけがバトルエリアに残る」「ラッシュエリアに戻した際にバトルコサックの能力が誘発しませんでした」
 * 「バトルコサックでホールドするコマンドは窓を出してチェック式で2つ選ぶ形にして欲しい」（バトルダンスのコスト。select_command・selectCount 2）
 */
import { describe, expect, it } from "vitest";
import { act, inst, legalOfType, released, specState } from "./RS1-001-023.helpers";

const J_CROSSER = "RK-189";
const BLUE_BEAT = "XG3-089";
const BATTLE_COSSACK = "RS-441";
const V = `${J_CROSSER}:v`;
const BB = `${BLUE_BEAT}:bb`;
const CS = `${BATTLE_COSSACK}:cs`;
const R = (i: number) => `TST-OP-ET:r${i}`;

function board(releasedCount: number) {
  const vehicle = inst(J_CROSSER, "v");
  const rider = { ...inst(BLUE_BEAT, "bb"), mountedOnInstanceId: V, battleActed: true };
  const cossack = { ...inst(BATTLE_COSSACK, "cs"), battleActed: true, activatedNcEffects: ["kosakudansu"] };
  return specState(["RS-003", J_CROSSER, BLUE_BEAT, BATTLE_COSSACK], {
    phase: "battle",
    activePlayer: "player1",
    player1: {
      operation: [inst("RS-003", "bd")],
      // このターン、バトルコサックの【コサックダンス】が成立している（ナンバーコンボ）。
      modifiers: [{ kind: "rule", ruleId: "nc_effect_established:kosakudansu", scope: "turn", sourceCardId: BATTLE_COSSACK, payload: { effectId: "kosakudansu", instanceId: CS } }],
      battle: [cossack, vehicle, rider],
      hand: [inst(BLUE_BEAT, "bb2")],
      command: Array.from({ length: releasedCount }, (_, i) => released("TST-OP-ET", `r${i}`)),
    },
    player2: { battle: [inst("CS-S1", "e1")] },
  });
}

describe("RS-003 バトルダンス × ライド中のユニット", () => {
  it("ライド中のブルービートを戻すと、ジェイクロッサーもライドしたままラッシュエリアに戻る", () => {
    const s = act(board(2), { type: "battle_dance_retreat", playerId: "player1", battleInstanceId: BB, commandInstanceIds: [R(0), R(1)] });
    const p = s.players.player1;
    expect(p.battle.map((c) => c.instanceId)).toEqual([CS]);
    expect(p.rush.map((c) => c.instanceId)).toEqual([V, BB]);
    expect(p.rush.find((c) => c.instanceId === BB)?.mountedOnInstanceId).toBe(V);
  });

  it("戻したとき RS-441【コサックダンス】（バトルエリアからラッシュエリアに戻るたび）が誘発する", () => {
    const s = act(board(2), { type: "battle_dance_retreat", playerId: "player1", battleInstanceId: BB, commandInstanceIds: [R(0), R(1)] });
    expect(s.pendingEffectChoice?.effectId).toBe("rs441_cossack_return");
    expect(s.pendingEffectChoice?.validInstanceIds).toContain(BB);
  });
});

describe("RS-003 バトルダンス: ホールドするコマンドをチェック式の窓で2つ選ぶ", () => {
  it("リリース状態のコマンドが3つ以上なら、行動は戻すユニットごとに1つで、選んだあとコマンドを2つ選ぶ窓が開く", () => {
    const s0 = board(4);
    const actions = legalOfType(s0, "battle_dance_retreat");
    // 以前はコマンドの組み合わせ（6通り）×ユニットの数だけ並んでいた。
    expect(actions.map((a) => a.battleInstanceId).sort()).toEqual([CS, BB].sort());
    expect(actions.every((a) => a.commandInstanceIds === undefined)).toBe(true);

    let s = act(s0, actions.find((a) => a.battleInstanceId === BB)!);
    expect(s.pendingEffectChoice).toMatchObject({ effectId: "rs003_battle_dance_hold", kind: "select_command", selectCount: 2, optional: true });
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual([R(0), R(1), R(2), R(3)]);
    // まだ何もホールドしていない・戻していない。
    expect(s.players.player1.command.every((c) => !c.commandHeld)).toBe(true);
    expect(s.players.player1.battle.map((c) => c.instanceId)).toContain(BB);

    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: R(1) });
    expect(s.pendingEffectChoice?.effectId).toBe("rs003_battle_dance_hold");
    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: R(3) });
    const p = s.players.player1;
    expect(p.command.filter((c) => c.commandHeld).map((c) => c.instanceId)).toEqual([R(1), R(3)]);
    expect(p.rush.map((c) => c.instanceId)).toEqual([V, BB]);
    expect(s.pendingEffectChoice?.effectId).toBe("rs441_cossack_return");
  });

  it("窓で選ばない（やめる）と、コマンドもユニットもそのまま", () => {
    const s0 = board(3);
    let s = act(s0, legalOfType(s0, "battle_dance_retreat").find((a) => a.battleInstanceId === CS)!);
    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: R(0) });
    s = act(s, { type: "skip_effect_choice", playerId: "player1" });
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(s.players.player1.command.every((c) => !c.commandHeld)).toBe(true);
    expect(s.players.player1.battle.map((c) => c.instanceId)).toEqual([CS, V, BB]);
  });

  it("リリース状態のコマンドがちょうど2つなら、窓を出さずにその2つをホールドする", () => {
    const actions = legalOfType(board(2), "battle_dance_retreat");
    expect(actions.every((a) => a.commandInstanceIds?.join() === `${R(0)},${R(1)}`)).toBe(true);
  });
});

describe("横展開: 組を見ない移動でもライド中の組は分かれない（rules/rideReunite.ts）", () => {
  it("ユニット1体だけをバトルエリアからラッシュエリアに戻す効果（RS-192【アタックボード】の処理）でも、ビークルが一緒に戻る", () => {
    const s0 = board(2);
    // 【アタックボード】の「戻してもよい」の確認を、ライド中のブルービートを対象にして開いた盤面（戻す処理は組を見ない）。
    const opened = {
      ...s0,
      pendingEffectChoice: {
        playerId: "player1" as const,
        phasePlayerId: "player1" as const,
        effectId: "atakubodo_return_to_rush",
        sourceCardId: "RS-192",
        sourceInstanceId: BB,
        kind: "confirm" as const,
        validInstanceIds: [],
        selectedInstanceIds: [],
        optional: true,
        mayConfirm: true,
      },
    };
    const s = act(opened, { type: "confirm_effect_choice", playerId: "player1" });
    expect(s.players.player1.battle.map((c) => c.instanceId)).toEqual([CS]);
    expect(s.players.player1.rush.map((c) => c.instanceId)).toEqual([V, BB]);
  });
});
