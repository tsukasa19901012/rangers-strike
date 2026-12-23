import { isUnitNow } from "./unitNow";
import { unitFeatures } from "./addedFeatures";
import { canRushFromCurrentZone } from "./rushFromHandOnly";
import { fieldNamedTextLive } from "./namedTextLive";
import { breakerBlocksSameNameRush } from "../keywords/battleKeywords";
/**
 * 「選択を伴う能動効果」で、テキストパターン照合では受動扱いになり不発だった
 * カードを、cardId::effectId で正確にディスパッチして pendingEffectChoice を開く。
 *
 * 対象（ユーザー報告 + 横展開）:
 *  - hold_N_ot_commands_then_spM : バトル登場時に OT コマンドを N ホールドで SP 付与（RK-065 等）
 *  - rider_slash                 : 必要パワー/ナンバー/SP1 の敵 S を撃破（XG3-066 等）
 *  - rider_kick_send_power        : パワー 1/2/3 が揃うと敵 S をパワー送り（XG3-062 等）
 *  - rider_kick_discard_power_sp1 : パワー 1/2/3 の 1 枚を捨てて自身 SP1（XG2-066 等）
 *  - senko_sosa                   : 数字宣言→山札下公開→一致で手札（RK-135 等）
 *  - extend_rider_drop            : 指定ビークルからのコンビで本来 BP 8000 以下の敵をパワー送り（RK-301 等）
 */
import { declarableNumberIds } from "./declarableNumbers";
import { hasNameOrAlias } from "../core/cardNames";
import { recordReveal } from "./revealNotice";
import { openImaginPowerChoice } from "./errataCardEffects";
import { FEATURE_KEYWORDS } from "../dsl/featureKeywords";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import type { GrantKeywordContext, GrantKeywordResult } from "../dsl/grantKeyword";
import { currentCommandCategories, cardCategories, cardName, getDefinition, parsePowerCost, unitSizeOf } from "../core/catalog";
import { opponent, updatePlayer } from "../core/helpers";
import { getCardDslDocument } from "../dsl/effectLookup";
import { openEffectChoice } from "./pendingChoices";
import { legend3EffectiveSp } from "./legend3/fieldEffects";
import { powerCostOf } from "./fieldUnitPowerCost";

/** 敵軍 S ユニット（バトル + ラッシュ）を列挙。 */
function enemyStackUnits(state: GameState, playerId: PlayerId) {
  const enemy = state.players[opponent(playerId)];
  return [...enemy.battle, ...enemy.rush].filter((c) => {
    const d = getDefinition(state.definitions, c.cardId);
    return d?.type === "unit" && unitSizeOf(state.definitions, c) === "S";
  });
}

/**
 * 「SP1」を持つ: いまの SP が 1（印刷 SP1、分数 SP・※タクスで並びが成立して SP1、効果で「SP1」になったもの）。
 * 分数 SP やタクスの SP1 はその並びを保っている間だけ（ラッシュエリアでは得ない）。rules/fractionalSp.ts。
 */
function hasSp1(state: GameState, ownerId: PlayerId, instance: CardInstance): boolean {
  return legend3EffectiveSp(state, ownerId, instance) === 1;
}

/** 自軍オモテ向きパワーで必要パワー数字が 1/2/3 それぞれ存在するか。 */
function hasPowerOneTwoThree(state: GameState, playerId: PlayerId): boolean {
  const faceUp = state.players[playerId].power.filter((c) => !c.faceDown);
  const digits = new Set(
    faceUp.map((c) => powerCostOf(state, c)),
  );
  return digits.has(1) && digits.has(2) && digits.has(3);
}

// ---- RK-065 系: OT コマンドを N ホールド → SP 付与 ----

function commandIsOt(state: GameState, playerId: PlayerId, card: CardInstance): boolean {
  return currentCommandCategories(state, playerId, card).includes("OT");
}

const HOLD_SP_RE = /^hold_(\d+)_ot_commands_then_sp(\d+)$/;

function beginHoldOtCommandsThenSp(
  state: GameState,
  ctx: GrantKeywordContext,
  holdCount: number,
): GameState | null {
  const selfId = ctx.triggerSourceInstanceId;
  if (!selfId) return null;
  // 「自軍ターン中、…OTの自軍コマンドを3つホールドしてもよい」（RK-065 atwiki/page-163）— OT のリリース状態のコマンドだけ。
  if (state.activePlayer !== ctx.playerId) return null;
  const player = state.players[ctx.playerId];
  const released = player.command
    .filter((c) => !c.commandHeld && commandIsOt(state, ctx.playerId, c))
    .map((c) => c.instanceId);
  if (released.length < holdCount) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "hold_ot_commands_then_sp",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: selfId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_command",
    validInstanceIds: released,
    selectCount: holdCount,
    optional: true,
    commandAction: "hold",
  });
}

