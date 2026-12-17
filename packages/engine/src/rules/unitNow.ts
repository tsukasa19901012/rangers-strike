/**
 * 場のカードが今「ユニット」か（ビークル・ビークルとして扱っているものを除く）。
 *
 * 「敵軍ユニットが1体もなければ」「特徴「ドラゴン」を持つ自軍ユニットが1体以上あれば」などの、大きさを問わないユニットの数え方に使う
 * （S/M/L の判定は core/catalog.ts unitOnlySize。PR #122）。ビークルはユニットではない。ユニットのカードでも、
 * RK-280・RK-281（ホールド状態かライドされている間）、XG2-082（同）、RM-020・RM-023（チェイスを持つ自軍ユニットがあるかライドされている間）は
 * ビークルとして扱うので数えない。
 */
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { getDefinition } from "../core/catalog";
import { cardHasKeyword } from "../keywords/cardKeywords";
import { rk14ActsAsVehicle } from "./rk/rk14Fields";
import { rm1ActsAsVehicle } from "./rm/rm1Fields";
import { rm2ActsAsVehicle } from "./rm/rm2Fields";
import { xg2ActsAsVehicle } from "./xg2/xg2Fields";

export function isUnitNow(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId, card: CardInstance): boolean {
  if (getDefinition(state.definitions, card.cardId)?.type !== "unit") return false;
  return !actsAsVehicleNow(state, ownerId, card);
}

/**
 * ユニットのカードが今ビークルとして扱われているか（RK-280・RK-281・XG2-082 のホールド中かライドされている間、
 * RM-020・RM-023 のチェイスを持つ自軍ユニットがある間かライドされている間）。
 * アタック・ストライクの可否（ビークルはアタックもストライクもできず、アタックの対象にもならない）に使う。
 */
export function actsAsVehicleNow(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId, card: CardInstance): boolean {
  const player = state.players[ownerId];
  if (rk14ActsAsVehicle(player, card) || xg2ActsAsVehicle(player, card)) return true;
  const hasChase = (cardId: string) => cardHasKeyword(state.definitions, cardId, "chase");
  return rm1ActsAsVehicle(state, ownerId, card, hasChase) || rm2ActsAsVehicle(state, ownerId, card, hasChase);
}

/** 自軍エリア（バトルエリア・ラッシュエリア）のユニット（ビークル・ビークルとして扱っているものを除く）。 */
export function fieldUnitsNow(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId): CardInstance[] {
  const p = state.players[ownerId];
  return [...p.battle, ...p.rush].filter((c) => isUnitNow(state, ownerId, c));
}

/** 常駐置き場のカードの枚数（常駐オペレーションに重ねたカードも、ウラ向きのものも数える。XG2-questions Q6・atwiki/page-688）。 */
export function residentZoneCardCount(state: Pick<GameState, "players">, ownerId: PlayerId): number {
  return state.players[ownerId].operation.reduce((n, c) => n + 1 + (c.stackedCards?.length ?? 0), 0);
}
