import { rm3GuruInsectRide } from "../rules/rm/rm3Fields";
import { xg4HoldRideAllowed } from "../rules/xg4/xg4Fields";
import type { CardDefinition } from "@rangers-strike/cards";
import { FEATURE_KEYWORDS } from "../dsl/featureKeywords";
import type { CardInstance, GameState, PlayerId, PlayerState, ZoneName } from "../types/game";
import { getDefinition, isUnit, unitEffectiveCategories, unitSizeOf } from "../core/catalog";
import { unitFeatures } from "../rules/addedFeatures";
import { findInZone } from "../core/helpers";
import { updatePlayer } from "../core/helpers";
import { canMoveUnitToBattle } from "../rules/restrictions";
import { rideEntryView, withRide } from "../rules/sizeSync";
import { getCardDslDocument } from "../dsl/effectLookup";
import { hasKamenRiderTitle } from "../rules/rk/rk1Features";
import { rk8BlocksMount } from "../rules/rk/rk8UnitEffects";
import {
  cardHasGrantKeyword,
  listCardGrantKeywords,
  listRideWithoutRcFeatures,
  riderMatchesVehicleRideWithoutRc,
  vehicleRideWithoutRcNeedsHold,
} from "../dsl/promotedKeywordBridge";

function isVehicle(definitions: Record<string, CardDefinition>, cardId: string): boolean {
  return getDefinition(definitions, cardId)?.type === "vehicle";
}

/** ライダー側キーワード: RC がなくてもライドできる（XG7-034 等 / SX-004 は「車両」ビークル限定）。 */
function riderKeywordAllowsRide(
  riderCardId: string,
  vehicleDef: CardDefinition | undefined,
): boolean {
  if (cardHasGrantKeyword(riderCardId, "can_ride_vehicle")) return true;
  if (
    cardHasGrantKeyword(riderCardId, FEATURE_KEYWORDS.canRideVehicleCar) &&
    (vehicleDef?.features ?? []).includes("車両")
  ) {
    return true;
  }
  return false;
}

/** ビークル側キーワード: 特徴 X の S ユニットはコマンド1ホールドでライド可（XG4-027/099）。 */
function vehicleFeatureHoldRideFeature(vehicleCardId: string): string | null {
  for (const keyword of listCardGrantKeywords(vehicleCardId)) {
    const match = keyword.match(/^feature_s_ride_vehicle_hold_1_commands::(.+)$/);
    if (match) {
      if (match[1] === "ma") return "マシン";
      if (match[1] === "meka") return "メカ";
      return match[1]!;
    }
  }
  return null;
}

function vehicleRideIsExclusive(
  definitions: Record<string, CardDefinition>,
  vehicleCardId: string,
): boolean {
  return /それ以外のユニットはライドできない/.test(getDefinition(definitions, vehicleCardId)?.text ?? "");
}

/** 「※本来のカテゴリに○○を持つSユニットは、ＲＣを持っていなくてもこのビークルにライドでき」の○○。 */
function vehicleCategoryRideWithoutRc(
  definitions: Record<string, CardDefinition>,
  vehicleCardId: string,
): string | undefined {
  const text = getDefinition(definitions, vehicleCardId)?.text ?? "";
  return text.match(/本来のカテゴリに([A-Z]+)を持つSユニットは、[ＲR][ＣC]を持っていなくてもこのビークルにライドでき/)?.[1];
}

/** 「※○○のSユニットは、ＲＣを持っていなくてもこのビークルにライドできる」（○○はカテゴリ略号）の○○。 */
function vehiclePlainCategoryRideWithoutRc(
  definitions: Record<string, CardDefinition>,
  vehicleCardId: string,
): string | undefined {
  const text = getDefinition(definitions, vehicleCardId)?.text ?? "";
  return text.match(/(?:^|※|\s)(WB|MA|OT|ET|DA)のSユニットは、[ＲR][ＣC]を持っていなくてもこのビークルにライドでき/)?.[1];
}

