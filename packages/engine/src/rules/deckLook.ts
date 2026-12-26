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
import { openAfter, shuffleDeck, simpleSkip } from "./rm/rm1Effects";

export const DECK_LOOK_EFFECT_ID = "deck_look";

/**
 * 山札全体から探す文。「自軍山札を見て…選び」のほか、「自軍山札から…を1枚選び」「自軍山札か、自軍常駐置き場…の中から…選び」（BK-018）
 * も同じ（ユーザー要望 2026-12-26「山札から選ぶ処理は全て、対象がなくても山札の全カードは対象外で表示するよう統一」）。
 * 「山札の上から…」は山札の上のカードだけを見るので入らない。
 */
const LOOK_TEXT = /山札を見[てる]|山札(から|か、)[^。]*?選/;
const lookCache = new Map<string, boolean>();

/** 本文が「山札を見て（見る）」「山札から…選び」か（山札全体から探す効果を持つか）。 */
export function isDeckSearchText(text: string | undefined): boolean {
  return LOOK_TEXT.test((text ?? "").normalize("NFKC"));
}

/** カードが山札全体から探す効果を持つか（isDeckSearchText をカード番号で覚える）。 */
export function hasDeckLookText(state: Pick<GameState, "definitions">, cardId: string): boolean {
  const cached = lookCache.get(cardId);
  if (cached !== undefined) return cached;
  const hit = isDeckSearchText(getDefinition(state.definitions, cardId)?.text);
  lookCache.set(cardId, hit);
  return hit;
}

const byCardId = (a: { cardId: string }, b: { cardId: string }) => (a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0);

/**
 * 山札全体から探すカードの選択で、候補が全部、選ぶ人の山札のカードなら、山札の全部を見るだけのカードとして足す
 * （「自軍山札か、自軍常駐置き場…の中から」の BK-018 は、候補に常駐置き場のカードが混ざっていても足す）。
 * 発動の確認（revealGate）の間は足さない（rules/revealGate.ts）。
 */
export function withWholeDeckView(state: GameState, choice: PendingEffectChoice): PendingEffectChoice {
  if (choice.revealGate) return choice;
  if (choice.deckLookInstanceIds) return refreshedDeckView(state, choice);
  // 「好きな順で山札の上（下）に戻す」の順番の選択は、山札を見る効果の続きでも戻すカードだけを出す
  // （山札の全部をもう一度出すと、効果がもう1回発動したように見えた。RS-186 プロバイダーベース、2026-11-05）。
  if (choice.deckOrderMeta) return choice;
  if (!hasDeckLookText(state, choice.sourceCardId)) return choice;
  const deck = state.players[choice.playerId]?.deck ?? [];
  const deckLookInstanceIds = [...deck].sort(byCardId).map((c) => c.instanceId);
  // 選べるカードがなくても自分の窓を開く効果（RS-178・RS-667 等。山札は viewedInstanceIds で見せる）。
  if (choice.validInstanceIds.length === 0) return withSortedView(choice, deckLookInstanceIds);
  const inDeck = new Set(deck.map((c) => c.instanceId));
  const alsoFrom = hasDeckOrResidentText(state, choice.sourceCardId) ? residentIds(state, choice.playerId) : undefined;
  if (!choice.validInstanceIds.every((id) => inDeck.has(id) || alsoFrom?.has(id))) return choice;
  return withSortedView({ ...choice, deckLookInstanceIds }, deckLookInstanceIds);
}

/** 続けて選ぶ選択（「2枚まで」等）では、1枚目の窓の見るだけのカードが残っている。もう山札にないカードを外す。 */
function refreshedDeckView(state: GameState, choice: PendingEffectChoice): PendingEffectChoice {
  const inDeck = new Set((["player1", "player2"] as const).flatMap((p) => state.players[p].deck.map((c) => c.instanceId)));
  const left = choice.deckLookInstanceIds!.filter((id) => inDeck.has(id));
  return withSortedView(left.length === choice.deckLookInstanceIds!.length ? choice : { ...choice, deckLookInstanceIds: left }, left);
}

/** 自分で山札の全部を見せる選択（RS-404・RS-178 等の viewedInstanceIds）も、山札の並びのままでは見せない。 */
function withSortedView(choice: PendingEffectChoice, all: string[]): PendingEffectChoice {
  const viewed = choice.viewedInstanceIds;
  if (!viewed || all.length === 0 || (viewed.length === all.length && viewed.every((id, i) => id === all[i]))) return choice;
  const inViewed = new Set(viewed);
  return all.every((id) => inViewed.has(id)) ? { ...choice, viewedInstanceIds: all } : choice;
}

/** 「自軍山札か、自軍常駐置き場でオモテ向きになっているカードの中から」（BK-018 デンオウベルト）。 */
function hasDeckOrResidentText(state: Pick<GameState, "definitions">, cardId: string): boolean {
  return (getDefinition(state.definitions, cardId)?.text ?? "").normalize("NFKC").includes("自軍山札か、自軍常駐置き場");
}

function residentIds(state: GameState, playerId: PlayerId): Set<string> {
  return new Set(state.players[playerId].operation.flatMap((c) => [c.instanceId, ...(c.stackedCards ?? []).map((s) => s.instanceId)]));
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

/**
 * openDeckLook と同じ窓を、山札をシャッフルしてから開く。「その後、山札をシャッフルする」は、選べるカードがなくても行う
 * （公式Q&A RS-251 ブン・ターの特訓「はい、シャッフルしてください」）。見せる順はカード ID 順なので、先にシャッフルしても見え方は同じ。
 */
export function openDeckLookShuffled(state: GameState, ctx: LookCtx, sourceCardId: string): GameState {
  return openDeckLook(shuffleDeck(state, ctx.playerId), ctx, sourceCardId);
}

/**
 * 共通の「山札から選ぶ」窓（kind scry_keep_one）のうち、選ばずに閉じたときも山札をシャッフルする効果。
 * 「…1枚選び…てもよい。その後、山札をシャッフルする」なので、山札を見たら、選ばなくてもシャッフルする（RS-404 マーフィーK9・RS-178 など。
 * ユーザー依頼 2026-12-26。以前は選ばないとシャッフルせずに終わっていた）。自分の見送りの処理（CHOICE_SKIPPERS 等）を持つ効果は、そこで行う。
 */
const SHUFFLE_ON_DECLINE: ReadonlySet<string> = new Set([
  "fx_unknown_e8bfbd", // RS-404 マーフィーK9【追跡】（1つ目のユニットを選ぶ窓は select_unit なので当てはまらない）
  "sagas_sniper", // RS-178 ボウケンシルバー
  "airlift", // RS-177 ゴーゴージェット
  "hagada", // RS-411 冥府神ダゴン【今は俺が戒律だ】
  "fuasutokurasuna", // RS-667 ジャン・ボエール
  "address_book_search", // RS-349 スーパー戦隊アドレスブック
  "wanpa_pot", // XG4-004 副長ゼルモダ
]);

/** 選ばずに閉じる窓なら、その前に山札をシャッフルした盤面（開いている選択はそのまま）を返す。発動するかの確認（revealGate）の間は、まだ山札を見ていない。 */
export function shuffledForDecline(state: GameState): GameState {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.kind !== "scry_keep_one" || pending.revealGate || !SHUFFLE_ON_DECLINE.has(pending.effectId)) return state;
  return shuffleDeck(state, pending.playerId);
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
