import { canRushFromCurrentZone } from "./rushFromHandOnly";
import { breakerBlocksSameNameRush } from "../keywords/battleKeywords";
/**
 * 効果で「選んだユニットを1体ずつラッシュエリアに出す」処理（ランドバルカン・空輸搬送・パーツキャリアー等）。
 *
 * ルール: R-RUSH-20 — 効果によるラッシュでは、指定がない限り必要パワー・追加条件・コマンドのホールドは不要。
 * ルール: R-RUSH-21 — 「ただし、ラッシュするための必要パワーと追加条件は満たすこと」とあれば、
 *   「必要パワー確認 → 追加条件の実行 → 出す」の順で処理する（コマンドのホールドは不要。「－」は任意）。
 * ルール: R-RUSH-23 — 「2枚まで選び…出してもよい」は先に選んでから、選んだ1枚ごとに出す。
 *   1枚出すごとに「ラッシュしたとき」誘発と「ラッシュされたとき」窓を処理し（R-RUSH-22, R-RUSH-30）、
 *   窓が閉じてから次の1枚に進む。
 */
import { rk12PlacesHeldOnRush } from "./rk/rk12Fields";
import { withoutRushCategoryHold } from "./xg4/xg4Fields";
import { shuffleCards as shuffleDeckCards } from "../core/deckShuffle";
import type { CardDefinition } from "@rangers-strike/cards";
import { cardHasCategory, getZordCondition, isZordUpCost, MOTHERSHIP_CONFIG, resolveRushAdditionalCondition } from "@rangers-strike/cards";
import type {
  CardInstance,
  EffectRushSourceZone,
  GameState,
  PendingEffectChoice,
  PendingEffectRush,
  PlayerId,
  PlayerState,
} from "../types/game";
import { COMMAND_ZONE_MAX } from "../types/game";
import { emitMaterialsLeftField } from "./fieldLeaveQueue";
import {
  getDefinition,
  isRushable,
  parsePowerCost,
  rushPowerCost,
  unitSizeOf,
} from "../core/catalog";
import { countAvailablePower, effectivePowerCost, findInZone, leaveCommandZone, updatePlayer } from "../core/helpers";
import { redRacerPowerCostBonus } from "../core/power";
import {
  finalizeEffectRush,
  hasPendingPromptBlockingEffectRush,
  heldByRushReaction,
} from "../events/emitUnitRushed";
import { rushAdditionalConditionApplies } from "./bkOperationTurnRules";
import { promoteDeferredBattleEntry } from "./battleEntry";
import { openEffectRushFusionPick } from "./fusionMaterialPick";
import { isIcyPhantom, settleIcyPhantoms } from "./legend1/icyLastResort";
import { appendResumeChoice, openEffectChoice, suppressesDeployedUnitEffects } from "./pendingChoices";
import { resolveZordFusionPartnerSlots, resolveZordFusionSlotAlternatives } from "../dsl/zordBridge";
import {
  applyAllZordFusionMaterials,
  collectZordMaterials,
  fieldCardMatchesPartner,
  fusionMaterialsGoToPower,
  hasAllRequiredFusionMaterials,
  isValidZordUpMaterial,
  limitHandSubstituteMaterials,
  needsZordMaterial,
  requiresAllFusionPartners,
  resolveZordUpCondition,
  zordOffersCommandOrDiscard,
} from "./zord";
import {
  applyMultipleZordDownMaterials,
  applyZordDownPowerMaterials,
  zordDownPowerCardMaterials,
  collectZordDownMaterials,
  needsZordDownDestinationChoice,
  needsZordDownPayment,
} from "./zordDown";
import {
  applyExtendedZordPayment,
  applyMultipleFieldZordMaterials,
  applyOpponentDrawCost,
  extendedMaterialPick,
  collectHoldExtraCommandCandidates,
  evaluateStateGate,
  needsHoldExtraCommand,
  needsOpponentDrawCost,
  needsZordExtendedMaterial,
} from "./zordExtended";
import { clearZordConditionExecuted, markZordConditionExecuted } from "./legend1/set8NamedEffectsB";
import { canUseMothershipForZordRush } from "./mothership";
import { buildEffectHoldPayment } from "./commandPayment";
import { markBattleBlocked } from "./turnModifiers";
import { rk11IsHandSubstitute } from "./rk/rk11Fields";
import { applyDeusGeneOnRush } from "./rs4NcEffects";

export const EFFECT_RUSH_PICK = "effect_rush_pick";
export const EFFECT_RUSH_MATERIAL = "effect_rush_material";
export const EFFECT_RUSH_DESTINATION = "effect_rush_destination";
/** 母艦（ジャガーバルカン等）: S ユニットを送るかわりにコマンドをホールドする。 */
export const EFFECT_RUSH_MOTHERSHIP = "effect_rush_mothership";
/** RS-359 デンジ犬アイシー【最後の手段】: 山札から追加条件に必要なユニットのカードを選ぶ。 */
export const EFFECT_RUSH_ICY_DECK = "effect_rush_icy_deck";
/**
 * 必要パワー「－」（「自軍「X」1体を捨札にすれば必要パワー0になる」等）のカードを、必要パワーを満たした状態で効果で出すとき:
 * 追加条件を使う（素材を送って必要パワー0）か、使わない（必要パワーを満たして出す）かを選ぶ。
 * 追加条件は「すれば」の任意（R-RUSH-21 の「追加条件は満たすこと」は「－」の追加条件を強制しない）。
 */
export const EFFECT_RUSH_PAY_MODE = "effect_rush_pay_mode";
/** 支払い方の選択肢: 追加条件を使う / 使わずに必要パワーを満たして出す（castoff の選択も同じトークン）。 */
export const PAY_MODE_ZORD_DOWN = "zord_down";
export const PAY_MODE_POWER = "pay_power";

const EFFECT_RUSH_CHOICE_IDS = new Set([
  EFFECT_RUSH_PICK,
  EFFECT_RUSH_MATERIAL,
  EFFECT_RUSH_DESTINATION,
  EFFECT_RUSH_MOTHERSHIP,
  EFFECT_RUSH_ICY_DECK,
  EFFECT_RUSH_PAY_MODE,
]);

/**
 * RS-359 デンジ犬アイシー【最後の手段】
 * 「これが自軍ラッシュエリアにある間、自分がOTのLユニットをラッシュするとき、これを捨札にして次の効果を発動できる⇒
 *  自軍山札から、そのLユニットの追加条件を満たすために必要なユニットのカードを1枚選び捨札にすれば、
 *  必要なユニットの1体を捨札にしたことにできる。その後、山札をシャッフルする。」
 * RS-249 Vコマンダーで山札から出す Vレックスロボにも使える（grnrngr/faq-card-6 RS-359 Q）。2体あればそれぞれ使える（同 Q）。
 */
const DENJI_ICY_CARD_ID = "RS-359";

function icyApplies(state: GameState, card: CardInstance): boolean {
  const def = getDefinition(state.definitions, card.cardId);
  if (!def || def.type !== "unit" || unitSizeOf(state.definitions, card) !== "L" || !cardHasCategory(def, "OT")) return false;
  // 「捨札にしたことにできる」だけなので、「パワーゾーンに送る」追加条件は補えない（rules/legend1/icyLastResort.ts と同じ）。
  const conditionId = resolveZordUpCondition(state.definitions, card.cardId)?.conditionId ?? getZordCondition(card.cardId);
  if (conditionId === "discard_fusion_unit") return !fusionMaterialsGoToPower(state.definitions, card.cardId);
  return conditionId?.startsWith("discard_") === true || conditionId === "send_s_unit_to_discard";
}

/** 使えるデンジ犬アイシー（自軍ラッシュエリア）。 */
function icyIds(state: GameState, playerId: PlayerId, card: CardInstance): string[] {
  if (!icyApplies(state, card)) return [];
  return state.players[playerId].rush
    .filter((c) => c.cardId === DENJI_ICY_CARD_ID && c.instanceId !== card.instanceId)
    .map((c) => c.instanceId);
}

/** 山札にある、追加条件に必要なユニットのカード。 */
function icyDeckMaterialIds(state: GameState, playerId: PlayerId, card: CardInstance): string[] {
  return state.players[playerId].deck
    .filter((c) => c.instanceId !== card.instanceId)
    // 「必要なユニットのカード」— ビークル（RS-571 の「デカバイク」）は補えない。
    .filter((c) => getDefinition(state.definitions, c.cardId)?.type === "unit")
    .filter((c) => isValidZordUpMaterial(state.definitions, card.cardId, card.instanceId, c))
    .map((c) => c.instanceId);
}

