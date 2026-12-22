import type { SpValue } from "@rangers-strike/cards";
import type { GameState, CardInstance, PlayerId } from "../types/game";
import { getDefinition } from "../core/catalog";
import { resolveInstanceSpValue } from "./fractionalSp";
import { legend3EffectiveSp } from "./legend3/fieldEffects";

/** 盤面に出す「今の SP」。value: 判定・ストライクに使う SP。now: 効果で置き換わったあとの SP 欄（分数・！・空欄を含む）。printed: カードの SP 欄。 */
export type SpView = { value: number; now: SpValue | undefined; printed: SpValue | undefined };

export function spView(state: GameState, playerId: PlayerId, instance: CardInstance): SpView {
  const def = getDefinition(state.definitions, instance.cardId);
  return { value: legend3EffectiveSp(state, playerId, instance), now: resolveInstanceSpValue(def, instance), printed: def?.sp };
}