// ---- XG3-066 系: ライダースラッシュ ----

function beginRiderSlash(state: GameState, ctx: GrantKeywordContext): GameState | null {
  const targets = enemyStackUnits(state, ctx.playerId).filter((c) => {
    const d = getDefinition(state.definitions, c.cardId);
    return (
      powerCostOf(state, c) === 1 ||
      d?.comboNumber === 1 ||
      hasSp1(state, opponent(ctx.playerId), c)
    );
  });
  if (targets.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "rider_slash_destroy",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: targets.map((c) => c.instanceId),
    unitDestination: "discard",
    selectCount: 1,
    optional: true,
  });
}

// ---- XG3-062 系: パワー 1/2/3 が揃うと敵 S をパワー送り ----

function beginRiderKickSendPower(state: GameState, ctx: GrantKeywordContext): GameState | null {
  if (!hasPowerOneTwoThree(state, ctx.playerId)) return null;
  const enemy = state.players[opponent(ctx.playerId)];
  const targets = enemy.battle.filter((c) => {
    const d = getDefinition(state.definitions, c.cardId);
    return d?.type === "unit" && unitSizeOf(state.definitions, c) === "S";
  });
  if (targets.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "rider_kick_send_power",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_unit",
    validInstanceIds: targets.map((c) => c.instanceId),
    unitDestination: "power",
    selectCount: 1,
    optional: true,
  });
}

// ---- XG2-066 系: パワー 1/2/3 の 1 枚を捨てて自身 SP1 ----

function beginRiderKickDiscardPowerSp1(
  state: GameState,
  ctx: GrantKeywordContext,
): GameState | null {
  const selfId = ctx.triggerSourceInstanceId;
  if (!selfId || !hasPowerOneTwoThree(state, ctx.playerId)) return null;
  const faceUp = state.players[ctx.playerId].power.filter((c) => {
    if (c.faceDown) return false;
    const digit = powerCostOf(state, c);
    return digit === 1 || digit === 2 || digit === 3;
  });
  if (faceUp.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "rider_kick_discard_power_sp1",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: selfId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "select_power",
    validInstanceIds: faceUp.map((c) => c.instanceId),
    selectCount: 1,
    optional: true,
  });
}

// ---- RK-135 系: 潜行捜索（数字宣言→山札下公開→一致で手札） ----

function beginSenkoSosa(state: GameState, ctx: GrantKeywordContext): GameState | null {
  if (state.players[ctx.playerId].deck.length === 0) return null;
  return openEffectChoice(state, {
    playerId: ctx.playerId,
    effectId: "senko_sosa_declare",
    sourceCardId: ctx.sourceCardId,
    sourceInstanceId: ctx.triggerSourceInstanceId,
    phasePlayerId: ctx.phasePlayerId,
    kind: "declare_number",
    validInstanceIds: declarableNumberIds(),
    selectCount: 1,
    optional: true,
  });
}

/** RK-135: 宣言後、山札下から 1 枚公開し、必要パワー一致で手札 / 不一致で山札下へ。 */
export function resolveSenkoSosa(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  declared: number,
): GameState {
  const player = state.players[pending.playerId];
  if (player.deck.length === 0) return state;
  const bottom = player.deck[player.deck.length - 1]!;
  const rest = player.deck.slice(0, player.deck.length - 1);
  const def = getDefinition(state.definitions, bottom.cardId);
  const digit = parsePowerCost(def?.powerCost);
  const revealedName = cardName(state.definitions, bottom.cardId);
  const matched = digit === declared;
  const moved: GameState = matched
    ? {
        ...state,
        ...updatePlayer(state, pending.playerId, {
          ...player,
          deck: rest,
          hand: [...player.hand, bottom],
        }),
        log: [...state.log, `潜行捜索: ${revealedName} を公開（宣言 ${declared}）→ 手札へ`],
      }
    : // 違えば山札の下に戻す（山札の並びは変わらない。atwiki/page-632「それ以外なら山札の下に戻す」）。
      {
        ...state,
        ...updatePlayer(state, pending.playerId, { ...player, deck: [...rest, bottom] }),
        log: [...state.log, `潜行捜索: ${revealedName} を公開（宣言 ${declared}）→ 山札の下へ`],
      };
  // オモテにしたカードは公開情報。両プレイヤーの UI が見られるよう記録する。
  return recordReveal(moved, {
    playerId: pending.playerId,
    ownerId: pending.playerId,
    sourceCardId: pending.sourceCardId,
    effectLabel: "潜行捜索",
    from: "deck_bottom",
    declaredNumber: declared,
    matched,
    cards: [
      {
        instanceId: bottom.instanceId,
        cardId: bottom.cardId,
        destination: matched ? "hand" : "deck_bottom",
      },
    ],
  });
}