// ---------------------------------------------------------------------------
// 合体（「合体―A＋B＋…」）の追加条件をデンジ犬アイシーで補う（RS-605 異次元からの翼でセイクウオーを出す。atwiki/page-1489 Q1）。
// 合体ユニットの枠（resolveZordFusionPartnerSlots）ごとに別々のカードを割り当てられるかで判定する（同じ枠のカードを山札から
// 選んでも足りない枠は補えない。grnrngr/faq-card-6 RS-359 Q2）。「（または、A＋B）」の枠を持つカードは対象外。

function fusionSlots(cardId: string): string[][] | null {
  const slots = resolveZordFusionPartnerSlots(cardId);
  if (slots.length === 0 || resolveZordFusionSlotAlternatives(cardId).size > 0) return null;
  return slots;
}

/** cards をそれぞれ別の枠に割り当てられるか（used の枠は使えない）。 */
function assignFusionSlots(
  definitions: GameState["definitions"],
  slots: string[][],
  cards: CardInstance[],
  used: Set<number> = new Set(),
): Set<number> | null {
  if (cards.length === 0) return used;
  const [head, ...rest] = cards;
  for (let i = 0; i < slots.length; i += 1) {
    if (used.has(i)) continue;
    if (!slots[i]!.some((id) => fieldCardMatchesPartner(definitions, head!, id))) continue;
    const done = assignFusionSlots(definitions, slots, rest, new Set([...used, i]));
    if (done) return done;
  }
  return null;
}

/**
 * chosen（割り当て済み）に、場の残りの候補 field と、アイシー icyLeft 体ぶんの山札のカード deck を加えて、
 * すべての枠をそろえられるか。
 */
function fusionCompletable(
  definitions: GameState["definitions"],
  slots: string[][],
  chosen: CardInstance[],
  field: CardInstance[],
  deck: CardInstance[],
  icyLeft: number,
): boolean {
  if (!assignFusionSlots(definitions, slots, chosen)) return false;
  if (chosen.length >= slots.length) return true;
  for (const card of field) {
    if (fusionCompletable(definitions, slots, [...chosen, card], field.filter((c) => c !== card), deck, icyLeft)) return true;
  }
  if (icyLeft > 0) {
    const seen = new Set<string>();
    for (const card of deck) {
      if (seen.has(card.cardId)) continue;
      seen.add(card.cardId);
      if (fusionCompletable(definitions, slots, [...chosen, card], field, deck.filter((c) => c !== card), icyLeft - 1)) return true;
    }
  }
  return false;
}

function fusionFieldCandidates(state: GameState, playerId: PlayerId, card: CardInstance): CardInstance[] {
  return collectZordMaterials(state.players[playerId], state.definitions, card.cardId, card.instanceId);
}

function fusionDeckCandidates(state: GameState, playerId: PlayerId, card: CardInstance): CardInstance[] {
  return state.players[playerId].deck.filter(
    (c) => c.instanceId !== card.instanceId && isValidZordUpMaterial(state.definitions, card.cardId, card.instanceId, c),
  );
}

function findCards(state: GameState, playerId: PlayerId, ids: string[]): CardInstance[] {
  const p = state.players[playerId];
  const all = [...p.rush, ...p.battle, ...p.deck, ...p.discard];
  return ids.map((id) => all.find((c) => c.instanceId === id)).filter((c): c is CardInstance => !!c);
}

/** デンジ犬アイシーで補える素材の数（アイシーの数と山札の候補の少ない方）。 */
function icySupplyCount(state: GameState, playerId: PlayerId, card: CardInstance): number {
  const icy = icyIds(state, playerId, card);
  if (icy.length === 0) return 0;
  return Math.min(icy.length, icyDeckMaterialIds(state, playerId, card).length);
}

export function isEffectRushChoice(pending: PendingEffectChoice | undefined): boolean {
  return !!pending && EFFECT_RUSH_CHOICE_IDS.has(pending.effectId);
}

type EffectRushPlan =
  /** opponentDraw: 追加条件「相手は1枚ドローする」を実行してから出す。 */
  | { kind: "none"; opponentDraw?: boolean }
  | { kind: "fusion" }
  /** 追加条件「追加で自軍コマンドをNつホールドする」: ホールドするコマンドを選んでから出す。 */
  | { kind: "hold"; holdIds: string[]; needed: number }
  /** 追加条件「手札を1枚捨札にする」等（場以外のカードも使う追加条件）: 素材を選んで実行してから出す。 */
  | { kind: "extended"; materials: string[]; needed: number }
  | {
      kind: "up" | "down";
      materials: string[];
      needed: number;
      /**
       * 「コマンドゾーンに送るか捨札にする」「自軍ゾーンに送る」（XG2-005〜007。"discard" はパワーゾーン）で送り先を選べる。
       */
      destinationChoice: boolean;
      /** 「それぞれ」: 1体ごとに送り先を選ぶ（grnrngr/faq-card-4 RS-196 Q2）。 */
      perUnitDestination?: boolean;
      /** 母艦の代替でホールドできるコマンド（必要数以上あるときだけ）。 */
      mothershipHoldIds?: string[];
      /** 必要パワー「－」: 必要パワーも満たしているので、追加条件を使わずに出すこともできる（EFFECT_RUSH_PAY_MODE で選ぶ）。 */
      powerAlternative?: boolean;
    };

/**
 * ルール: R-HOLD-04, R-RUSH-21 — 効果で「追加条件を満たして」出すときも、母艦（RS-076 ジャガーバルカン等）の
 * 「S ユニットを送るかわりに『アーステクノロジー』の自軍コマンドを1つホールドする」を使える。選んだ時点で
 * 適正な対象なら、出すカード自身（コマンドゾーンのダイナマッハ）をホールドしてもよい（faq-card-2 RS-076 Q3）。
 */
function effectRushMothershipHoldIds(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  needed: number,
): string[] | undefined {
  const player = state.players[playerId];
  const kind = canUseMothershipForZordRush(state.definitions, player, card.cardId);
  if (!kind) return undefined;
  const category = kind.commandCategory;
  const ids = player.command
    .filter((c) => {
      if (c.commandHeld) return false;
      const def = getDefinition(state.definitions, c.cardId);
      return !!def && cardHasCategory(def, category);
    })
    .map((c) => c.instanceId);
  return ids.length >= needed ? ids : undefined;
}

/**
 * 「－」の追加条件の素材と必要数。パワーカードを素材にする追加条件（XG6-032 巨大邪神14
 * 「必要パワーの数字が5以上の自軍パワーを4枚捨札にすれば必要パワー0」）は自軍パワーゾーンのカード、
 * それ以外はラッシュ・バトルエリアのユニット。
 */
function effectZordDownMaterials(
  player: GameState["players"][PlayerId],
  definitions: GameState["definitions"],
  card: CardInstance,
  def: CardDefinition,
): { ids: string[]; needed: number } {
  const powerMaterials = zordDownPowerCardMaterials(player, definitions, card.cardId);
  if (powerMaterials) return powerMaterials;
  return {
    ids: collectZordDownMaterials(player, definitions, card.cardId, card.instanceId).map((c) => c.instanceId),
    needed: additionalUnitCount(def),
  };
}

function additionalUnitCount(def: CardDefinition): number {
  const count = def.rushAdditionalCondition?.unitCount;
  return typeof count === "number" && count > 0 ? count : 1;
}

/**
 * 効果でラッシュエリアに出せるか、出すときに実行する追加条件。出せなければ null。
 * requireConditions が false なら条件なし（R-RUSH-20）。
 */
export function planEffectRush(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  requireConditions: boolean,
  ignorePowerCost = false,
): EffectRushPlan | null {
  return withoutRushCategoryHold(() => planEffectRushNow(state, playerId, card, requireConditions, ignorePowerCost));
}

