import { cardNameContains } from "@rangers-strike/cards";
import type { CardDefinition, RushAdditionalCondition, ZordConditionId } from "@rangers-strike/cards";
import {
  cardHasCategory,
  isExtendedZordMaterialCondition,
  isSendSUnitZordCondition,
  resolveRushAdditionalCondition,
} from "@rangers-strike/cards";
import type { ZordMaterialDestination } from "../types/actions";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";

// phase・activePlayer があれば「自軍ラッシュフェイズ中、特徴に…を追加される」（RS-499 ゲキバイオレット）も見る（rules/addedFeatures.ts）。
type StateGateContext = Pick<GameState, "players" | "definitions"> & Partial<Pick<GameState, "phase" | "activePlayer">>;
import { COMMAND_ZONE_MAX } from "../types/game";
import { unitFeatures } from "./addedFeatures";
import { hasNameOrAlias, namesWithAliases, partnerNameMatches } from "../core/cardNames";
import { xg1HoldSubstituteAvailable } from "./xg1/xg1Fields";
import {
  cardName,
  getDefinition,
  isLargeUnit,
  isSmallUnit,
  isUnit,
} from "../core/catalog";
import { findInZone, opponent, performDeckDraws, removeAt, updatePlayer } from "../core/helpers";
import {
  applyZordMaterial,
  collectZordMaterials,
  findZordMaterial,
  handSubstitutesWithinBudget,
  isValidFieldZordUpMaterial,
  namedUnitPartnerNames,
} from "./zord";

export type ExtendedZordZone =
  | "hand"
  | "command"
  | "operation"
  | "power"
  | "rush"
  | "battle";

const FIELD_ZONES: ExtendedZordZone[] = ["rush", "battle"];

function normalizeName(value: string): string {
  return value.replace(/\s/g, "");
}

function matchesPartnerName(def: CardDefinition | undefined, partnerName: string): boolean {
  // 「※これは「X」としてつかえる」（XG1-065 ディケイド 龍騎 等）も X として扱う（atwiki/page-1668 Q1。core/cardNames.ts namesWithAliases）。
  return namesWithAliases(def).some((n) => partnerNameMatches(n, partnerName));
}

/**
 * 「自軍「A」「B」「C」をそれぞれ1体ずつ自分の手札に戻す」（RK-190 フォッグマザー。atwiki/page-911）— 名前ごとに1体ずつ要る。
 * 「それぞれ」がなければ undefined（従来どおり partnerName の1体）。
 */
function eachNamedPartners(condition: RushAdditionalCondition): string[] | undefined {
  if (condition.conditionId !== "return_named_to_hand" || !condition.text?.includes("それぞれ")) return undefined;
  const names = [...condition.text.matchAll(/「([^」]+)」/g)].map((m) => m[1]!).filter(Boolean);
  return names.length > 1 ? names : undefined;
}

function resolveCondition(
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
): RushAdditionalCondition | undefined {
  const def = getDefinition(definitions, rushingCardId);
  return resolveRushAdditionalCondition(rushingCardId, def);
}

function isFieldDiscardZordCondition(conditionId: ZordConditionId): boolean {
  return (
    conditionId === "discard_fusion_unit" ||
    conditionId === "discard_named_unit" ||
    conditionId === "discard_feature_unit" ||
    conditionId === "discard_vehicle_unit" ||
    conditionId === "discard_fusion_vehicle" ||
    conditionId === "discard_name_contains_unit"
  );
}

export function isStateGateCondition(conditionId: ZordConditionId): boolean {
  return conditionId === "state_gate";
}

export function isHoldExtraCommandCondition(conditionId: ZordConditionId): boolean {
  return conditionId === "hold_extra_command";
}

export function isOpponentDrawCondition(conditionId: ZordConditionId): boolean {
  return conditionId === "opponent_draw";
}

export function needsZordExtendedMaterial(
  definitions: Record<string, CardDefinition>,
  cardId: string,
): boolean {
  const condition = resolveCondition(definitions, cardId);
  return Boolean(condition && isExtendedZordMaterialCondition(condition.conditionId));
}

export function needsZordStateGate(
  definitions: Record<string, CardDefinition>,
  cardId: string,
): boolean {
  const condition = resolveCondition(definitions, cardId);
  return Boolean(condition && isStateGateCondition(condition.conditionId));
}

export function needsHoldExtraCommand(
  definitions: Record<string, CardDefinition>,
  cardId: string,
): boolean {
  const condition = resolveCondition(definitions, cardId);
  return Boolean(condition && isHoldExtraCommandCondition(condition.conditionId));
}

