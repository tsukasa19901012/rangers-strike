/**
 * 場のカードの、効果名を持つテキスト（【】の効果）がいま有効か。
 *
 * 「効果名を持つテキストは無効になり、発動もできない」（RS-497 冥獣人ニンジャキリカゲ【変身の妨害】・RS-379【雷の雄叫び】・RS-603・RK-334・
 * XG5-064。判定は rules/legend1/set6NamedEffects348.ts namedTextNegated）は、継続効果（「これがアタックするとき BP+5000」
 * 「これが自軍エリアにある間…」）にも、起動・誘発する効果にも及ぶ。DSL の効果とキーワードは dsl/triggerResolver.ts・dsl/fieldKeywords.ts が
 * まとめて見る。カード ID を直接見て【】の効果を扱う処理は、その効果が働く・発動する時点でこれを確かめる
 * （2026-12-23 報告: キリカゲがいるのに XG7-047【カマキリソード】の BP+5000 が付いた）。
 *
 * ※（効果名を持たないテキスト）は無効にならないので、※の処理では見ない。発動した後の続き（選択の解決・このターンの記録）でも見ない。
 */
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { isSameCardIdentity } from "@rangers-strike/cards";
import { namedTextNegated } from "./legend1/set6NamedEffects348";
import { actionContextState } from "./zordFeatureContext";

type View = Pick<GameState, "players">;
type Zone = "battle" | "rush";
type Ref = Pick<CardInstance, "cardId" | "instanceId">;

const PLAYERS: readonly PlayerId[] = ["player1", "player2"];

function areaOwner(state: View, instanceId: string): PlayerId | undefined {
  return PLAYERS.find((pid) => state.players[pid].battle.some((c) => c.instanceId === instanceId) || state.players[pid].rush.some((c) => c.instanceId === instanceId));
}

/** card の効果名を持つテキストが有効か。バトルエリア・ラッシュエリアにないカード（手札・捨札・ゾーン）は無効にならないので true。 */
export function fieldNamedTextLive(state: View, card: Ref): boolean {
  const owner = areaOwner(state, card.instanceId);
  return !owner || !namedTextNegated(state as GameState, owner, card);
}

/**
 * GameState を受け取らないプレイヤー単位の判定（XG4-008・RK-036）で使う fieldNamedTextLive。applyAction / getLegalActions の入口の状態
 * （rules/zordFeatureContext.ts actionContextState）で見る。状態がなければ（単体の関数呼び出し）有効とする。
 */
export function contextNamedTextLive(card: Ref): boolean {
  const state = actionContextState();
  return !state || fieldNamedTextLive(state, card);
}

/** どちらかの軍の zones に、cardId のカードが、効果名を持つテキストが有効な状態であるか。 */
export function anyLiveNamedOnField(state: View, cardId: string, zones: readonly Zone[] = ["battle", "rush"]): boolean {
  return PLAYERS.some((pid) => zones.some((z) => state.players[pid][z].some((c) => isSameCardIdentity(c.cardId, cardId) && fieldNamedTextLive(state, c))));
}