function riderHasRc(definition: CardDefinition | undefined, rider?: Pick<CardInstance, "stackedCards">): boolean {
  if (!definition) return false;
  // RK-079 仮面ライダーの称号「このカードに重ねたユニットのナンバーはＲＣになり」（atwiki/page-661）。
  if (hasKamenRiderTitle(rider)) return true;
  if (definition.comboNumber === "RC") return true;
  const doc = getCardDslDocument(definition.id);
  if (doc?.comboNumber === "RC") return true;
  return (
    doc?.effects?.some(
      (effect) =>
        effect.trigger &&
        "type" in effect.trigger &&
        effect.trigger.type === "riding_combo",
    ) ?? false
  );
}

function vehicleAlreadyRidden(
  rush: CardInstance[],
  vehicleInstanceId: string,
): boolean {
  return rush.some(
    (c) =>
      c.mountedOnInstanceId === vehicleInstanceId &&
      c.instanceId !== vehicleInstanceId,
  );
}

/** RS-381: RC を持たないライダーが、コマンドを1つホールドしてライドできるか。 */
function galeoPulsarHoldRideAllowed(state: GameState, playerId: PlayerId, rider: CardInstance, riderDef: CardDefinition): boolean {
  return (
    unitSizeOf(state.definitions, rider) === "S" &&
    (riderDef.features ?? []).includes("レッド") &&
    state.players[playerId].command.some((cmd) => !cmd.commandHeld)
  );
}

/** RS-381: RC を持たないライダーがガレオパルサーにライドしたら、自軍コマンドを1つホールドする（先頭のリリース状態のもの）。 */
export function holdCommandForGaleoPulsarRide(
  state: GameState,
  playerId: PlayerId,
  riderInstanceId: string,
  vehicleInstanceId: string,
): GameState {
  const player = state.players[playerId];
  const rider = player.battle.find((c) => c.instanceId === riderInstanceId);
  const vehicle = [...player.battle, ...player.rush].find((c) => c.instanceId === vehicleInstanceId);
  if (!rider || !vehicle || vehicle.cardId !== "RS-381" || rider.mountedOnInstanceId !== vehicleInstanceId) return state;
  if (riderHasRc(getDefinition(state.definitions, rider.cardId), rider)) return state;
  const index = player.command.findIndex((c) => !c.commandHeld);
  if (index < 0) return state;
  const command = player.command.map((c, i) => (i === index ? { ...c, commandHeld: true } : c));
  return { ...state, players: { ...state.players, [playerId]: { ...player, command } } };
}

/**
 * ライドするユニットのいまの特徴・カテゴリ（効果で追加された・失ったものを反映。「特徴「メカ」を持つSユニットは…ライドできる」等の判定に使う）
 * を入れた定義表。印刷のままなら state の定義表をそのまま返す。「本来のカテゴリ」で判定する RS-527 には使わない。
 */
function currentRiderDefinitions(state: GameState, playerId: PlayerId, rider: CardInstance): GameState["definitions"] {
  const def = getDefinition(state.definitions, rider.cardId);
  if (!def) return state.definitions;
  const features = unitFeatures(state, playerId, rider);
  const zone = state.players[playerId].battle.some((c) => c.instanceId === rider.instanceId) ? "battle" : "rush";
  const category = unitEffectiveCategories(state, playerId, rider, zone);
  const printedCats = Array.isArray(def.category) ? def.category : def.category ? [def.category] : [];
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (same(features, def.features ?? []) && same(category, printedCats)) return state.definitions;
  const definitions = Object.create(state.definitions) as GameState["definitions"];
  definitions[rider.cardId] = { ...def, features, category } as CardDefinition;
  return definitions;
}