// ---- RK-301 系: ライドされている指定ビークルからのコンビで本来 BP 8000 以下の敵をパワー送り ----
//
// これはビークルの「コンビネーション」効果。ビークルは自身でバトル進入 nc を
// 起こさないため、ラッシュ（配置）時に「ライドされている指定ビークルが自軍に
// 存在する」ことを検出して発動する。

const EXTEND_DROP_PARTNER: Record<string, string> = {
  "RK-301": "カブトエクステンダー",
};

/** 指定名のビークルが自軍フィールドで「ライドされている」か（乗っているユニットがいる）。 */
function hasRiddenPartnerVehicle(
  state: GameState,
  playerId: PlayerId,
  partnerName: string,
): boolean {
  const player = state.players[playerId];
  const partnerVehicleIds = new Set(
    [...player.battle, ...player.rush]
      .filter((c) => hasNameOrAlias(getDefinition(state.definitions, c.cardId), partnerName))
      .map((c) => c.instanceId),
  );
  if (partnerVehicleIds.size === 0) return false;
  // そのビークルにユニットが乗っている（mountedOnInstanceId が一致）か。
  return [...player.battle, ...player.rush].some(
    (c) => c.mountedOnInstanceId && partnerVehicleIds.has(c.mountedOnInstanceId),
  );
}

function beginExtendRiderDrop(
  state: GameState,
  playerId: PlayerId,
  sourceCardId: string,
  sourceInstanceId: string | undefined,
  phasePlayerId: PlayerId,
): GameState | null {
  const partnerName = EXTEND_DROP_PARTNER[sourceCardId];
  if (partnerName && !hasRiddenPartnerVehicle(state, playerId, partnerName)) {
    return null;
  }
  const enemy = state.players[opponent(playerId)];
  const targets = [...enemy.battle, ...enemy.rush].filter((c) => {
    const d = getDefinition(state.definitions, c.cardId);
    return d?.type === "unit" && typeof d.bp === "number" && d.bp <= 8000;
  });
  if (targets.length === 0) return null;
  return openEffectChoice(state, {
    playerId,
    effectId: "extend_rider_drop",
    sourceCardId,
    sourceInstanceId,
    phasePlayerId,
    kind: "select_unit",
    validInstanceIds: targets.map((c) => c.instanceId),
    unitDestination: "power",
    selectCount: 1,
    optional: false,
  });
}

/**
 * ラッシュ配置時のエクステンダー・コンビネーション判定。
 * applyAction の rush 経路から呼ぶ。対象外なら null。
 */
export function tryExtendRiderComboOnRush(
  state: GameState,
  playerId: PlayerId,
  rushedCardId: string,
  rushedInstanceId: string,
  phasePlayerId: PlayerId,
): GameState | null {
  if (!(rushedCardId in EXTEND_DROP_PARTNER)) return null;
  return beginExtendRiderDrop(state, playerId, rushedCardId, rushedInstanceId, phasePlayerId);
}

/**
 * cardId::effectId 単位でのディスパッチ。applyGrantKeyword の最前段で呼ぶ。
 * 未対応なら null を返し、既存の解決経路にフォールバックさせる。
 */
