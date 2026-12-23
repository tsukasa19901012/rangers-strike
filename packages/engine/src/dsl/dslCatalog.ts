import type {
  EffectCondition,
  EffectDefinition,
  EffectPrimitive,
  EffectTrigger,
  OperationTiming,
} from "@rangers-strike/cards/dsl/types";
import {
  getCardEffect,
  getEnterBattleNamedEffect,
  getWiredEnterBattleEffect,
  getWiredOnAttackEffect,
  getWiredOnRushEffect,
  IMPLEMENTED_NC_EFFECT_IDS,
  isOperationImplemented,
} from "@rangers-strike/cards";
import { isAttackHoldSelfEffect } from "../rules/attackHoldBonus";
import type { GameState, PlayerId } from "../types/game";
import { getCardDslDocument } from "./effectLookup";
import { SUPPORTED_GRANT_KEYWORDS } from "./grantKeyword";
import { collectTargetInstanceIds, augmentChooseValidSelector } from "./targetSelectors";

export function getCardDocument(cardId: string) {
  return getCardDslDocument(cardId);
}

export function getDslOperationEffect(
  cardId: string,
  timing: OperationTiming = "rush",
): EffectDefinition | undefined {
  const doc = getCardDocument(cardId);
  if (doc?.implementation?.handler !== "interpreter") return undefined;
  return doc.effects?.find(
    (effect) =>
      effect.trigger.type === "operation" &&
      effect.trigger.timing === timing,
  );
}

/** while_in_field + resident 等、ラッシュ発動時に常駐置き場へ置く DSL オペ。 */
export function isDslPermanentOperation(cardId: string): boolean {
  const doc = getCardDocument(cardId);
  if (!doc || doc.type !== "operation") return false;
  if (doc.implementation?.handler !== "interpreter") return false;

  if (doc.text?.includes("※常駐")) return true;
  if (doc.unnamedRules?.some((rule) => rule.rule === "resident")) return true;
  if (getDslOperationEffect(cardId, "resident")) return true;

  for (const effect of doc.effects ?? []) {
    if (effect.trigger.type !== "while_in_field") continue;
    if (
      effect.effects.some(
        (primitive) =>
          primitive.type === "grant_keyword" && primitive.keyword === "resident",
      )
    ) {
      return true;
    }
  }
  return false;
}

function isSupportedPrimitive(primitive: EffectPrimitive): boolean {
  switch (primitive.type) {
    case "draw":
    case "move":
    case "modify_bp":
    case "modify_sp":
    case "discard":
    case "deal_damage":
    case "hold_command":
    case "cancel_damage":
      return true;
    case "grant_keyword":
      if (primitive.keyword.startsWith("note_card::")) return false;
      return (
        SUPPORTED_GRANT_KEYWORDS.has(primitive.keyword) ||
        primitive.keyword.startsWith("effect_") ||
        primitive.keyword.startsWith("runtime_") ||
        primitive.duration === "permanent" ||
        primitive.duration === "turn"
      );
    case "enqueue_trigger":
      return typeof primitive.effectId === "string" && primitive.effectId.length > 0;
    case "interpret_effect":
      return true;
    case "choose":
      return primitive.then.every(isSupportedPrimitive);
    case "fallback_handler":
      return false;
    default:
      return false;
  }
}

export function isDslInterpretableEffect(effect: EffectDefinition): boolean {
  if (effect.effects.some((p) => p.type === "fallback_handler")) return false;
  return effect.effects.every(isSupportedPrimitive);
}

const LEGACY_NC_EFFECT_IDS = new Set<string>(IMPLEMENTED_NC_EFFECT_IDS);

const LEGEND2_ENTER_BATTLE_EFFECT_IDS = new Set([
  "mane_hurricane",
  "ruin_excavation",
  "phantom_illusion",
  "sky_magic_slash",
]);

export function dslOperationOpensChoose(effect: EffectDefinition): boolean {
  const first = effect.effects[0];
  return first?.type === "choose";
}

function dslTriggeredOpensUnitChoose(effect: EffectDefinition): boolean {
  return effect.effects.some(
    (p) => p.type === "choose" && p.kind === "select_unit",
  );
}

/** TS 専用ハンドラがある wired トリガーは DSL スタブよりネイティブ解決を優先する。 */
/**
 * 「これが自軍パワーゾーンでオモテ向きになっている間」「これが自分の手札にある間」等、エリアの外にある間だけ働く効果。
 * エリアのユニット自身の誘発（バトルエリアに出たとき・NC・撃破されたとき等）としては発動しない
 * （2026-12-18 報告: モモタロス（PK-007）がラッシュエリアからバトルエリアに出たとき、パワーゾーンにある間の
 * 【最初からクライマックスだぜ】を使ったことになっていた）。これらはそれぞれのゾーンの処理（rules/riderKickEffects.ts 等）で扱う。
 */
export const OFF_FIELD_WHILE_EFFECT_TEXT =
  /^(?:【[^】]*】\s*)?これが(?:自軍|敵軍|自分の|相手の)?(?:パワーゾーン|手札|捨札|コマンドゾーン|山札|除外)[^。]*?(?:ある間|いる間)/;

export function isOffFieldWhileEffect(effect: Pick<EffectDefinition, "text">): boolean {
  return OFF_FIELD_WHILE_EFFECT_TEXT.test((effect.text ?? "").normalize("NFKC").trim());
}

