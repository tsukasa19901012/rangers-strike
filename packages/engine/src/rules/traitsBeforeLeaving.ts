/**
 * 「撃破したユニットがDAを持っていたなら」「自軍Sユニットが撃破されて捨札になったとき」のように、場を離れたユニットの、離れる前の
 * カテゴリ・サイズ・特徴（効果で変わったものを含む）を見る。離れたあとの処理から呼ぶので、このアクションの入口の盤面
 * （zordFeatureContext.ts actionContextState）でそのユニットがまだ場にいればその時点の値、いなければ印刷の値を返す。
 */
import { cardCategories, getDefinition, unitEffectiveCategories, unitOnlySize } from "../core/catalog";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { unitFeatures } from "./addedFeatures";
import { actionContextState } from "./zordFeatureContext";

function onFieldBeforeLeaving(state: GameState, ownerId: PlayerId, instanceId: string, cardId: string): { state: GameState; card: CardInstance; zone: "battle" | "rush" } | null {
  for (const s of [state, actionContextState()]) {
    if (!s) continue;
    for (const zone of ["battle", "rush"] as const) {
      const card = s.players[ownerId][zone].find((c) => c.instanceId === instanceId && c.cardId === cardId);
      if (card) return { state: s, card, zone };
    }
  }
  return null;
}

export function categoriesBeforeLeaving(state: GameState, ownerId: PlayerId, instanceId: string, cardId: string): string[] {
  const last = onFieldBeforeLeaving(state, ownerId, instanceId, cardId);
  if (last) return unitEffectiveCategories(last.state, ownerId, last.card, last.zone) as string[];
  return cardCategories(getDefinition(state.definitions, cardId)) as string[];
}

export function sizeBeforeLeaving(state: GameState, ownerId: PlayerId, instanceId: string, cardId: string): string | undefined {
  const last = onFieldBeforeLeaving(state, ownerId, instanceId, cardId);
  return unitOnlySize(state.definitions, last?.card ?? cardId);
}

export function featuresBeforeLeaving(state: GameState, ownerId: PlayerId, instanceId: string, cardId: string): string[] {
  const last = onFieldBeforeLeaving(state, ownerId, instanceId, cardId);
  if (last) return unitFeatures(last.state, ownerId, last.card);
  return getDefinition(state.definitions, cardId)?.features ?? [];
}
