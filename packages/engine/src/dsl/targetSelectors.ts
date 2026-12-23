import { unitFeatures } from "../rules/addedFeatures";
import type { EffectChoiceKind, TargetSelector } from "@rangers-strike/cards/dsl/types";
import { xg3SizeNow } from "../rules/xg3/xg3Fields";
import { resolveRushAdditionalCondition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { handCardCategories, currentCommandCategories, fieldCategories, cardCategories, effectiveBp, getDefinition, parsePowerCost, unitSizeOf } from "../core/catalog";
import { opponent } from "../core/helpers";
import { findOwnUnit } from "../core/modifiers";
import { isSelectableByOpponentEffect } from "../keywords/effectTargetability";
import { zubaanIsLarge } from "../rules/legend1/set6NamedEffectsB";
import { actsAsVehicleNow, isSmallUnitOnField, isUnitNow } from "../rules/unitNow";
import { powerCostOf } from "../rules/fieldUnitPowerCost";

type FieldZone = keyof Pick<PlayerState, "hand" | "discard" | "power" | "command" | "rush" | "battle">;

function cardsInZone(state: GameState, playerId: PlayerId, zone: FieldZone): CardInstance[] {
  return state.players[playerId][zone] ?? [];
}

function currentSize(state: GameState, card: CardInstance): string | undefined {
  // RS-255 巨大化爆弾・RK-013 Jパワーを重ねたユニットは「Lユニット」（core/catalog.ts unitSizeOf。atwiki/page-211）。
  // XG3-029 ※（自軍 M ビークルがあれば M ユニット。rules/xg3/xg3Fields.ts）。
  const size = xg3SizeNow(state, card) ?? unitSizeOf(state.definitions, card);
  if (size && size !== "L" && zubaanIsLarge(state, card)) return "L";
  return size;
}

function currentFeatures(state: GameState, card: CardInstance): string[] {
  for (const pid of ["player1", "player2"] as const) {
    const p = state.players[pid];
    if (p.battle.some((c) => c.instanceId === card.instanceId) || p.rush.some((c) => c.instanceId === card.instanceId)) return unitFeatures(state, pid, card);
  }
  return getDefinition(state.definitions, card.cardId)?.features ?? [];
}

/** いまのカテゴリ（エリア・コマンドゾーン・手札で増えたもの・変わったものを含む。山札・捨札などは印刷のもの）。 */
function currentCategories(state: GameState, card: CardInstance): readonly string[] {
  for (const pid of ["player1", "player2"] as const) {
    const p = state.players[pid];
    const has = (list: readonly CardInstance[]) => list.some((c) => c.instanceId === card.instanceId);
    if (has(p.battle) || has(p.rush)) return fieldCategories(state, pid, card);
    if (has(p.command)) return currentCommandCategories(state, pid, card);
    if (has(p.hand)) return handCardCategories(state, pid, card);
  }
  return cardCategories(getDefinition(state.definitions, card.cardId));
}

function matchesFilter(
  state: GameState,
  card: CardInstance,
  filter?: {
    size?: string;
    cardType?: "unit" | "operation" | "any";
    category?: string;
    categoryExcept?: string;
    maxBp?: number;
    minBp?: number;
    maxPowerCost?: number;
    commandHeld?: boolean;
    faceDown?: boolean;
    noRushAdditionalCondition?: boolean;
    requireFeature?: string;
    excludeFeature?: string;
    bpLastThreeDigits?: number;
    notRiding?: boolean;
  },
  ownerId?: PlayerId,
  /** 効果の発生源カード（「本来のBP」と書かれているかを見る）。 */
  sourceCardId?: string,
): boolean {
  if (!filter) return true;
  if (filter.notRiding && card.mountedOnInstanceId) return false;
  const def = getDefinition(state.definitions, card.cardId);
  // エリアのユニット・ビークルは、効果で追加された・失ったものを反映したいまの特徴で見る（「本来の特徴」の指定は DSL に無い）。
  const features = filter.requireFeature || filter.excludeFeature ? currentFeatures(state, card) : [];
  if (filter.requireFeature && !features.includes(filter.requireFeature)) return false;
  if (filter.excludeFeature && features.includes(filter.excludeFeature)) return false;
  if (filter.bpLastThreeDigits !== undefined) {
    const bp = ownerId ? effectiveBp(state, ownerId, card) : (def?.bp ?? 0);
    if (bp % 1000 !== filter.bpLastThreeDigits) return false;
  }
  if (filter.cardType && filter.cardType !== "any" && def?.type !== filter.cardType) return false;
  // ユニットのカードでもビークルとして扱っている間（RK-280・RK-281・XG2-082 のホールド中/ライドされている間、RM-020・RM-023）はユニットではない
  // （rules/unitNow.ts）。「ユニットを選び」の候補に入れない。
  if (filter.cardType === "unit" && ownerId && !isUnitNow(state, ownerId, card)) return false;
  // 「敵軍ラッシュエリアのSユニットをすべて」（RS-095 旋風神）のように大きさだけを指定した「Sユニット」も同じ
  // （ホールド中の RK-280 ダークレイダーは S ビークル。2026-12-18 ユーザー報告 ?s=HpgUBGJd の横展開）。
  if (filter.size && filter.cardType !== "any" && ownerId && actsAsVehicleNow(state, ownerId, card)) return false;
  // 効果でサイズが変わったユニット（RS-255 巨大化爆弾を重ねたユニットは「Lユニット」、「自分か相手のLユニットがあれば、
  // これはLユニットになり」RS-420・RS-672 等）は変わったサイズで判定する。
  if (filter.size && currentSize(state, card) !== filter.size) return false;
  if (filter.maxPowerCost !== undefined && powerCostOf(state, card, 99) > filter.maxPowerCost) {
    return false;
  }
  // 「BP3000以下の敵軍ユニット」のように BP を見る絞り込みはユニットだけ（ビークルは BP を持たず、ユニットではない。RS-103 等。
  // 2026-12-18 ビークル扱いの横展開の sweep で、BP を持たないビークルが「BP○以下」に入っていたのを見つけた）。
  if ((filter.maxBp !== undefined || filter.minBp !== undefined) && filter.cardType !== "any") {
    if (def?.type !== "unit") return false;
    if (ownerId && !isUnitNow(state, ownerId, card)) return false;
  }
  if (filter.maxBp !== undefined || filter.minBp !== undefined) {
    // 「BP4000以下のユニット」はいまの BP、「カードに表記された本来のBPが3000以下」（RK-072・RS-345・XP-011）は印刷の BP で見る。
    const printed = !ownerId || getDefinition(state.definitions, sourceCardId ?? "")?.text?.includes("本来のBP");
    const bp = printed ? (def?.bp ?? 0) : effectiveBp(state, ownerId, card);
    if (filter.maxBp !== undefined && bp > filter.maxBp) return false;
    if (filter.minBp !== undefined && bp < filter.minBp) return false;
  }
  if (filter.commandHeld !== undefined && !!card.commandHeld !== filter.commandHeld) return false;
  if (filter.faceDown !== undefined && !!card.faceDown !== filter.faceDown) return false;
  if (filter.noRushAdditionalCondition && resolveRushAdditionalCondition(card.cardId, def)) {
    return false;
  }
  const cats = filter.category || filter.categoryExcept ? currentCategories(state, card) : [];
  if (filter.categoryExcept && cats.includes(filter.categoryExcept as never)) return false;
  if (filter.category && !cats.includes(filter.category as never)) return false;
  return true;
}

function withUnitTypeFilter(
  filter?: NonNullable<Extract<TargetSelector, { type: "zone" }>["filter"]>,
): NonNullable<Extract<TargetSelector, { type: "zone" }>["filter"]> {
  // cardType: "any" は「カードを1枚」（種類を問わない）の明示。暗黙のユニット絞り込みをしない。
  if (filter?.cardType === "any") return filter;
  return { ...filter, cardType: "unit" };
}

/** select_unit 等の choose kind に応じて valid セレクタへ暗黙フィルタを付与する。 */
export function augmentChooseValidSelector(
  valid: TargetSelector,
  kind: EffectChoiceKind,
): TargetSelector {
  if (kind !== "select_unit") return valid;
  // 「敵軍ラッシュエリアかバトルエリアの…」のように複数ゾーン（zones）にまたがる選択も、各ゾーンでユニットに絞る。
  // 絞らないとビークル（XG7-031 新サイクロン号など）が「Sユニット」の候補に入る（RS-245 ガオメインバスター報告、2026-12-10）。
  if (valid.type === "zones") {
    return { ...valid, zones: valid.zones.map((part) => ({ ...part, filter: withUnitTypeFilter(part.filter) })) };
  }
  if (valid.type !== "zone") return valid;
  return { ...valid, filter: withUnitTypeFilter(valid.filter) };
}

/**
 * DSL の choose の候補（kind に応じた暗黙の絞り込み込み）。オペレーションの「対象を先に選ぶ」使用（core/legalActions.ts）や
 * 空撃ちの判定でも解決時と同じ候補を使う（2026-12-10 報告: RS-245 の使用時の対象にビークルが出ていた）。
 */
export function collectChooseTargetIds(
  state: GameState,
  playerId: PlayerId,
  choose: { valid: TargetSelector; kind: EffectChoiceKind },
  operationInstanceId?: string,
  sourceCardId?: string,
): string[] {
  return collectTargetInstanceIds(state, playerId, augmentChooseValidSelector(choose.valid, choose.kind), operationInstanceId, sourceCardId);
}

export function collectTargetInstanceIds(
  state: GameState,
  playerId: PlayerId,
  selector: TargetSelector,
  operationInstanceId?: string,
  /** 効果の発生源カード（ブレイカーの選択保護の判定に使う。ルール: R-KW-BREAKER-03） */
  sourceCardId?: string,
): string[] {
  const enemyId = opponent(playerId);

  switch (selector.type) {
    case "self":
      return operationInstanceId ? [operationInstanceId] : [];
    case "trigger_source":
      return [];
    case "instance":
      return [selector.instanceId];
    case "zone": {
      const ownerIds: PlayerId[] =
        selector.owner === "self"
          ? [playerId]
          : selector.owner === "opponent"
            ? [enemyId]
            : [playerId, enemyId];
      const zone = selector.zone;
      if (
        zone === "hand" ||
        zone === "discard" ||
        zone === "power" ||
        zone === "command" ||
        zone === "rush" ||
        zone === "battle"
      ) {
        const ids: string[] = [];
        for (const ownerId of ownerIds) {
          ids.push(
            ...cardsInZone(state, ownerId, zone as FieldZone)
              .filter((c) => matchesFilter(state, c, selector.filter, ownerId, sourceCardId))
              .filter((c) => {
                if (ownerId === playerId) return true;
                return isSelectableByOpponentEffect(state, playerId, c.instanceId, sourceCardId);
              })
              .map((c) => c.instanceId),
          );
        }
        return ids;
      }
      return [];
    }
    case "zones": {
      const ids: string[] = [];
      for (const part of selector.zones) {
        ids.push(
          ...collectTargetInstanceIds(
            state,
            playerId,
            { type: "zone", zone: part.zone, owner: part.owner, filter: part.filter },
            operationInstanceId,
            sourceCardId,
          ),
        );
      }
      return ids;
    }
    default:
      return [];
  }
}

export function resolveTargetInstanceId(
  state: GameState,
  playerId: PlayerId,
  selector: TargetSelector,
  operationInstanceId?: string,
  triggerSourceInstanceId?: string,
): string | undefined {
  switch (selector.type) {
    case "self":
      return operationInstanceId;
    case "trigger_source":
      return triggerSourceInstanceId;
    case "instance":
      return selector.instanceId;
    case "zone": {
      const ids = collectTargetInstanceIds(state, playerId, selector, operationInstanceId);
      return ids[0];
    }
    case "zones": {
      const ids = collectTargetInstanceIds(state, playerId, selector, operationInstanceId);
      return ids[0];
    }
    default:
      return undefined;
  }
}

export function isValidOwnSmallUnitTarget(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const found = findOwnUnit(state.players[playerId], instanceId);
  return found !== null && isSmallUnitOnField(state, found.card);
}
