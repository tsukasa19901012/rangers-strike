/**
 * 「効果名を持たないテキストは無効」（SX-003 W・FJ の※・XG6-052 コーカサス【ハイパークロックアップ】）の下では、
 * ※「ビークルとして扱う」も無効になり、ユニットのまま（利用者の指摘 2026-12-23「ダークレイダー等はビークルになるテキストが無効化されているのは確認した？」・
 * atwiki/page-2017 コメント「ビークル化されません。FJがバトルエリアを離れるか、自軍ターンが終了するとビークルになります」）。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { openEffectChoice } from "../rules/pendingChoices";
import { fieldUnitsNow, isSmallUnitOnField, isVehicleNow } from "../rules/unitNow";
import type { CardInstance, GameState } from "../types/game";
import { S, k, u } from "./xgBoard";

/** ビークルになる条件: ホールド状態か、チェイスを持つ自軍ユニットがあること。 */
const CARDS = [
  ["RK-280", "ダークレイダー", "S", "held"],
  ["RK-281", "ドラグランザー", "S", "held"],
  ["RM-023", "スクーパー", "S", "chase"],
  ["RM-020", "電子星獣ドル", "L", "chase"],
  ["XG2-082", "電子星獣ドル（XG2）", "L", "held"],
] as const;

function board(negator: string | null, id: string, why: "held" | "chase", zone: "battle" | "rush" = "battle"): GameState {
  const x: CardInstance = { instanceId: "X", cardId: id, ...(why === "held" ? { commandHeld: true } : {}) };
  const chaser = why === "chase" ? [k("RM-025", { instanceId: "chaser" })] : [];
  return S(
    { battle: [...(negator ? [k(negator, { instanceId: "neg" })] : []), u({ bp: 9000 }, { instanceId: "atk" })] },
    { [zone]: [x], rush: [...(zone === "rush" ? [x] : []), ...chaser] },
  );
}
const x = (s: GameState, zone: "battle" | "rush" = "battle") => s.players.player2[zone].find((c) => c.instanceId === "X")!;
const attack = (s: GameState) => getLegalActions(s).find((a) => a.type === "battle" && a.attackerInstanceId === "atk" && a.defenderInstanceId === "X");
/** 「敵軍ユニットを1体選ぶ」効果の候補に残るか。 */
const selectable = (s: GameState) =>
  openEffectChoice(s, { playerId: "player1", phasePlayerId: "player1", effectId: "test", sourceCardId: "XG1-086", kind: "select_unit", validInstanceIds: ["X"], selectCount: 1, optional: true }).pendingEffectChoice?.validInstanceIds.includes("X") ?? false;

describe.each(CARDS)("%s %s", (id, _name, size, why) => {
  it("対照: 無効でなければビークルで、アタックされず「ユニット」として選ばれない", () => {
    const s = board(null, id, why);
    expect(isVehicleNow(s, "player2", x(s))).toBe(true);
    expect(attack(s)).toBeUndefined();
    expect(selectable(s)).toBe(false);
  });

  // コーカサスは「Sユニットの」テキストだけなので、L には及ばない。
  it.each(size === "S" ? ["SX-003", "XG6-052"] : ["SX-003"])("%s がいる間はユニットのままで、アタックされ、選ばれ、数えられる", (negator) => {
    const s = board(negator, id, why);
    expect(isVehicleNow(s, "player2", x(s))).toBe(false);
    expect(fieldUnitsNow(s, "player2").some((c) => c.instanceId === "X")).toBe(true);
    expect(isSmallUnitOnField(s, x(s))).toBe(size === "S");
    expect(selectable(s)).toBe(true);
    const a = attack(s);
    expect(a).toBeDefined();
    const r = applyAction(s, a!);
    expect(r.ok).toBe(true);
  });

  it.each(["SX-003", "XG6-052"])("ラッシュエリアの※は無効にならない（%s）", (negator) => {
    const s = board(negator, id, why, "rush");
    expect(isVehicleNow(s, "player2", x(s, "rush"))).toBe(true);
  });

  it("無効にするカードがバトルエリアを離れるか、そのターンが終わるとビークルに戻る", () => {
    const s = board("SX-003", id, why);
    const p1 = s.players.player1;
    const left = { ...s, players: { ...s.players, player1: { ...p1, battle: p1.battle.filter((c) => c.instanceId !== "neg") } } };
    expect(isVehicleNow(left, "player2", x(left))).toBe(true);
    const ended = { ...s, activePlayer: "player2" as const };
    expect(isVehicleNow(ended, "player2", x(ended))).toBe(true);
  });

  if (size === "L")
    it("XG6-052 は S ユニットのテキストだけを無効にするので、L はビークルのまま", () => {
      const s = board("XG6-052", id, why);
      expect(isVehicleNow(s, "player2", x(s))).toBe(true);
      expect(attack(s)).toBeUndefined();
    });
});