function planEffectRushNow(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  requireConditions: boolean,
  ignorePowerCost: boolean,
): EffectRushPlan | null {
  const def = getDefinition(state.definitions, card.cardId);
  if (!def || !isRushable(def)) return null;
  // ルール: R-KW-BREAKER-01/02 — ブレイカーは、本来のカード名が同名の自軍ユニット・ビークルがあればラッシュできない。効果でラッシュエリアに
  // 出すのもラッシュなので、追加条件を満たさなくてよい効果でも出せない（2026-12-20 報告 ?s=qthyYFhh: 異次元からの翼で2体目の
  // スーパーゴセイレッドを出せた）。出す直前（continuePendingEffectRush）にも見るので、同名を2枚選んだときの2枚目も止まる。
  if (breakerBlocksSameNameRush(state.players[playerId], state.definitions, card.cardId)) return null;
  if (!canRushFromCurrentZone(state, playerId, card)) return null;
  if (!requireConditions) return { kind: "none" };

  const player = state.players[playerId];
  const power = countAvailablePower(state, playerId);
  const cost = effectivePowerCost(state, playerId, parsePowerCost(def.powerCost) + redRacerPowerCostBonus(state, playerId, card.cardId));

  if (needsZordDownPayment(card.cardId, def.powerCost, def)) {
    // 「－」の追加条件は任意（「…すれば必要パワー0になる」）。必要パワーを満たさなくてよいなら使う意味がない。
    if (ignorePowerCost) return { kind: "none" };
    const { ids: materials, needed } = effectZordDownMaterials(player, state.definitions, card, def);
    const reduced =
      materials.length >= needed
        ? rushPowerCost(state, playerId, def, {
            zordMaterialInstanceIds: materials.slice(0, needed),
            zordMaterialInstanceId: materials[0],
          })
        : Infinity;
    const downOk = materials.length >= needed && power >= reduced;
    const destinationChoice = needsZordDownDestinationChoice(card.cardId, state.definitions, true);
    // 必要パワーも満たしていれば、追加条件を使うか使わないかを選ぶ（XG3-063 キャストオフでパワー7のときのドレイクRF等）。
    if (power >= cost) return downOk ? { kind: "down", materials, needed, destinationChoice, powerAlternative: true } : { kind: "none" };
    if (!downOk) return null;
    return { kind: "down", materials, needed, destinationChoice };
  }

  // 必要パワーの確認が先（追加条件の実行で満たすことはできない）。
  if (!ignorePowerCost && power < cost) return null;

  if (
    !isZordUpCost(def.powerCost) ||
    !rushAdditionalConditionApplies(state, playerId, card.cardId)
  ) {
    return { kind: "none" };
  }

  if (requiresAllFusionPartners(card.cardId)) {
    if (hasAllRequiredFusionMaterials(player, state.definitions, card.cardId, card.instanceId)) return { kind: "fusion" };
    // デンジ犬アイシー【最後の手段】で、足りない合体ユニットを山札のカードで補う。
    const slots = fusionSlots(card.cardId);
    const icy = icyIds(state, playerId, card).length;
    if (!slots || icy === 0) return null;
    const field = fusionFieldCandidates(state, playerId, card);
    if (!fusionCompletable(state.definitions, slots, [], field, fusionDeckCandidates(state, playerId, card), icy)) return null;
    return { kind: "up", materials: field.map((c) => c.instanceId), needed: slots.length, destinationChoice: false };
  }

  if (needsZordMaterial(state.definitions, card.cardId)) {
    const needed = additionalUnitCount(def);
    const materials = limitHandSubstituteMaterials(
      player,
      state.definitions,
      card.cardId,
      card.instanceId,
      collectZordMaterials(player, state.definitions, card.cardId, card.instanceId),
      needed,
    ).map((c) => c.instanceId);
    const mothershipHoldIds = effectRushMothershipHoldIds(state, playerId, card, needed);
    const icySupply = icySupplyCount(state, playerId, card);
    if (materials.length + icySupply < needed && !mothershipHoldIds) return null;
    // 送り先を選ぶ追加条件は手札からのラッシュ（rules/zordSetup.ts needsDestinationChoice）と同じ判定にする。
    // 2026-12-10: 「send_s_unit_to_command_or_discard」だけにしていたので、RS-605 異次元からの翼で出すスカイアルファー
    // （「自軍ゾーンに送る」）の素材が選べずにパワーゾーンへ送られた（X の不具合報告 #レンストアプリ改善）。
    const conditionId = resolveZordUpCondition(state.definitions, card.cardId)?.conditionId ?? getZordCondition(card.cardId);
    const destinationChoice = zordOffersCommandOrDiscard(card.cardId, conditionId);
    return {
      kind: "up",
      materials,
      needed,
      destinationChoice,
      ...(destinationChoice && destinationPerUnit(def) ? { perUnitDestination: true } : {}),
      mothershipHoldIds,
    };
  }

  // ルール: R-RUSH-21 — 「追加条件は満たすこと」は、素材を使う追加条件以外も満たす（実行する）。
  const condition = resolveRushAdditionalCondition(card.cardId, def);
  if (condition?.conditionId === "state_gate") {
    // 「特徴「母艦」を持つ自軍ユニットがある」等の状態: 満たしていなければ出せない（RS-641【スクランブル】等）。
    return evaluateStateGate(state, playerId, condition) ? { kind: "none" } : null;
  }
  if (needsOpponentDrawCost(state.definitions, card.cardId)) return { kind: "none", opponentDraw: true };
  if (needsHoldExtraCommand(state.definitions, card.cardId)) {
    const needed = condition?.unitCount ?? 1;
    // ルール: R-HOLD-04 — 選んだ時点で適正な対象なら、その後ホールドしても出せる。コマンドゾーンから出すこれ自身を
    // ホールドして追加条件を満たし、そのまま出してよい（atwiki/page-249 コメント・faq-card-2 RS-076 Q3 の母艦と同じ扱い）。
    const holdIds = collectHoldExtraCommandCandidates(player, state.definitions).map((c) => c.instanceId);
    return holdIds.length >= needed ? { kind: "hold", holdIds, needed } : null;
  }
  if (needsZordExtendedMaterial(state.definitions, card.cardId)) {
    const { needed, ids: materials } = extendedMaterialPick(player, state.definitions, card.cardId, card.instanceId);
    if (needed <= 0 || materials.length < needed) return null;
    return { kind: "extended", materials, needed };
  }
  return { kind: "none" };
}

/** 自軍コマンドゾーンのリリース状態の、指定サイズのユニットカード。 */
export function releasedCommandUnitIds(
  state: GameState,
  playerId: PlayerId,
  size: "S" | "M" | "L",
): string[] {
  return state.players[playerId].command
    .filter((c) => {
      if (c.commandHeld) return false;
      const def = getDefinition(state.definitions, c.cardId);
      return def?.type === "unit" && unitSizeOf(state.definitions, c) === size;
    })
    .map((c) => c.instanceId);
}

/** 効果ラッシュの候補のうち、実際に出せるもの。 */
export function filterEffectRushCandidates(
  state: GameState,
  playerId: PlayerId,
  fromZone: EffectRushSourceZone,
  candidateIds: string[],
  requireConditions: boolean,
  ignorePowerCost = false,
): string[] {
  const player = state.players[playerId];
  return candidateIds.filter((id) => {
    const found = findInZone(player, fromZone, id);
    if (!found) return false;
    return planEffectRush(state, playerId, found.card, requireConditions, ignorePowerCost) !== null;
  });
}

/** ids のカードを fromZone から自軍ラッシュエリアに移した仮の状態（追加条件の判定用）。 */
function withCardsInRush(state: GameState, playerId: PlayerId, fromZone: EffectRushSourceZone, ids: string[]): GameState {
  const player = state.players[playerId];
  const zone = player[fromZone] as CardInstance[];
  const moving = zone.filter((c) => ids.includes(c.instanceId)).map(leaveCommandZone);
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      [fromZone]: zone.filter((c) => !ids.includes(c.instanceId)),
      rush: [...player.rush, ...moving],
    }),
  };
}

