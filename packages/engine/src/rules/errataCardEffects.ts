/**
 * エラッタ・公式回答（docs/rules/08-errata.md）に合わせて実装したカード固有の効果。
 *
 * - `tryErrataCardEffect`: DSL の grant_keyword（`cardId::effectId`）から呼ばれる起点。
 * - `tryResolveErrataChoice`: このモジュールが開いた選択（effectId）の解決。
 */
import { applyEntryCost, canEnterBattleInPlaceOf, entryCostInPlaceOf } from "./battleEntryInPlace";
import { unitFeatures } from "./addedFeatures";
import { battleNeighbors, logicalBattlePosition } from "./battleLine";
import { currentCommandCategories, unitEffectiveCategories } from "../core/catalog";
import { fieldNamedTextLive } from "./namedTextLive";
import { isUnitNow } from "./unitNow";
import { allCategorySetsMatch } from "./categoryMatch";
import { fieldUnitsNow, isSmallUnitOnField } from "./unitNow";
import { deckLookChoice, lookCtx, openDeckLookShuffled } from "./deckLook";
import { gateReveal } from "./revealGate";
import { shuffleCards as shuffleDeckCards } from "../core/deckShuffle";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import type { GrantKeywordContext, GrantKeywordResult } from "../dsl/grantKeyword";
import {
  cardCategories,
  cardName,
  effectiveBp,
  getDefinition,
  parsePowerCost,
  unitSizeOf,
} from "../core/catalog";
import { applyDamageToPlayer } from "./damagePayment";
import { isSelectableByOpponentEffect } from "../keywords/effectTargetability";
import { sameCardName } from "../core/cardNames";
import { deckOrderChoice } from "./deckOrder";
import { isZordUpCost, resolveRushAdditionalCondition } from "@rangers-strike/cards";
import { isMirrorWorld, takeHybridRevealedToHand } from "./rk/rk1NamedEffects";
import { swapResidentFeature } from "./rk/rk4UnitEffects";
import { clearTurnRestrictionModifiersForInstance } from "../core/scopedModifiers";
import { RESTRICTION_IDS } from "../types/scopedModifiers";
import { countAvailablePower, rushEffectivePowerCost } from "../core/power";
import { opponent, updatePlayer } from "../core/helpers";
import { buildLogEntry } from "../log/formatLog";
import {
  applyUnitLeave,
  openEffectChoice,
  type ChoiceOutcome,
} from "./pendingChoices";
import { recordReveal, revealedCards } from "./revealNotice";
import { PAY_MODE_POWER, PAY_MODE_ZORD_DOWN, planEffectRush, recordEffectZordMaterials } from "./effectRush";
import { applyDeusGeneOnRush } from "./rs4NcEffects";
import { collectZordMaterials } from "./zord";
import { applyMultipleZordDownMaterials, collectZordDownMaterials } from "./zordDown";
import { applyExtendedZordPayment, applyMultipleFieldZordMaterials, applyOpponentDrawCost, collectExtendedZordMaterials } from "./zordExtended";
import { COMMAND_ZONE_MAX } from "../types/game";
import { swapsBeforeResolve } from "./promo/promoRegistry";
import { powerCostOf } from "./fieldUnitPowerCost";
import { emitMaterialsLeftField } from "./fieldLeaveQueue";
import { entersHeldInPlaceOf } from "./replacement";

// ---------------------------------------------------------------------------
// 共通

function clearPending(state: GameState, phasePlayerId: PlayerId): GameState {
  return { ...state, pendingEffectChoice: undefined, activePlayer: phasePlayerId };
}

function logFor(state: GameState, playerId: PlayerId, cardId: string, detail: string): string {
  return buildLogEntry(playerId, "resolve_effect_choice", cardId, state.definitions, detail);
}

function fieldUnits(player: PlayerState): CardInstance[] {
  return [...player.rush, ...player.battle];
}

/** 場のユニット（ラッシュ／バトル）をホールド状態にする。 */
export function holdFieldUnit(state: GameState, ownerId: PlayerId, instanceId: string): GameState {
  const owner = state.players[ownerId];
  const mark = (c: CardInstance) =>
    c.instanceId === instanceId ? { ...c, commandHeld: true } : c;
  return {
    ...state,
    ...updatePlayer(state, ownerId, {
      ...owner,
      rush: owner.rush.map(mark),
      battle: owner.battle.map(mark),
    }),
  };
}

// ---------------------------------------------------------------------------
// RK-125 仮面ライダーブレイド【ブレイラウザー】

const BLAY_SHOW = "blay_rouzer_show";
const BLAY_HOLD = "blay_rouzer_hold";
const BLAY_DESTROY = "blay_rouzer_destroy";

/**
 * ルール: R-ERR-RK125 — 自分の手札を3枚選び見せてもよい（必ず3枚。手札が3枚未満なら選べない）。
 * そうしたとき敵軍Sユニットを1体ホールド。見せたカードのカテゴリがすべて同じなら敵軍バトルエリアの S を撃破。
 */
function beginBlayRouzer(state: GameState, ctx: GrantKeywordContext): GameState | null {
  const hand = state.players[ctx.playerId].hand;
  if (hand.length < 3) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: BLAY_SHOW,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_hand",
    validInstanceIds: hand.map((c) => c.instanceId),
    selectCount: 3,
    optional: true,
  });
}

function enemySUnitsToHold(state: GameState, playerId: PlayerId): string[] {
  return fieldUnitsNow(state, opponent(playerId))
    .filter((c) => !c.commandHeld && isSmallUnitOnField(state, c))
    .map((c) => c.instanceId);
}

function enemyBattleSUnits(state: GameState, playerId: PlayerId): string[] {
  return state.players[opponent(playerId)].battle
    .filter((c) => isSmallUnitOnField(state, c))
    .map((c) => c.instanceId);
}

function resolveBlayRouzer(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };

  if (pending.effectId === BLAY_SHOW) {
    const selected = [...(pending.selectedInstanceIds ?? []), instanceId];
    if (selected.length < (pending.selectCount ?? 3)) {
      return {
        state: {
          ...state,
          pendingEffectChoice: {
            ...pending,
            selectedInstanceIds: selected,
            validInstanceIds: pending.validInstanceIds.filter((id) => !selected.includes(id)),
          },
        },
      };
    }
    const hand = state.players[playerId].hand;
    // 「見せたカードの持つカテゴリがすべて同じなら」— マルチカテゴリのカードは、持つカテゴリのどれかが他のカードと共通なら同じとして扱う
    // （「赤青マルチ、赤、赤」はすべて同じ。atwiki/page-646 カード評価）。3枚に共通するカテゴリがあるかで判定する。
    const categorySets = selected.map((id) => {
      const card = hand.find((c) => c.instanceId === id);
      return card ? cardCategories(getDefinition(state.definitions, card.cardId)) : [];
    });
    // 2026-12-12 確定（TSU YA）: どの2枚も一方が他方をすべて含めば同じ（R-CAT-04。「赤青マルチ、赤、赤」は同じ、「赤青、赤緑」は違う）。
    const sameCategories = allCategorySetsMatch(categorySets as string[][]);
    const holdTargets = enemySUnitsToHold(state, playerId);
    const shownLog = logFor(
      state,
      playerId,
      pending.sourceCardId,
      `${BLAY_SHOW}:${selected
        .map((id) => cardName(state.definitions, hand.find((c) => c.instanceId === id)?.cardId ?? id))
        .join(",")}`,
    );
    const cleared = clearPending(state, pending.phasePlayerId);
    const next = holdTargets.length
      ? openEffectChoice(cleared, {
          ...pending,
          effectId: BLAY_HOLD,
          kind: "select_unit",
          validInstanceIds: holdTargets,
          selectedInstanceIds: sameCategories ? ["same_categories"] : [],
          selectCount: 1,
          optional: false,
        })
      : sameCategories
        ? openDestroyStep(cleared, pending, playerId)
        : cleared;
    return { state: next, log: shownLog };
  }

  if (pending.effectId === BLAY_HOLD) {
    const enemyId = opponent(playerId);
    const held = holdFieldUnit(state, enemyId, instanceId);
    const sameCategories = (pending.selectedInstanceIds ?? []).includes("same_categories");
    const cleared = clearPending(held, pending.phasePlayerId);
    const next = sameCategories ? openDestroyStep(cleared, pending, playerId) : cleared;
    return { state: next, log: logFor(state, playerId, pending.sourceCardId, `${BLAY_HOLD}:${instanceId}`) };
  }

  // BLAY_DESTROY
  const leave = applyUnitLeave(state, instanceId, "discard", pending.phasePlayerId);
  if ("error" in leave) return leave;
  return {
    state: clearPending(leave.state, pending.phasePlayerId),
    log: logFor(state, playerId, pending.sourceCardId, `${BLAY_DESTROY}:${instanceId}`),
  };
}

function openDestroyStep(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  playerId: PlayerId,
): GameState {
  const targets = enemyBattleSUnits(state, playerId);
  if (targets.length === 0) return state;
  return openEffectChoice(state, {
    ...pending,
    effectId: BLAY_DESTROY,
    kind: "select_unit",
    validInstanceIds: targets,
    selectedInstanceIds: [],
    selectCount: 1,
    optional: false,
    unitDestination: "discard",
  });
}

// ---------------------------------------------------------------------------
// RK-142〜145 イマジン（パワーゾーンでオモテ向きの効果）と RK-168 電王CF【てんこもりだぜ！】

/** 通常: パワーゾーンのイマジンを捨札にして効果を発動する（既存 effectId を維持）。 */
export const IMAGIN_DISCARD_EFFECT = "power_faceup_sp1_grant";
/** 電王CF: 捨札にせずに発動する（1枚につき1度ずつ）。 */
const IMAGIN_TENKOMORI_EFFECT = "tenkomori_imagin";
const IMAGIN_URATAROS_SEND = "imagin_urataros_send";
const IMAGIN_RYUTAROS_DESTROY = "imagin_ryutaros_destroy";

const IMAGIN_NAMES = ["モモタロス", "ウラタロス", "キンタロス", "リュウタロス"] as const;

function imaginNameOf(state: GameState, cardId: string): (typeof IMAGIN_NAMES)[number] | null {
  const name = getDefinition(state.definitions, cardId)?.name;
  return IMAGIN_NAMES.find((n) => sameCardName(n, name)) ?? null;
}

/**
 * 特徴「仮面ライダー」を持つ自軍ユニットがバトルエリアに出たときのイマジン効果。
 * - 通常（各イマジン本文）: 自軍バトルフェイズ中、これを捨札にしてもよい。
 * - ルール: R-ERR-RK168 — 電王CF が自軍ターン中に出たときは、捨札にせずに1枚につき1度ずつ発動できる。
 */
export function openImaginPowerChoice(
  state: GameState,
  playerId: PlayerId,
  entering: CardInstance,
  phasePlayerId: PlayerId,
  powerIds: string[],
): GameState | null {
  const tenkomori = entering.cardId === "RK-168" && fieldNamedTextLive(state, entering) && phasePlayerId === playerId;
  const valid = powerIds.filter((id) => {
    const card = state.players[playerId].power.find((c) => c.instanceId === id);
    return !!card && !!imaginNameOf(state, card.cardId);
  });
  if (valid.length === 0) return null;
  if (!tenkomori && !(state.phase === "battle" && phasePlayerId === playerId)) return null;
  return openEffectChoice(state, {
    playerId,
    effectId: tenkomori ? IMAGIN_TENKOMORI_EFFECT : IMAGIN_DISCARD_EFFECT,
    sourceCardId: tenkomori ? "RK-168" : "RK-142",
    sourceInstanceId: entering.instanceId,
    phasePlayerId,
    kind: "select_power",
    validInstanceIds: valid,
    viewedInstanceIds: valid,
    selectCount: 1,
    optional: true,
  });
}

function updateEntering(
  state: GameState,
  playerId: PlayerId,
  instanceId: string | undefined,
  patch: (c: CardInstance) => CardInstance,
): GameState {
  if (!instanceId) return state;
  const player = state.players[playerId];
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      battle: player.battle.map((c) => (c.instanceId === instanceId ? patch(c) : c)),
    }),
  };
}

