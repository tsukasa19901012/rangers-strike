/**
 * 「ウイングを持つ」かの判定（場のユニットと、場にないカード）。
 *
 * ウイングは、本文の「※ウイング」のほかに効果で得ることがある。「ウイングを持つ（持たない）ユニット」を選ぶ・数える・条件にする効果は、
 * どれもここを使う（カードごとに cardHasKeyword や本文を見ると、効果で得たウイングを見落とす。2026-12-27）。
 * - XG4-031 ロケットブースター: 宣言したカード名の両軍のSユニットと、どこにあってもSユニットのカード（rules/rocketBooster.ts）。
 * - RS-657 パトウイング【航空戦力との連携】: 特徴「航空機」を持つ自軍ユニット（rules/fieldGrantedKeywords.ts）。
 * - RS-623 ツバサマル【翼合体】: 重ねたユニット（dsl/promotedKeywordBridge.ts）。
 * - XG4-065 マシンハードタービュラー【飛行】: ライドしているユニット（rules/xg4/xg4Fields.ts）。
 */
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { stackedEquipmentGrantsWing } from "../dsl/promotedKeywordBridge";
import { cardHasKeyword } from "../keywords/cardKeywords";
import { rocketBoosterGrants } from "./rocketBooster";
import { xg4RiddenVehicleGrantsWing } from "./xg4/xg4Fields";

/** 場のユニット（ownerId の軍）がいまウイングを持つか。 */
export function unitHasWing(state: GameState, ownerId: PlayerId, unit: CardInstance): boolean {
  return (
    cardHasKeyword(state.definitions, unit.cardId, "wing", { state, playerId: ownerId, instance: unit }) ||
    stackedEquipmentGrantsWing(unit) ||
    xg4RiddenVehicleGrantsWing(state, ownerId, unit)
  );
}

/** 場にないカード（山札・手札・捨札・コマンド・パワー等）がウイングを持つか。カードの種類・大きさは問わない（呼び出し側で見る）。 */
export function cardHasWing(state: GameState, cardId: string): boolean {
  return cardHasKeyword(state.definitions, cardId, "wing") || rocketBoosterGrants(state, cardId);
}