export type StartEffectRushInput = {
  playerId: PlayerId;
  phasePlayerId: PlayerId;
  effectId: string;
  sourceCardId: string;
  sourceInstanceId?: string;
  fromZone: EffectRushSourceZone;
  candidates: string[];
  /** 選べる上限。 */
  maxCount: number;
  requireConditions: boolean;
  /** 追加条件は満たすが必要パワーは満たさなくてよい（RS-249）。 */
  ignorePowerCost?: boolean;
  /**
   * 候補が上限以下でもプレイヤーに選ばせる（「1枚選び…出してもよい」）。
   * 既定で選ばせる（効果ラッシュの文言は「出してもよい」で任意 — RS-005 atwiki/page-249、
   * grnrngr/faq-card-1 RS-005 Q1）。`mandatory: true` のときだけ候補全員を自動で出す。
   */
  alwaysAsk?: boolean;
  /** 「出す」（任意でない）効果ラッシュ。候補が上限以下なら選択なしで全員を出す。 */
  mandatory?: boolean;
  /** 出したユニットは、このターン、バトルエリアに出られない。 */
  blockBattleEntryThisTurn?: boolean;
  /** 「1枚選び、…出す」（任意でない）: 選択・追加条件の素材の選択を見送れない（RS-605）。 */
  forced?: boolean;
  /** 出したユニットを、このビークルにライドした状態で出す（XG4-009【緊急出動】）。 */
  mountOnInstanceId?: string;
};

/**
 * 効果ラッシュを開始する。プレイヤーが上限まで選ぶ（任意）。`mandatory` で候補が上限以下なら全員を出す順に積む。
 * 出せる候補が無ければ state をそのまま返す。
 */
export function startEffectRush(state: GameState, input: StartEffectRushInput): GameState {
  const candidates = filterEffectRushCandidates(
    state,
    input.playerId,
    input.fromZone,
    input.candidates,
    input.requireConditions,
    input.ignorePowerCost,
  );
  // R-RUSH-23 — 「2枚まで選び」は先に選んでから1枚ずつ出す。先に出す候補がラッシュエリアにあれば追加条件を満たせる候補も選べる
  // （grnrngr/faq-card-4 RS-241 Q2: ランドバルカンでボウケンレッドを出した後、それを捨札にしてボウケンレッドAT を出せる）。
  // 出す時点で条件を満たさなければ、その候補は出さない（continuePendingEffectRush）。
  if (input.requireConditions && input.maxCount >= 2 && candidates.length > 0) {
    const hypothetical = withCardsInRush(state, input.playerId, input.fromZone, candidates);
    const later = filterEffectRushCandidates(
      hypothetical,
      input.playerId,
      input.fromZone,
      input.candidates.filter((id) => !candidates.includes(id)),
      input.requireConditions,
      input.ignorePowerCost,
    );
    candidates.push(...later);
  }
  if (candidates.length === 0 || input.maxCount <= 0) return state;

  const base: PendingEffectRush = {
    playerId: input.playerId,
    phasePlayerId: input.phasePlayerId,
    effectId: input.effectId,
    sourceCardId: input.sourceCardId,
    sourceInstanceId: input.sourceInstanceId,
    fromZone: input.fromZone,
    requireConditions: input.requireConditions,
    ignorePowerCost: input.ignorePowerCost,
    blockBattleEntryThisTurn: input.blockBattleEntryThisTurn,
    ...(input.forced ? { forced: true } : {}),
    ...(input.mountOnInstanceId ? { mountOnInstanceId: input.mountOnInstanceId } : {}),
    ...(state.pendingEffectRush ? { outer: state.pendingEffectRush } : {}),
    queue: [],
  };

  if (input.mandatory && candidates.length <= input.maxCount && !input.alwaysAsk) {
    return continuePendingEffectRush({
      ...state,
      pendingEffectRush: { ...base, queue: candidates },
    });
  }

  return openPickChoice(
    { ...state, pendingEffectRush: { ...base, picking: { candidates, remaining: input.maxCount } } },
  );
}

/**
 * 「すべて出す」効果（RS-284【スワンウィング】）: 出す順が決まったカードを1体ずつ出す。1体のラッシュへの反応が終わるまで、次のカードは
 * 元のゾーンに残る。順番が来たときに元のゾーンに無いカード・出せないカードは飛ばす（R-RUSH-23）。
 */
export function rushInOrder(
  state: GameState,
  input: Pick<PendingEffectRush, "playerId" | "phasePlayerId" | "effectId" | "sourceCardId" | "sourceInstanceId" | "fromZone">,
  orderedIds: string[],
): GameState {
  return continuePendingEffectRush({
    ...state,
    pendingEffectRush: { ...input, requireConditions: false, ...(state.pendingEffectRush ? { outer: state.pendingEffectRush } : {}), queue: orderedIds },
  });
}

function openChoice(state: GameState, choice: Omit<PendingEffectChoice, "phasePlayerId" | "playerId">): GameState {
  const pending = state.pendingEffectRush!;
  return {
    ...state,
    pendingEffectChoice: {
      playerId: pending.playerId,
      phasePlayerId: pending.phasePlayerId,
      selectedInstanceIds: [],
      ...choice,
    },
    activePlayer: pending.playerId,
  };
}

function openPickChoice(state: GameState): GameState {
  const pending = state.pendingEffectRush!;
  return openChoice(state, {
    effectId: EFFECT_RUSH_PICK,
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: pending.sourceInstanceId,
    kind: "select_unit",
    validInstanceIds: pending.picking!.candidates,
    optional: !pending.forced,
  });
}

function closeChoice(state: GameState): GameState {
  const pending = state.pendingEffectRush;
  // 効果ラッシュの選択の後ろに積まれていた選択（ライドラプターの前に開いた RS-558 のドロー等）は、効果ラッシュを終えるまで預かる。
  // 預からないと選択を閉じたときに消えていた。
  const waiting = state.pendingEffectChoice?.resumeChoice;
  const kept =
    pending && waiting
      ? { ...pending, resumeChoice: pending.resumeChoice ? appendResumeChoice(pending.resumeChoice, waiting) : waiting }
      : pending;
  return {
    ...state,
    pendingEffectRush: kept,
    pendingEffectChoice: undefined,
    activePlayer: pending?.phasePlayerId ?? state.activePlayer,
  };
}

/** 効果ラッシュを終える。預かっていた選択があれば開く（開いている選択があればその後に積む）。 */
function finishEffectRush(state: GameState): GameState {
  const resume = state.pendingEffectRush?.resumeChoice;
  const triggers = state.pendingEffectRush?.resumeTriggers ?? [];
  const closed = withPending(state, state.pendingEffectRush?.outer);
  const done = triggers.length > 0 ? { ...closed, effectRushTriggerQueue: [...triggers, ...(closed.effectRushTriggerQueue ?? [])] } : closed;
  if (!resume) return done.pendingEffectRush ? done : promoteDeferredBattleEntry(done);
  if (done.pendingEffectChoice) return { ...done, pendingEffectChoice: appendResumeChoice(done.pendingEffectChoice, resume) };
  return openEffectChoice(done, resume);
}

/**
 * source の効果で出すユニットを選んでいる途中なら、その効果のラッシュを取りやめる（RK-208【迎撃の毒矢】・XG7-059【ゲームスタート……】で
 * 効果が無効になったとき）。預かっていた選択は返し、待たせていた誘発は待ち行列に戻す。
 */
export function cancelEffectRushFrom(state: GameState, source: Pick<PendingEffectChoice, "sourceCardId" | "sourceInstanceId">): { state: GameState; resumeChoice?: PendingEffectChoice } {
  const rush = state.pendingEffectRush;
  if (!rush || rush.sourceCardId !== source.sourceCardId || rush.sourceInstanceId !== source.sourceInstanceId) return { state };
  const triggers = rush.resumeTriggers ?? [];
  const closed = withPending(state, rush.outer);
  return {
    state: triggers.length > 0 ? { ...closed, effectRushTriggerQueue: [...triggers, ...(closed.effectRushTriggerQueue ?? [])] } : closed,
    resumeChoice: rush.resumeChoice,
  };
}

function withPending(state: GameState, pending: PendingEffectRush | undefined): GameState {
  return { ...state, pendingEffectRush: pending };
}

function stripCommandFlags(card: CardInstance): CardInstance {
  // 追加条件でこれ自身（または先に選んだ2枚目）をホールドしてから出すと、コマンドの支払い済みの印（paymentHeld）も残っていた。
  const { faceDown: _faceDown, ...rest } = leaveCommandZone(card);
  return rest;
}