/**
 * まだ発動していないイマジンがあれば選択を開き直す。
 * - 電王CF【てんこもりだぜ！】: 捨札にせずに1枚につき1度ずつ。
 * - 通常: パワーゾーンのイマジン1枚ごとの効果なので、残りのイマジンも捨札にして発動できる
 *   （atwiki/page-652 コメント欄「1枚ごとに効果を発動できるため、2枚捨札にしてBP+6000することができます」）。
 */
function continueTenkomori(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  usedId: string,
): GameState {
  const tenkomori = pending.effectId === IMAGIN_TENKOMORI_EFFECT || !!pending.selectedInstanceIds?.includes("tenkomori");
  const remaining = (pending.viewedInstanceIds ?? []).filter(
    (id) =>
      id !== usedId &&
      state.players[pending.playerId].power.some((c) => c.instanceId === id && !c.faceDown),
  );
  if (remaining.length === 0) return state;
  return openEffectChoice(state, {
    ...pending,
    effectId: tenkomori ? IMAGIN_TENKOMORI_EFFECT : IMAGIN_DISCARD_EFFECT,
    sourceCardId: tenkomori ? "RK-168" : "RK-142",
    kind: "select_power",
    validInstanceIds: remaining,
    viewedInstanceIds: remaining,
    selectedInstanceIds: [],
    selectCount: 1,
    optional: true,
  });
}

function countDiscardFeatureUnits(state: GameState, playerId: PlayerId, feature: string): number {
  return state.players[playerId].discard.filter((c) => {
    const def = getDefinition(state.definitions, c.cardId);
    return def?.type === "unit" && (def.features ?? []).includes(feature);
  }).length;
}

function resolveImaginPower(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const player = state.players[playerId];
  const card = player.power.find((c) => c.instanceId === instanceId && !c.faceDown);
  if (!card) return { error: "invalid_target" };
  const name = imaginNameOf(state, card.cardId);
  const tenkomori = pending.effectId === IMAGIN_TENKOMORI_EFFECT;

  let next = state;
  if (!tenkomori) {
    next = {
      ...next,
      ...updatePlayer(next, playerId, {
        ...player,
        power: player.power.filter((c) => c.instanceId !== instanceId),
        discard: [...player.discard, card],
      }),
    };
  }
  next = clearPending(next, pending.phasePlayerId);
  const log = logFor(state, playerId, card.cardId, `${pending.effectId}:${name ?? card.cardId}`);
  const subPending = {
    ...pending,
    selectedInstanceIds: tenkomori ? ["tenkomori"] : [],
    viewedInstanceIds: (pending.viewedInstanceIds ?? []).filter((id) => id !== instanceId),
  };

  switch (name) {
    case "モモタロス":
      // このターン、そのユニットは「SP1」になる。
      next = updateEntering(next, playerId, pending.sourceInstanceId, (c) => ({ ...c, spOverride: 1 }));
      break;
    case "キンタロス":
      // そのユニットは BP+3000 される。
      next = updateEntering(next, playerId, pending.sourceInstanceId, (c) => ({
        ...c,
        bpModifier: (c.bpModifier ?? 0) + 3000,
      }));
      break;
    case "ウラタロス": {
      // 特徴「女」を持つ敵軍ユニットを1体選び、持ち主のパワーゾーンに送る。
      const targets = fieldUnitsNow(next, opponent(playerId))
        .filter((c) => unitFeatures(next, opponent(playerId), c).includes("女"))
        .map((c) => c.instanceId);
      if (targets.length > 0) {
        return {
          state: openEffectChoice(next, {
            ...subPending,
            effectId: IMAGIN_URATAROS_SEND,
            kind: "select_unit",
            validInstanceIds: targets,
            selectCount: 1,
            optional: false,
            unitDestination: "power",
          }),
          log,
        };
      }
      break;
    }
    case "リュウタロス": {
      // 自軍捨札の特徴「獣」を持つユニットカードの枚数以下の必要パワーを持つ敵軍ユニットを1体撃破。
      const limit = countDiscardFeatureUnits(next, playerId, "獣");
      const targets = fieldUnitsNow(next, opponent(playerId))
        .filter((c) => {
          const def = getDefinition(next.definitions, c.cardId);
          return def?.type === "unit" && powerCostOf(next, c) <= limit;
        })
        .map((c) => c.instanceId);
      if (targets.length > 0) {
        return {
          state: openEffectChoice(next, {
            ...subPending,
            effectId: IMAGIN_RYUTAROS_DESTROY,
            kind: "select_unit",
            validInstanceIds: targets,
            selectCount: 1,
            optional: false,
            unitDestination: "discard",
          }),
          log,
        };
      }
      break;
    }
    default:
      break;
  }
  return { state: continueTenkomori(next, subPending, instanceId), log };
}

function resolveImaginSubChoice(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const dest = pending.effectId === IMAGIN_URATAROS_SEND ? "power" : "discard";
  const leave = applyUnitLeave(state, instanceId, dest, pending.phasePlayerId);
  if ("error" in leave) return leave;
  let next = leave.state;
  if (next.pendingEffectChoice === pending) next = clearPending(next, pending.phasePlayerId);
  if (next.pendingEffectChoice || next.pendingLeave) return { state: next };
  return {
    state: continueTenkomori(next, pending, ""),
    log: logFor(state, playerId, pending.sourceCardId, `${pending.effectId}:${instanceId}`),
  };
}

// ---------------------------------------------------------------------------
// XG1-048 仮面ライダースーパー1・EH【エレキ光線】

const ELECTRO_BEAM_PICK = "ereki_hikari_pick";

/**
 * ルール: R-ERR-XG1-048 — 敵軍Sユニットを1体選んでもよい。次の相手のターン、選んだユニットがバトルエリアに
 * あるとき、選んだユニットと隣り合っているユニットは、そのターンを終えるとき撃破される。
 */
function beginElectroBeam(state: GameState, ctx: GrantKeywordContext): GameState | null {
  // 「相手に選ばれない」ユニット（XG1-074 等）は選べない。ビークルはユニットではない（rules/unitNow.ts）。
  const targets = fieldUnitsNow(state, opponent(ctx.playerId))
    .filter((c) => isSmallUnitOnField(state, c) && isSelectableByOpponentEffect(state, ctx.playerId, c.instanceId, ctx.sourceCardId, ctx.playerId))
    .map((c) => c.instanceId);
  if (targets.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: ELECTRO_BEAM_PICK,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: targets,
    selectCount: 1,
    optional: true,
  });
}

function resolveElectroBeam(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const enemyId = opponent(playerId);
  const enemy = state.players[enemyId];
  // 「次の相手のターン」= 次のターン（ターン番号はプレイヤーごとに進む）。
  const mark = (c: CardInstance) =>
    c.instanceId === instanceId ? { ...c, electroBeamTurn: state.turn + 1 } : c;
  const next = {
    ...state,
    ...updatePlayer(state, enemyId, {
      ...enemy,
      rush: enemy.rush.map(mark),
      battle: enemy.battle.map(mark),
    }),
  };
  return {
    state: clearPending(next, pending.phasePlayerId),
    log: logFor(state, playerId, pending.sourceCardId, `${ELECTRO_BEAM_PICK}:${instanceId}`),
  };
}

/** ターンを終えるとき: 選ばれたユニットがバトルエリアにあれば、隣り合っているユニットを撃破する。 */
export function applyElectroBeamTurnEnd(state: GameState, endingPlayerId: PlayerId): GameState {
  const battle = state.players[endingPlayerId].battle;
  const adjacent = new Set<string>();
  battle.forEach((c) => {
    if (c.electroBeamTurn !== state.turn) return;
    // 「隣り合っているユニット」: ライド中のビークルは並びに数えず、ビークル（ユニットでないカード）は撃破しない。
    const { left, right } = battleNeighbors(battle, c.instanceId);
    for (const n of [left, right]) if (n && isUnitNow(state, endingPlayerId, n)) adjacent.add(n.instanceId);
  });
  let next = state;
  for (const id of adjacent) {
    const leave = applyUnitLeave(next, id, "discard", endingPlayerId);
    if (!("error" in leave)) next = leave.state;
  }
  return next;
}

// ---------------------------------------------------------------------------
// XG4-023 シュリケンジャーFM【超忍法・秘打千本ノック】

const SENBON_RETURN = "senbon_knock_return";
const SENBON_BOTTOM = "senbon_knock_bottom";

/** 自軍コマンドを好きな数選び手札に戻してもよい（選び終えたら確定）。 */
function beginSenbonKnock(state: GameState, ctx: GrantKeywordContext): GameState | null {
  const command = state.players[ctx.playerId].command;
  if (command.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: SENBON_RETURN,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_commands",
    validInstanceIds: command.map((c) => c.instanceId),
    selectCount: command.length,
    commandFilter: "any",
    commandAction: "return_hand",
    optional: true,
  });
}

function enemyRushSUnits(state: GameState, enemyId: PlayerId): string[] {
  return state.players[enemyId].rush
    .filter((c) => isSmallUnitOnField(state, c))
    .map((c) => c.instanceId);
}

/**
 * ルール: R-ERR-XG4-023 — そうしたとき、相手は戻した数と同じ数まで「可能な限り」自分自身のラッシュエリアの
 * Sユニットを選び、持ち主の山札の下に好きな順番で戻す（1体ずつ選んで山札の下へ置き、2体以上なら相手が番号を付けて順を選ぶ。rules/deckOrder.ts）。
 */
function finishSenbonReturn(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  selected: string[],
): ChoiceOutcome {
  const playerId = pending.playerId;
  let next = clearPending(state, pending.phasePlayerId);
  if (selected.length === 0) return { state: next };
  const player = next.players[playerId];
  const returned = player.command
    .filter((c) => selected.includes(c.instanceId))
    .map((c) => ({ ...c, commandHeld: false, mothershipHold: false }));
  next = {
    ...next,
    ...updatePlayer(next, playerId, {
      ...player,
      command: player.command.filter((c) => !selected.includes(c.instanceId)),
      hand: [...player.hand, ...returned],
    }),
  };
  const log = logFor(state, playerId, pending.sourceCardId, `${SENBON_RETURN}:${returned.length}`);
  const enemyId = opponent(playerId);
  const targets = enemyRushSUnits(next, enemyId);
  const count = Math.min(returned.length, targets.length);
  if (count === 0) return { state: next, log };
  return {
    state: openEffectChoice(next, {
      playerId: enemyId,
      effectId: SENBON_BOTTOM,
      sourceCardId: pending.sourceCardId,
      sourceInstanceId: pending.sourceInstanceId,
      phasePlayerId: pending.phasePlayerId,
      kind: "select_unit",
      validInstanceIds: targets,
      selectCount: count,
      selectedInstanceIds: [],
      optional: false,
      unitDestination: "deck_top",
    }),
    log,
  };
}

function resolveSenbonKnock(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const selected = [...(pending.selectedInstanceIds ?? []), instanceId];

  if (pending.effectId === SENBON_RETURN) {
    if (selected.length < (pending.selectCount ?? 1)) {
      return {
        state: {
          ...state,
          pendingEffectChoice: {
            ...pending,
            selectedInstanceIds: selected,
            validInstanceIds: pending.validInstanceIds.filter((id) => id !== instanceId),
          },
        },
      };
    }
    return finishSenbonReturn(state, pending, selected);
  }

  // SENBON_BOTTOM: 選んだ順に持ち主の山札の下へ。
  const owner = state.players[playerId];
  const card = owner.rush.find((c) => c.instanceId === instanceId)!;
  const { commandHeld: _h, mountedOnInstanceId: _m, ...clean } = card;
  let next: GameState = {
    ...state,
    ...updatePlayer(state, playerId, {
      ...owner,
      rush: owner.rush.filter((c) => c.instanceId !== instanceId),
      deck: [...owner.deck, clean as CardInstance],
    }),
  };
  if (selected.length < (pending.selectCount ?? 1)) {
    const remaining = enemyRushSUnits(next, playerId);
    if (remaining.length > 0) {
      return {
        state: {
          ...next,
          pendingEffectChoice: { ...pending, selectedInstanceIds: selected, validInstanceIds: remaining },
        },
      };
    }
  }
  const order = deckOrderChoice(
    next,
    { playerId, phasePlayerId: pending.phasePlayerId, sourceCardId: pending.sourceCardId, sourceInstanceId: pending.sourceInstanceId, resumeChoice: pending.resumeChoice },
    selected,
    "bottom",
  );
  next = clearPending(next, pending.phasePlayerId);
  if (order) next = openEffectChoice(next, order);
  return { state: next, log: logFor(state, playerId, pending.sourceCardId, `${SENBON_BOTTOM}:${selected.length}`) };
}

