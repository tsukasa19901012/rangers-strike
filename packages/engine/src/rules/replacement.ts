/**
 * 「置き換え」（ルール: R-REPL-04）でカードが引き継ぐ状態。
 *
 * 公式用語集ver1.0「2枚のカードの配置を、ホールドやリリースの状態はそのままに置き換えること」（atwiki/page-1413）。
 * エリアに出る方は、出ていく方の並び順・リリース／ホールドの状態・ライドの状態を引き継ぐ。コマンドゾーンに入る方は、そこにあったカードの
 * 状態を引き継ぐ。ビークル以外の重ねられたカードは引き継がない（置き換えられた方と一緒にエリアを離れ、捨札になる）。
 *
 * 「※これはラッシュするとき、可能ならホールド状態で置く。」（RK-245 仮面ライダーキバ・RK-321 仮面ライダーサガ）を持つカードは、置き換えて出ても
 * ラッシュなので、リリース状態の相手と置き換えてもホールド状態で出る（atwiki/page-1413・page-876 カード評価「置き換えた際にもラッシュ扱いに
 * なり、必ずホールドされた状態になってしまう」。2027-01-02）。
 *
 * カードごとに書かれていた置き換えは、出たカードがいつもリリース状態になる・ビークルから降りる等がばらばらだった（2026-12-23）。
 */
import { breakerBlocksSameNameRush } from "../keywords/battleKeywords";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { rk12PlacesHeldOnRush } from "./rk/rk12Fields";
import { canRushFromCurrentZone } from "./rushFromHandOnly";

const bare = (c: Pick<CardInstance, "instanceId" | "cardId">): CardInstance => ({ instanceId: c.instanceId, cardId: c.cardId });

type Kind = "unit" | "vehicle";

/** エリアの leaving と置き換わって出る entering がホールド状態になるか。 */
export function entersHeldInPlaceOf(state: Pick<GameState, "definitions">, leaving: CardInstance, entering: CardInstance): boolean {
  return !!leaving.commandHeld || rk12PlacesHeldOnRush(state, entering.cardId);
}

/** エリアの leaving と置き換わって出る entering。 */
export function enterInPlaceOf(state: Pick<GameState, "definitions">, leaving: CardInstance, entering: CardInstance, kind: Kind): CardInstance {
  return {
    ...bare(entering),
    ...(entersHeldInPlaceOf(state, leaving, entering) ? { commandHeld: true } : {}),
    ...(kind === "unit" && leaving.mountedOnInstanceId ? { mountedOnInstanceId: leaving.mountedOnInstanceId } : {}),
    ...(kind === "unit" && leaving.ridePausedOnInstanceId ? { ridePausedOnInstanceId: leaving.ridePausedOnInstanceId } : {}),
  };
}

/**
 * 効果でエリアの leavingId と置き換えて card を出せるか。置き換えて出すのもラッシュなので、ブレイカーの同名制限（R-KW-BREAKER-01。
 * 置き換えで場を離れるカードは数えない）と「手札からしかラッシュできない」に従う。
 */
export function canReplaceWith(state: Pick<GameState, "players" | "definitions">, playerId: PlayerId, card: CardInstance, leavingId: string | undefined): boolean {
  const { rush, battle } = state.players[playerId];
  const stays = (c: CardInstance) => c.instanceId !== leavingId;
  if (breakerBlocksSameNameRush({ rush: rush.filter(stays), battle: battle.filter(stays) }, state.definitions, card.cardId)) return false;
  return canRushFromCurrentZone(state, playerId, card);
}

/** 自軍ゾーン・手札・捨札の leaving がいた場所に入る entering（コマンドゾーンなら、そこにあったカードの状態のまま）。 */
export function intoZoneInPlaceOf(leaving: CardInstance, entering: CardInstance): CardInstance {
  return { ...bare(entering), ...(leaving.commandHeld ? { commandHeld: true } : {}) };
}

/**
 * エリアのカード（fieldId）を entering と、並び順もそのままに置き換えたエリア。
 * fieldId にライドしていたユニットは、出たのもビークルならそのままライドし、そうでなければ降りる。
 */
export function replaceInArea(state: Pick<GameState, "definitions">, cards: CardInstance[], fieldId: string, entering: CardInstance, kind: Kind): CardInstance[] {
  return cards.map((c) => {
    if (c.instanceId === fieldId) return enterInPlaceOf(state, c, entering, kind);
    if (c.mountedOnInstanceId !== fieldId) return c;
    if (kind === "vehicle") return { ...c, mountedOnInstanceId: entering.instanceId };
    const { mountedOnInstanceId: _m, ...rest } = c;
    return rest;
  });
}

/** 置き換えられたカードに重なっていたカードを捨札に置く。 */
export function discardStackOf(player: PlayerState, leaving: CardInstance): PlayerState {
  const stack = leaving.stackedCards ?? [];
  return stack.length === 0 ? player : { ...player, discard: [...player.discard, ...stack.map(bare)] };
}
