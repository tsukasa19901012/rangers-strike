/**
 * クロスギャザー ザ・ジェットアクセル XG4-001〜XG4-102 の継続効果の判定（低いレベルの関数だけ。選択や処理の続きは rules/xg4/xg4*Effects.ts）。
 * ほかのモジュールからはここの関数を1つずつ呼ぶ（呼び出し側は1行の追加だけにする）。
 *
 * - `xg4FieldBpBonus`: BP の増減（rules/fieldAuras.ts passiveNamedFieldBpBonus の "general"）。
 * - `xg4EffectiveSp`: SP の指定（rules/legend3/fieldEffects.ts）。
 * - `xg4AddedFeatures`: 特徴の追加（rules/addedFeatures.ts unitFeatures）。
 * - `xg4AttackerBattleBonus`: アタックするときの BP（rules/namedUnitEffects.ts）。
 * - `xg4BlocksBattleEntry`: バトルエリアに出られない（rules/restrictions.ts）。
 * - `xg4IsHandSubstituteMaterial` / `xg4HoldForHandSubstitute`: 手札のカードを追加条件のユニットにする（rules/zord.ts）。
 */
import { unitFeatures } from "../addedFeatures";
import { fieldNamedTextLive, contextNamedTextLive } from "../namedTextLive";
import { isSmallUnitOnField } from "../unitNow";
import { cardCategories, isSameCardIdentity, type CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PendingBattle, PlayerId, PlayerState } from "../../types/game";
import { getPlayerModifiers } from "../../core/scopedModifiers";
import { isCostWindowSatisfied } from "../../core/costWindow";
import { unitOnlySize, unitEffectiveCategories, effectiveCommandCategories } from "../../core/catalog";
import { cardHasKeyword } from "../../keywords/cardKeywords";
import { rk12UnitHeldThisTurn } from "../rk/rk12Fields";
import { isSameVehicleTextIdentity } from "../xg6/xg6dFields";
import { isInLastBattleSlot, battleNeighbors } from "../battleLine";

type View = Pick<GameState, "players" | "definitions">;

/** XG4-001【黒十字ハリケーン】の NC が成立した（payload: { instanceId }。このターン）。 */
export const XG4_HARIKEN_RULE = "xg4_001_hariken";
/** ラッシュフェイズ中に自分のカードが自軍捨札に置かれた（このターン。XG4-007 の※）。 */
export const XG4_RUSH_DISCARD_RULE = "xg4_rush_phase_discard";

export const DRAGON_ARMOR_CARD_ID = "XG4-006";
/** XG4-044【ランディックアックス】の NC が成立した（payload: { instanceId }。このターン）。 */
export const XG4_RANDIC_RULE = "xg4_044_randic";
/** XG4-054【ストレートフラッシュ】で除外したカードのカテゴリがすべて同じだった（payload: { instanceId }。このターン「SP1」）。 */
export const XG4_STRAIGHT_RULE = "xg4_054_straight";
/** XG4-060【フォトンブレイカー】の RC が成立した（payload: { instanceId }。このターン）。 */
export const XG4_PHOTON_RULE = "xg4_060_photon";
/** XG4-074【ライドルスティック】の RC が成立した（payload: { instanceId }。このターン）。 */
export const XG4_RIDOL_RULE = "xg4_074_ridol";
/** XG4-080【ハードショット】の RC が成立した（payload: { instanceId }。このターン）。 */
export const XG4_HARDSHOT_RULE = "xg4_080_hardshot";
/** XG4-081【ライトニングスラッシュ】で「2」と「6」を見せた（payload: { instanceId }。このターン BP+3000）。 */
export const XG4_LIGHTNING_RULE = "xg4_081_lightning";
/** XG4-083【アタックライド】の RC が成立した（payload: { instanceId }。このターン）。 */
export const XG4_ATTACKRIDE_RULE = "xg4_083_attackride";
/** XG4-100【隠烈剛】の RC が成立した（next_turn で付け、次の敵軍ターンに turn へ繰り上がる。payload: { instanceId }）。 */
export const XG4_INRETSUGO_RULE = "xg4_100_inretsugo";