// ---------------------------------------------------------------------------
// XG6-044 仮面ライダーNEW電王SF【カウンターストライク】

const COUNTER_STRIKE = "counter_strike_reveal";

function beginCounterStrike(state: GameState, ctx: GrantKeywordContext): GameState | null {
  if (state.players[ctx.playerId].deck.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: COUNTER_STRIKE,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "confirm",
    validInstanceIds: ["reveal"],
    optional: true,
  });
}

/** 場から直接捨札へ（撃破ではない「捨札にする」）。乗っているユニットのライドは外す。 */
function moveFieldCardToDiscard(state: GameState, ownerId: PlayerId, instanceId: string): GameState {
  const owner = state.players[ownerId];
  const card = [...owner.rush, ...owner.battle].find((c) => c.instanceId === instanceId);
  if (!card) return state;
  const unmount = (c: CardInstance) => {
    if (c.mountedOnInstanceId !== instanceId) return c;
    const { mountedOnInstanceId: _m, ...rest } = c;
    return rest as CardInstance;
  };
  const { commandHeld: _h, mountedOnInstanceId: _r, ...clean } = card;
  return {
    ...state,
    ...updatePlayer(state, ownerId, {
      ...owner,
      rush: owner.rush.filter((c) => c.instanceId !== instanceId).map(unmount),
      battle: owner.battle.filter((c) => c.instanceId !== instanceId).map(unmount),
      discard: [...owner.discard, clean as CardInstance],
    }),
  };
}

/**
 * ルール: R-ERR-XG6-044 — 山札の上を1枚オモテにし、その必要パワーの数字と同じ並びにある敵軍Sユニット
 * （またはライドされていない敵軍Sビークル）を捨札にする。その後、オモテにしたカードは山札の下に戻す。
 */
function resolveCounterStrike(state: GameState, playerId: PlayerId, _instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  const player = state.players[playerId];
  const top = player.deck[0];
  let next = clearPending(state, pending.phasePlayerId);
  if (!top) return { state: next };
  const def = getDefinition(state.definitions, top.cardId);
  const position = parsePowerCost(def?.powerCost);
  const enemyId = opponent(playerId);
  const enemyBattle = next.players[enemyId].battle;
  // 「同じ並び」: ライド中のビークルとユニットは1つの並び。その並びではユニットが対象（ライドされているビークルは対象外）。
  const inSlot = enemyBattle.filter((c) => logicalBattlePosition(enemyBattle, c.instanceId) === position);
  const target = position >= 1 ? inSlot.at(-1) : undefined;
  const targetDef = target ? getDefinition(state.definitions, target.cardId) : undefined;
  const ridden = (id: string) =>
    [...next.players[enemyId].battle, ...next.players[enemyId].rush].some(
      (c) => c.mountedOnInstanceId === id,
    );
  const valid =
    !!target &&
    !!targetDef &&
    isSmallUnitOnField(next, target) &&
    (targetDef.type === "unit" || (targetDef.type === "vehicle" && !ridden(target.instanceId)));
  if (valid) next = moveFieldCardToDiscard(next, enemyId, target!.instanceId);
  // その後、オモテにしたカードは山札の下に戻す（atwiki/page-2322 Q2）。
  const after = next.players[playerId];
  next = {
    ...next,
    ...updatePlayer(next, playerId, {
      ...after,
      deck: [...after.deck.filter((c) => c.instanceId !== top.instanceId), top],
    }),
  };
  next = recordReveal(next, { playerId, ownerId: playerId, sourceCardId: pending.sourceCardId, effectLabel: "カウンターストライク", from: "deck_top", matched: valid, cards: revealedCards([top], "deck_bottom") });
  return {
    state: next,
    log: logFor(
      state,
      playerId,
      pending.sourceCardId,
      `${COUNTER_STRIKE}:${cardName(state.definitions, top.cardId)}:${valid ? target!.instanceId : "none"}`,
    ),
  };
}

// ---------------------------------------------------------------------------
// 山札サーチ共通

export function shuffleCards<T>(cards: T[]): T[] {
  return shuffleDeckCards(cards);
}

/** 山札の1枚を手札に加え、山札をシャッフルする。 */
function deckCardToHandShuffle(state: GameState, playerId: PlayerId, instanceId: string): GameState {
  const player = state.players[playerId];
  const card = player.deck.find((c) => c.instanceId === instanceId);
  if (!card) return state;
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      deck: shuffleCards(player.deck.filter((c) => c.instanceId !== instanceId)),
      hand: [...player.hand, card],
    }),
  };
}

// ---------------------------------------------------------------------------
// RS-349 スーパー戦隊アドレスブック

const ADDRESS_BOOK = "address_book_search";

/**
 * ルール: R-ERR-RS349 — 自軍山札を見て、追加条件を持たず DA を持たない（マルチカテゴリも不可）
 * Sユニットのカードを1枚選び、手札に加えてもよい。その後、山札をシャッフルする。
 */
function beginAddressBook(state: GameState, ctx: GrantKeywordContext): GameState | null {
  const valid = state.players[ctx.playerId].deck
    .filter((c) => {
      const def = getDefinition(state.definitions, c.cardId);
      if (!def || def.type !== "unit" || unitSizeOf(state.definitions, c) !== "S") return false;
      if (cardCategories(def).includes("DA")) return false;
      return !def.rushAdditionalCondition && !isZordUpCost(def.powerCost);
    })
    .map((c) => c.instanceId);
  if (valid.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: ADDRESS_BOOK,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.operationInstanceId ?? ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "scry_keep_one",
    validInstanceIds: valid,
    viewedInstanceIds: valid,
    selectCount: 1,
    optional: true,
  });
}

function resolveAddressBook(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const next = deckCardToHandShuffle(clearPending(state, pending.phasePlayerId), playerId, instanceId);
  return { state: next, log: logFor(state, playerId, pending.sourceCardId, `${ADDRESS_BOOK}:${instanceId}`) };
}

// ---------------------------------------------------------------------------
// RK-146 デネブ【デネブキャンディー】

const DENEB_CANDY = "deneb_candy";
const DENEB_CANDY_LOOK = "deneb_candy_look";

/**
 * ルール: R-ERR-RK146 — 相手、自分の順に「自分自身の山札を見てもよい。そうしたとき、その中から
 * オペレーションカードを1枚選び手札に加える。その後、山札をシャッフルする。」
 * - まず山札を見るかを選ぶ（DENEB_CANDY_LOOK。見送れば何もしない）。
 * - 見たら、オペレーションカードがあれば1枚選んで手札に加える（選ばないことはできない）。なくても山札はシャッフルする（atwiki/page-672 Q2）。
 * - RK-010 ハイブリッドエネルギーでオモテにしたカードは、山札を見る前に手札に加える（atwiki/page-672 Q1・page-210 Q4）。
 * selectedInstanceIds に残りの手番（"player1" / "player2"）を持たせる。
 */
function openDenebCandyFor(
  state: GameState,
  base: { sourceCardId: string; sourceInstanceId?: string; phasePlayerId: PlayerId },
  order: PlayerId[],
): GameState {
  for (let i = 0; i < order.length; i += 1) {
    const pid = order[i]!;
    if (state.players[pid].deck.length === 0) continue;
    return openEffectChoice(state, {
      playerId: pid,
      effectId: DENEB_CANDY_LOOK,
      sourceCardId: base.sourceCardId,
      sourceInstanceId: base.sourceInstanceId,
      phasePlayerId: base.phasePlayerId,
      kind: "confirm",
      validInstanceIds: [],
      selectedInstanceIds: order.slice(i + 1),
      optional: true,
      mayConfirm: true,
    });
  }
  return state;
}

function denebRest(pending: NonNullable<GameState["pendingEffectChoice"]>): PlayerId[] {
  return (pending.selectedInstanceIds ?? []).filter((p): p is PlayerId => p === "player1" || p === "player2");
}

function continueDenebCandy(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
): GameState {
  return openDenebCandyFor(clearPending(state, pending.phasePlayerId), pending, denebRest(pending));
}

/** 山札を見る: オペレーションカードがあれば選ぶ選択を開き、なければシャッフルして次の手番へ。 */
function lookDenebCandy(state: GameState, playerId: PlayerId): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  let next = takeHybridRevealedToHand(state, playerId);
  const ops = next.players[playerId].deck
    .filter((c) => getDefinition(next.definitions, c.cardId)?.type === "operation")
    .map((c) => c.instanceId);
  const log = logFor(state, playerId, pending.sourceCardId, `${DENEB_CANDY_LOOK}:look`);
  if (ops.length > 0) {
    return {
      state: openEffectChoice(clearPending(next, pending.phasePlayerId), {
        ...pending,
        effectId: DENEB_CANDY,
        kind: "scry_keep_one",
        validInstanceIds: ops,
        viewedInstanceIds: ops,
        selectCount: 1,
        optional: false,
        mayConfirm: undefined,
      }),
      log,
    };
  }
  const player = next.players[playerId];
  next = { ...next, ...updatePlayer(next, playerId, { ...player, deck: shuffleDeckCards(player.deck) }) };
  // オペレーションカードがなくても山札を見る窓を開く（rules/deckLook.ts）。閉じたら次の手番へ。
  const look = deckLookChoice(next, pending, pending.sourceCardId, playerId);
  const cont = continueDenebCandy(next, pending);
  if (!look) return { state: cont, log };
  const after = cont.pendingEffectChoice;
  if (after) return { state: { ...cont, pendingEffectChoice: { ...look, resumeChoice: after }, activePlayer: look.playerId }, log };
  return { state: openEffectChoice(cont, look), log };
}

function resolveDenebCandy(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (pending.effectId === DENEB_CANDY_LOOK) return lookDenebCandy(state, playerId);
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const next = deckCardToHandShuffle(state, playerId, instanceId);
  return {
    state: continueDenebCandy(next, pending),
    log: logFor(state, playerId, pending.sourceCardId, `${DENEB_CANDY}:${instanceId}`),
  };
}

// ---------------------------------------------------------------------------
// RK-231 オロチ【潜水】

const OROCHI_DIVE = "orochi_dive";

/** ホールド状態で【潜水】の制限を受けるオロチか。 */
export function isDivingOrochi(card: CardInstance): boolean {
  return card.cardId === "RK-231" && card.commandHeld === true;
}

function openOrochiDive(
  state: GameState,
  playerId: PlayerId,
  candidates: string[],
): GameState {
  const [first, ...rest] = candidates;
  if (!first) return state;
  return openEffectChoice(state, {
    playerId,
    effectId: OROCHI_DIVE,
    sourceCardId: "RK-231",
    sourceInstanceId: first,
    phasePlayerId: playerId,
    kind: "confirm",
    validInstanceIds: [first],
    viewedInstanceIds: rest,
    optional: true,
  });
}

/**
 * ルール: R-ERR-RK231 — 自分がターンを終えるとき、このユニットをリリースするか、ホールドしてもよい。
 * resolve（instanceId）で状態を切り替え、skip でそのまま。
 */
export function applyOrochiTurnEnd(state: GameState, endingPlayerId: PlayerId): GameState {
  if (state.pendingEffectChoice) return state;
  const ids = fieldUnits(state.players[endingPlayerId])
    .filter((c) => c.cardId === "RK-231")
    .map((c) => c.instanceId);
  return openOrochiDive(state, endingPlayerId, ids);
}