/** ラッシュ進入時にライド可能な未搭乗ビークル（自軍ラッシュ、未バトル進入）。 */
export function findRideVehicleForRider(
  state: GameState,
  playerId: PlayerId,
  rider: CardInstance,
): CardInstance | null {
  const player = state.players[playerId];
  const definitions = currentRiderDefinitions(state, playerId, rider);
  const riderDef = getDefinition(definitions, rider.cardId);
  if (!riderDef || !isUnit(riderDef)) return null;
  if (rider.mountedOnInstanceId) return null;

  const candidates = player.rush.filter((c) => {
    if (c.instanceId === rider.instanceId) return false;
    if (!isVehicle(state.definitions, c.cardId)) return false;
    if (vehicleAlreadyRidden(player.rush, c.instanceId)) return false;
    return true;
  });

  for (const vehicle of candidates) {
    if (riderHasRc(riderDef, rider)) return vehicle;
    // RS-381 ガレオパルサーは、RC を持たない「レッド」の S ユニットが自軍コマンドを1つホールドしてライドする（mount_ride でホールド）。
    if (vehicle.cardId === "RS-381") {
      if (galeoPulsarHoldRideAllowed(state, playerId, rider, riderDef)) return vehicle;
      continue;
    }
    if (
      (riderMatchesVehicleRideWithoutRc(definitions, vehicle.cardId, rider) ||
        // RM-058 老師グルで「昆虫」を追加された「メカ」の S ユニット（rules/rm/rm3Fields.ts）。
        rm3GuruInsectRide(state, playerId, vehicle.cardId, rider.cardId)) &&
      (!vehicleRideWithoutRcNeedsHold(vehicle.cardId) || player.command.some((cmd) => !cmd.commandHeld))
    ) {
      return vehicle;
    }
    if (
      riderKeywordAllowsRide(
        rider.cardId,
        getDefinition(state.definitions, vehicle.cardId),
      )
    ) {
      return vehicle;
    }
    const holdFeature = vehicleFeatureHoldRideFeature(vehicle.cardId);
    if (
      holdFeature &&
      unitSizeOf(state.definitions, rider) === "S" &&
      (riderDef.features ?? []).includes(holdFeature) &&
      player.command.some((cmd) => !cmd.commandHeld)
    ) {
      return vehicle;
    }
    const allowed = listRideWithoutRcFeatures(vehicle.cardId);
    if (allowed.length > 0) continue;
  }

  if (riderHasRc(riderDef, rider)) {
    return candidates[0] ?? null;
  }

  return (
    candidates.find(
      (vehicle) =>
        riderMatchesVehicleRideWithoutRc(definitions, vehicle.cardId, rider) &&
        (!vehicleRideWithoutRcNeedsHold(vehicle.cardId) || player.command.some((cmd) => !cmd.commandHeld)),
    ) ?? null
  );
}