function hasTurnRecord(state: Pick<GameState, "players">, playerId: PlayerId, ruleId: string, instanceId?: string): boolean {
  return getPlayerModifiers(state.players[playerId]).some(
    (m) =>
      m.kind === "rule" &&
      m.ruleId === ruleId &&
      m.scope === "turn" &&
      (instanceId === undefined || ((m as { payload?: { instanceId?: string } }).payload?.instanceId === instanceId)),
  );
}

function fieldOf(state: Pick<GameState, "players">, playerId: PlayerId): CardInstance[] {
  const p = state.players[playerId];
  return [...p.battle, ...p.rush];
}

function findOnField(state: Pick<GameState, "players">, playerId: PlayerId, instanceId: string): CardInstance | undefined {
  return fieldOf(state, playerId).find((c) => c.instanceId === instanceId);
}

function isUnit(state: Pick<GameState, "definitions">, cardId: string): boolean {
  return state.definitions[cardId]?.type === "unit";
}

function printedCategoriesOf(state: Pick<GameState, "definitions">, cardId: string): string[] {
  return cardCategories(state.definitions[cardId]) as string[];
}

/** 場のユニットのいまのカテゴリ（効果で追加されたものを含む）。 */
function unitCats(state: View, playerId: PlayerId, card: CardInstance): string[] {
  const zone = state.players[playerId].battle.some((c) => c.instanceId === card.instanceId) ? "battle" : "rush";
  return unitEffectiveCategories(state as GameState, playerId, card, zone) as string[];
}

function printedFeaturesOf(state: Pick<GameState, "definitions">, cardId: string): string[] {
  return (state.definitions[cardId] as { features?: string[] } | undefined)?.features ?? [];
}

/** 場のユニットがウイングを持つか（効果で得たウイングを含む。XG4-087）。 */
function fieldUnitHasWing(state: View, playerId: PlayerId, instance: CardInstance): boolean {
  return cardHasKeyword(state.definitions, instance.cardId, "wing", { state: state as GameState, playerId }) || xg4RiddenVehicleGrantsWing(state, playerId, instance);
}

/**
 * XG4-098【トリプルボンバー】「このユニットの両隣に特徴「女」を持つ自軍ユニットが並んでいる間」（バトルエリア。いまの特徴）。
 */
export function xg4FlankedByWomen(state: View, playerId: PlayerId, instanceId: string): boolean {
  const battle = state.players[playerId].battle;
  const { left, right } = battleNeighbors(battle, instanceId);
  return [left, right].every((c) => !!c && isUnit(state, c.cardId) && unitFeatures(state, playerId, c).includes("女"));
}

/** XG4-006 ドラゴンアーマーを重ねたユニットか。 */
export function hasDragonArmor(card: Pick<CardInstance, "stackedCards"> | undefined): number {
  return (card?.stackedCards ?? []).filter((c) => isSameCardIdentity(c.cardId, DRAGON_ARMOR_CARD_ID)).length;
}

type FeaturesOf = (state: View, playerId: PlayerId, instance: CardInstance) => string[];

