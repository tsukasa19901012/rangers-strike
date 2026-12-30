import { settleUnitSizes } from "./sizeSync";
import { isRushReplacingCard, isRushReplacingChoice } from "./rushedUnitView";
import { openXg1cMantisOnEnemyRush } from "./xg1/xg1cEffects";
import { applyXg2OnUnitRushed } from "./xg2/xg2Effects";
import { openRm2MotoSharian } from "./rm/rm2Effects";
import { openRm1OnUnitRushed } from "./rm/rm1Effects";
import { consumeXg7NextCardCost, markXg7RushOrigin, openXg7BeforeOnRush, openXg7OnUnitRushed } from "./xg7/xg7Effects";
import { openXg3OnUnitRushed } from "./xg3/xg3Effects";
import { openRk8JaguarOnEnemyRush } from "./rk/rk8UnitEffects";
import { openRk11UndeadMasterOnRush } from "./rk/rk11UnitEffects";
import { openRk12NegatarosOnRush } from "./rk/rk12UnitEffects";
import { openRk14WhipOnEnemyRush } from "./rk/rk14UnitEffects";
import { openRushUse, rk10CraneBeforeOnRush, rk10CraneWatch, setRk10OnRushRunner } from "./rk/rk10UnitEffects";
import { rk1IsSmallNow } from "./rk/rk1Features";
import { isSelectableByOpponentEffect } from "../keywords/effectTargetability";
import { openProphecyOnEnemyRush } from "./legend1/set7NamedEffectsC";
import { openRk3OnEnemyRush } from "./rk/rk3UnitEffects";
import { trySet9COnUnitRushed } from "./legend1/set9NamedEffectsC";
import { applyGuardianApostleProviso } from "./legend1/set8NamedEffectsB";
import type { GameState, PlayerId } from "../types/game";
import { applySet7AOnRush } from "./legend1/set7NamedEffectsA";
import { openBioParticleOnEnemyRush } from "./legend1/set8NamedEffectsA";
import { findInZone } from "../core/helpers";
import { buildLogEntry } from "../log/formatLog";
import { requestDrawFromDeck } from "./drawFromDeck";
import { getOnRushNamedEffect } from "@rangers-strike/cards";
import { resolveNamedOnRushEffects } from "./namedUnitEffects";
import { tryResolveDslTriggeredEffects } from "../dsl/triggerResolver";
import {
  applySuperRadarOnRush,
  resolveLegend3UnnamedRushEffects,
  superRadarAppliesOnRush,
} from "./legend3/rushEffects";
import { ON_RUSH_EFFECTS } from "./rushEffects";
import { openXg6OnHandRush } from "./xg6/xg6Hooks";
import {
  resolveNoteOtherOnRushEffects,
} from "./noteOtherRushEffects";
import { tryFormationDeployOnRush } from "./formationDeploy";
import { tryDispatchOrderOnEnemyRush } from "./dispatchOrder";
import {
  applyBandoraHeldCommandDiscard,
  tryZubazubanOnAllyRush,
} from "./batch06FieldEffects";
import { tryOnAllyRushNamedReturnSelfToHand } from "./batch07FieldEffects";
import { tryRsCatchallOnEnemyRush } from "./rs/rsCatchallRuntime";
import { openEffectChoice, startSelectUnitChoice } from "./pendingChoices";
import { tryRideRaptorOnRush } from "./legend1/set4NamedEffects";
import { applyVrvMasterOnRush } from "./legend1/set5NamedEffectsA";
import { getDefinition, unitSizeOf } from "../core/catalog";
import { createResultCutter } from "../log/effectResult";

function applyDrawOnRush(
  state: GameState,
  playerId: PlayerId,
  cardId: string,
  phasePlayerId: PlayerId,
): { state: GameState; logs: string[] } {
  const result = requestDrawFromDeck(state, playerId, phasePlayerId, {
    count: 1,
    sourceCardId: cardId,
  });
  if (!result.pending && !result.drawn) {
    return { state: result.state, logs: [] };
  }
  return {
    state: result.state,
    logs: [
      buildLogEntry(playerId, "rush_effect", cardId, state.definitions, "draw_1"),
    ],
  };
}