function resolveOrochiDive(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const player = state.players[playerId];
  const toggle = (c: CardInstance) =>
    c.instanceId === instanceId ? { ...c, commandHeld: !c.commandHeld } : c;
  const toggled = {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      rush: player.rush.map(toggle),
      battle: player.battle.map(toggle),
    }),
  };
  const next = openOrochiDive(clearPending(toggled, pending.phasePlayerId), playerId, pending.viewedInstanceIds ?? []);
  return { state: next, log: logFor(state, playerId, "RK-231", `${OROCHI_DIVE}:${instanceId}`) };
}

// ---------------------------------------------------------------------------
// XG4-004 副長ゼルモダ【ワンパーの壺】

const WANPA_POT = "wanpa_pot";

/**
 * ルール: R-ERR-XG4-004 — 自軍山札を見て特徴「戦闘員」を持つカードを2枚まで選び、自軍ラッシュエリアに
 * 出してもよい。その後、山札をシャッフルする（戦闘員がなければ0枚として続行: atwiki/page-2069 Q1）。
 */
function beginWanpaPot(state: GameState, ctx: GrantKeywordContext): GameState {
  const valid = state.players[ctx.playerId].deck
    .filter((c) => (getDefinition(state.definitions, c.cardId)?.features ?? []).includes("戦闘員"))
    .map((c) => c.instanceId);
  // 発動するかを先に聞き（rules/revealGate.ts）、発動したら、選ばなくても・選べるカードがなくても山札をシャッフルする。
  return openEffectChoice(state, gateReveal({
    playerId: ctx.playerId,
    effectId: WANPA_POT,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "scry_keep_one",
    validInstanceIds: valid,
    viewedInstanceIds: valid,
    selectCount: Math.max(1, Math.min(2, valid.length)),
    optional: true,
  }, true));
}

function finishWanpaPot(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  selected: string[],
): ChoiceOutcome {
  const playerId = pending.playerId;
  const player = state.players[playerId];
  const chosen = player.deck.filter((c) => selected.includes(c.instanceId));
  const next = {
    ...clearPending(state, pending.phasePlayerId),
    ...updatePlayer(state, playerId, {
      ...player,
      deck: shuffleCards(player.deck.filter((c) => !selected.includes(c.instanceId))),
      rush: [...player.rush, ...chosen],
    }),
  };
  return {
    state: { ...next, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId },
    log: logFor(state, playerId, pending.sourceCardId, `${WANPA_POT}:${chosen.length}`),
  };
}

function resolveWanpaPot(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const selected = [...(pending.selectedInstanceIds ?? []), instanceId];
  if (selected.length < (pending.selectCount ?? 1)) {
    return {
      state: {
        ...state,
        pendingEffectChoice: {
          ...pending,
          selectedInstanceIds: selected,
          validInstanceIds: pending.validInstanceIds.filter((id) => id !== instanceId),
        },
      },
    };
  }
  return finishWanpaPot(state, pending, selected);
}

// ---------------------------------------------------------------------------
// XG2-014 鉄面臂張遼【気力妖力合体】

const KIRYOKU_HOLD = "kiryoku_youryoku_hold";
const KIRYOKU_DESTROY = "kiryoku_youryoku_destroy";

type MaDaKind = "both" | "ma" | "da" | null;

/** コマンドのカテゴリは、効果で追加・変更されたものを含む（カンドロイドで DA を足した MA のコマンドは「両方を持つ」）。 */
function maDaKind(state: GameState, playerId: PlayerId, card: CardInstance): MaDaKind {
  const cats: string[] = currentCommandCategories(state, playerId, card);
  const ma = cats.includes("MA");
  const da = cats.includes("DA");
  if (ma && da) return "both";
  if (ma && cats.length === 1) return "ma";
  if (da && cats.length === 1) return "da";
  return null;
}

function releasedOfKind(state: GameState, playerId: PlayerId, kinds: MaDaKind[]): string[] {
  return state.players[playerId].command
    .filter((c) => !c.commandHeld && kinds.includes(maDaKind(state, playerId, c)))
    .map((c) => c.instanceId);
}

/**
 * ルール: R-ERR-XG2-014 — MAとDAの両方を持つ自軍コマンドを1つ、または MAのみ・DAのみのコマンドを1つずつ
 * 選びホールドしてもよい。そうしたとき、敵軍Sユニットを1体選び撃破する。
 */
function beginKiryoku(state: GameState, ctx: GrantKeywordContext): GameState | null {
  const both = releasedOfKind(state, ctx.playerId, ["both"]);
  const ma = releasedOfKind(state, ctx.playerId, ["ma"]);
  const da = releasedOfKind(state, ctx.playerId, ["da"]);
  const valid = [...both, ...(ma.length && da.length ? [...ma, ...da] : [])];
  if (valid.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: KIRYOKU_HOLD,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_commands",
    validInstanceIds: valid,
    selectCount: 2,
    commandFilter: "released",
    // commandAction: "hold" にすると effect_hold 支払い UI に回るため、ホールドはこのモジュールで行う。
    optional: true,
  });
}

function resolveKiryoku(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };

  if (pending.effectId === KIRYOKU_DESTROY) {
    const leave = applyUnitLeave(state, instanceId, "discard", pending.phasePlayerId);
    if ("error" in leave) return leave;
    let next = leave.state;
    if (next.pendingEffectChoice === pending) next = clearPending(next, pending.phasePlayerId);
    return { state: next, log: logFor(state, playerId, pending.sourceCardId, `${KIRYOKU_DESTROY}:${instanceId}`) };
  }

  const player = state.players[playerId];
  const held = {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      command: player.command.map((c) =>
        c.instanceId === instanceId ? { ...c, commandHeld: true, mothershipHold: false } : c,
      ),
    }),
  };
  const card = player.command.find((c) => c.instanceId === instanceId)!;
  const kind = maDaKind(state, playerId, card);
  const selected = [...(pending.selectedInstanceIds ?? []), instanceId];
  if (kind !== "both" && selected.length < 2) {
    // MAのみを選んだら DAのみ、DAのみを選んだら MAのみをもう1つ。
    const partner = releasedOfKind(held, playerId, [kind === "ma" ? "da" : "ma"]);
    return {
      state: {
        ...held,
        pendingEffectChoice: {
          ...pending,
          selectedInstanceIds: selected,
          validInstanceIds: partner,
          optional: false,
        },
      },
    };
  }
  const targets = fieldUnitsNow(held, opponent(playerId))
    .filter((c) => isSmallUnitOnField(held, c))
    .map((c) => c.instanceId);
  const cleared = clearPending(held, pending.phasePlayerId);
  const log = logFor(state, playerId, pending.sourceCardId, `${KIRYOKU_HOLD}:${selected.length}`);
  if (targets.length === 0) return { state: cleared, log };
  return {
    state: openEffectChoice(cleared, {
      ...pending,
      effectId: KIRYOKU_DESTROY,
      kind: "select_unit",
      validInstanceIds: targets,
      selectedInstanceIds: [],
      selectCount: 1,
      optional: false,
      unitDestination: "discard",
    }),
    log,
  };
}

// ---------------------------------------------------------------------------
// XG1-029 アバレブラックAM【無敵の竜人魂】（E7）

const DRAGON_SOUL = "invincible_dragon_soul";

/**
 * 出典: atwiki/page-1620（docs/wiki/sources/atwiki/page-1620-XG1-029.md）
 * 敵軍バトルエリアから本来のBPが8000以下のLユニットを1体選び撃破してもよい。そうしたとき、撃破した
 * ユニットがDAを持っていたなら、このターン、これは「SP1」になる。
 */
function beginDragonSoul(state: GameState, ctx: GrantKeywordContext): GameState | null {
  const targets = state.players[opponent(ctx.playerId)].battle
    .filter((c) => {
      const def = getDefinition(state.definitions, c.cardId);
      return def?.type === "unit" && unitSizeOf(state.definitions, c) === "L" && (def.bp ?? 0) <= 8000;
    })
    .map((c) => c.instanceId);
  if (targets.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: DRAGON_SOUL,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: targets,
    selectCount: 1,
    optional: true,
    unitDestination: "discard",
  });
}

function resolveDragonSoul(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const enemyId = opponent(playerId);
  const target = state.players[enemyId].battle.find((c) => c.instanceId === instanceId);
  const hadDa = !!target && unitEffectiveCategories(state, enemyId, target, "battle").includes("DA");
  const leave = applyUnitLeave(state, instanceId, "discard", pending.phasePlayerId);
  if ("error" in leave) return leave;
  let next = leave.state;
  if (next.pendingEffectChoice === pending) next = clearPending(next, pending.phasePlayerId);
  // その場に留まっても撃破した事実は残るので、「そうしたとき」以降も行う（R-DESTROY-02）。
  if (hadDa) {
    next = updateEntering(next, playerId, pending.sourceInstanceId, (c) => ({ ...c, spOverride: 1 }));
  }
  return {
    state: next,
    log: logFor(state, playerId, pending.sourceCardId, `${DRAGON_SOUL}:${instanceId}${hadDa ? ":sp1" : ""}`),
  };
}

// ---------------------------------------------------------------------------
// XG1-062 仮面ライダーワイルドカリス【ワイルドサイクロン】（E7）

const WILD_CYCLONE = "wild_cyclone";

/**
 * 出典: atwiki/page-1667（docs/wiki/sources/atwiki/page-1667-XG1-062.md）
 * 自軍ターン中、これがバトルエリアに出たとき、敵軍バトルエリアからSユニットを好きな数選び、ホールドしてもよい。
 * そうしたとき、ホールドしたユニットのBPを合計して、BP10000ごとに相手に1点ダメージを与える。
 */
function beginWildCyclone(state: GameState, ctx: GrantKeywordContext): GameState | null {
  if (state.activePlayer !== ctx.playerId) return null;
  const targets = state.players[opponent(ctx.playerId)].battle
    .filter((c) => !c.commandHeld && isSmallUnitOnField(state, c))
    .map((c) => c.instanceId);
  if (targets.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: WILD_CYCLONE,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: targets,
    selectCount: targets.length,
    optional: true,
  });
}

function finishWildCyclone(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  selected: string[],
): ChoiceOutcome {
  const playerId = pending.playerId;
  const enemyId = opponent(playerId);
  let next = clearPending(state, pending.phasePlayerId);
  // 1体も選ばずに確定したら「使わない」。見送り（skip）と同じ行を残す。
  if (selected.length === 0) return { state: next, log: logFor(state, playerId, pending.sourceCardId, `${WILD_CYCLONE}:skipped`) };
  let total = 0;
  for (const id of selected) {
    const unit = next.players[enemyId].battle.find((c) => c.instanceId === id);
    if (!unit) continue;
    total += effectiveBp(next, enemyId, unit);
    next = holdFieldUnit(next, enemyId, id);
  }
  const damage = Math.floor(total / 10000);
  if (damage > 0) {
    next = applyDamageToPlayer(next, enemyId, damage, {
      kind: "none",
      activePlayer: pending.phasePlayerId,
    });
  }
  return {
    state: next,
    log: logFor(state, playerId, pending.sourceCardId, `${WILD_CYCLONE}:${selected.length}:bp${total}:dmg${damage}`),
  };
}

function resolveWildCyclone(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const selected = [...(pending.selectedInstanceIds ?? []), instanceId];
  const remaining = pending.validInstanceIds.filter((id) => id !== instanceId);
  if (remaining.length > 0) {
    return {
      state: {
        ...state,
        pendingEffectChoice: { ...pending, selectedInstanceIds: selected, validInstanceIds: remaining },
      },
    };
  }
  return finishWildCyclone(state, pending, selected);
}

// ---------------------------------------------------------------------------
// E7: RK-140 / RK-334 仮面ライダー電王LF、RS-288 守護獣ドラゴンシーザー、XG1-028 アバレンオージ、
//     XG6-015 爆竜パラサロッキル