export function tryReportedRiderEffect(
  state: GameState,
  ctx: GrantKeywordContext,
  keyword: string,
): GrantKeywordResult | null {
  const holdMatch = keyword.match(HOLD_SP_RE);
  if (holdMatch) {
    const withChoice = beginHoldOtCommandsThenSp(state, ctx, Number(holdMatch[1]));
    return withChoice
      ? { state: withChoice, detail: keyword }
      : { state, detail: `${keyword}:no_targets` };
  }

  const id = `${ctx.sourceCardId}::${ctx.effectId}`;
  switch (id) {
    // ライダースラッシュ
    case "XG3-066::raidasurashu": {
      const withChoice = beginRiderSlash(state, ctx);
      return withChoice
        ? { state: withChoice, detail: "rider_slash" }
        : { state, detail: "rider_slash:no_targets" };
    }
    // XG3-062 ライダーキック（敵 S をパワー送り）
    case "XG3-062::raidakiku": {
      const withChoice = beginRiderKickSendPower(state, ctx);
      return withChoice
        ? { state: withChoice, detail: "rider_kick_send_power" }
        : { state, detail: "rider_kick_send_power:unmet" };
    }
    // XG2-066 / XG4-079 ライダーキック（自軍パワー捨て→SP1）
    case "XG2-066::raidakiku":
    case "XG4-079::atakuraido": {
      const withChoice = beginRiderKickDiscardPowerSp1(state, ctx);
      return withChoice
        ? { state: withChoice, detail: "rider_kick_discard_power_sp1" }
        : { state, detail: "rider_kick_discard_power_sp1:unmet" };
    }
    // RK-135 潜行捜索
    case "RK-135::fx_unknown_e6bd9c": {
      const withChoice = beginSenkoSosa(state, ctx);
      return withChoice
        ? { state: withChoice, detail: "senko_sosa" }
        : { state, detail: "senko_sosa:no_deck" };
    }
    // RK-301 エクステンドライダー落とし はビークルのコンビネーション効果のため、
    // nc トリガーではなくラッシュ配置時に tryExtendRiderComboOnRush で発動する。
    default:
      return null;
  }
}

/** 直接解決（select_unit）で使う discard/power 送りの effectId 集合。 */
export const RIDER_EFFECT_SELECT_UNIT_IDS = new Set([
  "rider_slash_destroy",
  "rider_kick_send_power",
  "extend_rider_drop",
]);

/** ターン終了時: tempDiscardAtTurnEnd の一時ユニットを自軍エリアから捨札へ。 */
export function applyTempDiscardAtTurnEnd(
  state: GameState,
  playerId: PlayerId,
): GameState {
  const player = state.players[playerId];
  const isTemp = (c: CardInstance) => c.tempDiscardAtTurnEnd === true;
  if (!player.rush.some(isTemp) && !player.battle.some(isTemp)) return state;
  const removed: CardInstance[] = [];
  const keep = (cards: CardInstance[]) =>
    cards.filter((c) => {
      if (isTemp(c)) {
        const { tempDiscardAtTurnEnd: _t, ...clean } = c;
        removed.push(clean);
        return false;
      }
      return true;
    });
  const rush = keep(player.rush);
  const battle = keep(player.battle);
  return {
    ...state,
    ...updatePlayer(state, playerId, {
      ...player,
      rush,
      battle,
      discard: [...player.discard, ...removed],
    }),
  };
}

// ---- RK-142 系: パワーゾーンでオモテ向きの常駐が、味方仮面ライダー進入に反応 ----

const POWER_FACEUP_RAIDA_KEYWORD = FEATURE_KEYWORDS.powerFaceupKamenRiderEnterBattle;

function cardHasKeyword(cardId: string, keyword: string): boolean {
  const doc = getCardDslDocument(cardId);
  return (
    doc?.effects?.some((effect) =>
      effect.effects.some((p) => p.type === "grant_keyword" && p.keyword === keyword),
    ) ?? false
  );
}

/** 自軍パワーゾーンでオモテ向きの「最初からクライマックスだぜ」系カードの instanceId。 */
function faceUpPowerFaceupRaidaIds(state: GameState, playerId: PlayerId): string[] {
  return state.players[playerId].power
    .filter((c) => !c.faceDown && cardHasKeyword(c.cardId, POWER_FACEUP_RAIDA_KEYWORD))
    .map((c) => c.instanceId);
}

// ---- XG3-069 系: カメンライド（ラッシュフェイズ起動、パワー→ラッシュ展開） ----

const KAMEN_RIDE_KEYWORD = "effect_card::XG3-069::kamenraido";

/** カメンライド起動可能な自軍フィールドユニット（未使用のもの）。 */
export function listKamenRideAbilityUnits(state: GameState, playerId: PlayerId): string[] {
  if (state.phase !== "rush") return [];
  const player = state.players[playerId];
  const used = new Set(player.fieldAbilityUsedThisRush ?? []);
  return [...player.rush, ...player.battle]
    .filter((c) => !used.has(c.instanceId) && cardHasKeyword(c.cardId, KAMEN_RIDE_KEYWORD) && fieldNamedTextLive(state, c))
    .filter(() => kamenRideDeployTargets(state, playerId).length > 0)
    .map((c) => c.instanceId);
}