/** BP の増減（"general"）。featuresOf はいまの特徴（呼び出し側から渡す）。 */
export function xg4FieldBpBonus(state: View, playerId: PlayerId, instance: CardInstance, featuresOf: FeaturesOf): number {
  let bonus = 0;
  // XG4-001【黒十字ハリケーン】「このターン、このユニットは、特徴「戦闘員」を持つ自軍ユニット1体につきBP+1000され」（atwiki/page-2102）。
  if (isSameCardIdentity(instance.cardId, "XG4-001") && hasTurnRecord(state, playerId, XG4_HARIKEN_RULE, instance.instanceId)) {
    const grunts = fieldOf(state, playerId).filter((c) => isUnit(state, c.cardId) && featuresOf(state, playerId, c).includes("戦闘員")).length;
    bonus += grunts * 1000;
  }
  // XG4-006「このカードに重ねたユニットはBP+1000され」（atwiki/page-2061）。
  bonus += hasDragonArmor(instance) * 1000;
  // XG4-044【ランディックアックス】「このターン、これは、リリース状態の自軍コマンド1つにつきBP+1000される。」（atwiki/page-2096）。
  if (isSameCardIdentity(instance.cardId, "XG4-044") && hasTurnRecord(state, playerId, XG4_RANDIC_RULE, instance.instanceId)) {
    bonus += state.players[playerId].command.filter((c) => !c.commandHeld).length * 1000;
  }
  // XG4-046「※これはホールド状態のときBP-3000される。」（atwiki/page-2149）。
  if (isSameCardIdentity(instance.cardId, "XG4-046") && instance.commandHeld) bonus -= 3000;
  // XG4-081【ライトニングスラッシュ】「見せたカードの必要パワーの数字が「2」と「6」なら、このターン、このユニットのBPを+3000する。」（atwiki/page-2072）。
  if (isSameCardIdentity(instance.cardId, "XG4-081") && hasTurnRecord(state, playerId, XG4_LIGHTNING_RULE, instance.instanceId)) bonus += 3000;
  // XG4-087【スカイキック】「これが自軍エリアにある間、ウイングを持たないSユニットはBP-500される。」（atwiki/page-2063）。敵軍・自軍の S ユニット。
  // スカイライダーは1枚につき（どちらの場にあっても）。
  if (isUnit(state, instance.cardId) && isSmallUnitOnField(state, instance)) {
    const skyriders = (["player1", "player2"] as const).reduce((n, pid) => n + fieldOf(state, pid).filter((c) => isSameCardIdentity(c.cardId, "XG4-087") && fieldNamedTextLive(state, c)).length, 0);
    if (skyriders > 0 && !fieldUnitHasWing(state, playerId, instance)) bonus -= skyriders * 500;
  }
  // XG4-098【トリプルボンバー】「このユニットの両隣に特徴「女」を持つ自軍ユニットが並んでいる間、このユニットはBP+2000され」（atwiki/page-2119）。
  if (isSameCardIdentity(instance.cardId, "XG4-098") && fieldNamedTextLive(state, instance) && xg4FlankedByWomen(state, playerId, instance.instanceId)) bonus += 2000;
  return bonus;
}

/** SP の指定。bpOf はいまの BP。 */
export function xg4EffectiveSp(
  state: GameState,
  playerId: PlayerId,
  instance: CardInstance,
  sp: number,
  bpOf: (state: GameState, playerId: PlayerId, instance: CardInstance) => number,
): number {
  // XG4-001「BP8000以上のときSP2になる」（NC が成立したターンだけ）。
  if (isSameCardIdentity(instance.cardId, "XG4-001") && hasTurnRecord(state, playerId, XG4_HARIKEN_RULE, instance.instanceId) && bpOf(state, playerId, instance) >= 8000) {
    sp = Math.max(sp, 2);
  }
  // XG4-054【ストレートフラッシュ】「このターン、これは「SP1」になる」（除外したカードのカテゴリがすべて同じだったとき）。
  if (isSameCardIdentity(instance.cardId, "XG4-054") && hasTurnRecord(state, playerId, XG4_STRAIGHT_RULE, instance.instanceId)) sp = Math.max(sp, 1);
  // XG4-057「※これは常駐置場にカードが1枚もなければ、「SP1」になる。」（atwiki/page-2135）。常駐置場は自軍・敵軍の両方を見る。
  if (isSameCardIdentity(instance.cardId, "XG4-057") && (["player1", "player2"] as const).every((pid) => (state.players[pid].operation ?? []).length === 0)) {
    sp = Math.max(sp, 1);
  }
  // XG4-097【ヘレンカッター】「これは、BP5000以上の、OTを持ち特徴「男」を持つSユニットと隣り合っている間、次の能力を得る⇒SP1」（atwiki/page-2058）。
  // 隣り合うのはバトルエリアの自軍ユニット。BP・カテゴリ・特徴はいまのもの。
  if (isSameCardIdentity(instance.cardId, "XG4-097") && fieldNamedTextLive(state, instance)) {
    const battle = state.players[playerId].battle;
    const { left, right } = battleNeighbors(battle, instance.instanceId);
    const neighbors = [left, right].filter((c): c is CardInstance => !!c);
    const partner = neighbors.some(
      (c) =>
        isUnit(state, c.cardId) &&
        isSmallUnitOnField(state, c) &&
        unitCats(state, playerId, c).includes("OT") &&
        unitFeatures(state, playerId, c).includes("男") &&
        bpOf(state, playerId, c) >= 5000,
    );
    if (partner) sp = Math.max(sp, 1);
  }
  return sp;
}

