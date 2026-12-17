import { shuffleCards as shuffleDeckCards } from "../core/deckShuffle";
import type { CardDefinition, Category } from "@rangers-strike/cards";
import {
  canonicalCardName,
  cardCategories,
  fusionMaterialAliasNames,
  needsZordDownPayment,
} from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import {
  canRushUnitExceptCommandHold,
  cardName,
  getDefinition,
  rushPowerCost,
  commandCategoriesOf,
} from "../core/catalog";
import { removeAt, updatePlayer } from "../core/helpers";
import { listDslEffectsForTrigger } from "../dsl/effectLookup";
import { payPowerCost } from "../core/power";
import { emitUnitRushedAndFinalize } from "../events/emitUnitRushed";
import { findZordDownMaterial, applyZordDownMaterial } from "./zordDown";
import { applyZordMaterial, findZordMaterial, needsZordMaterial } from "./zord";
import { openEffectChoice } from "./pendingChoices";
import { markRushedThisTurn } from "./turnModifiers";
import { emitMaterialsLeftField } from "./fieldLeaveQueue";

function shuffleDeck(deck: CardInstance[]): CardInstance[] {
  return shuffleDeckCards(deck);
}

export function parseCastoffTargetName(text: string): string | null {
  const match = text.match(/「([^」]+)」/);
  return match?.[1] ?? null;
}

export function castoffTargetNameForCard(cardId: string): string | null {
  for (const effect of listDslEffectsForTrigger(cardId, "on_rush")) {
    if (!effect.effects.some((p) => p.type === "grant_keyword" && p.keyword === "castoff_on_rush")) {
      continue;
    }
    const name = parseCastoffTargetName(effect.text ?? "");
    if (name) return name;
  }
  return null;
}

function deckCardsMatchingName(
  state: GameState,
  playerId: PlayerId,
  targetName: string,
): string[] {
  const player = state.players[playerId];
  const target = canonicalCardName(targetName);
  return player.deck
    .filter((card) => {
      if (canonicalCardName(cardName(state.definitions, card.cardId)) === target) {
        return true;
      }
      // 「〜としてつかえる」別名（XG1-070 ディケイド カブトRF 等）も対象にする
      const def = getDefinition(state.definitions, card.cardId);
      return fusionMaterialAliasNames(def?.text).includes(target);
    })
    .map((card) => card.instanceId);
}

/**
 * 選択「追加条件を使うか」（必要パワー「－」の RF を、必要パワーも満たしているとき）。
 * トークンは効果ラッシュの選択と同じ（rules/effectRush.ts EFFECT_RUSH_PAY_MODE）。
 */
export const CASTOFF_PAY_MODE_EFFECT_ID = "castoff_pay_mode";
export const CASTOFF_PAY_ZORD_DOWN = "zord_down";
export const CASTOFF_PAY_POWER = "pay_power";

/**
 * キャストオフ元 MF（ラッシュ済み）を、山札からラッシュするカードの追加条件素材に使うか。
 * 必要パワー「＋」（MF を素材にしないと出せない）なら常に使う。必要パワー「－」の「自軍「…MF」1体をパワーゾーンに送れば
 * 必要パワー0になる」は任意（「送れば」）なので、useMaterial で選ぶ（未指定なら、出せる方。両方出せるなら素材を使う）。
 */
function castoffZordMaterialInstanceId(
  definitions: Record<string, CardDefinition>,
  deckCardId: string,
  def: CardDefinition,
  mfInstanceId: string,
  useMaterial = true,
): string | undefined {
  if (needsZordDownPayment(deckCardId, def.powerCost, def)) {
    return useMaterial ? mfInstanceId : undefined;
  }
  if (needsZordMaterial(definitions, deckCardId)) {
    return mfInstanceId;
  }
  return undefined;
}

function canCastoffRushDeckCardWith(
  state: GameState,
  playerId: PlayerId,
  deckInstanceId: string,
  mfInstanceId: string,
  useMaterial: boolean,
): boolean {
  const player = state.players[playerId];
  const deckCard = player.deck.find((c) => c.instanceId === deckInstanceId);
  if (!deckCard) return false;
  const def = getDefinition(state.definitions, deckCard.cardId);
  if (!def || def.type !== "unit") return false;

  const zordMaterialInstanceId = castoffZordMaterialInstanceId(
    state.definitions,
    deckCard.cardId,
    def,
    mfInstanceId,
    useMaterial,
  );
  // 素材を使うつもりで MF がもう場にない（素材にならない）なら、その出し方はできない。
  if (useMaterial && zordMaterialInstanceId && needsZordDownPayment(deckCard.cardId, def.powerCost, def)) {
    if (!findZordDownMaterial(player, state.definitions, deckCard.cardId, deckInstanceId, zordMaterialInstanceId)) return false;
  }

  return canRushUnitExceptCommandHold(
    player,
    state.definitions,
    def,
    deckInstanceId,
    zordMaterialInstanceId,
    undefined,
    undefined,
    undefined,
    { ...state, playerId },
  );
}