export function needsOpponentDrawCost(
  definitions: Record<string, CardDefinition>,
  cardId: string,
): boolean {
  const condition = resolveCondition(definitions, cardId);
  return Boolean(condition && isOpponentDrawCondition(condition.conditionId));
}

/**
 * 「自軍エリアに「X」がある」（RM-023 スクーパー）・「自軍「X」がある」（XG6-011 タイタンボーイ）の X を探す場所。
 * 自軍エリアはラッシュエリアとバトルエリア。コマンドゾーン・パワーゾーン・オペレーションのカードは場にないので数えない
 * （2026-12-24: コマンドゾーン等にあるだけでラッシュできた）。
 */
function selfFieldCards(player: PlayerState): CardInstance[] {
  return [...player.rush, ...player.battle];
}

function countFieldUnits(state: StateGateContext): number {
  let count = 0;
  for (const player of Object.values(state.players)) {
    for (const zone of ["rush", "battle"] as const) {
      for (const card of player[zone]) {
        const def = getDefinition(state.definitions, card.cardId);
        if (def && isUnit(def)) count += 1;
      }
    }
  }
  return count;
}

function hasSelfCardNamed(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  name: string,
): boolean {
  return selfFieldCards(player).some((card) =>
    matchesPartnerName(getDefinition(definitions, card.cardId), name),
  );
}

/**
 * 場のユニットのいまの特徴（効果やフェイズで追加された特徴も含む。rules/addedFeatures.ts unitFeatures）。
 * 2026-12-20: 「特徴「レッド」を持つ自軍ユニットがある」（XG2-018 ゲキタイガーの追加条件）が、自軍ラッシュフェイズ中に「レッド」を
 * 追加されるゲキバイオレット（RS-499）を数えず、ラッシュできなかった（X の不具合報告 ?s=NEzMTEaC）。カードに書かれた特徴だけを見ていた。
 */
function fieldUnitFeatures(state: StateGateContext, ownerId: PlayerId, card: CardInstance): string[] {
  return unitFeatures(state, ownerId, card);
}

function hasSelfUnitWithFeature(
  state: StateGateContext,
  playerId: PlayerId,
  feature: string,
  size?: "S",
): boolean {
  const player = state.players[playerId];
  for (const zone of FIELD_ZONES) {
    for (const card of player[zone]) {
      const def = getDefinition(state.definitions, card.cardId);
      if (!def || !isUnit(def)) continue;
      if (size === "S" && !isSmallUnit(state.definitions, card)) continue;
      if (fieldUnitFeatures(state, playerId, card).includes(feature)) return true;
    }
  }
  return false;
}

function hasSelfCommandWithFeature(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  features: string[],
): boolean {
  return player.command.some((card) => {
    // コマンドゾーンのカードは種類を問わずコマンド（ビークル RS-570 デカバイクも。XG2-044 atwiki/page-1815）。
    const def = getDefinition(definitions, card.cardId);
    if (!def) return false;
    return features.some((feature) => (def.features ?? []).includes(feature));
  });
}

function hasOpponentUnitWithFeature(
  state: StateGateContext,
  playerId: PlayerId,
  feature: string,
): boolean {
  const oppId = opponent(playerId);
  const opp = state.players[oppId];
  for (const zone of FIELD_ZONES) {
    for (const card of opp[zone]) {
      const def = getDefinition(state.definitions, card.cardId);
      if (!def || !isUnit(def)) continue;
      if (fieldUnitFeatures(state, oppId, card).includes(feature)) return true;
    }
  }
  return false;
}

function hasSelfUnitNameContains(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  parts: string[],
): boolean {
  for (const zone of FIELD_ZONES) {
    for (const card of player[zone]) {
      const def = getDefinition(definitions, card.cardId);
      if (!def || !isUnit(def)) continue;
      const name = normalizeName(def.name);
      if (parts.some((part) => name.includes(normalizeName(part)) || cardNameContains(def.name, part))) return true;
    }
  }
  return false;
}

function hasSelfUnitOrCommandWithFeature(
  state: StateGateContext,
  playerId: PlayerId,
  feature: string,
): boolean {
  const player = state.players[playerId];
  const definitions = state.definitions;
  // 「自軍コマンド」はコマンドゾーンのカードなら種類を問わない（XG3-027 スティラコサウルス「特徴「スティライザー」を持つ、自軍ユニットまたは
  // 自軍コマンドがある」— コマンドゾーンのアバレマックス（ユニットカード）でもよい。atwiki/page-1901）。
  return (
    hasSelfUnitWithFeature(state, playerId, feature) ||
    player.command.some((card) => (getDefinition(definitions, card.cardId)?.features ?? []).includes(feature))
  );
}