export function shouldUseDslTriggeredEffect(
  cardId: string,
  effect: EffectDefinition,
  triggerType: EffectTrigger["type"],
): boolean {
  if (!isDslInterpretableEffect(effect)) return false;
  if (isOffFieldWhileEffect(effect)) return false;
  if (effect.effects.some((p) => p.type === "interpret_effect")) return true;
  if (dslTriggeredOpensUnitChoose(effect)) return true;

  if (triggerType === "on_rush") {
    const wired = getWiredOnRushEffect(cardId);
    if (wired && wired.effectId === effect.id) return false;
  }

  if (triggerType === "enter_battle") {
    const wired = getWiredEnterBattleEffect(cardId);
    if (wired && wired.effectId === effect.id) return false;
    const named = getEnterBattleNamedEffect(cardId);
    if (named?.effectId === effect.id && LEGEND2_ENTER_BATTLE_EFFECT_IDS.has(named.effectId)) {
      return false;
    }
  }

  if (triggerType === "on_attack") {
    // 「アタックするとき、自軍コマンドを好きな数ホールド…」は rules/attackHoldBonus のホールド数選択で扱う。
    if (isAttackHoldSelfEffect(cardId, effect.id)) return false;
    const wired = getWiredOnAttackEffect(cardId);
    if (wired && wired.effectId === effect.id) return false;
  }

  if (triggerType === "nc" && LEGACY_NC_EFFECT_IDS.has(effect.id)) {
    return false;
  }

  // 「自軍ユニットが撃破されたとき（かわりに…）」の置き換えは離場の応答（pendingLeave）で扱い、
  // これ自身が撃破されたときの誘発ではない（RS-324【ジルマ・マジュナ】: rules/legend1/set5NamedEffects.ts）。
  if (triggerType === "on_destroy" && NAMED_LEAVE_REPLACEMENT_EFFECTS.has(`${cardId}:${effect.id}`)) {
    return false;
  }

  return true;
}

const NAMED_LEAVE_REPLACEMENT_EFFECTS = new Set(["RS-324:jirumamajuna"]);

/** TS 専用ハンドラがある wired オペは DSL スタブよりネイティブ解決を優先する。 */
export function shouldUseDslOperation(
  cardId: string,
  effect: EffectDefinition | undefined,
): boolean {
  if (!effect || !isDslInterpretableEffect(effect)) return false;
  if (dslOperationOpensChoose(effect)) return true;
  // RK-174 プットオン（rk9:: のカード固有の効果。本文の「その後、このカードを自軍パワーゾーンに置く」から読む place_in_power より優先。
  // rules/rk/rk9UnitEffects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("rk9::"))) return true;
  // スペシャルメタルエディション RM-001〜RM-021（rm1:: のカード固有の効果。本文の再録から読む既存の効果より優先。rules/rm/rm1Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("rm1::"))) return true;
  // クロスギャザー ザ・ギガンティックタイタン XG6（xg6::。rules/xg6/xg6Hooks.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("xg6::"))) return true;
  // クロスギャザー ザ・ジェットアクセル XG4-001〜XG4-102（xg4:: のカード固有の効果。rules/xg4/xg4Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("xg4::"))) return true;
  // プロモーションカード（promo::。rules/promo）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("promo::"))) return true;
  // RM-022〜RM-042（rm2::。rules/rm/rm2Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("rm2::"))) return true;
  // RM-043〜RM-062（rm3::。rules/rm/rm3Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("rm3::"))) return true;
  // クロスギャザー XG5-001〜XG5-096（xg5::。rules/xg5/xg5Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("xg5::"))) return true;
  // XG7-001〜XG7-068（xg7::。rules/xg7/xg7Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("xg7::"))) return true;
  // クロスギャザー ザ・Wインパクト XG3-002〜XG3-103（xg3::。rules/xg3/xg3Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("xg3::"))) return true;
  // ベルトコレクション BK-001〜BK-019（bk1::。rules/bk/bk1Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("bk1::"))) return true;
  // クロスギャザー XG1-001〜XG1-100（xg1::。rules/xg1/xg1Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("xg1::"))) return true;
  // クロスギャザー XG2（xg2::。rules/xg2/xg2Effects.ts）。
  if (effect.effects?.some((p) => p.type === "grant_keyword" && typeof p.keyword === "string" && p.keyword.startsWith("xg2::"))) return true;
  const wiredId = getCardEffect(cardId)?.effectId;
  if (wiredId && isOperationImplemented(wiredId)) return false;
  return true;
}

export function evaluateDslCondition(
  state: GameState,
  playerId: PlayerId,
  condition: EffectCondition | undefined,
  operationInstanceId?: string,
  effectEffects?: EffectPrimitive[],
  sourceCardId?: string,
): boolean {
  if (!condition || condition.type === "always") return true;
  if (condition.type === "has_target") {
    let target = condition.target;
    const chooseUnit = effectEffects?.find(
      (p): p is Extract<EffectPrimitive, { type: "choose" }> =>
        p.type === "choose" && p.kind === "select_unit",
    );
    if (chooseUnit) {
      target = augmentChooseValidSelector(target, "select_unit");
    }
    return (
      collectTargetInstanceIds(state, playerId, target, operationInstanceId, sourceCardId)
        .length > 0
    );
  }
  if (condition.type === "controller_is_phase_player") {
    return playerId === state.activePlayer;
  }
  if (condition.type === "and") {
    return condition.conditions.every((c) =>
      evaluateDslCondition(state, playerId, c, operationInstanceId, effectEffects, sourceCardId),
    );
  }
  if (condition.type === "not") {
    return !evaluateDslCondition(state, playerId, condition.condition, operationInstanceId, effectEffects, sourceCardId);
  }
  return true;
}