/**
 * バトルエリアに出られない（カード固有の※制限）。
 * - RK-140 / RK-334: これが自軍エリアにある間、必要パワーの数字が2以下のユニットはバトルエリアに出られない
 *   （出典: atwiki/page-671, page-1369。どちらの軍のユニットにも掛かる）。
 * - RS-288: 特徴「獣奏剣」を持つ自軍ユニットがないとき、自軍コマンドゾーンの「獣奏剣」をホールドしなければ
 *   バトルエリアに出られない（出典: atwiki/page-99）。ホールドできるリリース状態の「獣奏剣」が要る。
 */
export function errataBattleEntryBlocked(
  state: GameState,
  playerId: PlayerId,
  unit: CardInstance,
): boolean {
  const def = getDefinition(state.definitions, unit.cardId);
  if (!def || def.type !== "unit") return false;
  const lock = (["player1", "player2"] as const).some((pid) =>
    fieldUnits(state.players[pid]).some(
      (c) => (c.cardId === "RK-140" || c.cardId === "RK-334") && c.instanceId !== unit.instanceId,
    ),
  );
  if (lock && powerCostOf(state, unit) <= 2) return true;
  if (unit.cardId === "RS-288" && needsBeastSwordHold(state, playerId, unit)) {
    return releasedBeastSword(state, playerId) === undefined;
  }
  return false;
}

function needsBeastSwordHold(state: GameState, playerId: PlayerId, unit: CardInstance): boolean {
  // 「特徴「獣奏剣」を持つ自軍ユニット」— ビークルとして扱っているユニットのカードは数えない（rules/unitNow.ts）。
  return !fieldUnits(state.players[playerId]).some(
    (c) =>
      c.instanceId !== unit.instanceId &&
      isUnitNow(state, playerId, c) &&
      unitFeatures(state, playerId, c).includes("獣奏剣"),
  );
}

function releasedBeastSword(state: GameState, playerId: PlayerId): CardInstance | undefined {
  return state.players[playerId].command.find(
    (c) => !c.commandHeld && sameCardName(getDefinition(state.definitions, c.cardId)?.name, "獣奏剣"),
  );
}

/** RS-288 がバトルエリアに出たとき、※の「獣奏剣」をホールドする。 */
export function applyBeastSwordHoldOnEnter(
  state: GameState,
  playerId: PlayerId,
  entering: CardInstance,
): GameState {
  if (entering.cardId !== "RS-288" || !needsBeastSwordHold(state, playerId, entering)) return state;
  const sword = releasedBeastSword(state, playerId);
  if (!sword) return state;
  const player = state.players[playerId];
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      command: player.command.map((c) =>
        c.instanceId === sword.instanceId ? { ...c, commandHeld: true, mothershipHold: false } : c,
      ),
    }),
  };
}

// RK-140【電車斬り】
const DENSHA_GIRI = "densha_giri";

function residentDenOCards(state: GameState, playerId: PlayerId): string[] {
  const ids: string[] = [];
  for (const op of state.players[playerId].operation) {
    for (const c of [op, ...(op.stackedCards ?? [])]) {
      if (c.faceDown) continue;
      const def = getDefinition(state.definitions, c.cardId);
      if (def?.type === "unit" && (def.features ?? []).includes("DEN-O")) ids.push(c.instanceId);
    }
  }
  return ids;
}

/**
 * 出典: atwiki/page-671 — 自軍ターン中、これがバトルエリアに出たとき、自軍常駐置き場のオモテ向きのカードの中から、
 * 本来の特徴に「DEN-O」を持つユニットカードを1枚選び、捨札にしてもよい。そうしたとき、相手に1点ダメージを与える。
 */
function beginDenshaGiri(state: GameState, ctx: GrantKeywordContext): GameState | null {
  if (state.activePlayer !== ctx.playerId) return null;
  const valid = residentDenOCards(state, ctx.playerId);
  if (valid.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: DENSHA_GIRI,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "scry_keep_one",
    validInstanceIds: valid,
    selectCount: 1,
    optional: true,
  });
}

function resolveDenshaGiri(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const player = state.players[playerId];
  let picked: CardInstance | undefined;
  const operation = player.operation
    .filter((op) => {
      if (op.instanceId === instanceId) {
        picked = op;
        return false;
      }
      return true;
    })
    .map((op) => {
      const stacked = op.stackedCards ?? [];
      const hit = stacked.find((c) => c.instanceId === instanceId);
      if (!hit) return op;
      picked = hit;
      return { ...op, stackedCards: stacked.filter((c) => c.instanceId !== instanceId) };
    });
  if (!picked) return { error: "invalid_target" };
  let next: GameState = {
    ...clearPending(state, pending.phasePlayerId),
    ...updatePlayer(state, playerId, {
      ...player,
      operation,
      discard: [...player.discard, picked],
    }),
  };
  next = { ...next, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId };
  next = applyDamageToPlayer(next, opponent(playerId), 1, {
    kind: "none",
    activePlayer: pending.phasePlayerId,
  });
  return { state: next, log: logFor(state, playerId, pending.sourceCardId, `${DENSHA_GIRI}:${instanceId}`) };
}

/**
 * RK-334【電車斬り】（CN1 の NC）— 出典: atwiki/page-1369。このターン、自軍ラッシュエリアに「モモタロス」
 * 「ウラタロス」「キンタロス」「リュウタロス」（4枚すべて）があれば「SP2」になる。
 */
function applyDenshaGiri2nd(state: GameState, ctx: GrantKeywordContext): GameState {
  const rush = state.players[ctx.playerId].rush;
  const all = IMAGIN_NAMES.every((n) =>
    rush.some((c) => sameCardName(getDefinition(state.definitions, c.cardId)?.name, n)),
  );
  if (!all) return state;
  return updateEntering(state, ctx.playerId, ctx.triggerSourceInstanceId, (c) => ({ ...c, spOverride: 2 }));
}

// RS-288【ドラゴンハーレー】
const DRAGON_HARLEY = "dragon_harley";

/**
 * 出典: atwiki/page-99 — これが自軍ラッシュエリアにある間、自分がターンを終えるとき、BP3000のユニットがあれば
 * 1体選び撃破する（どちらの軍のユニットでもよい。選択は必須）。
 */
export function applyDragonHarleyTurnEnd(
  state: GameState,
  endingPlayerId: PlayerId,
  doneInstanceIds: readonly string[] = [],
): GameState {
  if (state.pendingEffectChoice) return state;
  // 同じカードが2枚あればそれぞれ発動する（docs/rules/06-effects-timing.md）。処理済みのコピーは飛ばす。
  const source = state.players[endingPlayerId].rush.find(
    (c) => c.cardId === "RS-288" && !doneInstanceIds.includes(c.instanceId),
  );
  if (!source) return state;
  const canHold = state.players[endingPlayerId].command.some((c) => !c.commandHeld);
  const targets = (["player1", "player2"] as const).flatMap((pid) =>
    fieldUnits(state.players[pid])
      .filter((c) => {
        const def = getDefinition(state.definitions, c.cardId);
        if (def?.type !== "unit" || effectiveBp(state, pid, c) !== 3000) return false;
        // ミラーワールドの能力を得た敵軍ユニットは、自軍コマンドを1つホールドしなければ選べない（faq-rider-1 RS-288 Q）。
        if (pid !== endingPlayerId && mirrorWorldProtected(state, pid, c) && !canHold) return false;
        return true;
      })
      .map((c) => c.instanceId),
  );
  if (targets.length === 0) return state;
  return openEffectChoice(state, {
    playerId: endingPlayerId,
    effectId: DRAGON_HARLEY,
    sourceCardId: "RS-288",
    sourceInstanceId: source.instanceId,
    phasePlayerId: endingPlayerId,
    kind: "select_unit",
    validInstanceIds: targets,
    selectCount: 1,
    optional: false,
    unitDestination: "discard",
  });
}

/**
 * RK-016 ミラーワールド（常駐）: これに重ねたカードと同じカード名の持ち主のユニットは
 * 「相手は自分自身のコマンドを1つホールドしなければ、このユニットを選べない」を得る（atwiki RK-016）。
 */
export function mirrorWorldProtected(state: GameState, ownerId: PlayerId, unit: CardInstance): boolean {
  const name = getDefinition(state.definitions, unit.cardId)?.name;
  if (!name) return false;
  return (state.players[ownerId].operation ?? []).some(
    (op) =>
      isMirrorWorld(op.cardId) &&
      (op.stackedCards ?? []).some((st) => sameCardName(getDefinition(state.definitions, st.cardId)?.name, name)),
  );
}

/** RS-288【ドラゴンハーレー】: ミラーワールドで守られた敵軍ユニットを選んだら、自軍コマンドを1つホールドしてから撃破する。 */
function resolveDragonHarleyPick(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const enemyId = opponent(playerId);
  const enemyUnit = fieldUnits(state.players[enemyId]).find((c) => c.instanceId === instanceId);
  let next = state;
  if (enemyUnit && mirrorWorldProtected(state, enemyId, enemyUnit)) {
    const player = state.players[playerId];
    const idx = player.command.findIndex((c) => !c.commandHeld);
    if (idx < 0) return { error: "invalid_target" };
    next = {
      ...next,
      ...updatePlayer(next, playerId, {
        ...player,
        command: player.command.map((c, i) => (i === idx ? { ...c, commandHeld: true } : c)),
      }),
    };
  }
  return resolveDestroyPick(next, playerId, instanceId);
}

function resolveDestroyPick(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const leave = applyUnitLeave(state, instanceId, "discard", pending.phasePlayerId);
  if ("error" in leave) return leave;
  let next = leave.state;
  if (next.pendingEffectChoice === pending) next = clearPending(next, pending.phasePlayerId);
  return { state: next, log: logFor(state, playerId, pending.sourceCardId, `${pending.effectId}:${instanceId}`) };
}

// XG1-028【アバレンオーになりかけだから…】（起動は rules/fieldActivatedAbilities.ts）
export const ABARENOH_FROM_HAND = "abarenoh_from_hand";

/**
 * 出典: atwiki/page-1665 — 自軍ラッシュフェイズ中、このユニットを捨札にしてもよい。そうしたとき、自分の手札から
 * 「アバレンオー」のカードを1枚選び、自軍ラッシュエリアに出してもよい。
 */
export function beginAbarenohFromHand(
  state: GameState,
  playerId: PlayerId,
  source: CardInstance,
): GameState {
  const valid = state.players[playerId].hand
    .filter((c) => sameCardName(getDefinition(state.definitions, c.cardId)?.name, "アバレンオー"))
    .map((c) => c.instanceId);
  if (valid.length === 0) return state;
  return openEffectChoice(state, {
    playerId,
    effectId: ABARENOH_FROM_HAND,
    sourceCardId: source.cardId,
    sourceInstanceId: source.instanceId,
    phasePlayerId: playerId,
    kind: "select_hand",
    validInstanceIds: valid,
    selectCount: 1,
    optional: true,
  });
}

function resolveAbarenohFromHand(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const player = state.players[playerId];
  const card = player.hand.find((c) => c.instanceId === instanceId)!;
  const next = {
    ...clearPending(state, pending.phasePlayerId),
    ...updatePlayer(state, playerId, {
      ...player,
      hand: player.hand.filter((c) => c.instanceId !== instanceId),
      rush: [...player.rush, card],
    }),
  };
  return {
    state: { ...next, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId },
    log: logFor(state, playerId, pending.sourceCardId, `${ABARENOH_FROM_HAND}:${instanceId}`),
  };
}

// XG6-015【爆竜必殺チョキチョキシザース】
const CHOKI_SCISSORS = "choki_choki_scissors";

/**
 * 出典: atwiki/page-2298 — これが同カテゴリのLユニットからコンビネーションするとき（joint_combo_r）、
 * 相手は可能なら、自分自身のゾーンのオモテ向きのカードか手札を1枚選び捨札にする。
 */
