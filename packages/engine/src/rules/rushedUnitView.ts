import { isSameCardIdentity } from "@rangers-strike/cards";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";

/**
 * ラッシュされたユニットを、いまも場にあるものとして見るための state。
 * ラッシュされたユニットが「ラッシュしたとき」の効果や、先に解決した「ラッシュされたとき」（RS-279【サイカッター】等）で
 * 場を離れていても、ラッシュされた事実は残る（R-KW-MORPH-03・atwiki/page-1294 A6）。ほかのカードの「ラッシュしたとき／されたとき」は、
 * そのユニットの特徴・カテゴリ・サイズ・BP を見て発動するかを決めるので、離れていればラッシュエリアに置き直した state で見る。
 * 返す state は条件を見るためだけに使い、効果の処理（選択を開く・カードを動かす）は元の state で行う。
 * 場にあるときは元の state をそのまま返す。見つからなければ null。
 */
export function rushedUnitView(
  state: GameState,
  rusherPlayerId: PlayerId,
  rushedInstanceId: string,
): { view: GameState; card: CardInstance; onField: boolean } | null {
  const rusher = state.players[rusherPlayerId];
  const onField = [...rusher.rush, ...rusher.battle].find((c) => c.instanceId === rushedInstanceId);
  if (onField) return { view: state, card: onField, onField: true };
  for (const pid of ["player1", "player2"] as const) {
    const p = state.players[pid];
    const areas = [p.discard, p.command, p.power, p.hand, p.deck, p.rush, p.battle, p.exile ?? []];
    for (const cards of areas) {
      for (const c of cards) {
        const found = c.instanceId === rushedInstanceId ? c : c.stackedCards?.find((s) => s.instanceId === rushedInstanceId);
        if (!found) continue;
        const card: CardInstance = { instanceId: found.instanceId, cardId: found.cardId };
        return {
          view: {
            ...state,
            players: { ...state.players, [rusherPlayerId]: { ...rusher, rush: [...rusher.rush, card] } },
          },
          card,
          onField: false,
        };
      }
    }
  }
  return null;
}

/** 「これをラッシュするとき、ラッシュエリアに出すかわりに…」を持つカード。 */
const RUSH_REPLACING_CARDS = ["XG2-060", "XG5-061", "XG5-062", "XG5-063"];

export function isRushReplacingCard(cardId: string): boolean {
  return RUSH_REPLACING_CARDS.some((id) => isSameCardIdentity(cardId, id));
}

/** ラッシュしたユニットの「ラッシュエリアに出すかわりに…」を発動するかを、いま尋ねているか。 */
export function isRushReplacingChoice(pending: PendingEffectChoice | undefined, instanceId: string): boolean {
  return !!pending && pending.sourceInstanceId === instanceId && isRushReplacingCard(pending.sourceCardId);
}

/**
 * 「これをラッシュするとき、ラッシュエリアに出すかわりに…」（XG2-060・XG5-061〜063）を発動した: ラッシュされていないので、
 * このラッシュにほかのカードが反応する処理（待っている「ラッシュしたとき／されたとき」・モーフ・カウンター）を取りやめる。
 * 発動するかの選択はラッシュエリアに置いてから尋ねているため、置いたときに予約した分をここで外す。
 */
export function cancelRushReactions(state: GameState, instanceId: string | undefined): GameState {
  const queue = (state.effectRushTriggerQueue ?? []).filter((t) => t.instanceId !== instanceId);
  return {
    ...state,
    effectRushTriggerQueue: queue.length > 0 ? queue : undefined,
    formationDeployResume: state.formationDeployResume?.instanceId === instanceId ? undefined : state.formationDeployResume,
    deferredRushReaction: state.deferredRushReaction?.rushedInstanceId === instanceId ? undefined : state.deferredRushReaction,
  };
}
