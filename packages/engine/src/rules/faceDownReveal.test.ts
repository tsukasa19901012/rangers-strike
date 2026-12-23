/**
 * ウラ向きのカードが見えるようになったときの公開（rules/faceDownReveal.ts）: 対人戦の見え方と、捨札に残るウラ向きの印。
 * カードごとの確認は sweep/faceDownRevealAllCards.test.ts とカード別スペック。
 */
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../core/legalActions";
import { applyAction } from "../core/applyAction";
import { allFieldCards, checkOnRush, mk } from "../sweep/effectBoard";
import { createIdAliasTable, viewFor } from "../view/viewFor";
import type { GameState } from "../types/game";

const unit = (id: string) => allFieldCards.find((d) => d.id === id)!;

describe("ウラ向きのカードの公開", () => {
  it("対人戦: 選ぶ窓ではどちらにも裏のまま、XG7-060 で捨札にしたあとはどちらにも何のカードか分かる", () => {
    let picking: GameState | undefined;
    checkOnRush(
      unit("XG7-060"),
      "first",
      undefined,
      (s) => ({ ...s, players: { ...s.players, player1: { ...s.players.player1, power: [...s.players.player1.power, mk("RK-022", { faceDown: true })], damage: 1 } } }),
      { see: (s) => (picking ??= s) },
    );
    const before = picking!;
    const down = before.pendingEffectChoice!.validInstanceIds[0]!;
    let n = 0;
    const view = (s: GameState, viewer: "player1" | "player2") => viewFor(s, viewer, { aliases: createIdAliasTable(), newAliasBody: () => `t${n++}` });
    for (const viewer of ["player1", "player2"] as const) {
      const hidden = view(before, viewer).state.players.player1.power.filter((c) => c.faceDown);
      expect(hidden.map((c) => c.cardId)).toEqual(["?"]);
    }
    const picked = applyAction(before, getLegalActions(before).find((a) => a.type === "resolve_effect_choice" && a.instanceId === down)!);
    if (!picked.ok) throw new Error(picked.error);
    for (const viewer of ["player1", "player2"] as const) {
      const notice = view(picked.state, viewer).state.lastReveal!;
      expect(notice.cards.map((c) => [c.cardId, c.destination])).toEqual([["RK-022", "discard"]]);
      expect(notice).toMatchObject({ playerId: "player1", ownerId: "player1", from: "power", faceDown: true });
    }
  });

  it("追加条件で常駐カードを捨札にしたとき、重ねてあったウラ向きのカードも捨札ではオモテ向き（SK-004・RK-277）", () => {
    for (const id of ["SK-004", "RK-277"]) {
      const inDiscard = new Set<string>();
      const stillDown: string[] = [];
      checkOnRush(
        unit(id),
        "first",
        undefined,
        (s) => {
          const p = s.players.player1;
          const gegeru = mk("RK-081", { stackedCards: [mk("PR-006", { faceDown: true }), mk("RK-022", { faceDown: true })] });
          return { ...s, players: { ...s.players, player1: { ...p, operation: [...p.operation, gegeru] } } };
        },
        {
          afterAction: (_before, after) => {
            for (const c of after.players.player1.discard) {
              if (c.cardId === "RK-022" || c.cardId === "PR-006") inDiscard.add(c.cardId);
              if (c.faceDown) stillDown.push(c.cardId);
            }
          },
        },
      );
      expect([...inDiscard].sort(), id).toEqual(["PR-006", "RK-022"]);
      expect(stillDown, id).toEqual([]);
    }
  });
});