/** 1体をラッシュエリアに出し、誘発とカウンター窓を処理する。 */
function placeUnit(state: GameState, instanceId: string, executedCondition = false): GameState {
  const pending = state.pendingEffectRush!;
  const owner = state.players[pending.playerId];
  const found = findInZone(owner, pending.fromZone, instanceId);
  if (!found) return state;
  const zoneCards = owner[pending.fromZone].filter((c) => c.instanceId !== instanceId);
  let nextOwner: PlayerState = {
    ...owner,
    [pending.fromZone]: zoneCards,
    // RK-245 等「※これはラッシュするとき、可能ならホールド状態で置く。」— 効果のラッシュでも（atwiki/page-876 Q2）。
    rush: [...owner.rush, rk12PlacesHeldOnRush(state, found.card.cardId) ? { ...stripCommandFlags(found.card), commandHeld: true } : stripCommandFlags(found.card)],
  };
  // XG4-009【緊急出動】: ビークルにライドした状態で出す（rules/xg4/xg4aEffects.ts）。
  if (pending.mountOnInstanceId) nextOwner = { ...nextOwner, rush: nextOwner.rush.map((c) => (c.instanceId === instanceId ? { ...c, mountedOnInstanceId: pending.mountOnInstanceId } : c)) };
  if (pending.blockBattleEntryThisTurn) nextOwner = markBattleBlocked(nextOwner, instanceId);
  // RS-558【鍵の持ち主の願い】: 「追加条件は満たすこと」の効果のラッシュで追加条件を実行したか（ドローは events/emitUnitRushed.ts）。
  nextOwner = executedCondition ? markZordConditionExecuted(nextOwner, instanceId) : clearZordConditionExecuted(nextOwner, instanceId);
  const placed = { ...state, ...updatePlayer(state, pending.playerId, nextOwner), pendingEffectRush: { ...pending, reacting: true as const } };
  // ルール: R-RUSH-24 — 「このとき出したユニットの効果は発動しない」（RS-371【マスキーリボン】等）なら自身の効果を止める。
  const result = finalizeEffectRush(placed, pending.playerId, [instanceId], pending.phasePlayerId, {
    silent: suppressesDeployedUnitEffects(pending),
  });
  return {
    ...result.state,
    log: result.logs.length > 0 ? [...result.state.log, ...result.logs] : result.state.log,
  };
}

/**
 * 効果のラッシュで追加条件を実行したときの記録（手札からのラッシュ core/applyAction.ts と同じ）。
 * - lastZordDiscard: 「この追加条件で捨札にしたカード」（SK-004【凄まじき戦士】・RK-277【究極の闇をもたらす者】・RS-437 白熱する実況）
 * - lastZordExecuted: 追加条件で使った素材（ログの対象）
 * - zordMaterialCardId: 追加条件で捨札にしたカード（RS-625【シルバー専用機】）
 * 常駐の置き換え（RK-022・RK-080・RK-082。rules/errataCardEffects.ts executeSwap）も置き換えはラッシュなので同じ記録を付ける。
 * 2026-12-16: アークルで常駐置き場から出したクウガUFが、4枚捨札にしても「0枚重ねた」扱いになり、他の自軍ユニットが捨札になって
 * 除去耐性も働かなかった（X の不具合報告）。効果のラッシュではこの記録を付けていなかった。
 */
export function recordEffectZordMaterials(state: GameState, before: PlayerState, after: PlayerState, card: CardInstance, chosen: string[]): PlayerState {
  const discardBefore = new Set(before.discard.map((c) => c.instanceId));
  const collateral = zordCollateralStackedIds(before, chosen);
  const discarded = after.discard
    .filter((c) => !discardBefore.has(c.instanceId))
    .filter((c) => !collateral.has(c.instanceId))
    .filter((c) => !rk11IsHandSubstitute(state, before.hand, c, card.cardId))
    .map((c) => c.instanceId);
  const { lastZordDiscard: _d, lastZordExecuted: _e, ...rest } = after;
  let next = rest as PlayerState;
  if (discarded.length > 0) next = { ...next, lastZordDiscard: { rushedInstanceId: card.instanceId, instanceIds: discarded } };
  const executed = chosen.filter((id) => {
    const fromHand = before.hand.find((c) => c.instanceId === id);
    return !fromHand || !rk11IsHandSubstitute(state, before.hand, fromHand, card.cardId);
  });
  if (executed.length > 0) next = { ...next, lastZordExecuted: { rushedInstanceId: card.instanceId, instanceIds: executed } };
  const firstMaterial = chosen.map((id) => findAnyCard(before, id)).find((c): c is CardInstance => !!c);
  if (firstMaterial) next = withMaterialCardId(next, card.instanceId, firstMaterial.cardId);
  return next;
}

/**
 * 追加条件で選んだカードに重なっていて、一緒に捨札になったカード（選んだカードそのものではないもの）。
 * 「この追加条件で捨札にしたカード」には含めない。重ねたカードが捨札になるのは、置き場を離れたカード自身の効果やルール
 * （RK-080 超変身「これが常駐置き場を離れるとき、重ねたカードはすべて捨札になる。」・RK-013 Jパワー等）によるもので、
 * 追加条件で捨札にしたのではないため。
 * 2026-12-19: アークルでクウガUFを出すとき追加条件で超変身を選ぶと、超変身に重なっていたカードまで「捨札にしたカード」として
 * 数えられ、UF の下に全部重なった（X の不具合報告 ?s=DPbVXsqb）。
 */
export function zordCollateralStackedIds(before: PlayerState, chosen: readonly string[]): Set<string> {
  const picked = new Set(chosen);
  const out = new Set<string>();
  const zones = ["hand", "rush", "battle", "operation", "command", "power", "discard", "deck", "exile"] as const;
  const walk = (cards: readonly CardInstance[]) => {
    for (const c of cards) {
      for (const s of c.stackedCards ?? []) {
        if (!picked.has(s.instanceId)) out.add(s.instanceId);
      }
      if (c.stackedCards?.length) walk(c.stackedCards);
    }
  };
  for (const z of zones) walk((before[z] ?? []) as CardInstance[]);
  return out;
}

/** 素材のカード（どのゾーンからでも。重ねたカードも探す）。 */
function findAnyCard(player: PlayerState, instanceId: string): CardInstance | undefined {
  const zones = ["hand", "rush", "battle", "operation", "command", "power", "discard", "deck"] as const;
  for (const z of zones) {
    for (const c of player[z] as CardInstance[]) {
      if (c.instanceId === instanceId) return c;
      const s = (c.stackedCards ?? []).find((x) => x.instanceId === instanceId);
      if (s) return s;
    }
  }
  return undefined;
}

/** 出すユニット（まだ元のゾーンにある。重ねたカードのこともある）に zordMaterialCardId を付ける。 */
function withMaterialCardId(player: PlayerState, unitId: string, materialCardId: string): PlayerState {
  const mark = (c: CardInstance): CardInstance =>
    c.instanceId === unitId
      ? { ...c, zordMaterialCardId: materialCardId }
      : c.stackedCards?.some((x) => x.instanceId === unitId)
      ? { ...c, stackedCards: c.stackedCards.map((x) => (x.instanceId === unitId ? { ...x, zordMaterialCardId: materialCardId } : x)) }
      : c;
  const zones = ["hand", "rush", "battle", "operation", "command", "power", "discard", "deck"] as const;
  const out: PlayerState = { ...player };
  for (const z of zones) (out as Record<string, unknown>)[z] = (player[z] as CardInstance[]).map(mark);
  return out;
}

/** 選んだ素材で追加条件を実行して出す。 */
function executeConditionAndPlace(state: GameState): GameState {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  const owner = state.players[pending.playerId];
  const found = findInZone(owner, pending.fromZone, current.instanceId);
  let next: GameState = withPending(state, { ...pending, current: undefined });
  if (!found) return continuePendingEffectRush(next);
  if (current.chosen.length === 0) {
    // デンジ犬アイシーですべての素材を「捨札にしたことにした」。
    return continueAfterPlacement(placeUnit(next, current.instanceId));
  }
  const applied =
    current.direction === "extended"
      ? applyExtendedZordPayment(owner, state.definitions, found.card.cardId, found.card.instanceId, current.chosen)
      : current.direction === "down" && zordDownPowerCardMaterials(owner, state.definitions, found.card.cardId)
      ? applyZordDownPowerMaterials(owner, state.definitions, found.card.cardId, current.chosen)
      : current.direction === "down"
      ? applyMultipleZordDownMaterials(
          owner,
          state.definitions,
          found.card.cardId,
          found.card.instanceId,
          current.chosen,
          current.destination ?? "discard",
        )
      : withoutRushCategoryHold(() =>
          applyMultipleFieldZordMaterials(
            owner,
            state.definitions,
            found.card.cardId,
            found.card.instanceId,
            current.chosen,
            current.perUnitDestination
              ? current.chosen.map((_, i) => current.destinations?.[i] ?? current.destination ?? "discard")
              : (current.destination ?? "discard"),
          ),
        );
  if (!applied) return continuePendingEffectRush(next);
  next = { ...next, ...updatePlayer(next, pending.playerId, recordEffectZordMaterials(state, owner, applied, found.card, current.chosen)) };
  // RS-203【デウス遺伝子】: 効果のラッシュでも、追加条件で捨札にしたユニットのカードの特徴を追加する（手札からのラッシュと同じ）。
  next = applyDeusGeneOnRush(
    next,
    pending.playerId,
    found.card.cardId,
    current.chosen.map((id) => applied.discard.find((c) => c.instanceId === id)?.cardId).filter((id): id is string => !!id),
  );
  // 追加条件で場から送ったユニットの「ユニットでなくなるとき」（RS-580 等。rules/fieldLeaveQueue.ts）。
  next = emitMaterialsLeftField(state, next, pending.playerId, pending.phasePlayerId, [current.instanceId]);
  // デンジ犬アイシーで「捨札にしたことにした」素材を使ったら、追加条件を実行したことにならない（grnrngr/faq-card-8 RS-558 Q2）。
  return continueAfterPlacement(placeUnit(next, current.instanceId, (current.icyCount ?? 0) === 0));
}

