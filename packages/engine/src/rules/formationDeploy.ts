import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { cardName } from "../core/catalog";
import { unitFeatures } from "./addedFeatures";
import { rushedUnitView } from "./rushedUnitView";
import { buildLogEntry } from "../log/formatLog";
import { getCardDslDocument } from "../dsl/effectLookup";
import { registerChoiceRefresher } from "./choiceRefreshers";
import { startSelectHandChoice } from "./pendingChoices";

const FORMATION_REFRESH_KEY = "rs296_formation_deploy";

function cardHasFormationDeploy(cardId: string): boolean {
  const doc = getCardDslDocument(cardId);
  return (
    doc?.effects?.some((effect) =>
      effect.effects.some(
        (p) =>
          p.type === "grant_keyword" &&
          p.keyword === "while_in_field_formation_deploy",
      ),
    ) ?? false
  );
}

/** RS-296 編隊出撃: 航空機ラッシュ時、同名ユニットを手札からラッシュ。 */
export function tryFormationDeployOnRush(
  state: GameState,
  rusherPlayerId: PlayerId,
  rushedInstanceId: string,
  phasePlayerId: PlayerId,
): { state: GameState; logs: string[] } {
  const player = state.players[rusherPlayerId];
  // ラッシュしたユニットが先に場を離れていても発動する（rules/rushedUnitView.ts）。
  const seen = rushedUnitView(state, rusherPlayerId, rushedInstanceId);
  if (!seen) return { state, logs: [] };
  const rushed = seen.card;

  // 効果で追加された特徴（RS-203【デウス遺伝子】の「航空機」等）も含める（faq-card-5 RS-296 Q4）。
  if (!unitFeatures(seen.view, rusherPlayerId, rushed).includes("航空機")) return { state, logs: [] };

  const rushedName = cardName(state.definitions, rushed.cardId);
  const carriers = player.rush.filter((c) => c.instanceId !== rushedInstanceId && cardHasFormationDeploy(c.cardId));
  const choiceOf = (carrier: CardInstance) => ({
    playerId: rusherPlayerId,
    effectId: "geki_e7b7a8",
    sourceCardId: carrier.cardId,
    sourceInstanceId: carrier.instanceId,
    phasePlayerId,
    cardName: rushedName,
    optional: true,
  });
  const first = carriers[0];
  const withChoice = first ? startSelectHandChoice(state, choiceOf(first)) : null;
  if (first && withChoice?.pendingEffectChoice) {
    // 自軍ラッシュエリアのこれ1体ごとに発動する（R-TIME-05）。2体目からは、前の1体の分を出したあとの手札から選ぶ。
    const { cardName: _name, ...rest } = choiceOf(first);
    const more = carriers.slice(1).reduceRight<PendingEffectChoice | undefined>(
      (resumeChoice, carrier) => ({
        ...rest,
        sourceCardId: carrier.cardId,
        sourceInstanceId: carrier.instanceId,
        kind: "select_hand",
        validInstanceIds: [],
        selectCount: 1,
        refreshOnOpen: { key: FORMATION_REFRESH_KEY, sameCardIds: [rushedInstanceId] },
        resumeChoice,
      }),
      undefined,
    );
    return {
      state: more ? { ...withChoice, pendingEffectChoice: { ...withChoice.pendingEffectChoice, resumeChoice: more } } : withChoice,
      logs: [
        buildLogEntry(
          rusherPlayerId,
          "named_effect",
          first.cardId,
          state.definitions,
          "choice:formation_deploy",
        ),
      ],
    };
  }

  return { state, logs: [] };
}

// 2体目からのバラクティカ: ラッシュしたユニット（sameCardIds）と同じカード名の、いまの手札のカードから選ぶ。
registerChoiceRefresher(FORMATION_REFRESH_KEY, (state, choice) => {
  const player = state.players[choice.playerId];
  const rushedId = choice.refreshOnOpen?.sameCardIds?.[0];
  const rushed = [...player.rush, ...player.battle, ...player.discard, ...player.hand, ...player.command, ...player.power, ...player.deck].find((c) => c.instanceId === rushedId);
  if (!rushed) return null;
  const { resumeChoice: _resume, ...params } = choice;
  const opened = startSelectHandChoice({ ...state, pendingEffectChoice: undefined }, {
    playerId: params.playerId,
    effectId: params.effectId,
    sourceCardId: params.sourceCardId,
    sourceInstanceId: params.sourceInstanceId ?? "",
    phasePlayerId: params.phasePlayerId,
    cardName: cardName(state.definitions, rushed.cardId),
  })?.pendingEffectChoice;
  return opened ? { ...choice, validInstanceIds: opened.validInstanceIds } : null;
});