/** state_gate 追加条件の状態チェック（素材支払い不要）。 */
export function evaluateStateGate(
  state: StateGateContext,
  playerId: PlayerId,
  condition: RushAdditionalCondition,
): boolean {
  const text = condition.text;
  const player = state.players[playerId];

  const unitCountMatch = text.match(/ユニットが(\d+)体以上ある/);
  if (unitCountMatch) {
    return countFieldUnits(state) >= Number(unitCountMatch[1]);
  }

  const discardTotalMatch = text.match(/捨札の合計が(\d+)枚以上ある/);
  if (discardTotalMatch) {
    const total =
      state.players.player1.discard.length + state.players.player2.discard.length;
    return total >= Number(discardTotalMatch[1]);
  }

  // 「自軍捨札が5枚以上ある」（XG6-031・XG6-043）。
  const ownDiscardMatch = text.match(/^自軍捨札が(\d+)枚以上ある$/);
  if (ownDiscardMatch) return player.discard.length >= Number(ownDiscardMatch[1]);
  // XP-016「特徴「仮面ライダー」を持つ捨札が自軍と敵軍で合計8枚以上ある」（捨札にはしない。atwiki/page-1982）。
  const featureDiscardTotalMatch = text.match(/特徴[「｢]([^」｣]+)[」｣]を持つ捨札が自軍と敵軍で合計(\d+)枚以上ある/);
  if (featureDiscardTotalMatch) {
    const feature = featureDiscardTotalMatch[1]!;
    const total = [...state.players.player1.discard, ...state.players.player2.discard].filter((c) =>
      (getDefinition(state.definitions, c.cardId)?.features ?? []).includes(feature),
    ).length;
    return total >= Number(featureDiscardTotalMatch[2]);
  }

  const namedDiscardMatch = text.match(/^自軍捨札に[「｢]([^」｣]+)[」｣]がある$/);
  if (namedDiscardMatch) {
    // RS-327: 自軍捨札にその名前のカードがあること（捨札にはしない。atwiki/page-488）。
    return player.discard.some((c) => hasNameOrAlias(getDefinition(state.definitions, c.cardId), namedDiscardMatch[1]!));
  }

  const namedAreaMatch = text.match(/自軍エリアに[「｢]([^」｣]+)[」｣]がある/);
  if (namedAreaMatch) {
    return hasSelfCardNamed(player, state.definitions, namedAreaMatch[1]!);
  }

  const featureSUnitMatch = text.match(/特徴[「｢]([^」｣]+)[」｣]を持つ自軍Sユニットがある/);
  if (featureSUnitMatch) {
    return hasSelfUnitWithFeature(state, playerId, featureSUnitMatch[1]!, "S");
  }

  const featureUnitOrCommandMatch = text.match(
    /特徴[「｢]([^」｣]+)[」｣]を持つ、自軍ユニットまたは自軍コマンドがある/,
  );
  if (featureUnitOrCommandMatch) {
    return hasSelfUnitOrCommandWithFeature(state, playerId, featureUnitOrCommandMatch[1]!);
  }

  const featureCommandOrMatch = text.match(
    /特徴[「｢]([^」｣]+)[」｣](?:または[「｢]([^」｣]+)[」｣])?を持つ自軍コマンドがある/,
  );
  if (featureCommandOrMatch) {
    const features = [featureCommandOrMatch[1]!, featureCommandOrMatch[2]].filter(
      Boolean,
    ) as string[];
    return hasSelfCommandWithFeature(player, state.definitions, features);
  }

  // 「特徴「臨気」と「男」を持つ自軍ユニットがある」（XG6-021・XG6-022）— 両方の特徴を持つ1体。
  const twoFeatureUnitMatch = text.match(/特徴[「｢]([^」｣]+)[」｣]と[「｢]([^」｣]+)[」｣]を持つ自軍ユニットがある/);
  if (twoFeatureUnitMatch) {
    const [, a, b] = twoFeatureUnitMatch;
    return FIELD_ZONES.some((zone) =>
      player[zone].some((card) => {
        const def = getDefinition(state.definitions, card.cardId);
        if (!def || !isUnit(def)) return false;
        const features = fieldUnitFeatures(state, playerId, card);
        return features.includes(a!) && features.includes(b!);
      }),
    );
  }

  const featureUnitMatch = text.match(/特徴[「｢]([^」｣]+)[」｣]を持つ自軍ユニットがある/);
  if (featureUnitMatch) {
    return hasSelfUnitWithFeature(state, playerId, featureUnitMatch[1]!);
  }

  const enemyFeatureMatch = text.match(/特徴[「｢]([^」｣]+)[」｣]を持つ敵軍ユニットがある/);
  if (enemyFeatureMatch) {
    return hasOpponentUnitWithFeature(state, playerId, enemyFeatureMatch[1]!);
  }

  // 「カード名に「スター」または「SM」を含む自軍パワーがある」（XG7-060・XG7-061）。オモテ向きのカードだけ数える
  // （利用者の決定 2026-10-20、docs/verification/unverified/questions-all.md U-5）。
  const powerNameMatch = text.match(
    /カード名に[「｢]([^」｣]+)[」｣](?:または[「｢]([^」｣]+)[」｣])?を含む自軍パワーがある/,
  );
  if (powerNameMatch) {
    const parts = [powerNameMatch[1]!, powerNameMatch[2]].filter(Boolean) as string[];
    return player.power.some((c) => !c.faceDown && parts.some((part) => cardNameContains(cardName(state.definitions, c.cardId), part)));
  }

  const nameContainsMatch = text.match(
    /カード名に[「｢]([^」｣]+)[」｣](?:または[「｢]([^」｣]+)[」｣])?を含む自軍ユニットがある/,
  );
  if (nameContainsMatch) {
    const parts = [nameContainsMatch[1]!, nameContainsMatch[2]].filter(Boolean) as string[];
    return hasSelfUnitNameContains(player, state.definitions, parts);
  }

  const looseNamed = text.match(/[「｢]([^」｣]+)[」｣]/)?.[1];
  if (looseNamed && text.includes("がある")) {
    return hasSelfCardNamed(player, state.definitions, looseNamed);
  }

  return false;
}