function continueAfterPlacement(state: GameState): GameState {
  if (hasPendingPromptBlockingEffectRush(state)) return state;
  return continuePendingEffectRush(state);
}

/** 素材の選択の種類（手札・パワー・コマンドのカードを使う追加条件では、そのゾーンのカードを選ぶ）。 */
function materialChoiceKind(state: GameState, materials: string[]): PendingEffectChoice["kind"] {
  const owner = state.players[state.pendingEffectRush!.playerId];
  const inZone = (zone: "hand" | "power" | "command") => materials.every((id) => owner[zone].some((c) => c.instanceId === id));
  if (materials.length > 0 && inZone("hand")) return "select_hand";
  if (materials.length > 0 && inZone("power")) return "select_power";
  if (materials.length > 0 && inZone("command")) return "select_command";
  return "select_unit";
}

function openMaterialChoice(state: GameState, materials: string[]): GameState {
  const pending = state.pendingEffectRush!;
  return openChoice(state, {
    effectId: EFFECT_RUSH_MATERIAL,
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: pending.current?.instanceId,
    kind: materialChoiceKind(state, materials),
    validInstanceIds: materials,
    optional: !pending.forced,
  });
}

function currentMaterials(state: GameState): string[] {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  const owner = state.players[pending.playerId];
  const found = findInZone(owner, pending.fromZone, current.instanceId);
  if (!found) return [];
  if (current.direction === "extended") {
    return extendedMaterialPick(owner, state.definitions, found.card.cardId, found.card.instanceId, current.chosen).ids;
  }
  if (current.direction === "down") {
    const powerMaterials = zordDownPowerCardMaterials(owner, state.definitions, found.card.cardId);
    if (powerMaterials) return powerMaterials.ids.filter((id) => !current.chosen.includes(id));
  }
  const all =
    current.direction === "down"
      ? collectZordDownMaterials(owner, state.definitions, found.card.cardId, found.card.instanceId)
      : withoutRushCategoryHold(() => {
          const materials = collectZordMaterials(owner, state.definitions, found.card.cardId, found.card.instanceId);
          const needed = current.needed - current.chosen.length - (current.icyCount ?? 0);
          const left = materials.filter((c) => !current.chosen.includes(c.instanceId));
          return limitHandSubstituteMaterials(owner, state.definitions, found.card.cardId, found.card.instanceId, left, needed, current.chosen);
        });
  const rest = all.filter((c) => !current.chosen.includes(c.instanceId));
  const slots = requiresAllFusionPartners(found.card.cardId) ? fusionSlots(found.card.cardId) : null;
  if (!slots) return rest.map((c) => c.instanceId);
  // 合体: 選ぶと残りの枠をそろえられなくなるカードは候補にしない。
  const chosen = findCards(state, pending.playerId, [...current.chosen, ...(current.icyChosen ?? [])]);
  const deck = fusionDeckCandidates(state, pending.playerId, found.card);
  const icyLeft = icyIds(state, pending.playerId, found.card).length;
  return rest
    .filter((c) => fusionCompletable(state.definitions, slots, [...chosen, c], rest.filter((x) => x !== c), deck, icyLeft))
    .map((c) => c.instanceId);
}

/** 合体: アイシーで山札から選べるカード（足りない枠を補えるものだけ）。 */
function fusionIcyDeckIds(state: GameState, card: CardInstance): string[] | null {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  const slots = requiresAllFusionPartners(card.cardId) ? fusionSlots(card.cardId) : null;
  if (!slots) return null;
  const chosen = findCards(state, pending.playerId, [...current.chosen, ...(current.icyChosen ?? [])]);
  const field = fusionFieldCandidates(state, pending.playerId, card).filter((c) => !current.chosen.includes(c.instanceId));
  const deck = fusionDeckCandidates(state, pending.playerId, card);
  const icyLeft = icyIds(state, pending.playerId, card).length;
  return deck
    .filter((c) => fusionCompletable(state.definitions, slots, [...chosen, c], field, deck.filter((x) => x !== c), Math.max(0, icyLeft - 1)))
    .map((c) => c.instanceId);
}

/** 今のユニットに使えるデンジ犬アイシー（山札に素材の候補があるときだけ）。 */
function currentIcyIds(state: GameState): string[] {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  const owner = state.players[pending.playerId];
  const found = findInZone(owner, pending.fromZone, current.instanceId);
  if (!found) return [];
  const fusionDeck = fusionIcyDeckIds(state, found.card);
  if ((fusionDeck ?? icyDeckMaterialIds(state, pending.playerId, found.card)).length === 0) return [];
  return icyIds(state, pending.playerId, found.card);
}

/** デンジ犬アイシーを捨札にして、山札から素材のカードを選ぶ。 */
function activateIcy(state: GameState, icyInstanceId: string): GameState {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  const owner = state.players[pending.playerId];
  const found = findInZone(owner, pending.fromZone, current.instanceId);
  const icy = findInZone(owner, "rush", icyInstanceId);
  if (!found || !icy) return proceedMaterials(state);
  const deckIds = fusionIcyDeckIds(state, found.card) ?? icyDeckMaterialIds(state, pending.playerId, found.card);
  const discarded: GameState = {
    ...state,
    ...updatePlayer(state, pending.playerId, {
      ...owner,
      rush: owner.rush.filter((c) => c.instanceId !== icyInstanceId),
      discard: [...owner.discard, icy.card],
    }),
  };
  const withIcy = withPending(discarded, {
    ...pending,
    current: { ...current, icyPending: icyInstanceId },
  });
  return openChoice(withIcy, {
    effectId: EFFECT_RUSH_ICY_DECK,
    sourceCardId: DENJI_ICY_CARD_ID,
    sourceInstanceId: icyInstanceId,
    kind: "select_unit",
    validInstanceIds: deckIds,
    optional: true,
  });
}

function shuffledDeck(cards: CardInstance[]): CardInstance[] {
  return shuffleDeckCards(cards);
}

/** 山札から選んだ素材のカードを捨札にし（捨札にしたことにする）、山札をシャッフルする。 */
function resolveIcyDeckPick(state: GameState, deckInstanceId: string | undefined): GameState {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  const owner = state.players[pending.playerId];
  let nextOwner: PlayerState = owner;
  let icyCount = current.icyCount ?? 0;
  let icyChosen = current.icyChosen ?? [];
  if (deckInstanceId) {
    const found = findInZone(owner, "deck", deckInstanceId);
    if (found) {
      nextOwner = {
        ...owner,
        deck: owner.deck.filter((c) => c.instanceId !== deckInstanceId),
        discard: [...owner.discard, { ...found.card, faceDown: false }],
      };
      icyCount += 1;
      icyChosen = [...icyChosen, deckInstanceId];
    }
  }
  nextOwner = { ...nextOwner, deck: shuffledDeck(nextOwner.deck) };
  const next = withPending(
    closeChoice({ ...state, ...updatePlayer(state, pending.playerId, nextOwner) }),
    { ...pending, current: { ...current, icyPending: undefined, icyCount, icyChosen } },
  );
  return proceedMaterials(next);
}

