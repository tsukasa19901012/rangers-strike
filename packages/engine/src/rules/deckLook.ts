/**
 * 「自軍山札を見て、…を1枚選び…」（山札全体から探す効果）で、選ぶ人に山札の全部を見せる。
 *
 * ユーザー報告（2026-10-31、XG1-076 ディケイドライバー）: 山札に選べるカードがなかったとき、窓が開かずに山札をシャッフルして
 * 終わり、山札の中身を確認できなかった。山札を見ること自体が効果の一部なので、
 *  - 選べるカードがあるとき: 選択の候補の後ろに、山札の残りを見るだけのカード（deckLookInstanceIds。表示だけで解決には使わない）
 *    として並べる（withWholeDeckView。applyAction の後、開いている選択に足す）。
 *  - 選べるカードがないとき: 見るだけの窓（openDeckLook、effectId deck_look）を開く。「選ばない」で閉じ、効果の続きに戻る。
 *    窓は効果の処理（シャッフル等）の後に開くことがあるので、見せる順はカード ID 順にして、山札の並びは見せない。
 */
import { getDefinition } from "../core/catalog";
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { openAfter, simpleSkip } from "./rm/rm1Effects";

export const DECK_LOOK_EFFECT_ID = "deck_look";

const LOOK_TEXT = /山札を見[てる]/;
const lookCache = new Map<string, boolean>();

/** カードの本文に「山札を見て（見る）」があるか（山札全体から探す効果を持つか）。 */
export function hasDeckLookText(state: Pick<GameState, "definitions">, cardId: string): boolean {
  const cached = lookCache.get(cardId);
  if (cached !== undefined) return cached;
  const text = getDefinition(state.definitions, cardId)?.text ?? "";
  const hit = LOOK_TEXT.test(text.normalize("NFKC"));
  lookCache.set(cardId, hit);
  return hit;
}

const byCardId = (a: { cardId: string }, b: { cardId: string }) => (a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0);

/**
 * 「山札を見て」のカードの選択で、候補が全部、選ぶ人の山札のカードなら、山札の全部を見るだけのカードとして足す。
 * 発動の確認（revealGate）の間は足さない（rules/revealGate.ts）。
 */
export function withWholeDeckView(state: GameState, choice: PendingEffectChoice): PendingEffectChoice {
  if (choice.deckLookInstanceIds || choice.revealGate) return choice;
  // 「好きな順で山札の上（下）に戻す」の順番の選択は、山札を見る効果の続きでも戻すカードだけを出す
  // （山札の全部をもう一度出すと、効果がもう1回発動したように見えた。RS-186 プロバイダーベース、2026-11-05）。
  if (choice.deckOrderMeta) return choice;
  if (choice.validInstanceIds.length === 0 || !hasDeckLookText(state, choice.sourceCardId)) return choice;
  const deck = state.players[choice.playerId]?.deck ?? [];
  const inDeck = new Set(deck.map((c) => c.instanceId));
  if (!choice.validInstanceIds.every((id) => inDeck.has(id))) return choice;
  return { ...choice, deckLookInstanceIds: [...deck].sort(byCardId).map((c) => c.instanceId) };
}

/** applyAction の結果に開いている選択へ withWholeDeckView を当てる。 */
export function withDeckLookView(state: GameState): GameState {
  const choice = state.pendingEffectChoice;
  if (!choice) return state;
  const next = withWholeDeckView(state, choice);
  return next === choice ? state : { ...state, pendingEffectChoice: next };
}

/** 選べるカードがなかったときの、山札を見るだけの窓（見送る＝「選ばない」だけ）。山札が空なら null。 */
type LookCtx = { playerId: PlayerId; phasePlayerId: PlayerId; sourceInstanceId?: string };

export function deckLookChoice(state: GameState, ctx: LookCtx, sourceCardId: string, deckOwner: PlayerId = ctx.playerId): PendingEffectChoice | null {
  const deck = state.players[deckOwner].deck;
  if (deck.length === 0) return null;
  const deckLookInstanceIds = [...deck].sort(byCardId).map((c) => c.instanceId);
  return {
    playerId: ctx.playerId,
    phasePlayerId: ctx.phasePlayerId,
    sourceCardId,
    sourceInstanceId: ctx.sourceInstanceId,
    effectId: DECK_LOOK_EFFECT_ID,
    kind: "select_unit",
    validInstanceIds: [],
    deckLookInstanceIds,
    selectCount: 1,
    optional: true,
  };
}

/**
 * 選べるカードがなかったときに、山札を見るだけの窓を開く（ほかの選択が開いていれば、その後に開く）。
 * 呼ぶ側は、効果の続き（シャッフル等）をいつもどおり進めてよい。
 */
export function openDeckLook(state: GameState, ctx: LookCtx, sourceCardId: string, deckOwner: PlayerId = ctx.playerId): GameState {
  const choice = deckLookChoice(state, ctx, sourceCardId, deckOwner);
  return choice ? openAfter(state, choice) : state;
}

// ---------------------------------------------------------------------------
// 「相手の手札を見て、…があれば1枚選び」（RS-185 カーナビック、RS-588 大いなる獣 レイ【術魂】、RS-590 クエスター・レイ
// 【グレイボンバー】）で選べるカードがなかったときの、相手の手札を見るだけの窓（ユーザー報告 2026-12-16「RS-185 のカーナビックで
// 相手の手札を確認できない」）。山札を見るだけの窓と同じく「見終わる」（選ばない）で閉じ、効果の続きに戻る。見せる順はカード ID 順。

export const HAND_LOOK_EFFECT_ID = "hand_look";

/** 相手の手札を見るだけの窓。手札が空なら null。 */
export function handLookChoice(state: GameState, ctx: LookCtx, sourceCardId: string, handOwner: PlayerId): PendingEffectChoice | null {
  const hand = state.players[handOwner].hand;
  if (hand.length === 0) return null;
  return {
    playerId: ctx.playerId,
    phasePlayerId: ctx.phasePlayerId,
    sourceCardId,
    sourceInstanceId: ctx.sourceInstanceId,
    effectId: HAND_LOOK_EFFECT_ID,
    kind: "select_hand",
    validInstanceIds: [],
    viewedInstanceIds: [...hand].sort(byCardId).map((c) => c.instanceId),
    selectCount: 1,
    optional: true,
  };
}

/** 山札・手札を見るだけの窓か。 */
export function isLookOnlyEffect(effectId: string | undefined): boolean {
  return effectId === DECK_LOOK_EFFECT_ID || effectId === HAND_LOOK_EFFECT_ID;
}

/** 見るだけの窓（山札・相手の手札）を閉じて、効果の続きに戻る。 */
export function skipDeckLook(state: GameState, playerId: PlayerId): ReturnType<ReturnType<typeof simpleSkip>> | null {
  const pending = state.pendingEffectChoice;
  if (!pending || !isLookOnlyEffect(pending.effectId)) return null;
  return simpleSkip()(state, playerId);
}

/** 効果の文脈（GrantKeywordContext 等）から、見る窓の文脈を作る。 */
export function lookCtx(ctx: { playerId: PlayerId; phasePlayerId: PlayerId; operationInstanceId?: string; triggerSourceInstanceId?: string }): LookCtx {
  return { playerId: ctx.playerId, phasePlayerId: ctx.phasePlayerId, sourceInstanceId: ctx.operationInstanceId ?? ctx.triggerSourceInstanceId };
}