/** チェイス等: ライダーが対象ビークルにライド可能か。 */
export function canRiderMountVehicle(
  state: GameState,
  playerId: PlayerId,
  rider: CardInstance,
  vehicleInstanceId: string,
  /** チェイスの乗り換え先: バトルエリアにあるライドされていないビークルも候補にする（R-KW-CHASE-02・atwiki/page-156）。 */
  options: { allowBattleVehicle?: boolean } = {},
): boolean {
  const player = state.players[playerId];
  const vehicle =
    findInZone(player, "rush", vehicleInstanceId) ??
    (options.allowBattleVehicle ? findInZone(player, "battle", vehicleInstanceId) : null);
  if (!vehicle) return false;
  if (vehicleAlreadyRidden(player.rush, vehicleInstanceId)) return false;
  if (options.allowBattleVehicle && vehicleAlreadyRidden(player.battle, vehicleInstanceId)) return false;

  const printedDef = getDefinition(state.definitions, rider.cardId);
  if (!printedDef || !isUnit(printedDef)) return false;
  const definitions = currentRiderDefinitions(state, playerId, rider);
  const riderDef = getDefinition(definitions, rider.cardId)!;
  // RK-166 仮面ライダーG3「※これはホールド状態のときビークルにライドできない。」（rules/rk/rk8UnitEffects.ts）。
  if (rk8BlocksMount(rider)) return false;

  // RS-527 バルジオン（2nd）「※本来のカテゴリにDAを持つSユニットは、ＲＣを持っていなくてもこのビークルに
  // ライドでき、それ以外のユニットはライドできない」（atwiki/page-1156。page-474 Q3）。
  const categoryRide = vehicleCategoryRideWithoutRc(state.definitions, vehicle.card.cardId);
  if (categoryRide) {
    const cats = Array.isArray(printedDef.category) ? printedDef.category : printedDef.category ? [printedDef.category] : [];
    return unitSizeOf(state.definitions, rider) === "S" && cats.includes(categoryRide as never);
  }

  // ルール: R-KW-RIDE-02 — ビークルに「それ以外のユニットはライドできない」とあれば、
  // RC を持っていても指定外のユニットはライドできない。
  if (vehicleRideIsExclusive(state.definitions, vehicle.card.cardId)) {
    return riderMatchesVehicleRideWithoutRc(definitions, vehicle.card.cardId, rider);
  }

  if (riderHasRc(riderDef, rider)) return true;
  // クロスギャザー ザ・ジェットアクセル XG4-018 ウルフローダー等「自軍コマンドを1つホールドすれば…ライドできる」（rules/xg4/xg4Fields.ts）。
  if (xg4HoldRideAllowed({ ...state, definitions }, vehicle.card.cardId, rider, unitSizeOf(state.definitions, rider))) return player.command.some((cmd) => !cmd.commandHeld);

  // 「※ETのSユニットは、ＲＣを持っていなくてもこのビークルにライドできる。」（RS-393 コマンドアタッカー、atwiki/page-539）
  // 「※DAのSユニットは、ＲＣを持っていなくてもこのビークルにライドできる。」（RS-492 炎の騎馬、atwiki/page-815）
  const plainCategoryRide = vehiclePlainCategoryRideWithoutRc(state.definitions, vehicle.card.cardId);
  if (plainCategoryRide && unitSizeOf(state.definitions, rider) === "S") {
    const cats = Array.isArray(riderDef.category) ? riderDef.category : riderDef.category ? [riderDef.category] : [];
    if (cats.includes(plainCategoryRide as never)) return true;
  }
  // RS-381 ガレオパルサーの※「特徴「レッド」を持つSユニットは、自軍コマンドを1つホールドすれば、ＲＣを持っていなくても
  // このビークルにライドできる。」（atwiki/page-522）— ホールドできるリリース状態のコマンドが必要（ホールドは mount_ride で行う）。
  if (vehicle.card.cardId === "RS-381") return galeoPulsarHoldRideAllowed(state, playerId, rider, riderDef);

  if (
    riderMatchesVehicleRideWithoutRc(definitions, vehicle.card.cardId, rider) ||
    // RM-058 老師グルで「昆虫」を追加された「メカ」の S ユニット（rules/rm/rm3Fields.ts）。
    rm3GuruInsectRide(state, playerId, vehicle.card.cardId, rider.cardId)
  ) {
    // RS-381「自軍コマンドを1つホールドすれば」— ホールドできるリリース状態の自軍コマンドが必要。
    if (vehicleRideWithoutRcNeedsHold(vehicle.card.cardId)) {
      return player.command.some((cmd) => !cmd.commandHeld);
    }
    return true;
  }

  if (
    riderKeywordAllowsRide(
      rider.cardId,
      getDefinition(state.definitions, vehicle.card.cardId),
    )
  ) {
    return true;
  }

  const holdFeature = vehicleFeatureHoldRideFeature(vehicle.card.cardId);
  if (
    holdFeature &&
    unitSizeOf(state.definitions, rider) === "S" &&
    (riderDef.features ?? []).includes(holdFeature) &&
    player.command.some((cmd) => !cmd.commandHeld)
  ) {
    return true;
  }

  const allowed = listRideWithoutRcFeatures(vehicle.card.cardId);
  if (allowed.length > 0) return false;

  return false;
}

/**
 * RC を持たないユニットが「自軍コマンドを1つホールドすれば」ライドできるビークル（RS-381）にライドするとき、
 * ホールドする自軍コマンドが要るか。
 */