function beginChokiScissors(state: GameState, ctx: GrantKeywordContext): GameState | null {
  const enemyId = opponent(ctx.playerId);
  const enemy = state.players[enemyId];
  const valid = [
    ...enemy.hand,
    ...enemy.command.filter((c) => !c.faceDown),
    ...enemy.power.filter((c) => !c.faceDown),
  ].map((c) => c.instanceId);
  if (valid.length === 0) return null;
  return openEffectChoice(state, {
    playerId: enemyId,
    effectId: CHOKI_SCISSORS,
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "scry_keep_one",
    validInstanceIds: valid,
    selectCount: 1,
    optional: false,
  });
}

function resolveChokiScissors(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const player = state.players[playerId];
  const zones = ["hand", "command", "power"] as const;
  let picked: CardInstance | undefined;
  const patch: Partial<PlayerState> = {};
  for (const zone of zones) {
    const hit = player[zone].find((c) => c.instanceId === instanceId);
    if (!hit) continue;
    picked = hit;
    patch[zone] = player[zone].filter((c) => c.instanceId !== instanceId);
  }
  if (!picked) return { error: "invalid_target" };
  const { commandHeld: _h, faceDown: _f, ...clean } = picked;
  const next = {
    ...clearPending(state, pending.phasePlayerId),
    ...updatePlayer(state, playerId, {
      ...player,
      ...patch,
      discard: [...player.discard, clean as CardInstance],
    }),
  };
  return {
    state: { ...next, pendingEffectChoice: undefined, activePlayer: pending.phasePlayerId },
    log: logFor(state, playerId, pending.sourceCardId, `${CHOKI_SCISSORS}:${instanceId}`),
  };
}

// ---------------------------------------------------------------------------
// RK-022 ライダーパス（常駐。起動は rules/permanentOperation.ts の activate_resident_operation）

export const RIDER_PASS_CARD = "rider_pass_card";
export const RIDER_PASS_UNIT = "rider_pass_unit";

/**
 * 出典: atwiki/page-128 — 自軍ラッシュフェイズに重ねたカードから1枚選び、本来の特徴に「DEN-O」を持つ自軍ユニットと
 * 置き換えてもよい（必要パワーと追加条件は満たすこと）。Q6: ラッシュフェイズ中なら何度でも使える。
 *
 * 追加条件のあるカードも、追加条件を満たせば置き換え先に選べる（効果のラッシュと同じ判定: rules/effectRush.ts planEffectRush。
 * R-RUSH-21「必要パワー確認 → 追加条件の実行 → 出す」。コマンドのホールドは不要）。置き換える場のユニット自身は、追加条件の素材に
 * 使えない（2026-11-30 利用者の判断。公式Q&Aなし。素材にすると置き換える相手が場からいなくなる）。常駐置き場のカードを使う追加条件
 * （SK-004）では、この常駐と置き換えて出すカードも素材にしない（この常駐を捨札にすると重ねたカードもすべて捨札になる）。
 * 母艦の代替・デンジ犬アイシー・合体は置き換えでは使わない（該当する重ねたカードが無い）。
 *
 * バトルエリアのユニットと置き換えるカードは、バトルエリアに出られなければ選べない。「自軍コマンドをNつホールドしなければ出られない」
 * （RK-104・RK-330 等）は、追加条件とは別にホールドする（rules/battleEntryInPlace.ts。2026-12-31 報告 ?s=cYk8XAjf）。リリース状態の
 * コマンドが要る数より多ければ、どれをホールドするか選ぶ。
 */
export const RIDER_PASS_MATERIAL = "rider_pass_material";
export const RIDER_PASS_DESTINATION = "rider_pass_destination";
export const RIDER_PASS_PAY_MODE = "rider_pass_pay_mode";
/** バトルエリアのユニットと置き換えるとき、出るためにホールドする自軍コマンドを選ぶ。 */
export const RIDER_PASS_ENTRY_HOLD = "rider_pass_entry_hold";

type SwapPlan =
  | { kind: "none"; opponentDraw?: boolean }
  | { kind: "hold"; ids: string[]; needed: number }
  | { kind: "up" | "down" | "extended"; ids: string[]; needed: number; destinationChoice: boolean; powerAlternative?: boolean };

/** 置き換える場のユニット unitId を場から除いた仮の状態（追加条件の判定・素材の候補用）。 */
function withoutFieldUnit(state: GameState, playerId: PlayerId, unitId: string): GameState {
  const player = state.players[playerId];
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      rush: player.rush.filter((c) => c.instanceId !== unitId),
      battle: player.battle.filter((c) => c.instanceId !== unitId),
    }),
  };
}

/** 追加条件の素材の候補（置き換えるユニット・この常駐・置き換えて出すカードは除く）。 */
function swapMaterialIds(
  state: GameState,
  playerId: PlayerId,
  op: CardInstance,
  unitId: string,
  card: CardInstance,
  plan: "up" | "down" | "extended",
): string[] {
  const owner = withoutFieldUnit(state, playerId, unitId).players[playerId];
  const ids =
    plan === "extended"
      ? collectExtendedZordMaterials(owner, state.definitions, card.cardId, card.instanceId).map((m) => m.card.instanceId)
      : (plan === "down"
          ? collectZordDownMaterials(owner, state.definitions, card.cardId, card.instanceId)
          : collectZordMaterials(owner, state.definitions, card.cardId, card.instanceId)
        ).map((c) => c.instanceId);
  const excluded = new Set([unitId, op.instanceId, card.instanceId]);
  return ids.filter((id) => !excluded.has(id));
}

/** 重ねたカード card を unitId と置き換えるときに満たす追加条件。置き換えられない（unitId のいるエリアに出られない）なら null。 */
function swapPlan(state: GameState, playerId: PlayerId, op: CardInstance, unitId: string, card: CardInstance): SwapPlan | null {
  const plan = swapConditionPlan(state, playerId, op, unitId, card);
  if (!plan || !state.players[playerId].battle.some((c) => c.instanceId === unitId)) return plan;
  const enters = (after: GameState | null) => after !== null && canEnterBattleInPlaceOf(after, playerId, unitId, card);
  if (plan.kind === "none") return enters(state) ? plan : null;
  if (plan.kind === "hold") return enters(holdCommands(state, playerId, plan.ids.slice(0, plan.needed))) ? plan : null;
  // 素材を送った後の盤面で見る（素材が場を離れると、出られるか・ホールドの数が変わることがある）。
  const meta: SwapMeta = { unitId, cardInstanceId: card.instanceId, plan: plan.kind, needed: plan.needed, chosen: [] };
  const ids = plan.needed === 1 ? plan.ids.filter((id) => enters(paySwapCondition(state, playerId, op, null, { ...meta, chosen: [id] }))) : enters(state) ? plan.ids : [];
  if (ids.length >= plan.needed) return { ...plan, ids };
  return plan.powerAlternative && enters(state) ? { kind: "none" } : null;
}

function holdCommands(state: GameState, playerId: PlayerId, ids: string[]): GameState {
  const player = state.players[playerId];
  return { ...state, ...updatePlayer(state, playerId, { ...player, command: player.command.map((c) => (ids.includes(c.instanceId) ? { ...c, commandHeld: true } : c)) }) };
}

function swapConditionPlan(state: GameState, playerId: PlayerId, op: CardInstance, unitId: string, card: CardInstance): SwapPlan | null {
  const def = getDefinition(state.definitions, card.cardId);
  if (def?.type !== "unit") return null;
  const plan = planEffectRush(withoutFieldUnit(state, playerId, unitId), playerId, card, true);
  if (!plan || plan.kind === "fusion") return null;
  if (plan.kind === "none") return plan;
  if (plan.kind === "hold") return plan.holdIds.length >= plan.needed ? { kind: "hold", ids: plan.holdIds, needed: plan.needed } : null;
  const ids = swapMaterialIds(state, playerId, op, unitId, card, plan.kind);
  const powerAlternative = plan.kind === "down" && "powerAlternative" in plan && !!plan.powerAlternative;
  if (ids.length < plan.needed) return powerAlternative ? { kind: "none" } : null;
  return {
    kind: plan.kind,
    ids,
    needed: plan.needed,
    destinationChoice: "destinationChoice" in plan && !!plan.destinationChoice,
    ...(powerAlternative ? { powerAlternative: true } : {}),
  };
}

function stackedCard(op: CardInstance, instanceId: string): CardInstance | undefined {
  return op.stackedCards?.find((c) => c.instanceId === instanceId);
}

/** 置き換えに使える重ねたカード（unitId を省くと、置き換えられる場のユニットがどれか1体でもあるもの）。 */
function riderPassCardIds(state: GameState, playerId: PlayerId, op: CardInstance, unitId?: string): string[] {
  const feature = swapResidentFeature(op.cardId);
  const units = unitId !== undefined ? [unitId] : feature ? riderPassUnitIds(state, playerId, feature) : [];
  return (op.stackedCards ?? [])
    .filter((c) => units.some((u) => swapPlan(state, playerId, op, u, c) !== null))
    .map((c) => c.instanceId);
}

/**
 * 本来の特徴に feature を持つ自軍ユニット。RK-080 超変身（「アマダム」）・RK-082 オルタフォース（「賢者の石」）も
 * 同じ置き換えの文言（rules/rk/rk4UnitEffects.ts swapResidentFeature）。
 */
function riderPassUnitIds(state: GameState, playerId: PlayerId, feature: string): string[] {
  // ビークルはユニットではない（2026-12-14、選択画面まで届かなかったカードのコード確認で見つかった。rules/unitNow.ts）。
  return fieldUnitsNow(state, playerId)
    .filter((c) => (getDefinition(state.definitions, c.cardId)?.features ?? []).includes(feature))
    .map((c) => c.instanceId);
}

/** 重ねたカードのどれかと置き換えられる場のユニット。 */
function swappableUnitIds(state: GameState, playerId: PlayerId, op: CardInstance, feature: string): string[] {
  return riderPassUnitIds(state, playerId, feature).filter((u) => riderPassCardIds(state, playerId, op, u).length > 0);
}

export function canActivateRiderPass(state: GameState, playerId: PlayerId, op: CardInstance): boolean {
  const feature = swapResidentFeature(op.cardId);
  if (!feature || state.phase !== "rush" || state.activePlayer !== playerId) return false;
  return swappableUnitIds(state, playerId, op, feature).length > 0;
}

/** 起動の合法手に並べる、置き換える場のユニット（起動できないなら空）。 */
export function riderPassTargetIds(state: GameState, playerId: PlayerId, op: CardInstance): string[] {
  const feature = swapResidentFeature(op.cardId);
  if (!feature || !canActivateRiderPass(state, playerId, op)) return [];
  return swappableUnitIds(state, playerId, op, feature);
}

/** 置き換えるユニット（unitId）が決まったところで、重ねたカードから置き換えるカードを選ぶ。 */
function openRiderPassCardChoice(state: GameState, playerId: PlayerId, op: CardInstance, unitId: string, phasePlayerId: PlayerId): GameState {
  return openEffectChoice(state, {
    playerId,
    effectId: RIDER_PASS_CARD,
    sourceCardId: op.cardId,
    sourceInstanceId: op.instanceId,
    kind: "scry_keep_one",
    phasePlayerId,
    validInstanceIds: riderPassCardIds(state, playerId, op, unitId),
    viewedInstanceIds: (op.stackedCards ?? []).map((c) => c.instanceId),
    selectCount: 1,
    optional: true,
    // 置き換える場のユニット（選んだもの）。
    selectedInstanceIds: [unitId],
  });
}

/**
 * 起動: 先に置き換える場のユニットを選び、次に重ねたカードを選ぶ（2026-11-05 利用者の要望。以前は重ねたカードが先）。
 * unitId（合法手の targetInstanceId）があればユニットの選択を飛ばす。選べないユニットなら null。
 */