export const HEAD_HELD_HIGH_EFFECT_ID = "rk154_head_held_high";

/**
 * RK-154 ジーク【頭が高い！】: これをラッシュしたとき、敵軍 S ユニットか M ユニットを1体選んでもよい（エリアを問わない。atwiki/page-679）。
 * S ユニットはこのターン BP500 になり、それより高い BP になる効果はすべて無効（R-BP-01: 指定値が最優先）。
 * M ユニットはこのターン S ユニットになる（CardInstance.sizeOverride。rules/rk/rk1Features.ts rk1IsSmallNow が見る）。解決は rules/pendingChoices.ts。
 */
function startHeadHeldHighChoice(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  phasePlayerId: PlayerId,
): GameState | null {
  const enemyId: PlayerId = playerId === "player1" ? "player2" : "player1";
  const enemy = state.players[enemyId];
  const targets = [...enemy.rush, ...enemy.battle]
    .filter((c) => {
      const def = state.definitions[c.cardId];
      if (def?.type !== "unit") return false;
      if (!rk1IsSmallNow(state, c) && unitSizeOf(state.definitions, c) !== "M") return false;
      return isSelectableByOpponentEffect(state, playerId, c.instanceId, "RK-154", playerId);
    })
    .map((c) => c.instanceId);
  return startSelectUnitChoice(state, {
    playerId,
    effectId: HEAD_HELD_HIGH_EFFECT_ID,
    sourceCardId: "RK-154",
    sourceInstanceId,
    phasePlayerId,
    validInstanceIds: targets,
    unitDestination: undefined,
    optional: true,
  });
}

/**
 * 自身の効果が「これを手札からラッシュしたとき」のユニット（XG6-046・XG7-041・XG7-049）。効果・モーフ・置き換えで出たときは発動しない
 * （公式 Q&A: atwiki/page-2443 Q2「手札以外からラッシュしたとき…いいえ、そのようにはなりません」）。
 */
function firesOnlyOnHandRush(state: GameState, cardId: string): boolean {
  return /これを手札からラッシュした(とき|時)/.test((getDefinition(state.definitions, cardId)?.text ?? "").normalize("NFKC"));
}

/**
 * ユニットがフィールドに出たときの on_rush 効果。
 * 通常ラッシュとモーフ置換（wiki p1413: 置き換えでエリアに出ることはラッシュに含まれる）で共用。
 */
