import { getCardEffect } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type {
  GameState,
  PendingEffectChoice,
  PlayerId,
  PlayerState,
} from "../types/game";
import {
  getDefinition,
  hasOperationEffect,
  isUnit,
} from "../core/catalog";
import { findInZone, opponent, updatePlayer } from "../core/helpers";
import { buildLogEntry } from "../log/formatLog";
import { SHIRON_NOT_UNIT, SHIRON_PASS_PREFIX, SHIRON_PICKED_PREFIX, SHIRON_RUSH_PREFIX } from "../log/shironLightLog";
import { openEffectChoice } from "./pendingChoices";
import { recordReveal, revealedCards } from "./revealNotice";

export type ChoiceOutcome =
  | { state: GameState; log?: string; logs?: string[] }
  | { error: string };

export function isShironLightRushTarget(
  player: PlayerState,
  handInstanceId: string,
): boolean {
  return player.shironLightRushInstanceId === handInstanceId;
}

export function hasUnusedShironLightOperation(player: PlayerState): boolean {
  return player.operation.some(
    (card) =>
      getCardEffect(card.cardId)?.effectId === "shiron_light" &&
      !card.shironLightUsedThisRush,
  );
}

export function canInitiateShironLight(
  state: GameState,
  playerId: PlayerId,
  operationInstanceId?: string,
): boolean {
  if (state.phase !== "rush") return false;
  if (state.pendingEffectChoice || state.pendingCommandPayment || state.pendingZordSetup) {
    return false;
  }
  const player = state.players[playerId];
  if (player.hand.length === 0) return false;
  if (!hasOperationEffect(player, "shiron_light", state.definitions, { state, playerId })) {
    return false;
  }
  if (!hasUnusedShironLightOperation(player)) return false;
  if (operationInstanceId) {
    const op = player.operation.find((c) => c.instanceId === operationInstanceId);
    if (!op || getCardEffect(op.cardId)?.effectId !== "shiron_light") return false;
    if (op.shironLightUsedThisRush) return false;
  }
  return true;
}

export function isShironRevealAudience(
  pending: PendingEffectChoice,
  viewerId: PlayerId,
): boolean {
  if (pending.effectId !== "shiron_light" || pending.kind !== "shiron_light") {
    return false;
  }
  const meta = pending.shironLightMeta;
  return meta?.step === "reveal" && (meta.audiencePlayerIds?.includes(viewerId) ?? false);
}

export function canActOnShironChoice(
  pending: PendingEffectChoice,
  playerId: PlayerId,
): boolean {
  return pending.effectId === "shiron_light" && pending.playerId === playerId;
}

function markOperationUsed(
  player: PlayerState,
  operationInstanceId: string,
): PlayerState {
  return {
    ...player,
    operation: player.operation.map((card) =>
      card.instanceId === operationInstanceId
        ? { ...card, shironLightUsedThisRush: true }
        : card,
    ),
  };
}

function finishShironLight(
  state: GameState,
  pending: PendingEffectChoice,
  detail: string,
  rushInstanceId?: string,
): ChoiceOutcome {
  const ownerId = pending.shironLightMeta?.ownerId ?? pending.phasePlayerId;
  const operationInstanceId = pending.shironLightMeta?.operationInstanceId;
  let owner = state.players[ownerId];
  if (operationInstanceId) {
    owner = markOperationUsed(owner, operationInstanceId);
  }
  if (rushInstanceId) {
    owner = { ...owner, shironLightRushInstanceId: rushInstanceId };
  }
  const log = buildLogEntry(
    ownerId,
    "shiron_light",
    pending.sourceCardId,
    state.definitions,
    detail,
  );
  return {
    state: {
      ...state,
      ...updatePlayer(state, ownerId, owner),
      pendingEffectChoice: undefined,
      activePlayer: ownerId,
    },
    log,
  };
}

