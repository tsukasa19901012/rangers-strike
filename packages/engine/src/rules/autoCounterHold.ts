/**
 * 支払いの窓を開かずにその場で使うカウンター（RK-086 アカネタカ・RK-251 ゴルゴムの仕業）の、使うためのホールド。
 *
 * ほかのカウンターの支払い（rules/operationCounters.ts canPayCounterCategoryHold）と同じ決まりで、ホールドするものを先頭から自動で選ぶ。
 * 1. 同じカテゴリのリリース状態のコマンド（RS-292【虎の子大秘術】があれば、どのカテゴリでもよい）
 * 2. リードを持つ場のユニット（R-KW-READ-01）
 * 3. プリズムパワー（RS-010・RS-248）で、リリース状態のコマンド2つ（atwiki/page-276）
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState, PlayerId, PlayerState } from "../types/game";
import { cardCategories, currentCommandCategories } from "../core/catalog";
import { collectCallLeadFieldUnits, holdPaymentSource } from "./callLead";
import { operationPaymentCategories } from "./legend1/set5NamedEffectsA";
import { prismPowerCovers } from "./restrictions";

/** ホールドするコマンド（またはリードのユニット）。払えなければ null。 */
export function autoCounterHoldIds(state: GameState, playerId: PlayerId, definition: CardDefinition | undefined): string[] | null {
  if (!definition) return null;
  const player = state.players[playerId];
  const released = player.command.filter((c) => !c.commandHeld);
  // 同じカテゴリのコマンドがあればそれを先に、なければ【虎の子大秘術】でほかのカテゴリのコマンドを使う。
  for (const categories of [cardCategories(definition), operationPaymentCategories(state, playerId, definition)]) {
    const own = released.find((c) => currentCommandCategories(state, playerId, c).some((cat) => categories.includes(cat)));
    if (own) return [own.instanceId];
  }
  const categories = cardCategories(definition);
  const lead = collectCallLeadFieldUnits(player, state.definitions, "lead", categories)[0];
  if (lead) return [lead.instanceId];
  if (released.length >= 2 && prismPowerCovers(player, state.definitions, categories)) return released.slice(0, 2).map((c) => c.instanceId);
  return null;
}

export function holdForAutoCounter(player: PlayerState, ids: string[]): PlayerState {
  return ids.reduce(holdPaymentSource, player);
}
