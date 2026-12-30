/**
 * 効果で常駐オペレーションを自軍常駐置き場に配置するカード（XG5-051 カブトHF【天の道】・RS-411 冥府神ダゴン【今は俺が戒律だ】）。
 *
 * 手札から使うときと同じく、常駐のルール（1枚まで。タッグと合わせれば2枚まで。rules/permanentOperation.ts）に従って置き、
 * 「これを配置するとき」の効果（RK-021・RK-078 クロックアップ、RK-022 ライダーパス、XG2-070 ライドブッカー）も発動する。
 * 以前は、【天の道】で置くと「これを配置するとき」が発動せず、【今は俺が戒律だ】は一緒に置けるタッグまで捨札にしていた。
 *
 * RS-411 の「（すでに配置されている自軍常駐オペレーションは捨札にしてから配置する）」は、常駐のルールの説明として扱う
 * （ユーザー 2026-12-30「ルールに則って配置するようにして。ルール上配置できなければ捨て札にしてから、配置を行う。」）。
 */
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { cardName } from "../core/catalog";
import { patchPlayer } from "./playerPatches";
import { placePermanentOperation, residentDiscardCandidates } from "./permanentOperation";
import { registerPromoChoice } from "./promo/promoRegistry";
import { applyResidentOpOnPlace } from "./residentOps";
import { base, close, logFor, openNext, proceed, shuffleDeck, simpleSkip, stripForZone, type ChoiceOutcome } from "./rm/rm1Effects";

type From = "power" | "deck";

/** instanceId の常駐を from から常駐置き場に配置し、「これを配置するとき」の効果を発動する。 */
function place(state: GameState, playerId: PlayerId, from: From, instanceId: string, discardInstanceId?: string): GameState {
  const card = state.players[playerId][from].find((c) => c.instanceId === instanceId);
  if (!card) return state;
  const taken = patchPlayer(state, playerId, (p) => ({ ...p, [from]: p[from].filter((c) => c.instanceId !== instanceId) }));
  const placed = placePermanentOperation(taken, playerId, stripForZone(card), discardInstanceId);
  // 「自軍山札から…選び…配置してもよい。その後、山札をシャッフルする。」
  const settled = from === "deck" ? shuffleDeck(placed, playerId) : placed;
  return applyResidentOpOnPlace(settled, playerId, instanceId, card.cardId);
}

/**
 * 効果で配置する常駐を選んだあとの処理。どちらの常駐を残してもよいときは、捨札にする1枚を選ぶ窓（effectId `discardEffectId`。
 * rules/residentDiscardPick.ts と同じ形）を開き、選び終わるまでカードは元のゾーンに置いておく。
 */
export function resolveResidentByEffect(state: GameState, playerId: PlayerId, instanceId: string, from: From, discardEffectId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  const card = state.players[playerId][from].find((c) => c.instanceId === instanceId);
  if (!card) return { error: "invalid_target" };
  const next = close(state, pending);
  const log = logFor(state, playerId, pending.sourceCardId, `${pending.effectId}:${from === "deck" ? cardName(state.definitions, card.cardId) : instanceId}`);
  const ids = residentDiscardCandidates(next, playerId, card.cardId);
  if (ids.length === 0) return { state: proceed(place(next, playerId, from, instanceId), pending), log };
  const pick: PendingEffectChoice = {
    ...base(pending, pending.sourceCardId),
    effectId: discardEffectId,
    kind: "select_unit",
    validInstanceIds: ids,
    selectCount: 1,
    optional: false,
    residentPlaceMeta: { incomingInstanceId: instanceId },
  };
  return { state: openNext(next, pending, pick), log };
}

/** 捨札にする1枚を選んだあとの処理。 */
export function resolveResidentByEffectDiscard(state: GameState, playerId: PlayerId, instanceId: string, from: From): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  const next = place(close(state, pending), playerId, from, pending.residentPlaceMeta!.incomingInstanceId, instanceId);
  return { state: proceed(next, pending), log: logFor(state, playerId, pending.sourceCardId, `${pending.effectId}:${instanceId}`) };
}

// ---------------------------------------------------------------------------
// RS-411 冥府神ダゴン【今は俺が戒律だ】
// 「これをラッシュしたとき、自軍山札からDAの常駐オペレーションのカードを1枚選び、自軍常駐置き場に配置してもよい。（すでに配置されている自軍
//  常駐オペレーションは捨札にしてから配置する）その後、山札をシャッフルする。」（atwiki/page-608）。
// 選ぶ窓は rules/pendingChoices.ts startOnRushDeckResidentChoice。選ばずに閉じたときのシャッフルは rules/deckLook.ts shuffledForDecline。

const DAGON = "hagada";
const DAGON_DISCARD = "hagada_discard";
registerPromoChoice(DAGON, (state, playerId, instanceId) => resolveResidentByEffect(state, playerId, instanceId, "deck", DAGON_DISCARD), simpleSkip());
registerPromoChoice(DAGON_DISCARD, (state, playerId, instanceId) => resolveResidentByEffectDiscard(state, playerId, instanceId, "deck"));
