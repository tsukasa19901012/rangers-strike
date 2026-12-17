/**
 * 効果の選択を選んだ（resolve_effect_choice が通った）あとに、同じ選択の窓がそのまま残らないかの確認。
 *
 * 2026-12-17 X の報告（?s=k6WyPuBp）「レジェンドマジブルーのNCで「ドローする」を選んだとき、たまに選択画面が消えずに無限にドローできる」:
 * RS-335【マジボルト】の2枚目のドローを選ぶと、次の「相手はドローしてもよい」を開く処理に、今の選択を閉じないまま盤面を渡していた。
 * 相手の山札が0枚で次の選択が開かないと、今の選択が残り、選ぶたびに1枚ひけた。
 * 同じ形（次の選択を開く処理に今の選択を残したまま渡す）が他のカードにも無いかを、相手の山札が0枚・自分の山札が少ない盤面で
 * 全カードの効果を進めて確かめる。窓が残ると、同じ選択（同じオブジェクト）がそのまま次の盤面に残る。80 手で終わらないものも拾う。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type DriveResult, type Probe, type Tweak } from "./effectBoard";
import { checkAttack, checkNumberCombo, checkTurnEnd } from "./triggerBoard";

/** 相手の山札を0枚に（RS-335 の報告の盤面）。 */
const enemyDeckEmpty: Tweak = (s) => ({ ...s, players: { ...s.players, player2: { ...s.players.player2, deck: [] } } });
/** 自分の山札を1枚に（ひける数が尽きる途中で次の選択が開かない形）。相手の山札も0枚。 */
const ownDeckOne: Tweak = (s) => {
  const t = enemyDeckEmpty(s);
  return { ...t, players: { ...t.players, player1: { ...t.players.player1, deck: t.players.player1.deck.slice(0, 1) } } };
};

describe("効果の選択を選んだあとに、同じ選択の窓が残らない", () => {
  it("全カードの効果で、選んだ選択がそのまま残らず、80 手以内に終わる", async () => {
    const hits = new Set<string>();
    const probe = (d: CardDefinition, where: string): Probe => ({
      afterAction: (before: GameState, after: GameState, action) => {
        if (action.type !== "resolve_effect_choice") return;
        const c = before.pendingEffectChoice;
        if (c && after.pendingEffectChoice === c) hits.add(`${d.id} ${d.name} (${where}) ${c.effectId}`);
      },
    });
    const note = (d: CardDefinition, where: string, r: DriveResult) => {
      if (r.kind === "error" && /did not settle/.test(r.why)) hits.add(`${d.id} ${d.name} (${where}) did not settle`);
    };
    for (const d of [...allFieldCards, ...allOperations]) {
      await new Promise((resolve) => setImmediate(resolve));
      for (const [label, tweak] of [["enemy-deck-0", enemyDeckEmpty], ["own-deck-1", ownDeckOne]] as const) {
        if (d.type === "operation") {
          note(d, `op ${label}`, checkOperation(d, "first", undefined, tweak, probe(d, `op ${label}`)));
          continue;
        }
        note(d, `rush ${label}`, checkOnRush(d, "first", undefined, tweak, probe(d, `rush ${label}`)));
        note(d, `enter ${label}`, checkEnterBattle(d, "first", undefined, tweak, probe(d, `enter ${label}`)));
        checkActivations(d, "first", tweak, () => probe(d, `act ${label}`));
        if (d.type !== "unit") continue;
        await new Promise((resolve) => setImmediate(resolve));
        note(d, `nc ${label}`, checkNumberCombo(d, "first", tweak, probe(d, `nc ${label}`)));
        await new Promise((resolve) => setImmediate(resolve));
        note(d, `attack ${label}`, checkAttack(d, "first", tweak, probe(d, `attack ${label}`)));
        await new Promise((resolve) => setImmediate(resolve));
        note(d, `turn-end ${label}`, checkTurnEnd(d, "first", "battle", tweak, probe(d, `turn-end ${label}`)));
      }
    }
    expect([...hits].sort()).toEqual([]);
  }, 900_000);
});