/** 追加条件の素材選択（選択肢が必要数ちょうどなら自動）。 */
function proceedMaterials(state: GameState): GameState {
  const current = state.pendingEffectRush!.current!;
  const remainingNeeded = current.needed - current.chosen.length - (current.icyCount ?? 0);
  if (remainingNeeded <= 0) return executeConditionAndPlace(state);
  const fieldMaterials = currentMaterials(state);
  const icy = current.direction === "up" ? currentIcyIds(state) : [];
  if (icy.length > 0 && fieldMaterials.length + icy.length >= remainingNeeded) {
    // デンジ犬アイシーを使うかどうかはプレイヤーが選ぶ（「発動できる」）。
    return openMaterialChoice(state, [...fieldMaterials, ...icy]);
  }
  const materials = fieldMaterials;
  if (materials.length < remainingNeeded) {
    // 満たせなくなった: このユニットは出さない。
    return continuePendingEffectRush(
      withPending(state, { ...state.pendingEffectRush!, current: undefined }),
    );
  }
  if (current.perUnitDestination && current.destination !== undefined) {
    // 「それぞれ」: 選んだ送り先は次の1体の分。候補がちょうどでも、どれをその送り先にするかを選ぶ（残りが1体なら自動）。
    if (materials.length === 1) return addMaterial(state, materials[0]!);
    return openMaterialChoice(state, materials);
  }
  if (materials.length === remainingNeeded) {
    return executeConditionAndPlace(
      withPending(state, {
        ...state.pendingEffectRush!,
        current: { ...current, chosen: [...current.chosen, ...materials] },
      }),
    );
  }
  return openMaterialChoice(state, materials);
}

/** 素材を1体選んだ。「それぞれ」なら、その1体の送り先を記録し、次の1体の送り先を聞く。 */
function addMaterial(state: GameState, instanceId: string): GameState {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  const chosen = [...current.chosen, instanceId];
  if (!current.perUnitDestination) {
    return proceedMaterials(withPending(state, { ...pending, current: { ...current, chosen } }));
  }
  const destinations = [...(current.destinations ?? []), current.destination ?? "discard"];
  const next = withPending(state, { ...pending, current: { ...current, chosen, destinations } });
  const remainingNeeded = current.needed - chosen.length - (current.icyCount ?? 0);
  if (remainingNeeded <= 0) return executeConditionAndPlace(next);
  return askDestination(next);
}

/**
 * 積まれた効果ラッシュを、操作待ちが無い間だけ1体ずつ進める。
 */
export function continuePendingEffectRush(state: GameState): GameState {
  let next = state;
  for (let guard = 0; guard < 16; guard += 1) {
    const pending = next.pendingEffectRush;
    // 素材を選ぶ窓に並べたアイシーの候補（withIcyFusionChoices）は、その素材で出すカード以外に進む前に片付ける。
    if (!next.pendingEffectChoice && (!pending || next.players[pending.playerId].fusionMaterialPick?.instanceId !== pending.queue[0])) {
      next = settleIcyPhantoms(next);
    }
    if (!pending) return next;
    if (pending.picking || pending.current || heldByRushReaction(next, pending)) return next;
    if (hasPendingPromptBlockingEffectRush(next)) return next;
    if (pending.queue.length === 0) {
      // 「バトルエリアに出たとき」の効果（パーツキャリアー等）から来た場合、保留していた
      // アタック／ストライク選択を再開する。
      return finishEffectRush(next);
    }
    const [head, ...rest] = pending.queue;
    next = withPending(next, { ...pending, queue: rest, reacting: undefined });
    const owner = next.players[pending.playerId];
    const found = findInZone(owner, pending.fromZone, head!);
    if (!found) continue;
    const plan = planEffectRush(next, pending.playerId, found.card, pending.requireConditions, pending.ignorePowerCost);
    if (!plan) continue;

    if (plan.kind === "none") {
      // 追加条件「相手は1枚ドローする」を実行してから出す。
      if (plan.opponentDraw) next = applyOpponentDrawCost(next, pending.playerId);
      next = placeUnit(next, head!, !!plan.opponentDraw);
      continue;
    }
    if (plan.kind === "hold") {
      // 追加条件「追加で自軍コマンドをNつホールドする」: ホールドするコマンドを選ぶ（母艦の代替と同じ手続き）。
      const withHold = withPending(next, {
        ...next.pendingEffectRush!,
        current: { instanceId: head!, direction: "up", needed: plan.needed, chosen: [], extraHold: true },
      });
      return openMothershipHold(withHold, plan.holdIds, plan.needed);
    }
    if (plan.kind === "fusion") {
      // 素材の組み合わせが2通り以上なら、人の側は素材を選ぶ（rules/fusionMaterialPick.ts。確定するとこのカードからまた進める）。
      const beforePick = next;
      const picking = withoutRushCategoryHold(() => openEffectRushFusionPick(beforePick, pending.playerId, head!, !!pending.forced));
      if (picking) return withPending(picking, { ...picking.pendingEffectRush!, queue: [head!, ...rest] });
      const definitions = next.definitions;
      const applied = withoutRushCategoryHold(() =>
        applyAllZordFusionMaterials(owner, definitions, found.card.cardId, found.card.instanceId),
      );
      if (!applied) continue;
      // 合体の素材（場から離れたユニット）も「この追加条件で捨札にしたカード」として記録する（RS-437 白熱する実況）。
      const field = (p: PlayerState) => [...p.rush, ...p.battle].map((c) => c.instanceId);
      const stillThere = new Set(field(applied));
      const materials = field(owner).filter((id) => id !== head && !stillThere.has(id));
      const beforeFusion = next;
      next = { ...next, ...updatePlayer(next, pending.playerId, recordEffectZordMaterials(next, owner, applied, found.card, materials)) };
      next = emitMaterialsLeftField(beforeFusion, next, pending.playerId, pending.phasePlayerId, [head!]);
      // アイシーで「捨札にしたことにした」素材を使ったら、追加条件を実行したことにならない（grnrngr/faq-card-8 RS-558 Q2）。
      const usedIcy = owner.rush.some((c) => isIcyPhantom(c) && materials.includes(c.instanceId));
      next = settleIcyPhantoms(next);
      next = placeUnit(next, head!, !usedIcy);
      continue;
    }

    const withCurrent = withPending(next, {
      ...next.pendingEffectRush!,
      current: {
        instanceId: head!,
        direction: plan.kind,
        needed: plan.needed,
        chosen: [],
      },
    });
    if (plan.kind === "down" && plan.powerAlternative) {
      // 必要パワー「－」で必要パワーも満たしている: 追加条件を使うかをプレイヤーが選ぶ。
      return openChoice(withCurrent, {
        effectId: EFFECT_RUSH_PAY_MODE,
        sourceCardId: pending.sourceCardId,
        sourceInstanceId: head,
        kind: "confirm",
        validInstanceIds: [PAY_MODE_ZORD_DOWN, PAY_MODE_POWER],
        optional: !pending.forced,
      });
    }
    return beginMaterials(withCurrent, plan);
  }
  return next;
}

/** 「それぞれ」の付いた追加条件（1体ごとに送り先を選ぶ。grnrngr/faq-card-4 RS-196 Q2）。 */
function destinationPerUnit(def: CardDefinition): boolean {
  return /それぞれ/.test((resolveRushAdditionalCondition(def.id, def)?.text ?? "").normalize("NFKC"));
}

/**
 * 送り先にコマンドゾーンを選べるか（出すユニットがまだ元の場所にある時点。RS-197 Q4）。
 * 「それぞれ」は次の1体が入る空き、「それぞれ」の無い条件は送る素材すべてが入る空きが要る（atwiki/page-1158 Q1）。
 */
function commandZoneTakesNext(state: GameState): boolean {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  const owner = state.players[pending.playerId];
  const sent = (current.destinations ?? []).filter((d) => d === "command").length;
  const room = COMMAND_ZONE_MAX - owner.command.length - sent;
  return current.perUnitDestination ? room >= 1 : room >= current.needed;
}