/** 山札のこのカードをキャストオフで出せる支払い方（素材を使う／使わない）。 */
export function castoffPayModes(
  state: GameState,
  playerId: PlayerId,
  deckInstanceId: string,
  mfInstanceId: string,
): { zordDown: boolean; power: boolean } {
  const deckCard = state.players[playerId].deck.find((c) => c.instanceId === deckInstanceId);
  const def = deckCard ? getDefinition(state.definitions, deckCard.cardId) : undefined;
  if (!deckCard || !def) return { zordDown: false, power: false };
  if (!needsZordDownPayment(deckCard.cardId, def.powerCost, def)) {
    const ok = canCastoffRushDeckCardWith(state, playerId, deckInstanceId, mfInstanceId, true);
    // 「－」でないカード: 支払い方は1通り（素材が要るなら素材を使う）。
    return { zordDown: ok && !!castoffZordMaterialInstanceId(state.definitions, deckCard.cardId, def, mfInstanceId), power: ok && !castoffZordMaterialInstanceId(state.definitions, deckCard.cardId, def, mfInstanceId) };
  }
  return {
    zordDown: canCastoffRushDeckCardWith(state, playerId, deckInstanceId, mfInstanceId, true),
    power: canCastoffRushDeckCardWith(state, playerId, deckInstanceId, mfInstanceId, false),
  };
}

function canCastoffRushDeckCard(
  state: GameState,
  playerId: PlayerId,
  deckInstanceId: string,
  mfInstanceId: string,
): boolean {
  const modes = castoffPayModes(state, playerId, deckInstanceId, mfInstanceId);
  return modes.zordDown || modes.power;
}

/**
 * 山札から選んだカードを、追加条件（MF をパワーゾーンに送って必要パワー0）を使っても使わなくても出せるなら、どちらにするかの選択。
 * 1通りしかなければ null（そのまま出す）。
 */
export function castoffPayModeChoice(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  deckInstanceId: string,
): NonNullable<GameState["pendingEffectChoice"]> | null {
  const mfInstanceId = pending.castoffMfInstanceId;
  if (!mfInstanceId) return null;
  const modes = castoffPayModes(state, pending.playerId, deckInstanceId, mfInstanceId);
  if (!modes.zordDown || !modes.power) return null;
  return {
    playerId: pending.playerId,
    phasePlayerId: pending.phasePlayerId,
    effectId: CASTOFF_PAY_MODE_EFFECT_ID,
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: pending.sourceInstanceId,
    kind: "confirm",
    validInstanceIds: [CASTOFF_PAY_ZORD_DOWN, CASTOFF_PAY_POWER],
    selectedInstanceIds: [],
    optional: false,
    castoffTargetName: pending.castoffTargetName,
    castoffMfInstanceId: mfInstanceId,
    castoffDeckInstanceId: deckInstanceId,
    ...(pending.resumeChoice ? { resumeChoice: pending.resumeChoice } : {}),
  };
}

export function beginCastoffOnRush(
  state: GameState,
  params: {
    playerId: PlayerId;
    sourceCardId: string;
    sourceInstanceId: string;
    phasePlayerId: PlayerId;
  },
): GameState | null {
  const targetName = castoffTargetNameForCard(params.sourceCardId);
  if (!targetName) return null;

  const player = state.players[params.playerId];
  const otCommands = player.command
    .filter((cmd) => {
      if (cmd.commandHeld) return false;
      const cats = commandCategoriesOf(state, params.playerId, cmd);
      return cats.includes("OT" as Category);
    })
    .map((cmd) => cmd.instanceId);
  if (otCommands.length === 0) return null;

  return openEffectChoice(state, {
    playerId: params.playerId,
    effectId: "castoff_hold_command",
    sourceCardId: params.sourceCardId,
    sourceInstanceId: params.sourceInstanceId,
    phasePlayerId: params.phasePlayerId,
    kind: "select_command",
    validInstanceIds: otCommands,
    selectCount: 1,
    optional: true,
    commandAction: "hold",
    castoffTargetName: targetName,
    castoffMfInstanceId: params.sourceInstanceId,
  });
}