export function applyOnRushUnitEffects(
  state: GameState,
  ownerPlayerId: PlayerId,
  instanceId: string,
  phasePlayerId: PlayerId,
  zone: "rush" | "battle" = "rush",
  options: {
    suppressSelfEffects?: boolean;
    viaEffect?: boolean;
    /** RS-124 超電子レーダーと自身の「ラッシュしたとき」の処理順（ターンプレイヤーが選んだ結果）。 */
    rushTriggerOrder?: "super_radar_first" | "self_first";
    /** 先に処理する超電子レーダーを処理し終えた（戻すカードを選び終えた後の、自身の効果の続き）。 */
    superRadarDone?: boolean;
    /** 手札からラッシュされた（RK-208【迎撃の毒矢】の「手札からラッシュされたとき」）。 */
    fromHandRush?: boolean;
    /** RK-208 の窓をすでに開いた（見送った後の続き）。 */
    craneChecked?: boolean;
    /** XG7-059 の窓をすでに開いた（未指定なら craneChecked と同じ）。 */
    xg7Checked?: boolean;
  } = {},
): { state: GameState; logs: string[] } {
  // モーフ・置き換え・効果など、どの出し方でもここを通る。出たことで変わったサイズを「ラッシュしたとき」の前に合わせる（rules/sizeSync.ts）。
  state = settleUnitSizes(state);
  // ルール: R-RUSH-24 — 「このとき出したユニットの効果は発動しない」は、そのユニット自身の
  // 「ラッシュしたとき」の効果だけを止める（他のカードの「ラッシュしたとき」は発動する）。
  const owner = state.players[ownerPlayerId];
  const found = findInZone(owner, zone, instanceId);
  if (!found) return { state, logs: [] };
  const suppressSelf =
    options.suppressSelfEffects === true || (options.viaEffect === true && firesOnlyOnHandRush(state, found.card.cardId));

  let nextState = state;
  const logs: string[] = [];
  // 効果を1つ解決するごとに、その結果をその効果の行に書く（log/effectResult.ts createResultCutter）。
  const cut = createResultCutter(nextState, logs);

  // faq-card-2 RS-092 Q1 — 自身の「ラッシュしたとき」の効果と超電子レーダーが同時に発動したら、
  // ターンプレイヤーが望む順で処理する（R-SIM-01）。
  const radarApplies = superRadarAppliesOnRush(state, ownerPlayerId, instanceId);
  if (
    radarApplies &&
    !isRushReplacingCard(found.card.cardId) &&
    !suppressSelf &&
    options.rushTriggerOrder === undefined &&
    getOnRushNamedEffect(found.card.cardId) &&
    !state.pendingEffectChoice
  ) {
    return {
      state: openEffectChoice(state, {
        playerId: phasePlayerId,
        effectId: "rush_trigger_order",
        sourceCardId: found.card.cardId,
        sourceInstanceId: instanceId,
        kind: "simultaneous_order",
        phasePlayerId,
        validInstanceIds: ["super_radar", instanceId],
        optional: false,
        rushTriggerOrderMeta: { ownerPlayerId, instanceId, zone, viaEffect: options.viaEffect, ...(options.fromHandRush ? { fromHandRush: true } : {}) },
      }),
      logs: [],
    };
  }
  if (options.rushTriggerOrder === "super_radar_first" && !options.superRadarDone) {
    const radarFirst = applySuperRadarOnRush(nextState, ownerPlayerId, instanceId, phasePlayerId);
    nextState = radarFirst.state;
    logs.push(...radarFirst.logs);
    if (nextState.pendingEffectChoice) {
      // 戻すカードを持ち主が選び終えてから、自身の効果を続ける（2026-12-29 報告: デモストをパワーゾーンから
      // ラッシュすると、どちらの順でも戻すカードを選べず、先頭のカードが戻っていた）。
      const ctx: OtherRushContext = { ownerPlayerId, instanceId, cardId: found.card.cardId, phasePlayerId, viaEffect: options.viaEffect === true, fromHandRush: options.fromHandRush };
      return { state: deferOtherRushSteps(nextState, ctx, zone, ["self_effects"]), logs };
    }
    nextState = cut(nextState);
  }

  // RK-208【迎撃の毒矢】: 手札からラッシュされた敵軍ユニットの強制の「ラッシュしたとき」は、実行する前にクレインの窓を開く
  // （rules/rk/rk10UnitEffects.ts。窓の解決後に、見送ればこの処理をやり直し、出せば自身の効果を止めてやり直す）。
  // XG7-059【ゲームスタート……】は「手札から」と書かれていないので、出し方（効果・モーフ・置き換え）もエリアも問わない。
  const byHand = options.fromHandRush === true && zone === "rush";
  const stoppable = !suppressSelf && options.craneChecked !== true;
  if (stoppable && byHand && !nextState.pendingEffectChoice) {
    const window = rk10CraneBeforeOnRush(nextState, ownerPlayerId, instanceId, found.card.cardId, phasePlayerId);
    if (window) return { state: withOnRushFrom(window, zone, options), logs };
  }
  if (!suppressSelf && !(options.xg7Checked ?? options.craneChecked) && !nextState.pendingEffectChoice) {
    // XG7-059【ゲームスタート……】（実行する前に出して無効にする。rules/xg7/xg7Effects.ts）。
    const xg7Window = openXg7BeforeOnRush(nextState, ownerPlayerId, instanceId, found.card.cardId, phasePlayerId);
    if (xg7Window) return { state: withOnRushFrom(xg7Window, zone, options), logs };
  }

  const onRush = suppressSelf ? undefined : ON_RUSH_EFFECTS[found.card.cardId];
  if (onRush === "draw_1") {
    const result = applyDrawOnRush(
      nextState,
      ownerPlayerId,
      found.card.cardId,
      phasePlayerId,
    );
    nextState = result.state;
    logs.push(...result.logs);
    nextState = cut(nextState);
  }

  if (!suppressSelf) {
    const unnamedLegend3 = resolveLegend3UnnamedRushEffects(
      nextState,
      ownerPlayerId,
      instanceId,
    );
    nextState = unnamedLegend3.state;
    logs.push(...unnamedLegend3.logs);
    nextState = cut(nextState);
  }

  // RS-124 超電子レーダーは applySuperRadarOnRush（下）でまとめて処理する（場の枚数ぶん発動）

  // XG7-054 ◎2（次に手札から使うカードの必要パワー-3）は手札からラッシュしたら消える（rules/xg7/xg7Effects.ts）。
  if (options.fromHandRush === true && zone === "rush") nextState = consumeXg7NextCardCost(nextState, ownerPlayerId);
  // 「手札からラッシュしたとき」の判定のため、効果で出たユニットに印を付ける（rules/xg7/xg7Effects.ts）。
  nextState = markXg7RushOrigin(nextState, instanceId, options.viaEffect === true);
  nextState = cut(nextState);
  const beforeDslRush = nextState;
  // 最初の選択で山札を見せる効果は、止められるカードが相手にあれば、見る前に発動するかを聞く。
  const useFirst = stoppable ? openRushUse(nextState, ownerPlayerId, instanceId, found.card.cardId, phasePlayerId, byHand) : null;
  const dslRush = suppressSelf || useFirst
    ? { state: useFirst ?? nextState, logs: [] as string[], handled: true }
    : tryResolveDslTriggeredEffects({
        state: nextState,
        cardId: found.card.cardId,
        instanceId,
        playerId: ownerPlayerId,
        phasePlayerId,
        triggerType: "on_rush",
        logAction: "named_effect",
      });
  nextState = markXg7RushOrigin(dslRush.state, instanceId, false);
  logs.push(...dslRush.logs);
  nextState = cut(nextState);
  // RS-547【守護獣の使徒】ただし書き: 「ラッシュしたとき」の効果を発動したら、そのユニットをホールドする
  // （rules/legend1/set8NamedEffectsB.ts）。
  if (!suppressSelf && zone === "rush") {
    nextState = applyGuardianApostleProviso(nextState, ownerPlayerId, instanceId, dslRush.handled && dslRush.logs.length > 0);
    nextState = cut(nextState);
  }

  // 【頭が高い！】もジーク自身の「ラッシュしたとき」なので、止められていれば（R-RUSH-24・RK-208・XG7-059）発動しない。
  if (found.card.cardId === "RK-154" && !suppressSelf && !nextState.pendingEffectChoice) {
    const withChoice = startHeadHeldHighChoice(nextState, ownerPlayerId, instanceId, phasePlayerId);
    if (withChoice) nextState = withChoice;
  }

  if (!dslRush.handled) {
    const namedRush = resolveNamedOnRushEffects(
      nextState,
      ownerPlayerId,
      instanceId,
      phasePlayerId,
    );
    nextState = namedRush.state;
    logs.push(...namedRush.logs);
    nextState = cut(nextState);
  }
  // RS-188・XG1-026・XG6-044 の※と RS-397 も自身の「ラッシュしたとき」（止められていれば発動しない）。
  if (!suppressSelf) {
    const noteOther = resolveNoteOtherOnRushEffects(
      nextState,
      ownerPlayerId,
      instanceId,
      phasePlayerId,
      found.card.cardId,
    );
    nextState = noteOther.state;
    logs.push(...noteOther.logs);
    nextState = cut(nextState);
  }
  // RK-208・XG7-059: 任意の「ラッシュしたとき」の最初の選択に、答えたら（発動を宣言したら）止める側に聞く印を付ける。
  if (stoppable) nextState = rk10CraneWatch(beforeDslRush, nextState, ownerPlayerId, instanceId, found.card.cardId, byHand);

  // 他のカードの「ラッシュしたとき」（同じタイミングの誘発）。ラッシュしたユニット自身の効果の選択が開いていたら、
  // その選択を終えてから処理する（下の deferOtherRushSteps。2026-12-18 報告: ネコマルが常駐にある状態でデモストを
  // パワーゾーンからラッシュすると、【暗黒剣】の選択のあとにネコマルの効果が発動しなかった）。
  const deferred: OtherRushStep[] = [];
  const ctx: OtherRushContext = { ownerPlayerId, instanceId, cardId: found.card.cardId, phasePlayerId, viaEffect: options.viaEffect === true };
  const runOrDefer = (step: OtherRushStep) => {
    if (nextState.pendingEffectChoice) {
      if (otherRushStepApplies(step, ctx)) deferred.push(step);
      return;
    }
    const r = runOtherRushStep(nextState, step, ctx);
    nextState = r.state;
    logs.push(...r.logs);
    nextState = cut(nextState);
  };
  runOrDefer("ally_return");

  // RS-296 編隊出撃は「自軍コマンドをホールドして」ラッシュしたときだけ（効果ラッシュでは発動しない）。
  if (!nextState.pendingEffectChoice && !options.viaEffect) {
    const formation = tryFormationDeployOnRush(
      nextState,
      ownerPlayerId,
      instanceId,
      phasePlayerId,
    );
    nextState = formation.state;
    logs.push(...formation.logs);
    nextState = cut(nextState);
  } else if (!options.viaEffect && zone === "rush") {
    // 同じタイミングの「ラッシュしたとき」（RS-353【ファイターチェンジ】等）の選択が開いている。ターンプレイヤーはそれを先に処理して
    // から【編隊出撃】を処理する順を選べる（grnrngr/faq-card-6 RS-353 Q2）ので、選択が済んでから手札を見る（core/applyAction.ts）。
    nextState = { ...nextState, formationDeployResume: { playerId: ownerPlayerId, instanceId, phasePlayerId } };
    nextState = cut(nextState);
  }
  // RS-180 ライドラプター（自軍コマンドをホールドして S ユニットをラッシュしたとき）。
  // 常駐置き場のこれ1枚ごとに発動する（R-TIME-05）。2枚目からは、前の1枚の分のラッシュを終えてから尋ねる。
  const raptors = Math.max(1, nextState.players[ownerPlayerId].operation.filter((c) => c.cardId === "RS-180").length);
  for (let i = 0; i < raptors; i += 1) runOrDefer("ride_raptor");
  // RS-299 VRVマスター【乗ってみないか？】: 自分が S ユニットをラッシュするたび。
  // 「ラッシュエリアに出すかわりに…」を発動するかの選択が開いていれば、下の3つも選択のあとで処理する（発動したらラッシュされていない）。
  const replacing = isRushReplacingChoice(nextState.pendingEffectChoice, instanceId);
  if (replacing) deferred.push("vrv_master");
  else nextState = applyVrvMasterOnRush(nextState, ownerPlayerId, instanceId);
  nextState = cut(nextState);

  // RM-028 モトシャリアン ※（パワーゾーンでオモテ向きの間、「宇宙刑事」の自軍ユニットをラッシュしたとき、出してもよい。rules/rm/rm2Effects.ts）。
  if (replacing) deferred.push("moto_sharian");
  else nextState = openRm2MotoSharian(nextState, ownerPlayerId, instanceId);
  nextState = cut(nextState);

  runOrDefer("bandora");
  runOrDefer("zubazuban");
  // 第7弾 RS-433 ネコマル（※常駐）・RS-437 白熱する実況等（rules/legend1/set7NamedEffectsA.ts）。
  runOrDefer("set7a");
  if (replacing && radarApplies) deferred.push("super_radar");
  if (deferred.length > 0) nextState = deferOtherRushSteps(nextState, ctx, zone, deferred);

  // XG6-046【ゲキジョウバン】: 手札からラッシュしたとき（rules/xg6/xg6cEffects.ts）。
  if (options.fromHandRush === true && !suppressSelf && zone === "rush") {
    nextState = openXg6OnHandRush(nextState, ownerPlayerId, instanceId, phasePlayerId);
    nextState = cut(nextState);
  }

  // RS-124 超電子レーダー（「ラッシュしたとき」。戻すパワーを持ち主が選ぶ選択を開くことがあるので最後に処理する。
  // 自身の効果などの選択が開いていれば、それを終えてから処理する）。
  if (options.rushTriggerOrder !== "super_radar_first" && !replacing) {
    const radar = applySuperRadarOnRush(nextState, ownerPlayerId, instanceId, phasePlayerId);
    nextState = radar.state;
    logs.push(...radar.logs);
    nextState = cut(nextState);
  }

  // 「ラッシュされたとき」の誘発（RS-281 の撃破・RS-318【出動指令】）はここでは処理しない。
  // ルール: R-TIME-01 — 「ラッシュされたとき」は「ラッシュしたとき」の効果（選択を含む）をすべて解決してから、窓を開くとき
  // （events/emitUnitRushed.ts openRushReactionWindows → applyPassiveRushTriggers）に処理する。
  return { state: nextState, logs };
}

