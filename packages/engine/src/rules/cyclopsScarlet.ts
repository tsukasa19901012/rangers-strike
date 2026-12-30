/**
 * RS-417 冥府神サイクロプス【消滅の緋色】
 * 「これが自軍ラッシュエリアにある間、敵軍Sユニットがバトルエリアからラッシュエリアに戻るたび、
 * 自軍常駐置き場からカードを1枚選び捨札にしてもよい。そうしたとき、そのユニットを撃破する。」
 *
 * スタートフェイズの戻し（rules/startPhase.ts）でも、効果で戻したとき（rules/returnToRush.ts）でも、戻ったユニット1体・
 * サイクロプス1体ごとに選択（任意）を開く（grnrngr/faq-card-6 RS-417 Q2・Q3）。
 * 常駐に重ねたカード（ウラ向きも）も常駐置き場のカードとして選べる（rules/residentZone.ts）。
 * 出典: atwiki（RS-417）、grnrngr/faq-card-6 RS-417（紐拳で戻したユニットを撃破しても、後半の「出す」は行える）。
 */
import { isSmallUnitOnField } from "./unitNow";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { findInZone, opponent } from "../core/helpers";
import { registerWaitingChoiceRefresher } from "./choiceRefreshers";
import { fieldNamedTextLive } from "./namedTextLive";
import { residentZoneIds, takeFromResidentZone } from "./residentZone";

export const CYCLOPS_SCARLET_EFFECT_ID = "cyclops_scarlet";
export const CYCLOPS_CARD_ID = "RS-417";

/** 戻ったユニット（returnedOwnerId のラッシュエリアの returnedId）に、サイクロプス cyclopsId がいま発動できるか。できれば選べる常駐置き場のカード。 */
function scarletCandidates(state: GameState, returnedOwnerId: PlayerId, returnedId: string, cyclopsId: string | undefined): string[] {
  const returned = findInZone(state.players[returnedOwnerId], "rush", returnedId)?.card;
  if (!returned || !isSmallUnitOnField(state, returned)) return [];
  const controllerId = opponent(returnedOwnerId);
  const cyclops = state.players[controllerId].rush.find((c) => c.instanceId === cyclopsId);
  if (!cyclops || !fieldNamedTextLive(state, cyclops)) return [];
  return residentZoneIds(state, controllerId);
}

/** 敵軍 S ユニット（returnedOwnerId の returned）がバトルエリアからラッシュエリアに戻ったときに開く、サイクロプス1体分の選択。 */
export function cyclopsScarletChoice(
  state: GameState,
  returnedOwnerId: PlayerId,
  returned: CardInstance,
  cyclopsId: string,
  phasePlayerId: PlayerId,
): PendingEffectChoice | undefined {
  const ids = scarletCandidates(state, returnedOwnerId, returned.instanceId, cyclopsId);
  if (ids.length === 0) return undefined;
  return {
    playerId: opponent(returnedOwnerId),
    effectId: CYCLOPS_SCARLET_EFFECT_ID,
    sourceCardId: CYCLOPS_CARD_ID,
    // 撃破する、戻ったユニット。
    sourceInstanceId: returned.instanceId,
    // 発動したサイクロプス。
    processedInstanceIds: [cyclopsId],
    kind: "select_unit",
    phasePlayerId,
    validInstanceIds: ids,
    selectCount: 1,
    selectedInstanceIds: [],
    optional: true,
  };
}

// 先の選択（もう1体のサイクロプス等）でユニットが撃破されていれば開かない。常駐置き場のカードは開くときの盤面から選ぶ。
registerWaitingChoiceRefresher(CYCLOPS_SCARLET_EFFECT_ID, (state, choice) => {
  const ids = scarletCandidates(state, opponent(choice.playerId), choice.sourceInstanceId ?? "", choice.processedInstanceIds?.[0]);
  return ids.length > 0 ? { ...choice, validInstanceIds: ids } : null;
});

/** 選んだ常駐置き場のカードを捨札にする（撃破は呼び出し側で離場処理を通す）。戻り値の盤面で sourceInstanceId のユニットを撃破する。 */
export function discardCyclopsResident(
  state: GameState,
  pending: PendingEffectChoice,
  instanceId: string,
): GameState | null {
  return takeFromResidentZone(state, pending.playerId, instanceId, "discard")?.state ?? null;
}