/** 特徴の追加。 */
export function xg4AddedFeatures(state: View, ownerId: PlayerId, instance: Pick<CardInstance, "cardId" | "instanceId">): string[] {
  const card = findOnField(state, ownerId, instance.instanceId);
  // XG4-006「特徴「獣奏剣」が追加される」。
  if (hasDragonArmor(card) > 0) return ["獣奏剣"];
  return [];
}

/** アタックするときの BP（rules/namedUnitEffects.ts）。featuresOf はいまの特徴。 */
export function xg4AttackerBattleBonus(
  state: View,
  pending: Pick<PendingBattle, "attackerPlayerId" | "attackerInstanceId"> & Partial<Pick<PendingBattle, "defenderPlayerId" | "defenderInstanceId">>,
  featuresOf: FeaturesOf,
): number {
  const attacker = findOnField(state, pending.attackerPlayerId, pending.attackerInstanceId);
  if (!attacker) return 0;
  let bonus = 0;
  // XG4-007【獣奏剣】「これが自軍エリアにある間、特徴「恐竜」を持つすべての自軍ユニットは、アタックするときBP+2000される。」（1枚につき）。
  const dragons = fieldOf(state, pending.attackerPlayerId).filter((c) => isSameCardIdentity(c.cardId, "XG4-007") && fieldNamedTextLive(state, c)).length;
  if (dragons > 0 && featuresOf(state, pending.attackerPlayerId, attacker).includes("恐竜")) bonus += dragons * 2000;
  // XG4-063【お前の罪を数えろ】「これは自軍捨札にSユニットのカードが5枚以上あるとき、次の効果を得る⇒アタックするときBP+3000される。」（atwiki/page-2124）。
  if (isSameCardIdentity(attacker.cardId, "XG4-063") && fieldNamedTextLive(state, attacker)) {
    const sCards = state.players[pending.attackerPlayerId].discard.filter((c) => {
      const d = state.definitions[c.cardId] as { type?: string; size?: string } | undefined;
      return d?.type === "unit" && d.size === "S";
    }).length;
    if (sCards >= 5) bonus += 3000;
  }
  // XG4-092【JANPERSON FOR JUSTICE】「これはカテゴリにDAを持つユニットにアタックするとき、BP+2000される。」（atwiki/page-2140。印刷のカテゴリ）。
  if (isSameCardIdentity(attacker.cardId, "XG4-092") && pending.defenderPlayerId && pending.defenderInstanceId) {
    const defender = findOnField(state, pending.defenderPlayerId, pending.defenderInstanceId);
    if (defender && unitCats(state, pending.defenderPlayerId, defender).includes("DA")) bonus += 2000;
  }
  return bonus;
}

/** バトルエリアに出られないか。 */
export function xg4BlocksBattleEntry(state: View, playerId: PlayerId, unit: Pick<CardInstance, "cardId" | "instanceId">): boolean {
  // XG4-007「※これはラッシュフェイズ中に自分のカードが捨札に置かれたターンにしかバトルエリアに出られない。」（atwiki/page-2132）。
  if (isSameCardIdentity(unit.cardId, "XG4-007") && !hasTurnRecord(state, playerId, XG4_RUSH_DISCARD_RULE)) return true;
  // XG4-084「※これは自軍ユニットがホールドされたターンにしかバトルエリアに出られない。」（atwiki/page-2150。RK-247 と同じ記録。rules/rk/rk12Fields.ts）。
  if (isSameCardIdentity(unit.cardId, "XG4-084") && !rk12UnitHeldThisTurn(state, playerId)) return true;
  return false;
}