/** パワーゾーンでオモテ向き・特徴「仮面ライダー」・追加条件なしのユニットカード。 */
function kamenRideDeployTargets(state: GameState, playerId: PlayerId): string[] {
  return state.players[playerId].power
    .filter((c) => {
      if (c.faceDown) return false;
      const d = getDefinition(state.definitions, c.cardId);
      if (!d || d.type !== "unit") return false;
      if (!(d.features ?? []).includes("仮面ライダー")) return false;
      // 「追加条件を持たない」= rushAdditionalCondition なし かつ
      // 必要パワーが「+」（追加条件マーク）で終わらないこと。
      if (d.rushAdditionalCondition) return false;
      if (typeof d.powerCost === "string" && d.powerCost.endsWith("+")) return false;
      // ブレイカー: 同名の自軍ユニット・ビークルがあれば出せない（R-KW-BREAKER-01。2026-12-20 異次元からの翼×スーパーゴセイレッドの横展開）。
      if (breakerBlocksSameNameRush(state.players[playerId], state.definitions, c.cardId) || !canRushFromCurrentZone(state, playerId, c)) return false;
      return true;
    })
    .map((c) => c.instanceId);
}

/** カメンライド起動: パワー→ラッシュへ最大2枚展開する選択を開く。 */
export function beginKamenRideDeploy(
  state: GameState,
  playerId: PlayerId,
  unitInstanceId: string,
): GameState | null {
  const targets = kamenRideDeployTargets(state, playerId);
  if (targets.length === 0) return null;
  return openEffectChoice(state, {
    playerId,
    effectId: "kamen_ride_deploy",
    sourceCardId: "XG3-069",
    sourceInstanceId: unitInstanceId,
    phasePlayerId: playerId,
    kind: "select_unit",
    validInstanceIds: targets,
    selectCount: Math.min(2, targets.length),
    unitDestination: "rush",
    optional: true,
  });
}

/** カメンライドで選ばれたパワーカードをラッシュ展開（一時ユニット扱い）。 */
export function applyKamenRideDeploy(
  state: GameState,
  pending: NonNullable<GameState["pendingEffectChoice"]>,
  selectedIds: string[],
): GameState {
  const player = state.players[pending.playerId];
  // 2枚まで選べるので、同名のブレイカーを2枚選んでも、1枚目を出したあとの2枚目は出さない（パワーゾーンに残る）。
  const chosen: CardInstance[] = [];
  for (const c of player.power.filter((x) => selectedIds.includes(x.instanceId))) {
    if (breakerBlocksSameNameRush({ rush: [...player.rush, ...chosen], battle: player.battle }, state.definitions, c.cardId)) continue;
    chosen.push(c);
  }
  if (chosen.length === 0) return state;
  const chosenIds = new Set(chosen.map((c) => c.instanceId));
  const deployed = chosen.map((c) => ({
    ...c,
    faceDown: false,
    battleActed: true, // このターン、アタックもストライクもできない
    tempDiscardAtTurnEnd: true, // ターン終了時、自軍エリアにあれば捨札
  }));
  const usedIds = new Set([...(player.fieldAbilityUsedThisRush ?? [])]);
  if (pending.sourceInstanceId) usedIds.add(pending.sourceInstanceId);
  return {
    ...state,
    ...updatePlayer(state, pending.playerId, {
      ...player,
      power: player.power.filter((c) => !chosenIds.has(c.instanceId)),
      rush: [...player.rush, ...deployed],
      fieldAbilityUsedThisRush: [...usedIds],
    }),
    log: [
      ...state.log,
      `カメンライド: ${deployed
        .map((c) => cardName(state.definitions, c.cardId))
        .join("・")} をラッシュに展開`,
    ],
  };
}

/**
 * RK-142: 自軍パワーゾーンでオモテ向きの常駐があり、特徴「仮面ライダー」を持つ
 * 自軍ユニットがバトルエリアに出たとき、常駐を捨てて進入ユニットを SP1 にできる。
 * combo.ts の enter_battle テールから呼ぶ（味方進入リアクティブ）。
 */
export function tryPowerFaceupRaidaOnAllyEnter(
  state: GameState,
  playerId: PlayerId,
  entering: CardInstance,
  phasePlayerId: PlayerId,
): GameState {
  const def = getDefinition(state.definitions, entering.cardId);
  if (!isUnitNow(state, playerId, entering)) return state;
  if (!unitFeatures(state, playerId, entering).includes("仮面ライダー")) return state;

  const powerIds = faceUpPowerFaceupRaidaIds(state, playerId);
  if (powerIds.length === 0) return state;

  // RK-142〜145 は各カードの効果（SP1 / 送る / BP+3000 / 撃破）。RK-168 電王CF は捨札にせずに発動。
  return openImaginPowerChoice(state, playerId, entering, phasePlayerId, powerIds) ?? state;
}