export function rideNeedsCommandHold(
  state: GameState,
  rider: CardInstance,
  vehicleCardId: string,
): boolean {
  const riderDef = getDefinition(state.definitions, rider.cardId);
  if (!riderDef || riderHasRc(riderDef, rider)) return false;
  if (riderKeywordAllowsRide(rider.cardId, getDefinition(state.definitions, vehicleCardId))) return false;
  const owner = [...state.players.player2.rush, ...state.players.player2.battle].some((c) => c.instanceId === rider.instanceId) ? "player2" : "player1";
  if (xg4HoldRideAllowed({ ...state, definitions: currentRiderDefinitions(state, owner, rider) }, vehicleCardId, rider, unitSizeOf(state.definitions, rider))) return true;
  return vehicleRideWithoutRcNeedsHold(vehicleCardId);
}

/** ライド状態を付与（バトル進入前検証用）。 */
export function attachRideIfEligible(
  state: GameState,
  playerId: PlayerId,
  rider: CardInstance,
  rideOff?: boolean,
): CardInstance {
  if (rideOff) {
    if (!rider.mountedOnInstanceId) return rider;
    return withRide(state, playerId, rider, undefined);
  }
  if (rider.mountedOnInstanceId) return rider;
  const vehicle = findRideVehicleForRider(state, playerId, rider);
  if (!vehicle) return rider;
  return withRide(state, playerId, rider, vehicle.instanceId);
}

/** バトル進入時ライド — 進入不可ならライドを巻き戻す（ride.md）。 */
export function attachRideForBattleEntry(
  state: GameState,
  playerId: PlayerId,
  rider: CardInstance,
  rideOff?: boolean,
): CardInstance {
  const attached = attachRideIfEligible(state, playerId, rider, rideOff);
  if (rideOff || !attached.mountedOnInstanceId) return attached;
  const riding = rideEntryView(state, playerId, rider, attached.mountedOnInstanceId);
  if (!canMoveUnitToBattle(riding.state, playerId, riding.unit, "rush")) {
    return rider;
  }
  return attached;
}

/** 指定ビークルにライドしてバトル進入できるか（ride.md: 進入不可ならライド無効）。 */
export function canMountRideIntoBattle(
  state: GameState,
  playerId: PlayerId,
  riderInstanceId: string,
  vehicleInstanceId: string,
): boolean {
  const player = state.players[playerId];
  const riderFound = findInZone(player, "rush", riderInstanceId);
  if (!riderFound) return false;
  // ルール: R-KW-RIDE-03 — すでにライドしているユニットは別のビークルにライドできない。
  if (riderFound.card.mountedOnInstanceId) return false;
  if (!canRiderMountVehicle(state, playerId, riderFound.card, vehicleInstanceId)) {
    return false;
  }
  const riding = rideEntryView(state, playerId, riderFound.card, vehicleInstanceId);
  return canMoveUnitToBattle(riding.state, playerId, riding.unit, "rush");
}

/** ラッシュ上でユニットをビークルにライド（チェイス等の内部用。通常のライドはバトル進入時）。 */
export function applyMountRide(
  state: GameState,
  playerId: PlayerId,
  riderInstanceId: string,
  vehicleInstanceId: string,
): GameState | null {
  const player = state.players[playerId];
  const riderFound = findInZone(player, "rush", riderInstanceId);
  const vehicleFound = findInZone(player, "rush", vehicleInstanceId);
  if (!riderFound || !vehicleFound) return null;
  if (!canRiderMountVehicle(state, playerId, riderFound.card, vehicleInstanceId)) {
    return null;
  }

  const rush = [...player.rush];
  rush[riderFound.index] = withRide(state, playerId, riderFound.card, vehicleInstanceId);

  return {
    ...state,
    ...updatePlayer(state, playerId, { ...player, rush }),
  };
}

/** ライド中ビークルの instanceId（ラッシュまたはバトル）。 */
export function findMountedVehicle(
  state: GameState,
  playerId: PlayerId,
  rider: CardInstance,
): CardInstance | null {
  if (!rider.mountedOnInstanceId) return null;
  return (
    findRiddenVehicleInField(state, playerId, rider.mountedOnInstanceId)?.card ?? null
  );
}