/**
 * アタックされないか（rules/legend3/restrictions.ts）。hasWing はアタックするユニットがウイングを持つか（呼び出し側で判定）。
 */
export function xg4DefenderBlocksAttack(
  state: View,
  attackerPlayerId: PlayerId,
  attacker: CardInstance,
  defenderPlayerId: PlayerId,
  defender: CardInstance,
  hasWing: (card: CardInstance) => boolean,
  info?: { hasResist: (card: CardInstance) => boolean; bpOf: (card: CardInstance) => number },
): boolean {
  if (attackerPlayerId === defenderPlayerId) return false;
  // XG4-092「※これは、カテゴリにDAを持たない、特徴「男」または「女」を持つユニットにアタックできない。」（atwiki/page-2140。印刷のカテゴリ・特徴）。
  if (isSameCardIdentity(attacker.cardId, "XG4-092") && !unitCats(state, defenderPlayerId, defender).includes("DA")) {
    const feats = unitFeatures(state, defenderPlayerId, defender);
    if (feats.includes("男") || feats.includes("女")) return true;
  }
  // XG4-046「※これはレジストを持たないBP3000以下のユニットにアタックできない。」（atwiki/page-2149）。いまの BP。
  if (info && isSameCardIdentity(attacker.cardId, "XG4-046") && !info.hasResist(defender) && info.bpOf(defender) <= 3000) return true;
  // XG4-013「※これはライド中、ウイングを持たないユニットにアタックされない。」（atwiki/page-2092）。
  if (isSameCardIdentity(defender.cardId, "XG4-013") && defender.mountedOnInstanceId && !hasWing(attacker)) return true;
  // XG4-034【風の電子モヂカラ】「これが自軍バトルエリアにある間、これ以外のLユニットとMユニットは、敵軍ユニットにアタックされない。」（atwiki/page-2104）。
  // 守られるのはこれの持ち主の自軍ユニットだけ（同 Q1）。
  const defenderSize = unitOnlySize(state.definitions, defender);
  if (
    (defenderSize === "L" || defenderSize === "M") &&
    state.players[defenderPlayerId].battle.some((c) => isSameCardIdentity(c.cardId, "XG4-034") && c.instanceId !== defender.instanceId)
  ) {
    return true;
  }
  // XG4-100【隠烈剛】（RC）「これが自軍エリアにある間、次の敵軍ターン中、ライドしている自軍Sユニットは敵軍ユニットにアタックされない。」
  // （atwiki/page-2109）。RC が成立した自軍ターンの次の敵軍ターン（next_turn から繰り上がった記録）に、記録したこれが自軍のバトルエリアか
  // ラッシュエリアにあれば、ライドしている自軍 S ユニット（これ自身も含む）を守る。
  if (defenderSize === "S" && defender.mountedOnInstanceId && xg4InretsugoActive(state, defenderPlayerId)) return true;
  // XG4-058【忠実な愛機】「これが自軍バトルエリアの最後に並んでいる間、これ以外の自軍Sユニットはアタックされない。」（atwiki/page-2114）。
  // 「最後に並んでいる」はライド中のビークルとライダーを1つに数える（ライドされていても最後尾。rules/battleLine.ts）。
  const defenderBattle = state.players[defenderPlayerId].battle;
  if (
    defenderSize === "S" &&
    defenderBattle.some((c) => isSameCardIdentity(c.cardId, "XG4-058") && c.instanceId !== defender.instanceId && isInLastBattleSlot(defenderBattle, c.instanceId))
  ) return true;
  return false;
}