export function startShironLightChoice(
  state: GameState,
  ownerId: PlayerId,
  operationInstanceId: string,
): GameState | null {
  if (!canInitiateShironLight(state, ownerId, operationInstanceId)) return null;

  const owner = state.players[ownerId];
  const pickerId = opponent(ownerId);
  const handIds = owner.hand.map((c) => c.instanceId);

  return openEffectChoice(state, {
    playerId: pickerId,
    effectId: "shiron_light",
    sourceCardId: "RS-013",
    sourceInstanceId: operationInstanceId,
    kind: "shiron_light",
    phasePlayerId: ownerId,
    validInstanceIds: handIds,
    shironLightMeta: {
      step: "pick",
      ownerId,
      operationInstanceId,
      audiencePlayerIds: [pickerId, ownerId],
    },
  });
}

export function applyShironPickSelect(
  state: GameState,
  pickerId: PlayerId,
  instanceId: string,
): ChoiceOutcome {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.kind !== "shiron_light") {
    return { error: "no_pending_choice" };
  }
  if (pending.playerId !== pickerId) return { error: "wrong_player" };
  const meta = pending.shironLightMeta;
  if (!meta || meta.step !== "pick") return { error: "invalid_step" };
  if (!pending.validInstanceIds.includes(instanceId)) {
    return { error: "invalid_target" };
  }

  const owner = state.players[meta.ownerId];
  const found = findInZone(owner, "hand", instanceId);
  if (!found) return { error: "invalid_target" };

  // 「自分の手札から相手に1枚選ばせ見せる」: 何が選ばれたかを両プレイヤーに公開し、ログにも書く（利用者の報告 2026-12-24
  // 「相手が選んだカードが何かわからない」）。選んだ側は次の「公開を確認」の窓で見る。
  const revealed = recordReveal(state, {
    playerId: pickerId,
    ownerId: meta.ownerId,
    sourceCardId: pending.sourceCardId,
    effectLabel: "シーロンの光",
    from: "hand",
    cards: revealedCards([found.card], "stay"),
  });
  return {
    state: {
      ...revealed,
      pendingEffectChoice: {
        ...pending,
        playerId: pickerId,
        validInstanceIds: [],
        viewedInstanceIds: [instanceId],
        shironLightMeta: {
          ...meta,
          step: "reveal",
          pickedInstanceId: instanceId,
        },
      },
      activePlayer: pickerId,
    },
    log: buildLogEntry(
      meta.ownerId,
      "shiron_light",
      pending.sourceCardId,
      state.definitions,
      `${SHIRON_PICKED_PREFIX}${cardNameOrId(state, found.card.cardId)}`,
    ),
  };
}

export function applyConfirmShironReveal(
  state: GameState,
  confirmerId: PlayerId,
): ChoiceOutcome {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.kind !== "shiron_light") {
    return { error: "no_pending_choice" };
  }
  if (pending.playerId !== confirmerId) return { error: "wrong_player" };
  const meta = pending.shironLightMeta;
  if (!meta || meta.step !== "reveal" || !meta.pickedInstanceId) {
    return { error: "invalid_step" };
  }

  const owner = state.players[meta.ownerId];
  const found = findInZone(owner, "hand", meta.pickedInstanceId);
  if (!found) return { error: "invalid_target" };

  const definition = getDefinition(state.definitions, found.card.cardId);
  if (isUnit(definition)) {
    return finishShironLight(
      state,
      pending,
      `${SHIRON_RUSH_PREFIX}${cardNameOrId(state, found.card.cardId)}`,
      meta.pickedInstanceId,
    );
  }

  return finishShironLight(state, pending, SHIRON_NOT_UNIT);
}

function cardNameOrId(state: GameState, cardId: string): string {
  return getDefinition(state.definitions, cardId)?.name ?? cardId;
}

export function clearShironLightRushTarget(player: PlayerState): PlayerState {
  if (!player.shironLightRushInstanceId) return player;
  return { ...player, shironLightRushInstanceId: undefined };
}