function isValidCategoryLUnit(
  definitions: Record<string, CardDefinition>,
  card: CardInstance,
  requiredCategory?: string,
): boolean {
  const def = getDefinition(definitions, card.cardId);
  if (!def || !isLargeUnit(definitions, card)) return false;
  if (!requiredCategory) return true;
  // 「ダークアライアンスを持つ自軍Lユニット」（RS-580 絶対神ン・マ atwiki/page-1219）— 正式名・略号のどちらでも照合する。
  const category = CATEGORY_FULL_NAMES[normalizeName(requiredCategory)] ?? requiredCategory;
  return cardHasCategory(def, category as never);
}

const CATEGORY_FULL_NAMES: Record<string, string> = {
  ワイルドビースト: "WB",
  ミスティックアームズ: "MA",
  オーバーテクノロジー: "OT",
  アーステクノロジー: "ET",
  ダークアライアンス: "DA",
};

export function isValidExtendedZordMaterial(
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  zone: ExtendedZordZone,
  card: CardInstance,
): boolean {
  if (card.instanceId === rushingInstanceId) return false;
  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition || !isExtendedZordMaterialCondition(condition.conditionId)) return false;

  const def = getDefinition(definitions, card.cardId);
  if (!def) return false;

  switch (condition.conditionId) {
    case "discard_command_card":
      // 「自軍ゾーンのオモテ向きのカードからSユニットのカードを1枚選び捨札にする」（XG1-019 の変更後の追加条件。rules/rushAdditionalCondition.ts）。
      if (condition.text.startsWith("自軍ゾーンのオモテ向きのカードから")) {
        return (zone === "command" || (zone === "power" && !card.faceDown)) && isUnit(def) && (!condition.requiredSize || def.size === condition.requiredSize);
      }
      // 「自軍コマンド」はコマンドゾーンのカードだけ（atwiki/page-151）。手札のオペレーションは選べない
      // （RS-410 冥府神ドレイクで手札の「闇の戒律」が選べていた。2026-12-18 ユーザー報告 ?s=QJHiM7mn）。
      return zone === "command";
    case "discard_hand_card":
      return zone === "hand";
    case "discard_all_hand":
      return zone === "hand";
    case "discard_generic_unit":
      return (zone === "rush" || zone === "battle") && isUnit(def);
    case "discard_all_face_up_power":
      return zone === "power" && !card.faceDown;
    case "discard_operation_cards":
      return zone === "operation";
    case "discard_category_l_unit":
      return (
        (zone === "rush" || zone === "battle") &&
        isValidCategoryLUnit(definitions, card, condition.requiredCategory)
      );
    case "return_named_to_hand": {
      if (zone !== "rush" && zone !== "battle") return false;
      const each = eachNamedPartners(condition);
      if (each) return each.some((name) => normalizeName(def.name) === normalizeName(name));
      // 「自軍「バビロス」または「バビロスBF」を手札に戻す」（XG4-095 atwiki/page-2121）は並べた名前のどれか（それぞれ完全一致）。
      return !!condition.partnerName && namedUnitPartnerNames(condition).some((name) => matchesPartnerName(def, name));
    }
    default:
      return false;
  }
}