function xg4InretsugoActive(state: View, ownerId: PlayerId): boolean {
  const owner = state.players[ownerId];
  return getPlayerModifiers(owner).some((m) => {
    if (m.kind !== "rule" || m.ruleId !== XG4_INRETSUGO_RULE || m.scope !== "turn" || !m.fromNextTurn) return false;
    const id = (m.payload as { instanceId?: string } | undefined)?.instanceId;
    return [...owner.battle, ...owner.rush].some((c) => c.instanceId === id && isSameCardIdentity(c.cardId, "XG4-100") && fieldNamedTextLive(state, c));
  });
}

/**
 * ライドされていなくてもバトルエリアに出られるビークルか（rules/vehicleRules.ts）。
 * XG4-049【光機動生命体】「これはライドされていなくてもバトルエリアに出ることができる。」（atwiki/page-2076）・
 * XG4-062「※これは、ライドされていなくてもバトルエリアに出ることができる。」（atwiki/page-2139）。
 */
export function xg4VehicleEntersWithoutRide(cardId: string): boolean {
  return isSameCardIdentity(cardId, "XG4-049") || isSameCardIdentity(cardId, "XG4-062");
}

/**
 * 「（この効果はライドしている自軍ユニットからコンビネーションするときはナンバーに関係なく発動する）」の NC（rules/numberComboEffects.ts）。
 * XG4-047 シンケンレッド【車上の赤き侍】（atwiki/page-2108）。直前のユニット（左隣。ビークルは数えない）が、いまビークルにライドしている
 * 自軍ユニットなら、並び順に関係なく成立する。左隣より前にライドしているユニットがいても数えない（利用者の決定 2026-10-20・questions-all.md U-22）。
 */
export function xg4NcAnyNumberFromLeft(state: Pick<GameState, "definitions">, cardId: string, battleBeforeEnter: readonly CardInstance[]): boolean {
  if (!isSameCardIdentity(cardId, "XG4-047")) return false;
  const left = [...battleBeforeEnter].reverse().find((c) => state.definitions[c.cardId]?.type === "unit");
  return !!left?.mountedOnInstanceId;
}

/**
 * RC を持たないユニットが、自軍コマンドを1つホールドすればこのビークルにライドできるか（keywords/ride.ts）。
 * XG4-018「※WBを持つSユニットは、自軍コマンドを1つホールドすればRCを持っていなくてもこのビークルにライドできる。」（atwiki/page-2098）。
 * リリース状態のコマンドがあるかは呼び出し側で見る。
 */
export function xg4HoldRideAllowed(state: View, vehicleCardId: string, rider: Pick<CardInstance, "cardId">, riderSize: string | undefined): boolean {
  if (isSameCardIdentity(vehicleCardId, "XG4-018")) {
    const d = state.definitions[rider.cardId];
    const cats = (Array.isArray(d?.category) ? d.category : d?.category ? [d.category] : []) as string[];
    return d?.type === "unit" && riderSize === "S" && cats.includes("WB");
  }
  // XG4-027「※特徴「魔法」を持つ自軍Sユニットは、自軍コマンドを1つホールドすればＲＣを持っていなくてもこのビークルにライドできる。」（atwiki/page-2086）。
  if (isSameCardIdentity(vehicleCardId, "XG4-027")) {
    const d = state.definitions[rider.cardId] as { type?: string; features?: string[] } | undefined;
    return d?.type === "unit" && riderSize === "S" && (d.features ?? []).includes("魔法");
  }
  return false;
}

function categoriesOfDef(def: CardDefinition | undefined): string[] {
  const c = (def as { category?: string | string[] } | undefined)?.category;
  return Array.isArray(c) ? c : c ? [c] : [];
}

function releasedEtCommands(player: PlayerState, definitions: Record<string, CardDefinition>): CardInstance[] {
  return player.command.filter((c) => !c.commandHeld && effectiveCommandCategories(player, definitions, c).includes("ET"));
}

