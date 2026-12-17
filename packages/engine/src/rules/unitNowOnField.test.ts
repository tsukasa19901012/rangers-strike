/**
 * 大きさを見る「ユニット」の判定（isSmallUnitOnField 等）は、場でビークルとして扱っているユニットのカードを除く。
 * 2026-12-18 ユーザー報告（?s=HpgUBGJd）: XG1-072 ディケイドキバの能力でホールド状態の RK-280 ダークレイダー（S ビークルとして扱う）が選べた。
 * 「共通でユニット判定時にビークルでない判定入れとく？」→ S/M/L ユニットの判定（core/catalog.ts isSmallUnit 等）を使う効果は
 * rules/unitNow.ts の isSmallUnitOnField 等を通す。全カードの比較は sweep/vehicleNotUnitFocused.actingEquiv*.test.ts。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance } from "../types/game";
import { createTestState } from "../testing/fixtures";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import { actsAsVehicleOnField, isLargeUnitOnField, isSmallUnitOnField } from "./unitNow";
import { isSmallUnitNow } from "./legend1/set6NamedEffectsB";
import { rk1IsSmallNow } from "./rk/rk1Features";

const { definitions } = createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 });
const c = (cardId: string, instanceId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ cardId, instanceId, ...extra });

describe("場でビークルとして扱っているユニットのカードは S/L ユニットではない", () => {
  const heldDark = c("RK-280", "dark", { commandHeld: true });
  const heldRk281 = c("RK-281", "r281", { commandHeld: true });
  const heldXg2 = c("XG2-082", "xg2", { commandHeld: true });
  const plainRk281 = c("RK-281", "plain");
  const state = createTestState({
    definitions,
    player1: { battle: [heldDark], rush: [heldXg2, plainRk281] },
    player2: { rush: [heldRk281], command: [c("RK-281", "cmd", { commandHeld: true })], hand: [c("RK-280", "hand")] },
  });

  it("ホールド状態の RK-280・RK-281（S ビークルとして扱う）は S ユニットではない（両軍・バトルエリアとラッシュエリア）", () => {
    for (const card of [heldDark, heldRk281]) {
      expect(actsAsVehicleOnField(state, card)).toBe(true);
      expect(isSmallUnitOnField(state, card)).toBe(false);
      expect(isSmallUnitNow(state, "player1", card)).toBe(false);
      expect(rk1IsSmallNow(state, card)).toBe(false);
    }
  });

  it("ホールド状態の XG2-082（L ビークルとして扱う）は L ユニットではない", () => {
    expect(actsAsVehicleOnField(state, heldXg2)).toBe(true);
    expect(isLargeUnitOnField(state, heldXg2)).toBe(false);
  });

  it("ホールドもライドもされていない RK-281 は S ユニットのまま", () => {
    expect(actsAsVehicleOnField(state, plainRk281)).toBe(false);
    expect(isSmallUnitOnField(state, plainRk281)).toBe(true);
  });

  it("場にないカード（手札・コマンドゾーンでホールド状態）は大きさだけで判定する（「自軍エリアで」の間だけビークル）", () => {
    expect(isSmallUnitOnField(state, c("RK-280", "hand"))).toBe(true);
    expect(isSmallUnitOnField(state, c("RK-281", "cmd", { commandHeld: true }))).toBe(true);
  });

  it("ライドされている RK-281 も S ユニットではない", () => {
    const ridden = c("RK-281", "ridden");
    const s = createTestState({ definitions, player1: { rush: [ridden, c("RK-025", "rider", { mountedOnInstanceId: "ridden" })] } });
    expect(isSmallUnitOnField(s, ridden)).toBe(false);
  });
});
