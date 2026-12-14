/**
 * 効果の選択で、カードではない選択肢（山札の上・下、モード、ドローする…）を選んだら、どれを選んだかが相手にもログで分かる
 * （log/choiceOptionLabels.ts。2026-11-29 の報告: RM-017 オメデトロフィー。決まり「公開情報はログに書く」）。
 * 全カードの効果（ラッシュしたとき・出たとき・オペレーション・起動効果）を動かし、そのカードの選択が開くたびに、候補の
 * 選択肢のトークンに言葉があるか（ログに「→ 選択：…」と書けるか）を確かめる。
 */
import { describe, expect, it } from "vitest";
import { choiceOptionLabel } from "../log/choiceOptionLabels";
import type { GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type Probe } from "./effectBoard";

const OPTION_TOKEN = /^[a-z][a-z0-9_]*$/;

describe("効果の選択の選択肢は、どれもログに書ける", () => {
  it("全カードの効果で開いた選択の選択肢トークンに、ログの言葉がある", async () => {
    const missing = new Map<string, Set<string>>();
    let seen = 0;
    const probe = (cardId: string): Probe => ({
      see: (s: GameState) => {
        const c = s.pendingEffectChoice;
        if (!c) return;
        for (const id of c.validInstanceIds) {
          if (!OPTION_TOKEN.test(id)) continue;
          seen++;
          if (!choiceOptionLabel(c.effectId, id)) {
            const key = `${c.effectId}:${id}`;
            (missing.get(key) ?? missing.set(key, new Set()).get(key)!).add(cardId);
          }
        }
      },
    });
    for (const d of [...allFieldCards, ...allOperations]) {
      // カード 1 枚ごとに処理を返す（遅い CI で同期のまま 1 分を超え、vitest の onTaskUpdate が時間切れになった。2026-12-14）
      await new Promise((resolve) => setImmediate(resolve));
      if (d.type === "operation") checkOperation(d, "first", undefined, undefined, probe(d.id));
      else {
        checkOnRush(d, "first", undefined, undefined, probe(d.id));
        checkEnterBattle(d, "first", undefined, undefined, probe(d.id));
        checkActivations(d, "first", undefined, () => probe(d.id));
      }
    }
    expect(seen).toBeGreaterThan(50);
    expect([...missing].map(([k, v]) => `${k} ${[...v].join(",")}`).sort()).toEqual([]);
  }, 600_000);
});