/** 「ラッシュしたとき」を実行する前に開いた窓（RK-208・XG7-059）に、出し方と、決まっている処理の順を残す。 */
function withOnRushFrom(
  state: GameState,
  zone: "rush" | "battle",
  options: { viaEffect?: boolean; fromHandRush?: boolean; rushTriggerOrder?: "super_radar_first" | "self_first" },
): GameState {
  if (!state.pendingEffectChoice) return state;
  return {
    ...state,
    pendingEffectChoice: {
      ...state.pendingEffectChoice,
      onRushFrom: { zone, ...(options.viaEffect ? { viaEffect: true } : {}), ...(options.fromHandRush ? { fromHandRush: true } : {}) },
      ...(options.rushTriggerOrder ? { rushOrderDecided: options.rushTriggerOrder } : {}),
    },
  };
}

/** 他のカードの「ラッシュしたとき」の誘発（ラッシュしたユニット自身の効果の選択が済むまで待てるもの）。 */
export type OtherRushStep = "ally_return" | "ride_raptor" | "bandora" | "zubazuban" | "set7a" | "vrv_master" | "moto_sharian" | "super_radar" | "super_radar_rushed" | "self_effects";
type OtherRushContext = { ownerPlayerId: PlayerId; instanceId: string; cardId: string; phasePlayerId: PlayerId; viaEffect: boolean; fromHandRush?: boolean };

