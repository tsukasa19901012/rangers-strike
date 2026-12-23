/**
 * 常駐置き場のカードを相手に選ばれなくする効果（XG1-081 磁雷神）。
 * rules/pendingChoices.ts から呼ぶので、選択の部品（rules/xg1/xg1Shared.ts・rules/rm/rm1Effects.ts）は import しない（循環 import になり、
 * 読み込む順によって落ちる）。
 */
import { isSameCardIdentity } from "@rangers-strike/cards";
import type { GameState, PlayerId } from "../../types/game";

/**
 * XG1-081 磁雷神【パコの守護神】「これが自軍エリアにある間、自軍常駐置き場にあるカードは相手に選ばれない。」（atwiki/page-1587）。
 * ownerId の常駐置き場のカードが相手に選ばれないか。
 */
export function residentsGuarded(state: Pick<GameState, "players">, ownerId: PlayerId): boolean {
  const p = state.players[ownerId];
  return [...p.battle, ...p.rush].some((c) => isSameCardIdentity(c.cardId, "XG1-081"));
}