export function collectExtendedZordMaterials(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
): Array<{ zone: ExtendedZordZone; card: CardInstance }> {
  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition || !isExtendedZordMaterialCondition(condition.conditionId)) return [];

  if (condition.conditionId === "discard_all_hand") {
    return player.hand
      .filter((card) => card.instanceId !== rushingInstanceId)
      .map((card) => ({ zone: "hand" as const, card }));
  }

  if (condition.conditionId === "discard_all_face_up_power") {
    return player.power
      .filter((card) => !card.faceDown)
      .map((card) => ({ zone: "power" as const, card }));
  }

  const zones: ExtendedZordZone[] = ["hand", "command", "operation", "power", "rush", "battle"];
  const found: Array<{ zone: ExtendedZordZone; card: CardInstance }> = [];
  if (condition.conditionId === "discard_operation_cards") {
    // 「常駐置き場のカード」には常駐オペレーションに重ねたカードも含む（ウラ向きのカードはウラ向きのまま。
    // RK-277 ン・ダグバ・ゼバ — atwiki/page-1254 Q1・page-753 Q1）。重ねたカードを先に並べる。
    for (const op of player.operation) {
      for (const stacked of op.stackedCards ?? []) found.push({ zone: "operation", card: stacked });
    }
  }
  for (const zone of zones) {
    for (const card of player[zone]) {
      if (
        isValidExtendedZordMaterial(
          definitions,
          rushingCardId,
          rushingInstanceId,
          zone,
          card,
        )
      ) {
        found.push({ zone, card });
      }
    }
  }
  return found;
}

function combinations<T>(items: T[], count: number): T[][] {
  if (count <= 0) return [[]];
  if (count > items.length) return [];
  if (count === 1) return items.map((item) => [item]);
  const result: T[][] = [];
  for (let i = 0; i <= items.length - count; i += 1) {
    for (const rest of combinations(items.slice(i + 1), count - 1)) {
      result.push([items[i]!, ...rest]);
    }
  }
  return result;
}

export type ExtendedZordVariant = {
  zordMaterialInstanceIds?: string[];
};

export function listExtendedZordRushVariants(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
): ExtendedZordVariant[] {
  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition || !isExtendedZordMaterialCondition(condition.conditionId)) return [];

  const materials = collectExtendedZordMaterials(
    player,
    definitions,
    rushingCardId,
    rushingInstanceId,
  );

  if (condition.conditionId === "discard_all_hand") {
    if (materials.length === 0) return [];
    return [{ zordMaterialInstanceIds: materials.map((m) => m.card.instanceId) }];
  }

  if (condition.conditionId === "discard_all_face_up_power") {
    if (materials.length === 0) return [];
    return [{ zordMaterialInstanceIds: materials.map((m) => m.card.instanceId) }];
  }

  const each = eachNamedPartners(condition);
  if (each) {
    // 名前ごとに1体ずつ選ぶ組み合わせ（同じカードを2つの名前に使わない）。
    let sets: string[][] = [[]];
    for (const name of each) {
      const options = materials.filter((m) => normalizeName(getDefinition(definitions, m.card.cardId)?.name ?? "") === normalizeName(name));
      sets = sets.flatMap((set) => options.filter((m) => !set.includes(m.card.instanceId)).map((m) => [...set, m.card.instanceId]));
    }
    return sets.map((ids) => ({ zordMaterialInstanceIds: ids }));
  }

  const needed = condition.unitCount ?? 1;
  if (needed === 1) {
    return materials.map((material) => ({
      zordMaterialInstanceIds: [material.card.instanceId],
    }));
  }

  return combinations(materials, needed).map((set) => ({
    zordMaterialInstanceIds: set.map((entry) => entry.card.instanceId),
  }));
}

/**
 * 1枚ずつ選んでいくとき（効果でラッシュするとき。rules/effectRush.ts）の、要る枚数とまだ選べる素材。
 * 「それぞれ1体ずつ」（RK-190 フォッグマザー）は名前ごとに1体なので、選んだ名前の2体目は候補から外す。
 */
export function extendedMaterialPick(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  chosen: readonly string[] = [],
): { needed: number; ids: string[] } {
  const materials = collectExtendedZordMaterials(player, definitions, rushingCardId, rushingInstanceId).map((m) => m.card.instanceId);
  const condition = resolveCondition(definitions, rushingCardId);
  const each = condition && eachNamedPartners(condition);
  if (each) {
    const sets = listExtendedZordRushVariants(player, definitions, rushingCardId, rushingInstanceId)
      .map((v) => v.zordMaterialInstanceIds ?? [])
      .filter((set) => chosen.every((id) => set.includes(id)));
    const open = new Set(sets.flat());
    return { needed: each.length, ids: materials.filter((id) => open.has(id) && !chosen.includes(id)) };
  }
  const all = condition?.conditionId === "discard_all_hand" || condition?.conditionId === "discard_all_face_up_power";
  return { needed: all ? materials.length : (condition?.unitCount ?? 1), ids: materials.filter((id) => !chosen.includes(id)) };
}