/** RS-180 ライドラプターは「自軍コマンドをホールドして」ラッシュしたときだけ（効果ラッシュでは発動しない）。 */
function otherRushStepApplies(step: OtherRushStep, ctx: OtherRushContext): boolean {
  return !(step === "ride_raptor" && ctx.viaEffect);
}

function runOtherRushStep(state: GameState, step: OtherRushStep, ctx: OtherRushContext, zone: "rush" | "battle" = "rush"): { state: GameState; logs: string[] } {
  if (!otherRushStepApplies(step, ctx)) return { state, logs: [] };
  switch (step) {
    case "ally_return":
      return tryOnAllyRushNamedReturnSelfToHand(state, ctx.ownerPlayerId, ctx.cardId, ctx.instanceId, ctx.phasePlayerId);
    case "ride_raptor":
      return { state: tryRideRaptorOnRush(state, ctx.ownerPlayerId, ctx.instanceId, ctx.phasePlayerId), logs: [] };
    case "bandora":
      return { state: applyBandoraHeldCommandDiscard(state, ctx.ownerPlayerId, ctx.cardId, ctx.instanceId), logs: [] };
    case "zubazuban":
      return { state: tryZubazubanOnAllyRush(state, ctx.ownerPlayerId, ctx.instanceId, ctx.phasePlayerId), logs: [] };
    case "vrv_master":
      return { state: applyVrvMasterOnRush(state, ctx.ownerPlayerId, ctx.instanceId), logs: [] };
    case "moto_sharian":
      return { state: openRm2MotoSharian(state, ctx.ownerPlayerId, ctx.instanceId), logs: [] };
    case "super_radar":
      return applySuperRadarOnRush(state, ctx.ownerPlayerId, ctx.instanceId, ctx.phasePlayerId);
    case "super_radar_rushed":
      return applySuperRadarOnRush(state, ctx.ownerPlayerId, ctx.instanceId, ctx.phasePlayerId, { alreadyRushed: true });
    case "self_effects":
      // 超電子レーダーを先に処理したあとの、ラッシュしたユニット自身の「ラッシュしたとき」から先。
      return applyOnRushUnitEffects(state, ctx.ownerPlayerId, ctx.instanceId, ctx.phasePlayerId, zone, {
        viaEffect: ctx.viaEffect,
        fromHandRush: ctx.fromHandRush,
        rushTriggerOrder: "super_radar_first",
        superRadarDone: true,
      });
    case "set7a":
      return { state: applySet7AOnRush(state, ctx.ownerPlayerId, ctx.instanceId, ctx.phasePlayerId), logs: [] };
  }
}

