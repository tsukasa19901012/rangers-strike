/**
 * ユニット自身の「これをラッシュしたとき」は、どの出し方でも1回だけ発動する（R-RUSH-01・R-REPL-04）。
 *
 * 2026-12-30: XG6-005 セイントカイザーを【マジカルショータイム】の置き換えで出すと、1枚のはずのドローが2枚になっていた。バトルエリアに直接出た
 * ユニットの「ラッシュしたとき」を共通の処理（events/emitUnitRushed.ts）で行うようにしたとき、このカードが自分で行っていた分が残っていた。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../core/legalActions";
import { applyAction } from "../core/applyAction";
import type { GameState } from "../types/game";
import { accept, cardIn, deckCards, enemyAttacks, enemyTurn, inst, powerCards, released, releasedCat, resolveAll, sUnit, zoneOf } from "./XG6-001-022.helpers";

const EXTRA = [sUnit("SPEC-MAG", { features: ["魔法"], bp: 3000 } as never)];
const drawn = (s: GameState) => s.players.player1.hand.filter((c) => c.instanceId.startsWith("TST-OP:dk")).length;
/** 敵軍ターン、手札のセイントカイザーと置き換えるところまで。 */
const showTime = (own: Parameters<typeof enemyTurn>[0] = {}, foe: Parameters<typeof enemyTurn>[1] = {}) =>
  accept(
    enemyAttacks(
      enemyTurn({ battle: [inst("SPEC-MAG", "m")], deck: deckCards(6), ...own, hand: [inst("XG6-005", "sk"), ...(own.hand ?? [])] }, { battle: [inst("TST-UNIT-0", "atk")], ...foe }, EXTRA),
      "TST-UNIT-0:atk",
      "SPEC-MAG:m",
    ),
  );

describe("自身の「ラッシュしたとき」は1回だけ", () => {
  it("XG6-005 セイントカイザー: 【マジカルショータイム】の置き換えで出したとき、ドローは1枚", () => {
    const s = resolveAll(showTime());
    expect(zoneOf(s, "player1", "XG6-005:sk")).toBe("battle");
    expect(drawn(s)).toBe(1);
    expect(s.players.player1.deck).toHaveLength(5);
  });

  it("XG6-005: ドローしてから、疾風流超忍法の窓がバトルの前に開く（atwiki/page-2330 Q1）。使っても使わなくてもドローは1枚", () => {
    const opened = showTime({ hand: [inst("RS-026", "sh")], command: releasedCat("MA", 2), power: powerCards(3) });
    expect(opened.pendingRush?.rushedInstanceId).toBe("XG6-005:sk");
    expect(drawn(opened)).toBe(1);
    expect(zoneOf(opened, "player2", "TST-UNIT-0:atk")).toBe("battle");
    for (const type of ["pass_rush_reaction", "initiate_command_payment"]) {
      const r = applyAction(opened, getLegalActions(opened).find((a) => a.type === type)!);
      expect(r.ok).toBe(true);
      const s = resolveAll((r as { state: GameState }).state);
      expect(drawn(s), type).toBe(1);
      expect(zoneOf(s, "player2", "TST-UNIT-0:atk"), type).toBe(type === "pass_rush_reaction" ? "discard" : "battle");
    }
  });

  it("XG6-005: コマンドゾーンの XG5-017 魔法剣キングカリバーを使っても、「ラッシュしたとき」のドローは1枚（キングカリバーの分を足して2枚）", () => {
    const s = resolveAll(accept(showTime({ command: [released("XG5-017", "kc")] })));
    expect(cardIn(s, "player1", "XG5-017:kc")?.commandHeld).toBe(true);
    expect(drawn(s)).toBe(2);
  });
});

describe("「ラッシュしたとき」を共通の処理の外で行うカード", () => {
  /** ほかのユニットの「ラッシュしたとき」の効果を発動するカード。これ以外が自分で行うと、共通の処理と重なって2回発動する。 */
  const FIRES_ANOTHERS: Record<string, string> = {
    "rules/onRushUnitEffects.ts": "共通の処理",
    "rules/rk/rk10UnitEffects.ts": "山札を見る前に発動するかを聞いたあとの続き（共通の処理の代わりに1回だけ行う）",
    "rules/batch06FieldEffects.ts": "RS-428 スーパーゲキブルー【ファンタスティック・テクニック】",
    "rules/xg3/xg3aEffects.ts": "XG3-009 ミント【戦いの記録】",
    "rules/xg5/xg5aEffects.ts": "XG5-010 恐竜剣ゴッドホーン",
  };
  it("ほかのユニットの「ラッシュしたとき」を発動する3枚だけ", () => {
    const src = join(__dirname, "..");
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
    const found = files(src)
      .filter((f) => f.endsWith(".ts") && !/\.test\.ts$|\.generated\.ts$/.test(f) && /triggerType: "on_rush"/.test(readFileSync(f, "utf8")))
      .map((f) => relative(src, f).replaceAll("\\", "/"));
    expect(found.sort()).toEqual(Object.keys(FIRES_ANOTHERS).sort());
  });
});
