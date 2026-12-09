/**
 * 効果でカテゴリが追加されてマルチカテゴリになったコマンドも、持ち主の相手のパワーを1増やす（2026-12-09 報告
 * 「タカカンで相手コマンドをマルチカテゴリにしてもパワー増加なし」「リンライオンやルナ・ドーパントも自分のターンでマルチカテゴリになるが、
 * 相手のパワーが増えない」、share zw6HQXoX）。
 * 出典: atwiki/page-1581 XG1-033 Q1「効果でカテゴリが追加されたコマンドも、相手のパワーとして扱われます」。
 * 変更（RS-270【プリズムブーツ】で「OT」になる）は1つのカテゴリなので数えない（atwiki/page-451 コメント）。
 */
import { describe, expect, it } from "vitest";
import { countAvailablePower, countOpponentMultiCategoryCommands } from "./power";
import { addTurnRuleModifier } from "./scopedModifiers";
import { allCardsCatalog } from "@rangers-strike/cards";
import { buildDefinitionMap } from "./catalog";
import { MERGED_DEFINITIONS, createTestState as createBaseState, inst } from "../testing/fixtures";
import { XG6_CANDROID_RULE_ID } from "../rules/xg6/xg6Fields";
import { xg2MultiCategoryCommands } from "../rules/xg2/xg2Fields";
import type { GameState, PlayerId } from "../types/game";

/** 実カードの定義（createGame と同じ allCardsCatalog）＋テスト用定義。 */
const DEFS = { ...MERGED_DEFINITIONS, ...buildDefinitionMap([allCardsCatalog.cards]) };
const createTestState = (options: Parameters<typeof createBaseState>[0]) => createBaseState({ definitions: DEFS, ...options });

function withCandroid(state: GameState, owner: PlayerId, instanceId: string, category: string): GameState {
  const player = state.players[owner];
  const cmd = player.command.find((c) => c.instanceId === instanceId)!;
  return {
    ...state,
    players: {
      ...state.players,
      [owner]: addTurnRuleModifier(player, XG6_CANDROID_RULE_ID, { sourceCardId: "XG6-060", payload: { cardId: cmd.cardId, instanceId, category } }),
    },
  };
}

