import { isSmallUnitOnField } from "./unitNow";
import { unitFeatures } from "./addedFeatures";
import { canonicalCardName } from "@rangers-strike/cards";
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { cardName, getDefinition, unitSizeOf } from "../core/catalog";
import { findInZone } from "../core/helpers";
import { namesWithAliases } from "../core/cardNames";
import type { GrantKeywordContext } from "../dsl/grantKeyword";
import { findCardOwner } from "./fieldLookup";
import { openEffectChoice } from "./pendingChoices";

export const MURPHY_CHASE_EFFECT_ID = "fx_unknown_e8bfbd";

export function collectMurphyChaseUnitTargets(state: GameState): string[] {
  const ids: string[] = [];
  for (const playerId of ["player1", "player2"] as const) {
    for (const zone of ["rush", "battle"] as const) {
      for (const card of state.players[playerId][zone]) {
        if (!isSmallUnitOnField(state, card)) continue;
        if (unitFeatures(state, playerId, card).includes("メカ")) continue;
        ids.push(card.instanceId);
      }
    }
  }
  return ids;
}

export function collectMurphyChaseDeckTargets(
  state: GameState,
  playerId: PlayerId,
  referenceInstanceId: string,
): { validInstanceIds: string[]; viewedInstanceIds: string[] } {
  const located = findCardOwner(state, referenceInstanceId);
  if (!located) return { validInstanceIds: [], viewedInstanceIds: [] };

  const owner = state.players[located.playerId];
  const found = findInZone(owner, located.zone, referenceInstanceId);
  if (!found) return { validInstanceIds: [], viewedInstanceIds: [] };

  // 「※これは「X」としてつかえる」の別名は山札でも有効（atwiki/page-1668 Q1・page-1739）: 選んだユニットと
  // 別名を含めて同じ名前を持つカードを探せる（例: マジレッドを選んで RS-576 マジフェニックス）。
  const targetNames = new Set(
    namesWithAliases(getDefinition(state.definitions, found.card.cardId) ?? { name: cardName(state.definitions, found.card.cardId), text: "" })
      .map((n) => canonicalCardName(n)),
  );
  const player = state.players[playerId];
  const viewedInstanceIds = player.deck.map((c) => c.instanceId);
  const validInstanceIds = player.deck
    .filter((c) => {
      const def = getDefinition(state.definitions, c.cardId);
      if (def?.type !== "unit") return false;
      return namesWithAliases(def).some((n) => targetNames.has(canonicalCardName(n)));
    })
    .map((c) => c.instanceId);

  return { validInstanceIds, viewedInstanceIds };
}

export function startMurphyChaseChoice(
  state: GameState,
  ctx: GrantKeywordContext,
): GameState | null {
  const validInstanceIds = collectMurphyChaseUnitTargets(state);
  if (validInstanceIds.length === 0) return null;

  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: MURPHY_CHASE_EFFECT_ID,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds,
    selectCount: 1,
    optional: ctx.optional ?? true,
  });
}

export function openMurphyChaseDeckChoice(
  state: GameState,
  pending: PendingEffectChoice,
  selectedInstanceId: string,
): GameState | null {
  const player = state.players[pending.playerId];
  // ルール: R-SETUP-04 — 手札に上限はない。手札が何枚あっても山札から加えられる（2026-12-26 報告: 手札6枚だと山札を選ぶ窓が開かなかった）。
  if (player.deck.length === 0) return null;

  const { validInstanceIds, viewedInstanceIds } = collectMurphyChaseDeckTargets(
    state,
    pending.playerId,
    selectedInstanceId,
  );
  if (validInstanceIds.length === 0) return null;

  return openEffectChoice(state, {
    playerId: pending.playerId,
    effectId: pending.effectId,
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: pending.sourceInstanceId,
    phasePlayerId: pending.phasePlayerId,
    kind: "scry_keep_one",
    validInstanceIds,
    viewedInstanceIds,
    selectCount: 1,
    optional: true,
    unitDestination: "hand",
  });
}