function findExtendedMaterial(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  materialInstanceId: string,
): { zone: ExtendedZordZone; index: number; card: CardInstance } | null {
  const zones: ExtendedZordZone[] = ["hand", "command", "operation", "power", "rush", "battle"];
  for (const zone of zones) {
    const found = findInZone(player, zone, materialInstanceId);
    if (!found) continue;
    if (
      !isValidExtendedZordMaterial(
        definitions,
        rushingCardId,
        rushingInstanceId,
        zone,
        found.card,
      )
    ) {
      continue;
    }
    return { zone, index: found.index, card: found.card };
  }
  // 常駐オペレーションに重ねたカード（index -1 で表す。RK-277）。
  if (resolveCondition(definitions, rushingCardId)?.conditionId === "discard_operation_cards") {
    for (const op of player.operation) {
      const stacked = op.stackedCards?.find((c) => c.instanceId === materialInstanceId);
      if (stacked) return { zone: "operation", index: -1, card: stacked };
    }
  }
  return null;
}

/** 常駐オペレーションに重ねたカードを取り除く（RK-277 の追加条件の素材）。 */
function removeStackedOperationCard(player: PlayerState, instanceId: string): PlayerState {
  return {
    ...player,
    operation: player.operation.map((op) => {
      if (!op.stackedCards?.some((c) => c.instanceId === instanceId)) return op;
      const rest = op.stackedCards.filter((c) => c.instanceId !== instanceId);
      if (rest.length > 0) return { ...op, stackedCards: rest };
      const { stackedCards: _s, ...without } = op;
      return without as CardInstance;
    }),
  };
}

export function validateExtendedZordPayment(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  materialInstanceIds: string[],
): boolean {
  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition || !isExtendedZordMaterialCondition(condition.conditionId)) return false;

  if (condition.conditionId === "discard_all_hand") {
    const others = player.hand.filter((c) => c.instanceId !== rushingInstanceId);
    if (others.length === 0) return false;
    const ids = new Set(materialInstanceIds);
    return others.every((card) => ids.has(card.instanceId)) && ids.size === others.length;
  }

  if (condition.conditionId === "discard_all_face_up_power") {
    const faceUp = player.power.filter((c) => !c.faceDown);
    if (faceUp.length === 0) return false;
    const ids = new Set(materialInstanceIds);
    return faceUp.every((card) => ids.has(card.instanceId)) && ids.size === faceUp.length;
  }

  const each = eachNamedPartners(condition);
  if (each) {
    // 名前ごとにちょうど1体ずつ（RK-190）。
    if (materialInstanceIds.length !== each.length || new Set(materialInstanceIds).size !== each.length) return false;
    const names = materialInstanceIds.map((id) => {
      const m = findExtendedMaterial(player, definitions, rushingCardId, rushingInstanceId, id);
      return m ? normalizeName(getDefinition(definitions, m.card.cardId)?.name ?? "") : null;
    });
    return each.every((name) => names.includes(normalizeName(name)));
  }

  const needed = condition.unitCount ?? 1;
  if (materialInstanceIds.length !== needed) return false;
  const used = new Set<string>();
  for (const id of materialInstanceIds) {
    if (used.has(id)) return false;
    const material = findExtendedMaterial(
      player,
      definitions,
      rushingCardId,
      rushingInstanceId,
      id,
    );
    if (!material) return false;
    used.add(id);
  }
  return true;
}

