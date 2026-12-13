import type { GameState, PlayerId } from "../types/game";
import { cardName, getDefinition } from "../core/catalog";
import { sharesCardName } from "../core/cardNames";
import { opponent, updatePlayer } from "../core/helpers";
import { tryLeaveField } from "./operationCounters";
import { recordReveal, revealedCards } from "./revealNotice";

/** RS-365 帝国の掌握: 手札公開→同名敵ユニット撃破→手札全捨→撃破数SP+1。 */
export function applyEmpireDominionEnterBattle(
  state: GameState,
  playerId: PlayerId,
  enteringInstanceId: string,
  phasePlayerId: PlayerId,
): GameState {
  const player = state.players[playerId];
  const handNames = new Set(
    player.hand.map((c) => cardName(state.definitions, c.cardId)),
  );
  if (handNames.size === 0) {
    return state;
  }

  const enemyId = opponent(playerId);
  // 「自分の手札をすべて相手に見せる」: 見せた手札を公開として記録する（このあと手札はすべて捨札になる。2026-11-22 総点検）。
  let next = recordReveal(state, { playerId, ownerId: playerId, sourceCardId: "RS-365", effectLabel: "帝国の掌握", from: "hand", cards: revealedCards(player.hand, "discard") });
  let destroyCount = 0;

  for (const zone of ["rush", "battle"] as const) {
    const enemy = next.players[enemyId];
    for (const card of [...enemy[zone]]) {
      const name = cardName(next.definitions, card.cardId);
      // 別名（「としてつかえる」）も同じカード名として扱う（atwiki/page-1668 Q1）。
      if (!handNames.has(name) && !player.hand.some((h) => sharesCardName(getDefinition(next.definitions, h.cardId), getDefinition(next.definitions, card.cardId)))) continue;
      const def = getDefinition(next.definitions, card.cardId);
      if (def?.type !== "unit") continue;
      const leave = tryLeaveField(next, {
        ownerPlayerId: enemyId,
        instanceId: card.instanceId,
        fromZone: zone,
        toZone: "discard",
        leavingCardId: card.cardId,
        phasePlayerId,
      });
      next = leave.state;
      destroyCount += 1;
    }
  }

  const updatedPlayer = next.players[playerId];
  next = {
    ...next,
    ...updatePlayer(next, playerId, {
      ...updatedPlayer,
      hand: [],
      discard: [...updatedPlayer.discard, ...updatedPlayer.hand],
      battle: updatedPlayer.battle.map((c) =>
        c.instanceId === enteringInstanceId
          ? { ...c, spModifier: (c.spModifier ?? 0) + destroyCount }
          : c,
      ),
    }),
  };

  return next;
}