/** ライド先ビークルがいるゾーン（ラッシュまたはバトル）。 */
export function findRiddenVehicleInField(
  state: GameState,
  playerId: PlayerId,
  vehicleInstanceId: string,
): { card: CardInstance; zone: "rush" | "battle" } | null {
  const player = state.players[playerId];
  const rush = findInZone(player, "rush", vehicleInstanceId);
  if (rush) return { card: rush.card, zone: "rush" };
  const battle = findInZone(player, "battle", vehicleInstanceId);
  if (battle) return { card: battle.card, zone: "battle" };
  return null;
}

/** ユニット離場時: ライド参照を外し、捨札に載せない。 */
export function sanitizeUnitLeavingField(
  card: CardInstance,
  fromZone: "rush" | "battle",
  toZone: ZoneName,
): CardInstance {
  const next: CardInstance = { ...card };
  // 期限の指定のない「SPn」はユニットである間だけ（atwiki/page-2130 Q1）。
  delete next.spUntilLeave;
  if (fromZone === "rush" || fromZone === "battle") {
    if (toZone === "discard" || toZone === "power") {
      delete next.registerHeld;
      delete next.battleActed;
      delete next.mountedOnInstanceId;
      delete next.ridePausedOnInstanceId;
      delete next.activatedNcEffects;
      delete next.jointComboGrants;
    }
  }
  return next;
}

/**
 * ライダーだけが捨札に行ったとき、誤って一緒に捨てられたビークルを元ゾーンへ戻す。
 * atwiki p141 Q7: ライド中ユニットが撃破されてもビークルはその場に残る。
 */
export function restoreMountedVehicleIfMistakenlyDiscarded(
  owner: PlayerState,
  riderBeforeLeave: CardInstance,
  fromZone: "rush" | "battle",
): PlayerState {
  const vehicleId = riderBeforeLeave.mountedOnInstanceId;
  if (!vehicleId) return owner;

  const discardIndex = owner.discard.findIndex((c) => c.instanceId === vehicleId);
  if (discardIndex < 0) return owner;

  const alreadyInField =
    owner[fromZone].some((c) => c.instanceId === vehicleId);
  if (alreadyInField) {
    const discard = owner.discard.filter((c) => c.instanceId !== vehicleId);
    return { ...owner, discard };
  }

  const vehicle = owner.discard[discardIndex]!;
  const discard = owner.discard.filter((c) => c.instanceId !== vehicleId);
  return {
    ...owner,
    discard,
    [fromZone]: [...owner[fromZone], vehicle],
  };
}

function riddenVehicleIds(cards: CardInstance[]): Set<string> {
  return new Set(
    cards
      .filter((c) => c.mountedOnInstanceId)
      .map((c) => c.mountedOnInstanceId!),
  );
}

/** 表示用: ライド先ビークルとして重ね表示するカードを rush 一覧から除外。 */
export function rushCardsForDisplay(cards: CardInstance[]): CardInstance[] {
  const ridden = riddenVehicleIds(cards);
  return cards.filter((c) => !ridden.has(c.instanceId));
}

/** 表示用: バトルエリアでもライド先ビークルを一覧から除外。 */
export function battleCardsForDisplay(cards: CardInstance[]): CardInstance[] {
  const ridden = riddenVehicleIds(cards);
  return cards.filter((c) => !ridden.has(c.instanceId));
}

/** ライド中ビークルをラッシュから取り除く（バトル進入時）。 */
export function extractMountedVehicleFromRush(
  rush: CardInstance[],
  vehicleInstanceId: string,
): { rush: CardInstance[]; vehicle: CardInstance | null } {
  const index = rush.findIndex((c) => c.instanceId === vehicleInstanceId);
  if (index < 0) return { rush, vehicle: null };
  const vehicle = rush[index]!;
  const next = [...rush];
  next.splice(index, 1);
  return { rush: next, vehicle };
}