export function applyExtendedZordPayment(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  materialInstanceIds: string[],
): PlayerState | null {
  if (
    !validateExtendedZordPayment(
      player,
      definitions,
      rushingCardId,
      rushingInstanceId,
      materialInstanceIds,
    )
  ) {
    return null;
  }

  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition) return null;

  let nextPlayer = player;
  // 重ねたカードを先に取り除く（重ねていたオペレーションも素材なら、その後で捨札にする）。
  const isStacked = (id: string) => player.operation.some((op) => op.stackedCards?.some((c) => c.instanceId === id));
  const ordered = [...materialInstanceIds.filter(isStacked), ...materialInstanceIds.filter((id) => !isStacked(id))];
  for (const materialId of ordered) {
    const material = findExtendedMaterial(
      nextPlayer,
      definitions,
      rushingCardId,
      rushingInstanceId,
      materialId,
    );
    if (!material) return null;

    if (material.index < 0) {
      nextPlayer = removeStackedOperationCard(nextPlayer, materialId);
    } else {
      const [, zoneCards] = removeAt(nextPlayer[material.zone], material.index);
      nextPlayer = { ...nextPlayer, [material.zone]: zoneCards };
      if (material.zone === "operation" && material.card.stackedCards?.length) {
        // 常駐置き場を離れたオペレーションに重ねていたカードは捨札になる。
        nextPlayer = { ...nextPlayer, discard: [...nextPlayer.discard, ...material.card.stackedCards] };
      }
    }

    if (condition.conditionId === "return_named_to_hand") {
      nextPlayer = {
        ...nextPlayer,
        hand: [...nextPlayer.hand, material.card],
      };
    } else {
      const { stackedCards: _stack, ...discarded } = material.card;
      nextPlayer = {
        ...nextPlayer,
        discard: [...nextPlayer.discard, discarded as CardInstance],
      };
    }
  }

  return nextPlayer;
}

export function collectHoldExtraCommandCandidates(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
): CardInstance[] {
  // コマンドはコマンドゾーンに置かれたカードすべて（atwiki/page-151）。ユニットのカードでもよい。
  return player.command.filter((card) => !card.commandHeld && getDefinition(definitions, card.cardId) !== undefined);
}

export function validateHoldExtraCommandPayment(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  holdInstanceIds: string[],
): boolean {
  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition || condition.conditionId !== "hold_extra_command") return false;
  const needed = condition.unitCount ?? 1;
  if (holdInstanceIds.length !== needed) return false;
  const used = new Set<string>();
  for (const id of holdInstanceIds) {
    if (used.has(id)) return false;
    const card = player.command.find((c) => c.instanceId === id);
    if (!card || card.commandHeld || !getDefinition(definitions, card.cardId)) return false;
    used.add(id);
  }
  return true;
}

export function applyHoldExtraCommandPayment(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  holdInstanceIds: string[],
): PlayerState | null {
  if (!validateHoldExtraCommandPayment(player, definitions, rushingCardId, holdInstanceIds)) {
    return null;
  }
  let nextCommand = [...player.command];
  for (const id of holdInstanceIds) {
    const index = nextCommand.findIndex((c) => c.instanceId === id);
    if (index < 0) return null;
    nextCommand[index] = { ...nextCommand[index]!, commandHeld: true };
  }
  return { ...player, command: nextCommand };
}

export function listHoldExtraCommandVariants(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
): Array<{ zordExtraCommandHoldInstanceIds: string[] }> {
  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition || condition.conditionId !== "hold_extra_command") return [];
  const needed = condition.unitCount ?? 1;
  const candidates = collectHoldExtraCommandCandidates(player, definitions);
  return combinations(candidates, needed).map((set) => ({
    zordExtraCommandHoldInstanceIds: set.map((card) => card.instanceId),
  }));
}

export function applyOpponentDrawCost(
  state: GameState,
  playerId: PlayerId,
): GameState {
  const oppId = opponent(playerId);
  const opp = state.players[oppId];
  const afterDraw = performDeckDraws(opp, 1, "top");
  return { ...state, ...updatePlayer(state, oppId, afterDraw) };
}

export function validateFieldZordMaterials(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  materialInstanceIds: string[],
  materialDestination?: ZordMaterialDestination,
  /** 残りの体数を【母艦】ホールドで代えるとき、必要体数より少ない素材を許す（faq-card-2 RS-076 Q7）。 */
  allowFewerForMothership = false,
): boolean {
  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition || !isSendSUnitZordCondition(condition.conditionId)) {
    if (condition && isExtendedZordMaterialCondition(condition.conditionId)) {
      return validateExtendedZordPayment(
        player,
        definitions,
        rushingCardId,
        rushingInstanceId,
        materialInstanceIds,
      );
    }
    return materialInstanceIds.length === 1
      ? findZordMaterial(
          player,
          definitions,
          rushingCardId,
          rushingInstanceId,
          materialInstanceIds[0]!,
        ) !== null
      : false;
  }

  const needed = condition.unitCount ?? 1;
  if (
    materialInstanceIds.length !== needed &&
    !(allowFewerForMothership && materialInstanceIds.length < needed)
  ) {
    return false;
  }
  if (!handSubstitutesWithinBudget(player, definitions, rushingCardId, rushingInstanceId, materialInstanceIds)) return false;
  const used = new Set<string>();
  for (const id of materialInstanceIds) {
    if (used.has(id)) return false;
    const material = findZordMaterial(
      player,
      definitions,
      rushingCardId,
      rushingInstanceId,
      id,
    );
    if (!material) return false;
    if (!isValidFieldZordUpMaterial(player, definitions, rushingCardId, rushingInstanceId, material.card)) {
      return false;
    }
    used.add(id);
  }

  if (
    condition.conditionId === "send_s_unit_to_command_or_discard" &&
    materialDestination === "command" &&
    // 「それぞれ」の無い条件（RS-531・RS-532）は同じ行き先に送る素材すべてが入る空きが要る（atwiki/page-1158 Q1）。
    // 「それぞれ」（RS-075 等）は1体ごとに行き先を選ぶので、空きが1つあればよい（残りは捨札。faq-card-4 RS-196 Q2）。
    player.command.length +
      (/それぞれ/.test(condition.text ?? "") ? 1 : materialInstanceIds.length) >
      COMMAND_ZONE_MAX
  ) {
    return false;
  }

  return true;
}

