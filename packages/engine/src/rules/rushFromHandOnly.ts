import { hasUnnamedRule, isSameCardIdentity } from "@rangers-strike/cards";
import { cardHasGrantKeyword } from "../dsl/promotedKeywordBridge";
import type { CardInstance, GameState, PlayerId } from "../types/game";

type Zone = "hand" | "discard" | "power" | "command" | "rush" | "battle" | "deck" | "operation";

/** 「※これは手札からしかラッシュできない」（XP-017・XG6-031・XG6-035）。 */
export function rushFromHandOnly(cardId: string): boolean {
  return hasUnnamedRule(cardId, "rush_from_hand_only") || cardHasGrantKeyword(cardId, "rush_from_hand_only");
}

/** 「※これは手札または常駐置場からしかラッシュできない」（XG4-052 仮面ライダークウガUF）。 */
function rushFromHandOrResidentOnly(cardId: string): boolean {
  return isSameCardIdentity(cardId, "XG4-052");
}

/** ラッシュできるゾーンに限りがあるカードか。モーフの置き換え先にもできない（atwiki/page-1981・XG4-052 カード評価）。 */
export function rushZoneRestricted(cardId: string): boolean {
  return rushFromHandOnly(cardId) || rushFromHandOrResidentOnly(cardId);
}

export function canMoveCardToRushFromZone(cardId: string, fromZone: Zone): boolean {
  if (rushFromHandOnly(cardId)) return fromZone === "hand";
  if (rushFromHandOrResidentOnly(cardId)) return fromZone === "hand" || fromZone === "operation";
  return true;
}

/** card がいまあるゾーンから（効果で）ラッシュできるか。効果でエリアに出すのもラッシュ（R-RUSH-01/02）。 */
export function canRushFromCurrentZone(state: Pick<GameState, "players">, playerId: PlayerId, card: Pick<CardInstance, "instanceId" | "cardId">): boolean {
  if (!rushZoneRestricted(card.cardId)) return true;
  const player = state.players[playerId];
  const zone = (["hand", "operation", "deck", "discard", "power", "command"] as const).find((z) => player[z].some((c) => c.instanceId === card.instanceId || c.stackedCards?.some((x) => x.instanceId === card.instanceId)));
  // 山札からオモテにしている途中のカードは、どのゾーンにも無い。
  return zone !== undefined && canMoveCardToRushFromZone(card.cardId, zone);
}