describe("効果で追加されたカテゴリのマルチカテゴリ（相手のパワー）", () => {
  it("XG6-060 タカカン: 敵軍コマンド（WB）に MA を追加すると、このターン自分のパワーが1増える", () => {
    const base = createTestState({
      activePlayer: "player1",
      phase: "rush",
      player1: { power: [inst("TST-OP", "p1")] },
      player2: { command: [inst("TST-OP", "e")] },
    });
    expect(countAvailablePower(base, "player1")).toBe(1);
    const s = withCandroid(base, "player2", "TST-OP:e", "MA");
    expect(countOpponentMultiCategoryCommands(s, "player1")).toBe(1);
    expect(countAvailablePower(s, "player1")).toBe(2);
    // 敵軍のパワーは変わらない（自軍コマンドはマルチカテゴリでない）。
    expect(countAvailablePower(s, "player2")).toBe(0);
  });

  it("XG6-060 タカカン: もとから持つカテゴリを宣言しても1つのままなので、パワーは増えない", () => {
    const s = withCandroid(
      createTestState({ activePlayer: "player1", phase: "rush", player2: { command: [inst("TST-OP", "e")] } }),
      "player2",
      "TST-OP:e",
      "WB",
    );
    expect(countOpponentMultiCategoryCommands(s, "player1")).toBe(0);
  });

  it("XG6-060 タカカン: 自軍コマンドをマルチカテゴリにすると、相手のパワーが1増える", () => {
    const s = withCandroid(
      createTestState({ activePlayer: "player1", phase: "rush", player1: { command: [inst("TST-OP", "m")] } }),
      "player1",
      "TST-OP:m",
      "DA",
    );
    expect(countOpponentMultiCategoryCommands(s, "player2")).toBe(1);
    expect(countOpponentMultiCategoryCommands(s, "player1")).toBe(0);
  });

  it("XG7-056 ルナ・ドーパント（DA）: 持ち主のターン中はコマンドゾーンでも MA が追加され、相手のパワーが1増える。持ち主の相手のターン中は増えない", () => {
    const own = createTestState({ activePlayer: "player2", phase: "rush", player2: { command: [inst("XG7-056", "luna")] } });
    expect(countOpponentMultiCategoryCommands(own, "player1")).toBe(1);
    const enemyTurn = createTestState({ activePlayer: "player1", phase: "rush", player2: { command: [inst("XG7-056", "luna")] } });
    expect(countOpponentMultiCategoryCommands(enemyTurn, "player1")).toBe(0);
  });

  it.each(["XG7-055", "XG7-057", "XG7-059"])("%s ドーパント: 持ち主のターン中はコマンドゾーンでもマルチカテゴリ（相手のパワー+1）", (cardId) => {
    const s = createTestState({ activePlayer: "player1", phase: "battle", player1: { command: [inst(cardId, "d")] } });
    expect(countOpponentMultiCategoryCommands(s, "player2")).toBe(1);
    expect(countOpponentMultiCategoryCommands({ ...s, activePlayer: "player2" }, "player2")).toBe(0);
  });

  it("XG7-058 メタル・ドーパント（特徴を得るだけ）はマルチカテゴリにならない", () => {
    const s = createTestState({ activePlayer: "player1", phase: "battle", player1: { command: [inst("XG7-058", "d")] } });
    expect(countOpponentMultiCategoryCommands(s, "player2")).toBe(0);
  });

  it.each(["XG6-021", "XG6-022"])("%s: 持ち主のバトルフェイズ中はコマンドゾーンでも WB が追加され、相手のパワーが1増える（ラッシュフェイズ・相手のバトルフェイズは増えない）", (cardId) => {
    const command = [inst(cardId, "rin")];
    expect(countOpponentMultiCategoryCommands(createTestState({ activePlayer: "player2", phase: "battle", player2: { command } }), "player1")).toBe(1);
    expect(countOpponentMultiCategoryCommands(createTestState({ activePlayer: "player2", phase: "rush", player2: { command } }), "player1")).toBe(0);
    expect(countOpponentMultiCategoryCommands(createTestState({ activePlayer: "player1", phase: "battle", player2: { command } }), "player1")).toBe(0);
  });

  it("XG1-033 ヨゴシュタイン【汚れた大地】: DA が追加された必要パワー3以下のコマンドは相手のパワーを1増やす（atwiki/page-1581 Q1）", () => {
    const s = createTestState({
      activePlayer: "player1",
      phase: "rush",
      player1: { battle: [inst("XG1-033", "yogo")] },
      player2: { command: [inst("TST-OP", "e")] },
    });
    expect(countOpponentMultiCategoryCommands(s, "player1")).toBe(1);
  });

  it("XG6-013 英雄タイタン: マルチカテゴリの1＋追加の2で、相手のパワーは3増える", () => {
    const s = createTestState({ activePlayer: "player1", phase: "rush", player2: { command: [inst("XG6-013", "t")] } });
    expect(countOpponentMultiCategoryCommands(s, "player1")).toBe(3);
  });

  it("RS-270【プリズムブーツ】: ホールド状態のマルチカテゴリのコマンドは「OT」の1つになり、相手のパワーを増やさない（リリース状態は変わらない）", () => {
    const held = { ...inst("XG6-013", "t"), commandHeld: true };
    const base = createTestState({ activePlayer: "player1", phase: "battle", player2: { command: [held, inst("XG7-056", "luna")] } });
    const luna = { ...base, activePlayer: "player2" as const };
    expect(countOpponentMultiCategoryCommands(luna, "player1")).toBe(4);
    const boots = { ...luna, players: { ...luna.players, player1: addTurnRuleModifier(luna.players.player1, "rs_category_modify_all_held::OT") } };
    // XG6-013 はホールドで「OT」だけになる（追加の2は残る）。リリース状態のルナはそのまま。
    expect(countOpponentMultiCategoryCommands(boots, "player1")).toBe(3);
  });

  it("XG2-004 ファイブロボ等「カテゴリを2つ以上持つ自軍コマンド」の数も、効果で追加されたカテゴリで数える", () => {
    const s = withCandroid(
      createTestState({ activePlayer: "player1", phase: "battle", player1: { command: [inst("TST-OP", "a"), inst("XG7-056", "luna")] } }),
      "player1",
      "TST-OP:a",
      "OT",
    );
    expect(xg2MultiCategoryCommands(s, "player1")).toBe(2);
  });
});