/**
 * XG4-008 メガシルバー【I.N.E.T.特別開発班チーフ】「これが自軍エリアにある間、特徴「メカ」をもつETのLユニットをラッシュするとき、自軍Lユニットが
 * 1体もなければ次の効果を発動できる⇒ETの自軍コマンドを1つホールドしてから、自分の手札からそのLユニットの追加条件を満たすために必要なユニットの
 * カードを1枚選び捨札にすれば、必要なユニットの1体を捨札にしたことにできる。」（atwiki/page-2137）。
 * 手札の card が追加条件の素材の代わりになるか。isFieldMaterial は場のユニットとして素材になるか（rules/zord.ts の判定）。
 * ホールドする ET のコマンドは、ラッシュのカテゴリのホールド（まだなら1つ）とは別に1つ要る。
 */
export function xg4IsHandSubstituteMaterial(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  card: CardInstance,
  isFieldMaterial: (card: CardInstance) => boolean,
): boolean {
  if (definitions[card.cardId]?.type !== "unit" || !isFieldMaterial(card)) return false;
  return xg4HandSubstituteBudget(player, definitions, rushingCardId, rushingInstanceId) >= 1;
}

let effectRushDepth = 0;

/**
 * 効果で出す処理（rules/effectRush.ts）の中で追加条件の素材を調べる・使うときに包む。効果で出すときは、ラッシュのカテゴリの
 * コマンドのホールドが要らない（R-RUSH-20・21）ので、xg4HandSubstituteBudget でその1つを取り分けない。
 */
export function withoutRushCategoryHold<T>(fn: () => T): T {
  effectRushDepth += 1;
  try {
    return fn();
  } finally {
    effectRushDepth -= 1;
  }
}

/** ラッシュのカテゴリのコマンドのホールドが、このあとに1つ要るか（効果で出す・シーロンの光で出すときは要らない）。 */
function rushCategoryHoldPending(player: PlayerState, rushingInstanceId: string): boolean {
  if (effectRushDepth > 0 || player.shironLightRushInstanceId === rushingInstanceId) return false;
  return !isCostWindowSatisfied(player, "rush_category");
}

/**
 * XG4-008【I.N.E.T.特別開発班チーフ】を今のラッシュで何回発動できるか（手札のカードで代えられる素材の数）。
 * 公式Q&A（atwiki/page-2137 Q2）「1回のラッシュに対して…複数回発動することはできますか？」「はい、できます。」— 1回ごとに ET の自軍コマンドを
 * 1つホールドするので、リリース状態の ET のコマンドの数（ラッシュのカテゴリのホールドがまだなら、その1つを除く）まで。
 * 2026-12-24 報告 ?s=5BYLjv4h: 効果で出すとき（異次元からの翼）も1つ除いていたので、ET のコマンドが2つでは
 * アルティメットダイボウケンの2体を手札で代えられず、候補に入らなかった。
 *
 * materialIds は、同じラッシュでスーパーフォーメーションの素材にするコマンドゾーンのカード。捨札になるので、ホールドする分には数えない。
 * OT/ET のユニット（ファイブロボ）は、OT のコマンドでラッシュのカテゴリを払えれば、ET のコマンドを取り分けない（R-CAT-02
 * 「いずれかのカテゴリのコマンドをホールドする」）。
 */
export function xg4HandSubstituteBudget(
  player: PlayerState,
  definitions: Record<string, CardDefinition>,
  rushingCardId: string,
  rushingInstanceId: string,
  materialIds: ReadonlySet<string> = new Set(),
): number {
  const field = [...player.battle, ...player.rush];
  if (!field.some((c) => isSameCardIdentity(c.cardId, "XG4-008") && contextNamedTextLive(c))) return 0;
  if (field.some((c) => unitOnlySize(definitions, c) === "L")) return 0;
  const rushing = definitions[rushingCardId];
  if (rushing?.type !== "unit" || rushing.size !== "L") return 0;
  if (!categoriesOfDef(rushing).includes("ET") || !((rushing as { features?: string[] }).features ?? []).includes("メカ")) return 0;
  const et = releasedEtCommands(player, definitions).filter((c) => !materialIds.has(c.instanceId));
  if (!rushCategoryHoldPending(player, rushingInstanceId)) return et.length;
  const others = categoriesOfDef(rushing).filter((c) => c !== "ET");
  const paidByOther = player.command.some(
    (c) =>
      !c.commandHeld &&
      !materialIds.has(c.instanceId) &&
      !et.includes(c) &&
      effectiveCommandCategories(player, definitions, c).some((x) => others.includes(x)),
  );
  return Math.max(0, et.length - (paidByOther ? 0 : 1));
}