export function beginRiderPass(state: GameState, playerId: PlayerId, op: CardInstance, unitId?: string): GameState | null {
  const feature = swapResidentFeature(op.cardId);
  const units = feature ? swappableUnitIds(state, playerId, op, feature) : [];
  if (!feature || units.length === 0) return state;
  if (unitId !== undefined) {
    return units.includes(unitId) ? openRiderPassCardChoice(state, playerId, op, unitId, playerId) : null;
  }
  return openEffectChoice(state, {
    playerId,
    effectId: RIDER_PASS_UNIT,
    sourceCardId: op.cardId,
    sourceInstanceId: op.instanceId,
    kind: "select_unit",
    phasePlayerId: playerId,
    validInstanceIds: units,
    selectCount: 1,
    optional: true,
  });
}

type SwapMeta = NonNullable<GameState["pendingEffectChoice"]>["riderPassMeta"] & {};

/** 素材の選択の種類（手札・パワー・コマンドのカードを使う追加条件では、そのゾーンのカードを選ぶ）。 */
function swapMaterialKind(player: PlayerState, ids: string[]): "select_unit" | "select_hand" | "select_power" | "select_command" {
  const all = (zone: "hand" | "power" | "command") => ids.length > 0 && ids.every((id) => player[zone].some((c) => c.instanceId === id));
  if (all("hand")) return "select_hand";
  if (all("power")) return "select_power";
  if (all("command")) return "select_command";
  return "select_unit";
}

function openSwapChoice(
  state: GameState,
  playerId: PlayerId,
  op: CardInstance,
  phasePlayerId: PlayerId,
  meta: SwapMeta,
  effectId: string,
  kind: "select_unit" | "select_hand" | "select_power" | "select_command" | "confirm",
  ids: string[],
): GameState {
  return openEffectChoice(state, {
    playerId,
    effectId,
    sourceCardId: op.cardId,
    sourceInstanceId: op.instanceId,
    kind,
    phasePlayerId,
    validInstanceIds: ids,
    selectCount: 1,
    // 追加条件の素材（SK-004 クウガUF の常駐4枚など）は、残りの枚数をまとめて選ぶ。
    ...(effectId === RIDER_PASS_MATERIAL ? { multiPick: { limit: meta.needed - meta.chosen.length } } : {}),
    ...(effectId === RIDER_PASS_ENTRY_HOLD ? { multiPick: { limit: (meta.entryNeeded ?? 0) - (meta.entryHolds?.length ?? 0) } } : {}),
    optional: true,
    riderPassMeta: meta,
  });
}

/** 今の素材の候補（選んだものを除く）。 */
function currentSwapMaterials(state: GameState, playerId: PlayerId, op: CardInstance, meta: SwapMeta): string[] {
  const card = stackedCard(op, meta.cardInstanceId);
  if (!card) return [];
  const plan = swapPlan(state, playerId, op, meta.unitId, card);
  const ids = plan && plan.kind !== "none" && plan.kind === meta.plan ? plan.ids : [];
  return ids.filter((id) => !meta.chosen.includes(id));
}

/** 追加条件の素材を選ぶ（残りが候補の数ちょうどなら自動）。満たせなくなったら置き換えない。 */
function proceedSwapMaterials(state: GameState, playerId: PlayerId, op: CardInstance, phasePlayerId: PlayerId, meta: SwapMeta): GameState {
  const remaining = meta.needed - meta.chosen.length;
  if (remaining <= 0) return executeSwap(state, playerId, op, phasePlayerId, meta);
  const ids = currentSwapMaterials(state, playerId, op, meta);
  if (ids.length < remaining) return state;
  if (ids.length === remaining) return executeSwap(state, playerId, op, phasePlayerId, { ...meta, chosen: [...meta.chosen, ...ids] });
  return openSwapChoice(state, playerId, op, phasePlayerId, meta, RIDER_PASS_MATERIAL, swapMaterialKind(state.players[playerId], ids), ids);
}

/**
 * 追加条件の素材が決まったところで、バトルエリアに出るためのホールド（先に、どのコマンドをホールドするか選ぶ）→ 追加条件の実行 → 置き換え。
 * 選び終えるまでは何も払わないので、途中で見送れば元のまま。
 */
function executeSwap(state: GameState, playerId: PlayerId, op: CardInstance, phasePlayerId: PlayerId, meta: SwapMeta): GameState {
  const card = stackedCard(op, meta.cardInstanceId);
  const paid = card && paySwapCondition(state, playerId, op, phasePlayerId, meta);
  const cost = card && paid ? entryCostInPlaceOf(paid, playerId, meta.unitId, card) : null;
  const currentOp = paid?.players[playerId].operation.find((c) => c.instanceId === op.instanceId);
  if (!paid || !cost || !currentOp) return state;
  const chosen = meta.entryHolds ?? [];
  const rest = cost.holds.length - chosen.length;
  const ids = paid.players[playerId].command.filter((c) => !c.commandHeld && !chosen.includes(c.instanceId)).map((c) => c.instanceId);
  if (rest > 0 && ids.length > rest) {
    return openSwapChoice(state, playerId, op, phasePlayerId, { ...meta, entryNeeded: cost.holds.length }, RIDER_PASS_ENTRY_HOLD, "select_command", ids);
  }
  const holds = rest > 0 ? [...chosen, ...ids] : chosen;
  const entered = { ...paid, ...updatePlayer(paid, playerId, applyEntryCost(paid.players[playerId], { ...cost, holds })) };
  return performSwap(entered, playerId, currentOp, meta.unitId, meta.cardInstanceId) ?? state;
}

/** 選んだ素材で追加条件を実行した盤面。実行できなければ null。phasePlayerId が null なら、出られるかを見るための仮の盤面（場を離れたときの効果は処理しない）。 */
function paySwapCondition(state: GameState, playerId: PlayerId, op: CardInstance, phasePlayerId: PlayerId | null, meta: SwapMeta): GameState | null {
  const owner = state.players[playerId];
  const card = stackedCard(op, meta.cardInstanceId);
  if (!card) return null;
  // 追加条件「相手は1枚ドローする」。
  if (meta.plan === "opponent_draw") return applyOpponentDrawCost(state, playerId);
  if (meta.plan === "none") return state;
  let applied: PlayerState | null;
  if (meta.plan === "hold") {
    applied = { ...owner, command: owner.command.map((c) => (meta.chosen.includes(c.instanceId) ? { ...c, commandHeld: true } : c)) };
  } else if (meta.plan === "extended") {
    applied = applyExtendedZordPayment(owner, state.definitions, card.cardId, card.instanceId, meta.chosen);
  } else if (meta.plan === "down") {
    applied = applyMultipleZordDownMaterials(owner, state.definitions, card.cardId, card.instanceId, meta.chosen, meta.destination ?? "discard");
  } else {
    applied = applyMultipleFieldZordMaterials(owner, state.definitions, card.cardId, card.instanceId, meta.chosen, meta.destination ?? "discard");
  }
  if (!applied) return null;
  // 置き換えはラッシュ（atwiki/page-1413）。「この追加条件で捨札にしたカード」（SK-004【凄まじき戦士】等）・RS-203【デウス遺伝子】の記録
  // （効果のラッシュ rules/effectRush.ts と同じ。2026-12-16 クウガUF の不具合報告の横展開）。
  const recorded = meta.plan === "hold" ? applied : recordEffectZordMaterials(state, owner, applied, card, meta.chosen);
  let paid: GameState = { ...state, ...updatePlayer(state, playerId, recorded) };
  if (meta.plan !== "hold") {
    const discardedCardIds = meta.chosen.map((id) => applied!.discard.find((c) => c.instanceId === id)?.cardId).filter((id): id is string => !!id);
    paid = applyDeusGeneOnRush(paid, playerId, card.cardId, discardedCardIds);
    // 追加条件で場から送ったユニットの「ユニットでなくなるとき」（RS-580 等。rules/fieldLeaveQueue.ts）。
    if (phasePlayerId !== null) paid = emitMaterialsLeftField(state, paid, playerId, phasePlayerId, [meta.unitId]);
  }
  return paid;
}

/** 追加条件の手続きを始める（重ねたカードを選んだ後）。 */
function startSwapCondition(
  state: GameState,
  playerId: PlayerId,
  op: CardInstance,
  unitId: string,
  cardInstanceId: string,
  phasePlayerId: PlayerId,
): GameState | null {
  const card = stackedCard(op, cardInstanceId);
  const plan = card ? swapPlan(state, playerId, op, unitId, card) : null;
  if (!plan) return null;
  if (plan.kind === "none") {
    return executeSwap(state, playerId, op, phasePlayerId, { unitId, cardInstanceId, plan: plan.opponentDraw ? "opponent_draw" : "none", needed: 0, chosen: [] });
  }
  const meta: SwapMeta = { unitId, cardInstanceId, plan: plan.kind, needed: plan.needed, chosen: [] };
  if (plan.kind === "hold") return proceedSwapMaterials(state, playerId, op, phasePlayerId, meta);
  if (plan.powerAlternative) {
    // 必要パワー「－」で必要パワーも満たしている: 追加条件を使うかを選ぶ（効果のラッシュと同じ。rules/effectRush.ts EFFECT_RUSH_PAY_MODE）。
    return openSwapChoice(state, playerId, op, phasePlayerId, meta, RIDER_PASS_PAY_MODE, "confirm", [PAY_MODE_ZORD_DOWN, PAY_MODE_POWER]);
  }
  return beginSwapMaterials(state, playerId, op, phasePlayerId, meta, plan.destinationChoice);
}

/** 送り先（コマンドゾーンか捨札）を選んでから素材を選ぶ。ルール: R-ADD-04 — 空きが無ければ捨札。 */
function beginSwapMaterials(state: GameState, playerId: PlayerId, op: CardInstance, phasePlayerId: PlayerId, meta: SwapMeta, destinationChoice: boolean): GameState {
  if (destinationChoice) {
    if (state.players[playerId].command.length >= COMMAND_ZONE_MAX) {
      return proceedSwapMaterials(state, playerId, op, phasePlayerId, { ...meta, destination: "discard" });
    }
    return openSwapChoice(state, playerId, op, phasePlayerId, meta, RIDER_PASS_DESTINATION, "confirm", ["command", "discard"]);
  }
  return proceedSwapMaterials(state, playerId, op, phasePlayerId, meta);
}

/**
 * 置き換え: 重ねたカードがユニットの位置と状態（ホールド・ライド等）を引き継ぎ、置き換えたユニットのカードは
 * ライダーパスに重ねる（Q2/Q4: ライド状態は維持。R-REPL-04）。エリアに出たカードは「ラッシュ」扱い（Q3/Q5。
 * core/applyAction.ts の settleEffectRushes が処理する）。
 */
function performSwap(state: GameState, playerId: PlayerId, op: CardInstance, unitId: string, passCardId: string): GameState | null {
  const player = state.players[playerId];
  const passCard = stackedCard(op, passCardId);
  if (!passCard) return null;
  let replaced: CardInstance | undefined;
  const swap = (cards: CardInstance[]) =>
    cards.map((c) => {
      if (c.instanceId !== unitId) return c;
      replaced = c;
      const { stackedCards: _s, faceDown: _f, ...incoming } = passCard;
      return {
        ...incoming,
        ...(entersHeldInPlaceOf(state, c, passCard) ? { commandHeld: true } : {}),
        ...(c.mountedOnInstanceId ? { mountedOnInstanceId: c.mountedOnInstanceId } : {}),
      } as CardInstance;
    });
  const rush = swap(player.rush);
  const battle = swap(player.battle);
  if (!replaced) return null;
  const replacedCard = { instanceId: replaced.instanceId, cardId: replaced.cardId } as CardInstance;
  // 置き換えたユニットはユニットでなくなるので、その下に重ねていたカード（RK-013 Jパワー等）は捨札になる（grnrngr/faq-rider-1 RK-022 Q1）。
  const freed = (replaced.stackedCards ?? []).map((c) => ({ instanceId: c.instanceId, cardId: c.cardId }) as CardInstance);
  const operation = player.operation.map((c) =>
    c.instanceId === op.instanceId
      ? { ...c, stackedCards: [...(c.stackedCards ?? []).filter((x) => x.instanceId !== passCard.instanceId), replacedCard] }
      : c,
  );
  // 重ねたカードはこのターンに一度ラッシュされて場を離れていても、置き換えで出るたびに新しくラッシュされたユニット
  // （R-REPL-04。場を離れたカードは別のユニット: rules/turnModifiers.ts markRushedThisTurn）。「ラッシュ済み」の印を外して settleEffectRushes に
  // ラッシュとして扱わせる（同じ2枚を何度も入れ替えたとき、2回目以降に RS-299 VRVマスター等が発動しなかった）。
  const swapped = clearTurnRestrictionModifiersForInstance(
    { ...player, rush, battle, operation, discard: [...player.discard, ...freed] },
    passCard.instanceId,
    [RESTRICTION_IDS.RUSHED_THIS_TURN],
  );
  const next = { ...state, ...updatePlayer(state, playerId, swapped) };
  return { ...next, log: [...next.log, logFor(state, playerId, op.cardId, `${RIDER_PASS_UNIT}:${replaced.cardId}->${passCard.cardId}`)] };
}