// ---------------------------------------------------------------------------
// ラッシュするか決める窓（利用者の依頼 2026-12-24「自分が使った場合、相手がカードを選んだ通知を閉じるではなく、ラッシュする、
// ラッシュしないの2択にしてその場で決めて進めるようにしたい。ラッシュ対象ではない場合は閉じるでオッケー」）。
//
// 相手が公開を確認したあと、選ばれたユニットが今ラッシュできるなら、使ったプレイヤーに開く。選べる手は、窓を閉じた盤面でのその
// カードのラッシュの手（素材の選び方などの違いも含む）と「ラッシュしない」（skip_effect_choice）。開くのは窓で選ぶプレイヤー
// （GameState.fusionPickPlayers。CPU 戦の人の側、対人戦の両者）だけで、CPU は今までどおり手札からラッシュするかを自分で決める。
// 素材を選ぶ途中でやめたら、この窓に戻る。

/** ラッシュするか決める窓。開いていなければ undefined。 */
export function shironRushDecision(state: GameState): PendingEffectChoice | undefined {
  const pending = state.pendingEffectChoice;
  return pending?.kind === "shiron_light" && pending.shironLightMeta?.step === "rush" ? pending : undefined;
}

/** 窓を閉じた盤面（ラッシュの手を調べる・行うときに使う）。窓が開いていなければそのまま。 */
export function withoutShironRushDecision(state: GameState): GameState {
  return shironRushDecision(state) ? { ...state, pendingEffectChoice: undefined } : state;
}

/** シーロンの光で選ばれたカードをラッシュする手か。 */
export function isRushOfCard(action: GameAction, playerId: PlayerId, instanceId: string): boolean {
  if ((action as { playerId?: PlayerId }).playerId !== playerId) return false;
  if (action.type === "rush") return action.instanceId === instanceId;
  if (action.type === "begin_zord_setup") return action.zordInstanceId === instanceId;
  return action.type === "initiate_command_payment" && action.kind === "category_use" && action.sourceInstanceId === instanceId;
}

/**
 * 選ばれたユニットを今ラッシュできるなら、ラッシュするか決める窓を開く。`legalOf` は合法手（core/legalActions.ts getLegalActions）。
 * 窓で選ぶプレイヤーでない・ほかの選択が開いている・ラッシュできないときは、そのまま返す。
 */
export function openShironRushDecision(state: GameState, ownerId: PlayerId, legalOf: (state: GameState) => readonly GameAction[]): GameState {
  if (!state.fusionPickPlayers?.includes(ownerId) || state.winner || state.phase !== "rush") return state;
  if (state.pendingEffectChoice || state.pendingZordSetup || state.pendingCommandPayment) return state;
  const picked = state.players[ownerId].shironLightRushInstanceId;
  if (!picked || !legalOf(state).some((a) => isRushOfCard(a, ownerId, picked))) return state;
  return openEffectChoice(state, {
    playerId: ownerId,
    effectId: "shiron_light",
    sourceCardId: "RS-013",
    kind: "shiron_light",
    phasePlayerId: ownerId,
    validInstanceIds: [],
    viewedInstanceIds: [picked],
    optional: true,
    shironLightMeta: { step: "rush", ownerId, operationInstanceId: "", pickedInstanceId: picked },
  });
}

/** 「ラッシュしない」: シーロンの光で出すのをやめる（手札に残る）。 */
export function declineShironRush(state: GameState): { state: GameState; log: string } | null {
  const pending = shironRushDecision(state);
  if (!pending) return null;
  const ownerId = pending.playerId;
  const owner = state.players[ownerId];
  const card = owner.hand.find((c) => c.instanceId === owner.shironLightRushInstanceId);
  const closed = withoutShironRushDecision(state);
  return {
    state: { ...closed, ...updatePlayer(closed, ownerId, clearShironLightRushTarget(owner)) },
    log: buildLogEntry(ownerId, "shiron_light", "RS-013", state.definitions, `${SHIRON_PASS_PREFIX}${card ? cardNameOrId(state, card.cardId) : ""}`),
  };
}