/** 手札のカードを素材にしたとき、ET の自軍コマンドを1つホールドする（xg4IsHandSubstituteMaterial のとき）。 */
export function xg4HoldForHandSubstitute(player: PlayerState, definitions: Record<string, CardDefinition>): PlayerState {
  const target = releasedEtCommands(player, definitions)[0];
  if (!target) return player;
  return { ...player, command: player.command.map((c) => (c.instanceId === target.instanceId ? { ...c, commandHeld: true } : c)) };
}

/**
 * XG4-039 サムライハオー「※自軍捨札に合体ユニットと同名のカードがあれば、そのユニットは捨札にしなくてもよい。」（atwiki/page-2125）。
 * 合体の素材 slot（どれか1枚）が場にないとき、自軍捨札に同名のカードがあればその素材を省けるか（rules/zord.ts matchFusionCombination）。
 * matchesPartner は捨札のカードが素材 partnerId と同名か（rules/zord.ts fieldCardMatchesPartner）。
 */
export function xg4FusionSlotWaived(
  player: PlayerState,
  rushingInstanceId: string,
  slot: string[],
  matchesPartner: (card: CardInstance, partnerId: string) => boolean,
): boolean {
  const rushing = [...player.hand, ...player.rush, ...player.battle].find((c) => c.instanceId === rushingInstanceId);
  if (!rushing || !isSameCardIdentity(rushing.cardId, "XG4-039")) return false;
  return player.discard.some((c) => slot.some((id) => matchesPartner(c, id)));
}

/**
 * XG4-065 マシンハードタービュラー【飛行】「これにライドしているユニットは次の能力を得る⇒「ウイング」」（atwiki/page-2040）。
 * keywords/battleKeywords.ts のウイングの判定から呼ぶ。
 */
export function xg4RiddenVehicleGrantsWing(state: Pick<GameState, "players">, playerId: PlayerId, unit: Pick<CardInstance, "mountedOnInstanceId">): boolean {
  const vehicleId = unit.mountedOnInstanceId;
  if (!vehicleId) return false;
  const vehicle = findOnField(state, playerId, vehicleId);
  return !!vehicle && isSameVehicleTextIdentity(vehicle.cardId, "XG4-065");
}

/**
 * XG4-072 タブー・ドーパント【光弾】「これが自軍エリアにある間、すべてのオペレーションカードは、必要パワーの数字が2増える。（この効果は重複しない）」
 * （atwiki/page-2066）。どちらかの場にあれば +2（core/catalog.ts・rules/operationProcedure.ts のオペレーションの必要パワー）。
 */
export function xg4OperationCostIncrease(state: Pick<GameState, "players">): number {
  return (["player1", "player2"] as const).some((pid) => fieldOf(state, pid).some((c) => isSameCardIdentity(c.cardId, "XG4-072"))) ? 2 : 0;
}

/**
 * レジストを得るか（rules/resist.ts canOfferRegister）。
 * XG4-099【バリア】「これにライドしている特徴「メカ」を持つユニットは、次の能力を得る⇒「レジスト」」（atwiki/page-2120。印刷の特徴）。
 */
export function xg4GrantsResist(state: Pick<GameState, "players" | "definitions">, ownerId: PlayerId, instanceId: string): boolean {
  const unit = findOnField(state, ownerId, instanceId);
  if (!unit?.mountedOnInstanceId || !unitFeatures(state, ownerId, unit).includes("メカ")) return false;
  const vehicle = findOnField(state, ownerId, unit.mountedOnInstanceId);
  return !!vehicle && isSameVehicleTextIdentity(vehicle.cardId, "XG4-099");
}