function resolveRiderPass(state: GameState, playerId: PlayerId, instanceId: string): ChoiceOutcome {
  const pending = state.pendingEffectChoice!;
  if (!pending.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };
  const op = state.players[playerId].operation.find((c) => c.instanceId === pending.sourceInstanceId);
  if (!op) return { error: "invalid_target" };
  const cleared = clearPending(state, pending.phasePlayerId);
  if (pending.effectId === RIDER_PASS_UNIT) {
    return { state: openRiderPassCardChoice(cleared, playerId, op, instanceId, pending.phasePlayerId) };
  }
  if (pending.effectId === RIDER_PASS_CARD) {
    const unitId = pending.selectedInstanceIds?.[0];
    if (!unitId) return { error: "invalid_target" };
    const next = startSwapCondition(cleared, playerId, op, unitId, instanceId, pending.phasePlayerId);
    return next ? { state: next } : { error: "invalid_target" };
  }
  const meta = pending.riderPassMeta;
  if (!meta) return { error: "invalid_target" };
  if (pending.effectId === RIDER_PASS_PAY_MODE) {
    if (instanceId === PAY_MODE_POWER) {
      // 追加条件を使わず、必要パワーを満たして置き換える。
      return { state: executeSwap(cleared, playerId, op, pending.phasePlayerId, { ...meta, plan: "none", needed: 0, chosen: [] }) };
    }
    const card = stackedCard(op, meta.cardInstanceId);
    const plan = card ? swapPlan(cleared, playerId, op, meta.unitId, card) : null;
    return { state: beginSwapMaterials(cleared, playerId, op, pending.phasePlayerId, meta, plan?.kind === "down" && plan.destinationChoice) };
  }
  if (pending.effectId === RIDER_PASS_DESTINATION) {
    if (instanceId !== "command" && instanceId !== "discard") return { error: "invalid_target" };
    return { state: proceedSwapMaterials(cleared, playerId, op, pending.phasePlayerId, { ...meta, destination: instanceId }) };
  }
  if (pending.effectId === RIDER_PASS_ENTRY_HOLD) {
    return { state: executeSwap(cleared, playerId, op, pending.phasePlayerId, { ...meta, entryHolds: [...(meta.entryHolds ?? []), instanceId] }) };
  }
  // RIDER_PASS_MATERIAL
  return { state: proceedSwapMaterials(cleared, playerId, op, pending.phasePlayerId, { ...meta, chosen: [...meta.chosen, instanceId] }) };
}

// ---------------------------------------------------------------------------
// 登録

type ChoiceResolver = (state: GameState, playerId: PlayerId, instanceId: string) => ChoiceOutcome;

const CHOICE_RESOLVERS: Record<string, ChoiceResolver> = {
  [BLAY_SHOW]: resolveBlayRouzer,
  [BLAY_HOLD]: resolveBlayRouzer,
  [BLAY_DESTROY]: resolveBlayRouzer,
  [ELECTRO_BEAM_PICK]: resolveElectroBeam,
  [DENSHA_GIRI]: resolveDenshaGiri,
  [DRAGON_HARLEY]: resolveDragonHarleyPick,
  [RIDER_PASS_CARD]: resolveRiderPass,
  [RIDER_PASS_UNIT]: resolveRiderPass,
  [RIDER_PASS_MATERIAL]: resolveRiderPass,
  [RIDER_PASS_DESTINATION]: resolveRiderPass,
  [RIDER_PASS_PAY_MODE]: resolveRiderPass,
  [RIDER_PASS_ENTRY_HOLD]: resolveRiderPass,
  [ABARENOH_FROM_HAND]: resolveAbarenohFromHand,
  [CHOKI_SCISSORS]: resolveChokiScissors,
  [WILD_CYCLONE]: resolveWildCyclone,
  [DRAGON_SOUL]: resolveDragonSoul,
  [KIRYOKU_HOLD]: resolveKiryoku,
  [KIRYOKU_DESTROY]: resolveKiryoku,
  [WANPA_POT]: resolveWanpaPot,
  [OROCHI_DIVE]: resolveOrochiDive,
  [ADDRESS_BOOK]: resolveAddressBook,
  [DENEB_CANDY]: resolveDenebCandy,
  [DENEB_CANDY_LOOK]: resolveDenebCandy,
  [COUNTER_STRIKE]: resolveCounterStrike,
  [SENBON_RETURN]: resolveSenbonKnock,
  [SENBON_BOTTOM]: resolveSenbonKnock,
  [IMAGIN_DISCARD_EFFECT]: resolveImaginPower,
  [IMAGIN_TENKOMORI_EFFECT]: resolveImaginPower,
  [IMAGIN_URATAROS_SEND]: resolveImaginSubChoice,
  [IMAGIN_RYUTAROS_DESTROY]: resolveImaginSubChoice,
};
// XG6-044【カウンターストライク】: SR-006【超忍法・分身魔球】で、オモテにする前に手札のカードと差し替えられる（rules/promo/promoRegistry.ts）。
swapsBeforeResolve(CHOICE_RESOLVERS, COUNTER_STRIKE, 1);

/** このモジュールが開いた選択なら解決する。 */
export function tryResolveErrataChoice(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): ChoiceOutcome | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.playerId !== playerId) return null;
  const resolver = CHOICE_RESOLVERS[pending.effectId];
  if (!resolver) return null;
  return resolver(state, playerId, instanceId);
}

export function isErrataChoiceEffect(effectId: string): boolean {
  return effectId in CHOICE_RESOLVERS;
}

/** 「好きな数」選んで確定できる選択（confirm_effect_choice を出す）。 */
const CONFIRMABLE_CHOICES = new Set([SENBON_RETURN, WANPA_POT, WILD_CYCLONE]);

export function isErrataConfirmableChoice(effectId: string): boolean {
  return CONFIRMABLE_CHOICES.has(effectId);
}

/** 任意の選択をしない（skip_effect_choice）。続きのある効果だけ扱う。 */
export function trySkipErrataChoice(state: GameState, playerId: PlayerId): ChoiceOutcome | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.playerId !== playerId || !pending.optional) return null;
  if (pending.effectId === DENEB_CANDY_LOOK) {
    return { state: continueDenebCandy(state, pending) };
  }
  if (pending.effectId === OROCHI_DIVE) {
    return {
      state: openOrochiDive(
        clearPending(state, pending.phasePlayerId),
        playerId,
        pending.viewedInstanceIds ?? [],
      ),
    };
  }
  return null;
}

/** 確定（confirm_effect_choice）。 */
export function tryConfirmErrataChoice(state: GameState, playerId: PlayerId): ChoiceOutcome | null {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.playerId !== playerId) return null;
  if (pending.effectId === DENEB_CANDY_LOOK) return lookDenebCandy(state, playerId);
  if (pending.effectId === SENBON_RETURN) {
    return finishSenbonReturn(state, pending, pending.selectedInstanceIds ?? []);
  }
  if (pending.effectId === WANPA_POT) {
    return finishWanpaPot(state, pending, pending.selectedInstanceIds ?? []);
  }
  if (pending.effectId === WILD_CYCLONE) {
    return finishWildCyclone(state, pending, pending.selectedInstanceIds ?? []);
  }
  return null;
}

/** DSL grant_keyword（`cardId::effectId`）からの起点。対象外なら null。 */
export function tryErrataCardEffect(
  state: GameState,
  ctx: GrantKeywordContext,
  _keyword: string,
): GrantKeywordResult | null {
  const id = `${ctx.sourceCardId}::${ctx.effectId}`;
  switch (id) {
    // ルール: R-ERR-RK168 — 本体の処理は進入時のイマジン効果（openImaginPowerChoice）。ここでは何もしない。
    case "RK-168::tenkomoridaze":
      return { state, detail: "tenkomoridaze" };
    case "XG1-048::ereki_hikari": {
      const next = beginElectroBeam(state, ctx);
      return next ? { state: next, detail: ELECTRO_BEAM_PICK } : { state, detail: `${ELECTRO_BEAM_PICK}:no_targets` };
    }
    case "XG4-023::choninpo_noku": {
      const next = beginSenbonKnock(state, ctx);
      return next ? { state: next, detail: SENBON_RETURN } : { state, detail: `${SENBON_RETURN}:no_commands` };
    }
    case "XG6-044::kauntasutoraiku": {
      const next = beginCounterStrike(state, ctx);
      return next ? { state: next, detail: COUNTER_STRIKE } : { state, detail: `${COUNTER_STRIKE}:no_deck` };
    }
    case "RS-349::deck_to_hand": {
      const next = beginAddressBook(state, ctx);
      // 選べるカードがなくても山札を見る窓を開く（rules/deckLook.ts）。
      return next ? { state: next, detail: ADDRESS_BOOK } : { state: openDeckLookShuffled(state, lookCtx(ctx), ctx.sourceCardId), detail: `${ADDRESS_BOOK}:no_targets` };
    }
    case "RK-146::denebukyandei": {
      const next = openDenebCandyFor(
        state,
        {
          sourceCardId: ctx.sourceCardId,
          sourceInstanceId: ctx.triggerSourceInstanceId,
          phasePlayerId: ctx.phasePlayerId,
        },
        [opponent(ctx.playerId), ctx.playerId],
      );
      return { state: next, detail: DENEB_CANDY };
    }
    case "XG4-004::wanpano": {
      return { state: beginWanpaPot(state, ctx), detail: WANPA_POT };
    }
    case "XG2-014::chikara_chikara": {
      const next = beginKiryoku(state, ctx);
      return next ? { state: next, detail: KIRYOKU_HOLD } : { state, detail: `${KIRYOKU_HOLD}:no_commands` };
    }
    case "XG1-029::no": {
      const next = beginDragonSoul(state, ctx);
      return next ? { state: next, detail: DRAGON_SOUL } : { state, detail: `${DRAGON_SOUL}:no_targets` };
    }
    case "XG1-062::wairudosaikuron": {
      const next = beginWildCyclone(state, ctx);
      return next ? { state: next, detail: WILD_CYCLONE } : { state, detail: `${WILD_CYCLONE}:unmet` };
    }
    case "RK-140::zan_ri": {
      const next = beginDenshaGiri(state, ctx);
      return next ? { state: next, detail: DENSHA_GIRI } : { state, detail: `${DENSHA_GIRI}:unmet` };
    }
    case "RK-334::zan_ri":
      return { state: applyDenshaGiri2nd(state, ctx), detail: "densha_giri_sp2" };
    // XG1-028 の起動効果は fieldActivatedAbilities、RS-288【ドラゴンハーレー】はターン終了時処理で扱う。
    case "XG1-028::abarenoninarikakedakara":
    case "RS-288::doragonhare":
      return { state, detail: ctx.effectId };
    case "XG6-015::baku_chokichokishizasu": {
      const next = beginChokiScissors(state, ctx);
      return next ? { state: next, detail: CHOKI_SCISSORS } : { state, detail: `${CHOKI_SCISSORS}:none` };
    }
    case "RK-125::bureirauza": {
      const next = beginBlayRouzer(state, ctx);
      return next ? { state: next, detail: BLAY_SHOW } : { state, detail: `${BLAY_SHOW}:unmet` };
    }
    default:
      return null;
  }
}