export function continueCastoffAfterHold(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
): GameState | null {
  const targetName = pending.castoffTargetName;
  const mfInstanceId = pending.castoffMfInstanceId;
  if (!targetName || !mfInstanceId) return null;

  const validInstanceIds = deckCardsMatchingName(state, pending.playerId, targetName).filter(
    (id) => canCastoffRushDeckCard(state, pending.playerId, id, mfInstanceId),
  );
  if (validInstanceIds.length === 0) return null;

  const player = state.players[pending.playerId];
  const viewedInstanceIds = player.deck.map((c) => c.instanceId);

  return openEffectChoice(state, {
    playerId: pending.playerId,
    effectId: "castoff_deck_rush",
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: pending.sourceInstanceId,
    phasePlayerId: pending.phasePlayerId,
    kind: "scry_keep_one",
    validInstanceIds,
    viewedInstanceIds,
    selectCount: 1,
    optional: false,
    unitDestination: "rush",
    castoffTargetName: targetName,
    castoffMfInstanceId: mfInstanceId,
  });
}

export function applyCastoffDeckRush(
  state: GameState,
  playerId: PlayerId,
  deckInstanceId: string,
  mfInstanceId: string,
  phasePlayerId: PlayerId,
  /** 必要パワー「－」: 追加条件（MF を送る）を使うか。未指定なら出せる方（両方出せるなら使う）。 */
  useMaterial?: boolean,
): { state: GameState; log?: string } | null {
  const player = state.players[playerId];
  const deckIndex = player.deck.findIndex((c) => c.instanceId === deckInstanceId);
  if (deckIndex < 0) return null;

  const [deckCard] = player.deck.slice(deckIndex, deckIndex + 1);
  if (!deckCard) return null;
  const def = getDefinition(state.definitions, deckCard.cardId);
  if (!def) return null;

  const modes = castoffPayModes(state, playerId, deckInstanceId, mfInstanceId);
  const material = useMaterial ?? modes.zordDown;
  if (material ? !modes.zordDown : !modes.power) return null;
  const zordMaterialInstanceId = castoffZordMaterialInstanceId(
    state.definitions,
    deckCard.cardId,
    def,
    mfInstanceId,
    material,
  );

  if (
    !canRushUnitExceptCommandHold(
      player,
      state.definitions,
      def,
      deckInstanceId,
      zordMaterialInstanceId,
      undefined,
      undefined,
      undefined,
      { ...state, playerId },
    )
  ) {
    return null;
  }

  let nextPlayer = player;
  const cost = rushPowerCost(
    { ...state, players: { ...state.players, [playerId]: nextPlayer } },
    playerId,
    def,
    { zordMaterialInstanceId },
  );

  if (zordMaterialInstanceId) {
    if (needsZordDownPayment(deckCard.cardId, def.powerCost, def)) {
      const applied = applyZordDownMaterial(
        nextPlayer,
        state.definitions,
        deckCard.cardId,
        deckInstanceId,
        zordMaterialInstanceId,
        undefined,
      );
      if (!applied) return null;
      nextPlayer = applied;
    } else if (needsZordMaterial(state.definitions, deckCard.cardId)) {
      const applied = applyZordMaterial(
        nextPlayer,
        state.definitions,
        deckCard.cardId,
        deckInstanceId,
        zordMaterialInstanceId,
      );
      if (!applied) return null;
      nextPlayer = applied;
    }
  }

  if (!payPowerCost({ ...state, players: { ...state.players, [playerId]: nextPlayer } }, playerId, cost)) {
    return null;
  }

  const [, remainingDeck] = removeAt(nextPlayer.deck, deckIndex);
  let rushCard = deckCard;
  if (zordMaterialInstanceId) {
    const material =
      findZordDownMaterial(
        player,
        state.definitions,
        deckCard.cardId,
        deckInstanceId,
        zordMaterialInstanceId,
      ) ??
      findZordMaterial(
        player,
        state.definitions,
        deckCard.cardId,
        deckInstanceId,
        zordMaterialInstanceId,
      );
    if (material) {
      rushCard = { ...rushCard, zordMaterialCardId: material.card.cardId };
    }
  }

  nextPlayer = {
    ...nextPlayer,
    deck: shuffleDeck(remainingDeck),
    rush: [...nextPlayer.rush, rushCard],
  };
  nextPlayer = markRushedThisTurn(nextPlayer, deckInstanceId);

  let nextState: GameState = {
    ...state,
    ...updatePlayer(state, playerId, nextPlayer),
  };
  // 追加条件で送った MF の「ユニットでなくなるとき」（rules/fieldLeaveQueue.ts）。
  nextState = emitMaterialsLeftField(state, nextState, playerId, phasePlayerId, [deckInstanceId]);

  const rushFinal = emitUnitRushedAndFinalize(
    nextState,
    playerId,
    deckInstanceId,
    phasePlayerId,
  );

  return {
    state: {
      ...rushFinal.state,
      log: [...rushFinal.state.log, ...rushFinal.logs],
    },
    log: cardName(state.definitions, deckCard.cardId),
  };
}
