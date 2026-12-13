/**
 * RK-016 ミラーワールドで候補がすべて選べない強制の選択（ユーザー報告 2026-12-08、共有盤面 awbi4unh「CPUエラー」の横展開）。
 * sweep/laterRestrictionAllCards.test.ts で、修正前に skip_effect_choice が not_optional で断られて止まったカードを 1 枚ずつ確かめる。
 * 盤面は sweep/laterRestrictionBoards.ts の mirror（敵軍の場のユニットはどれもホールドを払えず選べない）。
 * - 効果は最後まで終わる（エラーにならない）。
 * - 選べない敵軍のユニットは場から動かない。
 * - RK-087 ゼクトマイザー（「すべて…バトルエリアに出す」）は選んでいないので、ミラーワールドがあっても全部出す。
 * 共有盤面の XG2-071 仮面ライダーディエンドは client-core app/guiMatch.test.ts（fixture share-xg2-071-mirror-world.json）。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type DriveResult } from "../sweep/effectBoard";
import { mirrorWorldBoard } from "../sweep/laterRestrictionBoards";

type Way = "rush" | "enter" | "op" | "act";
const CASES: Array<[id: string, name: string, way: Way, policy?: "first" | "last"]> = [
  ["RK-185", "レッドドラス", "rush"],
  ["RK-205", "仮面ライダーサイガ", "rush"],
  ["RK-233", "仮面ライダーコーカサス", "enter"],
  ["RK-306", "仮面ライダー電王AF", "enter"],
  ["RK-318", "仮面ライダーイクサSM", "enter"],
  ["RS-475", "ガオハンタージャスティス", "enter"],
  ["RS-574", "セイントカイザー", "enter"],
  ["XG1-005", "ダイナレッド", "enter"],
  ["XG1-023", "レッドターボ", "enter"],
  ["XG1-072", "ディケイド キバ", "enter"],
  ["XG2-005", "スカイアルファー", "enter"],
  ["XG2-081", "デンオウモモタロス", "enter"],
  ["XG3-012", "獣装光ギンガレッド", "enter"],
  ["XG3-014", "ガオマッスル", "enter"],
  ["XG3-050", "仮面ライダーゾルダ", "rush"],
  ["XG3-084", "大甲神カブテリオス", "enter"],
  ["XG3-095", "カブタックSM", "enter"],
  ["XG4-040", "ゴセイグレート", "rush"],
  ["XG4-061", "仮面ライダーアクセル", "rush"],
  ["XG5-033", "シンケンレッド（志葉 薫）", "enter"],
  ["XG5-040", "ゴセイブラック", "enter"],
  ["XG5-043", "シーイックゴセイグレート", "enter"],
  ["XG5-044", "ランディックゴセイグレート", "enter"],
  ["XG5-045", "スカイックゴセイグレート", "enter"],
  ["XG5-077", "仮面ライダーキバーラ", "enter"],
  ["XG6-057", "仮面ライダーオーズ・ラトラーターコンボ", "rush"],
  ["XG7-028", "ゴセイアルティメット", "enter"],
  ["XG7-038", "仮面ライダーギャレン×仮面ライダーブレイド", "enter", "last"],
  ["XG7-063", "シャークラーSM", "act"],
  ["XP-014", "仮面ライダーW・CM", "enter"],
  ["RK-087", "ゼクトマイザー", "op"],
  ["RM-015", "インプットカードガン", "op"],
  ["XG1-050", "ライダーシンドローム", "op"],
  ["XG5-016", "シグナルキャノン", "op"],
  ["XG5-058", "ロイヤルストレートフラッシュ", "op"],
];

const defs = [...allFieldCards, ...allOperations];

function run(id: string, way: Way, policy: "first" | "last"): DriveResult[] {
  const d = defs.find((x) => x.id === id);
  if (!d) throw new Error(`no card ${id}`);
  if (way === "op") return [checkOperation(d, policy, undefined, mirrorWorldBoard)];
  if (way === "rush") return [checkOnRush(d, policy, undefined, mirrorWorldBoard)];
  if (way === "enter") return [checkEnterBattle(d, policy, undefined, mirrorWorldBoard)];
  return checkActivations(d, policy, mirrorWorldBoard).map((a) => a.outcome);
}

const enemyFieldZone = (s: GameState) =>
  new Map([...s.players.player2.rush.map((c) => [c.instanceId, "rush"] as const), ...s.players.player2.battle.map((c) => [c.instanceId, "battle"] as const)]);

describe("ミラーワールドで選べない強制の選択でも最後まで終わる（カード別）", () => {
  for (const [id, name, way, policy = "first"] of CASES) {
    it(`${id} ${name}（${way}）`, () => {
      const results = run(id, way, policy);
      expect(results.length).toBeGreaterThan(0);
      for (const r of results) {
        expect(r.kind === "error" ? r.why : r.kind).not.toMatch(/refused|stuck|did not settle|throw/);
        const before = enemyFieldZone(r.start!);
        const after = new Map([...r.state!.players.player2.rush, ...r.state!.players.player2.battle].map((c) => [c.instanceId, c] as const));
        if (id === "RK-087") {
          // 選んでいない「すべて出す」— ラッシュエリアのSユニットはバトルエリアへ
          expect(r.state!.players.player2.rush.filter((c) => before.get(c.instanceId) === "rush")).toEqual([]);
          continue;
        }
        for (const [instanceId] of before) expect(after.has(instanceId), `${instanceId} left the field`).toBe(true);
      }
    });
  }
});
