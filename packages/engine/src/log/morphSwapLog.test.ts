// モーフ・カメンライドの入れ替えのログ（log/morphSwapLog.ts）。2026-11-29「ログやポップアップはモーフの入れ替わる前後のユニット名と
// そのエリアやゾーンを記載してほしい」（共有盤面 TG3bN5SL: 「CPUの「仮面ライダーW・LJ」がモーフで入れ替わった」としか出なかった）。
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState } from "../types/game";
import { act, inst, KW, powerCards, state, unitDef } from "../rulesSpec/07-helpers";
import { buildDefinitionMap } from "../core/catalog";
import { applyKamenRideMorphSwap } from "../keywords/activeMorph";
import { createTestState } from "../testing/fixtures";
import { redactNewLogLines } from "../view/viewFor";
import { formatGameLog } from "./formatLog";

const FEATURES = ["仮面ライダー", "男"];
const MORPH = unitDef("RSPEC-MORPH", { name: "モーフ持ち", features: FEATURES, text: KW.morph, bp: 2000 });
const TARGET = unitDef("RSPEC-TARGET", { name: "置き換え先", features: FEATURES, bp: 6000, powerCost: 5 });
const ENEMY = unitDef("RSPEC-ENEMY", { category: "WB", powerCost: 1 });
const PVP = { player1: "あなた", player2: "相手" } as const;

/** player1 が ENEMY をラッシュして、player2 のモーフの置き換え先を選ぶところ。 */
function enemyRushes(p2: Partial<GameState["players"]["player2"]>): GameState {
  let s = state([MORPH, TARGET, ENEMY], {
    phase: "rush",
    player1: { hand: [inst(ENEMY.id, "e")], command: [inst("TST-OP", "c")], power: powerCards(3) },
    player2: p2,
  });
  s = act(s, { type: "initiate_command_payment", playerId: "player1", kind: "category_use", sourceInstanceId: `${ENEMY.id}:e` });
  s = act(s, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: ["TST-OP:c"] });
  return s;
}

const morphLines = (s: GameState, from: number) => s.log.slice(from).filter((l) => l.split("|")[1] === "morph_swap");

describe("モーフのログ: 入れ替わる前後のユニットとそのエリア・ゾーン", () => {
  it("ラッシュエリアのモーフ持ちとコマンドゾーンのカード: 両方の名前と、入れ替わった後にどこにいるかを書く", () => {
    const s0 = enemyRushes({ rush: [inst(MORPH.id, "m")], command: [inst(TARGET.id, "t")] });
    const s = act(s0, { type: "resolve_effect_choice", playerId: "player2", instanceId: `${TARGET.id}:t` });
    const lines = morphLines(s, s0.log.length);
    expect(lines).toHaveLength(1);
    expect(formatGameLog(lines[0]!, s.definitions)).toBe(
      "CPUのラッシュエリアの「モーフ持ち」がモーフでコマンドゾーンの「置き換え先」と入れ替わった（ラッシュエリアに「置き換え先」、「モーフ持ち」はコマンドゾーンへ）",
    );
  });

  it("バトルエリアのモーフ持ちとパワーゾーンのカード", () => {
    const s0 = enemyRushes({ battle: [inst(MORPH.id, "m")], power: [inst(TARGET.id, "t"), ...powerCards(1)] });
    const s = act(s0, { type: "resolve_effect_choice", playerId: "player2", instanceId: `${TARGET.id}:t` });
    expect(morphLines(s, s0.log.length).map((l) => formatGameLog(l, s.definitions))).toEqual([
      "CPUのバトルエリアの「モーフ持ち」がモーフでパワーゾーンの「置き換え先」と入れ替わった（バトルエリアに「置き換え先」、「モーフ持ち」はパワーゾーンへ）",
    ]);
  });

  it("対人戦: 相手のモーフも、両方の名前とゾーンが見える（入れ替わりはどちらも公開の情報）", () => {
    const s0 = enemyRushes({ rush: [inst(MORPH.id, "m")], command: [inst(TARGET.id, "t")] });
    const s = act(s0, { type: "resolve_effect_choice", playerId: "player2", instanceId: `${TARGET.id}:t` });
    const seen = redactNewLogLines(s0, s, "player1").filter((l) => l.split("|")[1] === "morph_swap");
    expect(seen.map((l) => formatGameLog(l, s.definitions, PVP))).toEqual([
      "相手のラッシュエリアの「モーフ持ち」がモーフでコマンドゾーンの「置き換え先」と入れ替わった（ラッシュエリアに「置き換え先」、「モーフ持ち」はコマンドゾーンへ）",
    ]);
  });

  it("入れ替えの行には、入れ替わった2枚の移動を効果の結果（→ …）として重ねて書かない", () => {
    const s0 = enemyRushes({ rush: [inst(MORPH.id, "m")], command: [inst(TARGET.id, "t")] });
    const s = act(s0, { type: "resolve_effect_choice", playerId: "player2", instanceId: `${TARGET.id}:t` });
    for (const l of morphLines(s, s0.log.length)) expect(formatGameLog(l, s.definitions)).not.toContain("→");
  });

  it("前の形の行（mz= なし。共有した盤面のログ）も、入ってきたカードの名前は書く", () => {
    const defs = buildDefinitionMap([[MORPH, TARGET]]);
    expect(formatGameLog(`player2|morph_swap|${MORPH.id}|モーフ持ち|${TARGET.id}`, defs)).toBe("CPUの「モーフ持ち」がモーフで「置き換え先」と入れ替わった");
  });
});

describe("カメンライドの入れ替えのログ", () => {
  it("バトルエリアのユニットと手札の【アタックライド】: 両方の名前とゾーン", () => {
    const unit = (id: string, name: string, text?: string): CardDefinition =>
      ({ id, name, type: "unit", category: "ET", rarity: "N", expansion: "test", powerCost: 2, bp: 3000, size: "S", text }) as CardDefinition;
    const s = createTestState({ player1: { battle: [inst("FIELD", "f")], hand: [inst("RIDE", "r")] } });
    s.definitions = buildDefinitionMap([[unit("FIELD", "ディケイド"), unit("RIDE", "アタックライド持ち", "【アタックライド】")]]);
    const swapped = applyKamenRideMorphSwap(s, "player1", "FIELD:f", "RIDE:r");
    if ("error" in swapped) throw new Error(swapped.error);
    expect(formatGameLog(swapped.log, s.definitions)).toBe(
      "あなたのバトルエリアの「ディケイド」がカメンライドで手札の「アタックライド持ち」と入れ替わった（バトルエリアに「アタックライド持ち」、「ディケイド」は手札へ）",
    );
  });
});
