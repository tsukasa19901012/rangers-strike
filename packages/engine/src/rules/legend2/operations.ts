import type { GameState, PlayerId } from "../../types/game";
import { cardName, getDefinition, isUnit } from "../../core/catalog";
import { findInZone, opponent, removeAt, updatePlayer } from "../../core/helpers";
import { buildLogEntry } from "../../log/formatLog";
import { addTurnRuleModifier } from "../../core/scopedModifiers";
import { TURN_RULE_IDS } from "../../types/scopedModifiers";
import { recordReveal, revealedCards } from "../revealNotice";
import { registerDeckRevealContinuation, startDeckTopSwaps } from "../promo/promoRegistry";

export type OperationOutcome = {
  state: GameState;
  detail: string;
};

/** RS-071: 山札トップを公開；ヒドラー兵をラッシュするか山札の下へ。 */
export function resolveHidoraEgg(
  state: GameState,
  playerId: PlayerId,
): OperationOutcome {
  const player = state.players[playerId];
  if (player.deck.length === 0) {
    return { state, detail: "empty_deck" };
  }

  const [top, rest] = removeAt(player.deck, 0);
  const def = getDefinition(state.definitions, top.cardId);
  const isHidora =
    def?.name === "ヒドラー兵" || top.cardId === "RS-080";

  let nextPlayer;
  if (isHidora) {
    nextPlayer = {
      ...player,
      deck: rest,
      rush: [...player.rush, top],
    };
  } else {
    nextPlayer = {
      ...player,
      deck: [...rest, top],
    };
  }

  // オモテにしたカードは公開情報。両プレイヤーの UI が見られるよう記録する。
  const nextState = recordReveal(
    { ...state, ...updatePlayer(state, playerId, nextPlayer) },
    { playerId, ownerId: playerId, sourceCardId: "RS-071", effectLabel: "ヒドラー兵の卵", from: "deck_top", matched: isHidora, cards: revealedCards([top], isHidora ? "rush" : "deck_bottom") },
  );

  return {
    state: nextState,
    detail: isHidora
      ? `rush:${cardName(state.definitions, top.cardId)}`
      : `bottom:${cardName(state.definitions, top.cardId)}`,
  };
}

// SR-006【超忍法・分身魔球】: 山札の上をオモテにする前に手札のカードと差し替えられる（rules/promo/promoRegistry.ts）。
const HIDORA_SWAPS = "rs071_hidora_swaps";
registerDeckRevealContinuation(HIDORA_SWAPS, (state, orig) => ({ state: resolveHidoraEgg(state, orig.playerId).state }));
/** RS-071 を発動する。分身魔球を挟んだら（そこで止まる）その状態、挟まなければ null。 */
export function hidoraEggSwapsFirst(state: GameState, playerId: PlayerId): GameState | null {
  if (state.players[playerId].deck.length === 0) return null;
  return startDeckTopSwaps(
    state,
    { playerId, phasePlayerId: playerId, sourceCardId: "RS-071", effectId: HIDORA_SWAPS, kind: "confirm", validInstanceIds: [], selectedInstanceIds: [] },
    1,
    HIDORA_SWAPS,
  );
}

/** RS-072: このターン相手の常駐とカウンターを無効化。 */
export function resolveInfiniteChain(
  state: GameState,
  playerId: PlayerId,
): OperationOutcome {
  const player = state.players[playerId];
  const nextPlayer = addTurnRuleModifier(player, TURN_RULE_IDS.INFINITE_CHAIN, {
    sourceCardId: "RS-072",
  });
  return {
    state: { ...state, ...updatePlayer(state, playerId, nextPlayer) },
    detail: "infinite_chain",
  };
}

export function hidoraEggLog(
  playerId: PlayerId,
  detail: string,
  definitions: GameState["definitions"],
): string {
  return buildLogEntry(playerId, "operation_effect", "RS-071", definitions, detail);
}

export function infiniteChainLog(
  playerId: PlayerId,
  definitions: GameState["definitions"],
): string {
  return buildLogEntry(playerId, "operation_effect", "RS-072", definitions, "infinite_chain");
}
