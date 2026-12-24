/**
 * 「自軍捨札をすべてウラ向きにしてシャッフルし、その中から相手に1枚選ばせてから、すべてオモテにする」効果
 * （RS-389 ゴーブルー・RS-475 ガオハンタージャスティス・XG3-049 ストレンジベント）の共通の処理。
 *
 * 選ばれたカードはオモテになるので公開情報。何が選ばれたかを両プレイヤーに見せる（利用者の報告 2026-12-24 RS-013 シーロンの光
 * 「相手が選んだカードが何かわからない」と「残り4枚も直して」）。
 */
import { opponent } from "../core/helpers";
import type { CardInstance, GameState, PlayerId, RevealDestination } from "../types/game";
import { recordReveal, revealedCards } from "./revealNotice";

/** ウラ向きの印を外す（捨札をすべてオモテにする）。 */
export function turnFaceUp(cards: readonly CardInstance[]): CardInstance[] {
  return cards.map((card) => {
    if (!card.faceDown) return card;
    const { faceDown: _down, ...up } = card;
    return up;
  });
}

/** 相手（pickerId）が捨札から選んだカードを、両プレイヤーに見せる記録に残す。 */
export function revealPickedDiscard(
  state: GameState,
  pick: { pickerId: PlayerId; sourceCardId: string; effectLabel: string; card: Pick<CardInstance, "instanceId" | "cardId">; destination: RevealDestination },
): GameState {
  return recordReveal(state, {
    playerId: pick.pickerId,
    ownerId: opponent(pick.pickerId),
    sourceCardId: pick.sourceCardId,
    effectLabel: pick.effectLabel,
    from: "discard",
    cards: revealedCards([pick.card], pick.destination),
  });
}