export function applyMultipleFieldZordMaterials(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  materialInstanceIds: string[],
  destination?: ZordMaterialDestination | ZordMaterialDestination[],
): PlayerState | null {
  let nextPlayer = player;
  // 手札のカードで代える分（XG4-008 メガシルバー「これが自軍エリアにある間」）を先に実行する。メガシルバー自身も素材にするとき、
  // 先に捨札にすると、手札のカードを使えなくなる。
  const inHand = new Set(player.hand.map((c) => c.instanceId));
  const steps = materialInstanceIds.map((materialId, index) => ({ materialId, to: Array.isArray(destination) ? destination[index] : destination }));
  for (const { materialId, to } of [...steps.filter((x) => inHand.has(x.materialId)), ...steps.filter((x) => !inHand.has(x.materialId))]) {
    const applied = applyZordMaterial(nextPlayer, definitions, rushingCardId, rushingInstanceId, materialId, to);
    if (!applied) return null;
    nextPlayer = applied;
  }
  return nextPlayer;
}

export function listFieldZordRushVariants(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  commandZoneHasSpace: boolean,
): Array<{
  zordMaterialInstanceId?: string;
  zordMaterialInstanceIds?: string[];
  zordMaterialDestination?: ZordMaterialDestination;
}> {
  const condition = resolveCondition(definitions, rushingCardId);
  if (!condition) return [];

  const materials = collectZordMaterials(
    player,
    definitions,
    rushingCardId,
    rushingInstanceId,
  );
  const needed = condition.unitCount ?? 1;
  const variants: Array<{
    zordMaterialInstanceId?: string;
    zordMaterialInstanceIds?: string[];
    zordMaterialDestination?: ZordMaterialDestination;
  }> = [];

  const materialSets =
    needed > 1 ? combinations(materials, needed) : materials.map((m) => [m]);

  for (const set of materialSets) {
    if (!handSubstitutesWithinBudget(player, definitions, rushingCardId, rushingInstanceId, set.map((c) => c.instanceId))) continue;
    if (condition.conditionId === "send_s_unit_to_command_or_discard") {
      const ids = set.map((c) => c.instanceId);
      const materialRef =
        set.length === 1
          ? { zordMaterialInstanceId: ids[0], zordMaterialInstanceIds: ids }
          : { zordMaterialInstanceIds: ids };
      variants.push({
        ...materialRef,
        zordMaterialDestination: "discard",
      });
      if (
        commandZoneHasSpace &&
        (/それぞれ/.test(condition.text ?? "") || player.command.length + ids.length <= COMMAND_ZONE_MAX)
      ) {
        variants.push({
          ...materialRef,
          zordMaterialDestination: "command",
        });
      }
      continue;
    }
    if (set.length === 1) {
      const materialRef = { zordMaterialInstanceId: set[0]!.instanceId };
      if (isFieldDiscardZordCondition(condition.conditionId)) {
        variants.push({ ...materialRef, zordMaterialDestination: "discard" });
      } else {
        variants.push(materialRef);
      }
      // XG1-013【巨大要塞】捨札にするかわりにホールドする（rules/xg1/xg1Fields.ts）。
      if (!set[0]!.commandHeld && xg1HoldSubstituteAvailable(player, definitions, rushingCardId)) {
        variants.push({ ...materialRef, zordMaterialDestination: "hold" });
      }
    } else {
      const ids = set.map((c) => c.instanceId);
      const materialRef = { zordMaterialInstanceIds: ids };
      if (isFieldDiscardZordCondition(condition.conditionId)) {
        variants.push({ ...materialRef, zordMaterialDestination: "discard" });
      } else {
        variants.push(materialRef);
      }
    }
  }

  return variants;
}