/**
 * ラッシュしたユニット自身の「ラッシュしたとき」の選択の後で、他のカードの「ラッシュしたとき」を処理する予約
 * （effectRushTriggerQueue の先頭。「ラッシュされたとき」の窓より前。R-RUSH-30・R-SIM-01）。
 */
function deferOtherRushSteps(state: GameState, ctx: OtherRushContext, zone: "rush" | "battle", steps: OtherRushStep[]): GameState {
  return {
    ...state,
    effectRushTriggerQueue: [
      {
        rusherPlayerId: ctx.ownerPlayerId,
        instanceId: ctx.instanceId,
        phasePlayerId: ctx.phasePlayerId,
        otherRushSteps: { steps, cardId: ctx.cardId, zone, viaEffect: ctx.viaEffect, ...(ctx.fromHandRush ? { fromHandRush: true } : {}) },
      },
      ...(state.effectRushTriggerQueue ?? []),
    ],
  };
}

/**
 * 予約した他のカードの「ラッシュしたとき」を順に処理する（events/emitUnitRushed.ts drainEffectRushTriggers）。
 * 途中で選択が開いたら、残りを再び予約する。
 */
export function runDeferredOtherRushSteps(
  state: GameState,
  entry: { rusherPlayerId: PlayerId; instanceId: string; phasePlayerId: PlayerId; otherRushSteps: NonNullable<import("../types/game").EffectRushTrigger["otherRushSteps"]> },
): { state: GameState; logs: string[] } {
  const ctx: OtherRushContext = {
    ownerPlayerId: entry.rusherPlayerId,
    instanceId: entry.instanceId,
    cardId: entry.otherRushSteps.cardId,
    phasePlayerId: entry.phasePlayerId,
    viaEffect: entry.otherRushSteps.viaEffect,
    fromHandRush: entry.otherRushSteps.fromHandRush,
  };
  let next = state;
  const logs: string[] = [];
  const steps = entry.otherRushSteps.steps;
  for (let i = 0; i < steps.length; i += 1) {
    if (next.pendingEffectChoice) {
      next = deferOtherRushSteps(next, ctx, entry.otherRushSteps.zone, steps.slice(i));
      break;
    }
    if (steps[i] === "ride_raptor" && next.pendingEffectRush) {
      // 前の RS-180 の効果のラッシュがまだ終わっていない。終えてから続ける（rules/effectRush.ts finishEffectRush）。
      // 同じユニットの「ラッシュされたとき」の窓も、その後に回す（R-TIME-01）。
      const queue = next.effectRushTriggerQueue ?? [];
      const own = queue.filter((t) => t.instanceId === ctx.instanceId);
      const others = queue.filter((t) => t.instanceId !== ctx.instanceId);
      const waiting = deferOtherRushSteps({ ...next, effectRushTriggerQueue: own }, ctx, entry.otherRushSteps.zone, steps.slice(i)).effectRushTriggerQueue ?? [];
      next = {
        ...next,
        effectRushTriggerQueue: others.length > 0 ? others : undefined,
        pendingEffectRush: { ...next.pendingEffectRush, resumeTriggers: [...(next.pendingEffectRush.resumeTriggers ?? []), ...waiting] },
      };
      break;
    }
    const r = runOtherRushStep(next, steps[i]!, ctx, entry.otherRushSteps.zone);
    next = r.state;
    logs.push(...r.logs);
  }
  return { state: next, logs };
}