/** 送り先の選択を開く。コマンドゾーンに空きが無ければ捨札（パワーゾーンに送る追加条件ではパワーゾーン）にして進む。 */
function askDestination(state: GameState, mothershipHoldIds?: string[]): GameState {
  const pending = state.pendingEffectRush!;
  const current = pending.current!;
  if (!commandZoneTakesNext(state)) {
    // ルール: R-ADD-04 — 空きがあっても捨札を選べる。空きが無ければ捨札（RS-120 Q1）。
    return proceedMaterials(withPending(state, { ...pending, current: { ...current, destination: "discard" } }));
  }
  return openChoice(withPending(state, { ...pending, current: { ...current, destination: undefined } }), {
    effectId: EFFECT_RUSH_DESTINATION,
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: current.instanceId,
    kind: "confirm",
    validInstanceIds: mothershipHoldIds ? ["command", "discard", "mothership"] : ["command", "discard"],
    optional: !pending.forced,
  });
}

/** 追加条件の素材の選択を始める（current を置いた状態から）。 */
function beginMaterials(
  withCurrent: GameState,
  plan: Extract<EffectRushPlan, { kind: "up" | "down" | "extended" }>,
): GameState {
  const pending = withCurrent.pendingEffectRush!;
  if (plan.kind === "extended") return proceedMaterials(withCurrent);
  const materialsAvailable = plan.materials.length >= plan.needed;
  if (plan.mothershipHoldIds && !materialsAvailable) {
    return openMothershipHold(withCurrent, plan.mothershipHoldIds, plan.needed);
  }
  if (plan.destinationChoice) {
    const withPlan = withPending(withCurrent, {
      ...pending,
      current: {
        ...pending.current!,
        destinationChoice: true,
        ...(plan.perUnitDestination ? { perUnitDestination: true, destinations: [] } : {}),
      },
    });
    return askDestination(withPlan, plan.mothershipHoldIds);
  }
  return proceedMaterials(withCurrent);
}

/** 効果ラッシュの選択を解決する（applyEffectChoiceSelect から呼ぶ）。 */
export function resolveEffectRushChoice(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): { state: GameState } | { error: string } {
  const choice = state.pendingEffectChoice;
  const pending = state.pendingEffectRush;
  if (!choice || !pending || !isEffectRushChoice(choice)) return { error: "no_pending_choice" };
  if (choice.playerId !== playerId) return { error: "wrong_player" };
  if (!choice.validInstanceIds.includes(instanceId)) return { error: "invalid_target" };

  if (choice.effectId === EFFECT_RUSH_PICK) {
    const picking = pending.picking!;
    const queue = [...pending.queue, instanceId];
    const candidates = picking.candidates.filter((id) => id !== instanceId);
    const remaining = picking.remaining - 1;
    if (remaining > 0 && candidates.length > 0) {
      return {
        state: openPickChoice(
          withPending(state, { ...pending, queue, picking: { candidates, remaining } }),
        ),
      };
    }
    return {
      state: continuePendingEffectRush(
        closeChoice(withPending(state, { ...pending, queue, picking: undefined })),
      ),
    };
  }

  if (choice.effectId === EFFECT_RUSH_DESTINATION && instanceId === "mothership") {
    const current = pending.current!;
    const owner = state.players[pending.playerId];
    const found = findInZone(owner, pending.fromZone, current.instanceId);
    const holdIds = found
      ? effectRushMothershipHoldIds(state, pending.playerId, found.card, current.needed)
      : undefined;
    if (!holdIds) return { error: "invalid_target" };
    return { state: openMothershipHold(closeChoice(state), holdIds, current.needed) };
  }

  if (choice.effectId === EFFECT_RUSH_MOTHERSHIP) {
    // 直接選択（1枚ずつ）。通常は effect_hold の支払い（resolve_command_payment）で解決される。
    const selected = [...(choice.selectedInstanceIds ?? []), instanceId];
    const needed = choice.selectCount ?? 1;
    if (selected.length < needed) {
      return {
        state: {
          ...state,
          pendingEffectChoice: {
            ...choice,
            selectedInstanceIds: selected,
            validInstanceIds: choice.validInstanceIds.filter((id) => id !== instanceId),
          },
        },
      };
    }
    const owner = state.players[pending.playerId];
    const held: GameState = {
      ...state,
      ...updatePlayer(state, pending.playerId, {
        ...owner,
        command: owner.command.map((c) => (selected.includes(c.instanceId) ? { ...c, commandHeld: true } : c)),
      }),
    };
    return { state: continueEffectRushAfterMothershipHold(held) };
  }

  if (choice.effectId === EFFECT_RUSH_DESTINATION) {
    if (instanceId !== "command" && instanceId !== "discard") return { error: "invalid_target" };
    const next = closeChoice(
      withPending(state, { ...pending, current: { ...pending.current!, destination: instanceId } }),
    );
    return { state: proceedMaterials(next) };
  }

  if (choice.effectId === EFFECT_RUSH_ICY_DECK) {
    return { state: resolveIcyDeckPick(state, instanceId) };
  }

  if (choice.effectId === EFFECT_RUSH_PAY_MODE) {
    const current = pending.current!;
    if (instanceId === PAY_MODE_POWER) {
      // 追加条件を使わず、必要パワーを満たして出す。
      const next = closeChoice(withPending(state, { ...pending, current: undefined }));
      return { state: continueAfterPlacement(placeUnit(next, current.instanceId)) };
    }
    if (instanceId !== PAY_MODE_ZORD_DOWN) return { error: "invalid_target" };
    const owner = state.players[pending.playerId];
    const found = findInZone(owner, pending.fromZone, current.instanceId);
    const plan = found ? planEffectRush(state, pending.playerId, found.card, pending.requireConditions, pending.ignorePowerCost) : null;
    if (!plan || plan.kind !== "down") return { error: "invalid_target" };
    return { state: beginMaterials(closeChoice(state), plan) };
  }

  // 素材選択
  const current = pending.current!;
  if (
    choice.effectId === EFFECT_RUSH_MATERIAL &&
    state.players[pending.playerId].rush.some((c) => c.instanceId === instanceId && c.cardId === DENJI_ICY_CARD_ID) &&
    !currentMaterials(state).includes(instanceId)
  ) {
    return { state: activateIcy(closeChoice(state), instanceId) };
  }
  return { state: addMaterial(closeChoice(state), instanceId) };
}

/** 効果ラッシュの選択をスキップする（「出してもよい」を出さない）。 */
export function skipEffectRushChoice(
  state: GameState,
  playerId: PlayerId,
): { state: GameState } | { error: string } {
  const choice = state.pendingEffectChoice;
  const pending = state.pendingEffectRush;
  if (!choice || !pending || !isEffectRushChoice(choice)) return { error: "no_pending_choice" };
  if (choice.playerId !== playerId) return { error: "wrong_player" };
  if (choice.effectId === EFFECT_RUSH_PICK) {
    return {
      state: continuePendingEffectRush(
        closeChoice(withPending(state, { ...pending, picking: undefined })),
      ),
    };
  }
  // 追加条件の途中: このユニットは出さず、次のユニットへ。
  return {
    state: continuePendingEffectRush(
      closeChoice(withPending(state, { ...pending, current: undefined })),
    ),
  };
}

/**
 * 母艦の代替: ホールドするコマンドを選ぶ（effect_hold の支払いを開いた状態にする）。
 * ルール: R-HOLD-04 — 選んだ時点で適正な対象なら、その後ホールドしても出せる（RS-076 Q3）。
 */
function openMothershipHold(state: GameState, holdIds: string[], needed: number): GameState {
  const pending = state.pendingEffectRush!;
  const withChoice = openChoice(state, {
    effectId: EFFECT_RUSH_MOTHERSHIP,
    sourceCardId: pending.sourceCardId,
    sourceInstanceId: pending.current?.instanceId,
    kind: "select_command",
    commandAction: "hold",
    commandFilter: "released",
    selectCount: needed,
    validInstanceIds: holdIds,
    optional: true,
  });
  const payment = buildEffectHoldPayment(withChoice);
  return payment ? { ...withChoice, pendingCommandPayment: payment } : withChoice;
}

/** 母艦の代替でコマンドをホールドしたあと、追加条件を満たしたものとして出す。 */
export function continueEffectRushAfterMothershipHold(state: GameState): GameState {
  const pending = state.pendingEffectRush;
  const current = pending?.current;
  const cleared = closeChoice(state);
  if (!pending || !current) return cleared;
  const next = withPending(cleared, { ...pending, current: undefined });
  // 「追加で自軍コマンドをホールドする」追加条件の実行（母艦の代わりのホールドは実行ではない: grnrngr/faq-card-8 RS-558 Q1）。
  return continueAfterPlacement(placeUnit(next, current.instanceId, current.extraHold === true));
}