/**
 * 「ラッシュされたとき」の誘発（R-TIME-01: 「ラッシュしたとき」の効果をすべて解決したあと）。
 * RS-281（ラッシュされたユニットを撃破する規則）→ RS-318【出動指令】（選択を開くことがある）。
 */
export function applyPassiveRushTriggers(
  state: GameState,
  rusherPlayerId: PlayerId,
  rushedInstanceId: string,
  phasePlayerId: PlayerId,
): { state: GameState; logs: string[] } {
  // 「ラッシュしたとき」の効果で変わったサイズを、「ラッシュされたとき」の前に合わせる。
  state = settleUnitSizes(state);
  // RS-656【オールスターアルティメットバスター】: 自軍ユニットをラッシュしたとき（rules/legend1/set9NamedEffectsC.ts）。
  state = trySet9COnUnitRushed(state, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // RM-007 世界忍者戦（自軍ラッシュフェイズ中、自軍ユニットをラッシュしたとき。rules/rm/rm1Effects.ts）。
  state = openRm1OnUnitRushed(state, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // XG7-018【影武者】・XG7-020【影に向かいて影を斬り…】等（rules/xg7/xg7Effects.ts）。
  state = openXg7OnUnitRushed(state, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // クロスギャザー ザ・Wインパクト XG3 の「自分が…をラッシュしたとき」（XG3-008 の※等。rules/xg3/xg3Effects.ts）。
  state = openXg3OnUnitRushed(state, rusherPlayerId, rushedInstanceId, phasePlayerId);
  const rsEnemyRush = tryRsCatchallOnEnemyRush(state, rusherPlayerId, rushedInstanceId, phasePlayerId);
  let next = tryDispatchOrderOnEnemyRush(rsEnemyRush.state, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // RS-490 三の槍マンマルバ幼体【予言】（rules/legend1/set7NamedEffectsC.ts）。
  next = openProphecyOnEnemyRush(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // RS-528 バイオハンター・シルバ（2nd）【バイオ粒子反応アリ！】（rules/legend1/set8NamedEffectsA.ts）。
  next = openBioParticleOnEnemyRush(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // RK-053 仮面ライダーガタックMF【ガタックバルカン】（rules/rk/rk3UnitEffects.ts）。
  next = openRk3OnEnemyRush(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // RK-160 シザーズジャガー【ナノロボット散布実験】（rules/rk/rk8UnitEffects.ts）。
  next = openRk8JaguarOnEnemyRush(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // RK-220 アルビノジョーカー【アンデッドを従える者】（自軍「アルビローチ」をラッシュしたとき。rules/rk/rk11UnitEffects.ts）。
  next = openRk11UndeadMasterOnRush(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // RK-236 ネガタロス（敵軍ラッシュフェイズ中、特徴「警察」を持つ敵軍ユニットがラッシュされたとき。rules/rk/rk12UnitEffects.ts）。
  next = openRk12NegatarosOnRush(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // RK-293 センチピードオルフェノク【捕縛する鞭】（敵軍ターン中、敵軍ユニットがラッシュされたとき。rules/rk/rk14UnitEffects.ts）。
  next = openRk14WhipOnEnemyRush(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // XG1-055 マンティスロード【血に飢えた予言者】（手札にある間。rules/xg1/xg1cEffects.ts）。
  next = openXg1cMantisOnEnemyRush(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  // XG2-063 仮面ライダー響鬼【鬼幻術・鬼火】（自軍バトルフェイズ中、敵軍ユニットがラッシュされたとき。rules/xg2/xg2dEffects.ts）。
  next = applyXg2OnUnitRushed(next, rusherPlayerId, rushedInstanceId, phasePlayerId);
  return { state: next, logs: rsEnemyRush.logs };
}

// RK-208【迎撃の毒矢】の窓を見送った後に、ラッシュしたときの効果を続ける（rules/rk/rk10UnitEffects.ts runRk10OnRush）。
// 窓を開く前に超電子レーダーとの順が決まっていれば（order）、聞き直さず、先に処理したレーダーは繰り返さない。
setRk10OnRushRunner((state, ownerId, instanceId, window, suppressSelf, xg7Checked) => {
  const from = window.onRushFrom;
  const order = window.rushOrderDecided;
  const result = applyOnRushUnitEffects(state, ownerId, instanceId, window.phasePlayerId, from?.zone ?? "rush", {
    viaEffect: from?.viaEffect,
    fromHandRush: from?.fromHandRush,
    craneChecked: true,
    xg7Checked,
    suppressSelfEffects: suppressSelf,
    rushTriggerOrder: order,
    superRadarDone: order === "super_radar_first",
  });
  return { ...result.state, log: [...result.state.log, ...result.logs] };
});
