import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { WIN_DAMAGE } from "../types/game";
import { effectiveBp, getDefinition } from "../core/catalog";
import { applyAction } from "../core/applyAction";
import { getLegalActions, getPriorityWindowPlayerId } from "../core/legalActions";
import { opponent, rushReactorId } from "../core/helpers";
import { isMidMultiPick } from "../rules/singleUseConfirm";
import { damagePaymentChoosingPlayer } from "../rules/damagePayment";
import { strikeDamageFor } from "../rules/combo";
import {
  actionsOfType,
  affordableRushes,
  endPhase,
  pickBestCounter,
  pickBestOperation,
  pickBestRushByScore,
  pickBestStrike,
  scoreRushAction,
  pickChargeAction,
  pickCommandPaymentResolve,
  pickDamagePayment,
  pickDeckStackChoice,
  pickHomerunChoice,
  pickBlindDiscard,
  pickEffectChoice,
  pickBeginZordSetup,
  pickZordSetupStep,
  pickFavorableBattle,
  pickHoldBeforeBattle,
  pickHoldBeforeRush,
  handHasRushUnits,
  pickRushCategoryPayment,
  pickMandatoryBattleMove,
  pickBestBattleEntry,
  pickBestChase,
  pickRideOffChoice,
  pickCpuFallbackAction,
  cpuWouldCancelProcedure,
  chargeCandidates,
  pickSimpleReaction,
  pickStrikeReaction,
  pickWinningBattle,
} from "./helpers";
import { planComboEntry } from "./comboOrder";
import { withoutIdleEntries } from "./idleEntry";
import { isDryFire } from "./dryFire";
import { deckProfile } from "./deckProfile";
import { heuristicEvaluate } from "./scoring";
import { pickMirrorWorldActivation, pickMirrorWorldChoice } from "./mirrorWorld";
import { dedupeActions, getPolicyEvaluator, pickBestByDeepPlan, pickBestByPolicy, pickBestByRollout, pickBestBySearch, pickBestByTurnPlan, scoreAction, stopBias, type CloseDeepPlan, type DeepPlan, type PolicyPlan, type SearchOptions } from "./simulation";

export type PickCpuActionOptions = {
  /** false のとき相手応答シミュレーションをスキップ（再帰回避の内部用）。 */
  enableSearch?: boolean;
  maxCandidates?: number;
  maxResponseDepth?: number;
  simulationDepth?: number;
  searchPly?: number;
  rolloutTopK?: number;
  /** 0 より大きいと、チャージ・ラッシュ・バトル進入の決定を先まで進めて比べる（その試行回数）。 */
  planSamples?: number;
  /** 先まで進めて比べる決定（省略ですべて）。 */
  planPhases?: Array<"charge" | "rush" | "entry">;
  /** 先まで進める長さ（ターン数。1=このターンの終わり、2=相手の次のターンの終わり（既定）、3=自分の次のターンまで）。 */
  planTurns?: number;
  /** チャージの先読みで比べる、パワー・コマンドそれぞれの上位カード数（省略で全カード）。 */
  planChargeTop?: number;
  /** 先読みで進める最大の手数。 */
  planMaxSteps?: number;
  /** バトルフェイズで NC が成立する順番に出す（1: 今成立する手、2: 先出しも）。 */
  comboOrder?: number;
  /** 山札がこの枚数以下で相手より少ないとき、追加ドローをしない。 */
  deckGuard?: number;
  /** チャージの先読みで、デッキの中身から決めた方針（パワーの上限・最初のコマンド）を守る。 */
  deckAwareCharge?: boolean;
  /** 切り札（合体ユニット）とその素材を、最後の 1 枚までチャージしない（guardKeyCharges）。 */
  keyCardGuard?: boolean;
  finisherPlan?: boolean;
  deckHabits?: boolean;
  /**
   * 0 より大きいと、自分のラッシュ・バトルフェイズの決定を、候補ごとにターンの終わりまで指し進めて比べる
   * （ターン単位の読み。1 回の決定で指し進める手の数の合計の上限）。
   */
  turnPlanSteps?: number;
  /** バトルフェイズで、出ても何もできない（何も起きない）ユニットをバトルエリアに出さない（ai/idleEntry.ts）。 */
  skipIdleEntry?: boolean;
  /** 試作 Lv6: ターン単位の読みを深い読みにする（ai/simulation.ts DeepPlan）。 */
  deepPlan?: DeepPlan;
  closeDeep?: CloseDeepPlan;
  /** ターン単位の読みの決定（とチャージ）で、方策ネットワーク（ai/simulation.ts setPolicyEvaluator）を使う。 */
  policyPlan?: PolicyPlan;
  /**
   * false のとき、空撃ち（山札から探すものが無いのに、手札などの代償を払って山札を見るだけで終わる手。ai/dryFire.ts）を
   * 外さない。既定（省略）は外す。空撃ちの判定の中で続きの選択を指すときに使う。
   */
  skipDryFire?: boolean;
};

/** ターン単位の読みで、自分の残りの手を指す CPU（Lv2 相当。読みの中なので先読みはしない）。 */
const TURN_PLAN_POLICY: PickCpuActionOptions = {
  enableSearch: true,
  maxCandidates: 28,
  maxResponseDepth: 10,
  searchPly: 1,
  comboOrder: 2,
  simulationDepth: 1,
};

function tacticalSearchOptions(
  state: GameState,
  options: PickCpuActionOptions,
): SearchOptions | undefined {
  const base = searchOptions(options);
  if (!base) return undefined;

  const tactical =
    state.phase === "battle" ||
    state.pendingBattleEntry !== undefined ||
    state.pendingStrike !== undefined ||
    state.pendingBattle !== undefined;

  if (!tactical && (base.searchPly ?? 1) > 1) {
    return { ...base, searchPly: 1 };
  }
  return base;
}

function battleHasCombatOptions(
  state: GameState,
  playerId: PlayerId,
  actions: GameAction[],
): boolean {
  return (
    actionsOfType(actions, "strike").length > 0 ||
    actionsOfType(actions, "battle").length > 0 ||
    actionsOfType(actions, "move_to_battle").length > 0 ||
    actionsOfType(actions, "mount_ride").length > 0 ||
    state.pendingBattleEntry !== undefined ||
    state.pendingStrike !== undefined ||
    state.pendingBattle !== undefined
  );
}

function deepSearchOptions(
  state: GameState,
  playerId: PlayerId,
  actions: GameAction[],
  options: PickCpuActionOptions,
): SearchOptions | undefined {
  const base = tacticalSearchOptions(state, options);
  if (!base || (base.searchPly ?? 1) <= 1) return base;
  if (state.phase === "battle" && !battleHasCombatOptions(state, playerId, actions)) {
    return { ...base, searchPly: 1 };
  }
  return base;
}

function searchOptions(options: PickCpuActionOptions): SearchOptions | undefined {
  if (
    options.maxCandidates === undefined &&
    options.maxResponseDepth === undefined &&
    options.simulationDepth === undefined &&
    options.searchPly === undefined &&
    options.rolloutTopK === undefined
  ) {
    return undefined;
  }
  return {
    maxCandidates: options.maxCandidates,
    maxResponseDepth: options.maxResponseDepth,
    simulationDepth: options.simulationDepth,
    searchPly: options.searchPly,
    rolloutTopK: options.rolloutTopK,
  };
}

function pickReactionAction(
  state: GameState,
  playerId: PlayerId,
  actions: GameAction[],
  passType: GameAction["type"],
  enableSearch: boolean,
  options: PickCpuActionOptions,
): GameAction | null {
  if (!enableSearch) {
    return pickSimpleReaction(state, playerId, actions, passType);
  }

  const pass = actions.find((a) => a.type === passType);
  const sim = deepSearchOptions(state, playerId, actions, options);

  if (passType === "pass_strike_reaction") {
    const strikeCandidates = dedupeActions([
      ...actionsOfType(actions, "five_tech_intercept"),
      ...actionsOfType(actions, "use_plasma_energy"),
      ...actionsOfType(actions, "play_counter"),
      ...(pass ? [pass] : []),
    ]);
    const searched = pickBestBySearch(state, playerId, strikeCandidates, sim);
    return (
      searched ??
      pickStrikeReaction(state, playerId, actions) ??
      pickBestCounter(state, playerId, actions, passType) ??
      pass ??
      null
    );
  }

  const heuristic = pickBestCounter(state, playerId, actions, passType);
  const candidates = actions.filter((a) => a.type !== passType);
  if (pass) candidates.push(pass);

  return pickBestBySearch(state, playerId, candidates, sim) ?? heuristic ?? pass ?? null;
}

/**
 * 残りの合法手として足さない手。途中の手続きの取り消し（取り消すなら最初から始めなければよい）と、
 * フェイズを終える・見送る手（いつ終えるかは決めた順の候補の側で決めている。足すと、ラッシュできるのに
 * ラッシュフェイズを終える・出せるのにバトルエリアへの登場を見送る、を選んで大きく弱くなった）。
 */
const NOT_CANDIDATE_TYPES = new Set<GameAction["type"]>(["cancel_command_payment", "cancel_zord_setup", "cancel_wing_hold", "end_phase"]);

/** 支払いやゾード・セットアップを始める手で、CPU が最後まで払えずに取り消すもの。 */
function wouldCancelForCpu(state: GameState, playerId: PlayerId, action: GameAction): boolean {
  return (action.type === "begin_zord_setup" || action.type === "initiate_command_payment") && cpuWouldCancelProcedure(state, playerId, action);
}

/**
 * 決めた順の候補（collectRushCandidates など）に入っていない合法手。手の種類を列挙して候補を作っていたので、
 * 列挙に無い手（常駐の起動、場のユニットの起動効果、ゾーンからのラッシュ など）は一度も選ばれなかった。
 * 支払いやゾード・セットアップを始める手は、CPU が最後まで払えずに取り消すもの（cpuWouldCancelProcedure）を除く。
 */
function remainingActions(
  state: GameState,
  playerId: PlayerId,
  candidates: GameAction[],
  actions: GameAction[],
): GameAction[] {
  const taken = new Set(candidates.map((a) => JSON.stringify(a)));
  return dedupeActions(
    actions.filter((a) => {
      if (NOT_CANDIDATE_TYPES.has(a.type) || a.type.startsWith("pass_") || taken.has(JSON.stringify(a))) return false;
      if (a.type === "begin_zord_setup" || a.type === "initiate_command_payment") return !wouldCancelForCpu(state, playerId, a);
      if ((a.type === "activate_resident_operation" || a.type === "activate_field_unit_ability") && activatedThisPhase(state, a)) return false;
      if (a.type === "activate_resident_operation" && residentActivationHurts(state, playerId, a)) return false;
      return true;
    }),
  );
}

/**
 * 常駐の起動を、自分の選択まで済ませたら（同じフェイズのまま）盤面の評価が下がるか。起動した直後は選択が開いたままで評価が
 * 変わらず、ラッシュフェイズを終える手（バトルフェイズの評価になる）より良く見えていた。RK-242 クライマックス刑事は、チャージした
 * パワーを毎ターン山札の上に戻し、パワー 0 のまま何百ターンも決着しなかった（atwiki モーフダイデンジン）。
 */
function residentActivationHurts(state: GameState, playerId: PlayerId, action: GameAction): boolean {
  const before = heuristicEvaluate(state, playerId);
  let result = applyAction(state, action);
  if (!result.ok) return false;
  let next = result.state;
  for (let i = 0; i < 6 && next.pendingEffectChoice?.playerId === playerId && next.phase === state.phase; i++) {
    const choice = pickEffectChoice(next, next.pendingEffectChoice, getLegalActions(next));
    if (!choice) break;
    result = applyAction(next, choice);
    if (!result.ok) break;
    next = result.state;
  }
  if (next.pendingEffectChoice || next.phase !== state.phase || next.winner) return false;
  return heuristicEvaluate(next, playerId) < before - 50;
}

/**
 * 同じカード（カード番号）の起動を、このフェイズにもうしているか。CPU は 1 フェイズに 1 回までにする。
 * XG5-066 仮面ライダーベルデ【コピーベント】は、場のベルデとパワーゾーンのもう 1 枚のベルデを入れ替えると、
 * 入れ替わったベルデがまた起動でき、入れ替えを永久に繰り返していた（インスタンスが変わるので、同じカードの
 * 1 ターン 1 回の印にもかからない。読むたびに相手の手札の配り直しが変わり、評価の揺れで「良い手」に見える）。
 */
function activatedThisPhase(state: GameState, action: GameAction): boolean {
  const id = action.type === "activate_resident_operation" ? action.operationInstanceId : action.type === "activate_field_unit_ability" ? action.unitInstanceId : null;
  if (!id) return false;
  const p = state.players[action.playerId];
  const cardId = [...p.operation, ...p.rush, ...p.battle, ...p.hand, ...p.power].find((c) => c.instanceId === id)?.cardId;
  if (!cardId) return false;
  for (let i = state.log.length - 1; i >= 0; i--) {
    const line = state.log[i]!;
    if (line.startsWith("phase:")) return false;
    if (line.startsWith(`${action.playerId}|activate_`) && line.includes(`|${cardId}|`)) return true;
  }
  return false;
}

/**
 * このフェイズに、同じカード（カード番号）を、いま手札とラッシュエリアにある枚数より3回以上多くラッシュしたら、そのカードはもう出さない。
 * XG4-078 仮面ライダー龍騎2枚と XG2-080 リュウキドラグレッダーは、龍騎を「※コール」のホールドで払って出し、ドラグレッダーが手札に戻り、
 * RS-180 ライドラプターがドラグレッダーを出し直して龍騎を手札に戻すので、コマンドを使わずにラッシュが永久に続いた（2026-12-24 の全デッキの対戦）。
 */
function withoutEndlessRushes(state: GameState, playerId: PlayerId, actions: GameAction[]): GameAction[] {
  if (state.phase !== "rush") return actions;
  const rushed = new Map<string, number>();
  for (let i = state.log.length - 1; i >= 0 && !state.log[i]!.startsWith("phase:"); i--) {
    const [who, kind, cardId] = state.log[i]!.split("|");
    if (who === playerId && kind === "rush" && cardId) rushed.set(cardId, (rushed.get(cardId) ?? 0) + 1);
  }
  if (![...rushed.values()].some((n) => n >= 3)) return actions;
  const p = state.players[playerId];
  const near = [...p.hand, ...p.rush];
  const endless = (id: string): boolean => {
    const cardId = near.find((c) => c.instanceId === id)?.cardId;
    return !!cardId && (rushed.get(cardId) ?? 0) >= near.filter((c) => c.cardId === cardId).length + 3;
  };
  return actions.filter((a) => {
    const id = a.type === "rush" ? a.instanceId : a.type === "initiate_command_payment" ? a.sourceInstanceId : a.type === "begin_zord_setup" ? a.zordInstanceId : null;
    return !id || !endless(id);
  });
}

/** 同じターンに、同じカードの同じ「～してもよい」の効果を行う回数の上限。 */
const REPEATED_CHOICE_LIMIT = 8;

/** このターンに自分が記録したログの行のうち、条件に合う数。 */
function countThisTurn(state: GameState, playerId: PlayerId, matches: (fields: string[]) => boolean): number {
  let n = 0;
  for (let i = state.log.length - 1; i >= 0 && state.log[i] !== "phase:end->start"; i--) {
    const line = state.log[i]!;
    if (line.startsWith(`${playerId}|`) && matches(line.split("|"))) n++;
  }
  return n;
}

/**
 * 同じターンに同じ「～してもよい」の効果を何度も行っていたら、見送る手だけにする。
 * XG5-080 マシンディケイダー【アタックライド】は、パワーゾーンのもう 1 枚のマシンディケイダーと置き換えるとまた発動するので、
 * 2 枚を永久に入れ替え続けた（2026-12-26 の自己対戦）。
 */
export function withoutEndlessChoices(state: GameState, playerId: PlayerId, actions: GameAction[]): GameAction[] {
  const pending = state.pendingEffectChoice;
  if (!pending || (pending.selectCount ?? 1) > 1 || !actions.some((a) => a.type === "skip_effect_choice")) return actions;
  const { sourceCardId, effectId } = pending;
  const done = countThisTurn(state, playerId, (f) => f[1] === "resolve_effect_choice" && f[2] === sourceCardId && !!f[4]?.startsWith(effectId));
  return done >= REPEATED_CHOICE_LIMIT ? actions.filter((a) => a.type === "skip_effect_choice") : actions;
}

/**
 * 同じターンに同じカード（カード番号）が、いま自分の場・手札・捨札にある枚数より 3 回以上多くアタックしていたら、負けるアタックはもうしない。
 * XG2-041 スーパーシンケンイエローは、格上にアタックして撃破されると捨札の「シンケンイエロー」が出て、自分も手札に戻り、
 * それを捨札にして出し直せるので、何も進まないまま永久にアタックし続けた（2026-12-26 の自己対戦）。
 */
export function withoutEndlessLosingBattles(state: GameState, playerId: PlayerId, actions: GameAction[]): GameAction[] {
  const losing = actionsOfType(actions, "battle").filter((a) => isLosingBattle(state, a));
  if (losing.length === 0) return actions;
  const p = state.players[playerId];
  const field = [...p.battle, ...p.rush];
  const near = [...field, ...p.hand, ...p.discard];
  const endless = new Map<string, boolean>();
  const isEndless = (attackerId: string): boolean => {
    const cardId = field.find((c) => c.instanceId === attackerId)?.cardId;
    if (!cardId) return false;
    if (!endless.has(cardId)) {
      const attacks = countThisTurn(state, playerId, (f) => f[1] === "battle" && f[2] === cardId);
      endless.set(cardId, attacks >= near.filter((c) => c.cardId === cardId).length + 3);
    }
    return endless.get(cardId)!;
  };
  const dropped = new Set<GameAction>(losing.filter((a) => isEndless(a.attackerInstanceId)));
  return dropped.size > 0 ? actions.filter((a) => !dropped.has(a)) : actions;
}

/**
 * 空撃ち（ai/dryFire.ts）になる手を外す。続きの選択は、空撃ちを外さない CPU が選ぶとおりに進めて確かめる。
 * 効果の選択では「見送る」がある（任意の代償）ときだけ外す。
 */
function withoutDryFires(state: GameState, playerId: PlayerId, actions: GameAction[], options: PickCpuActionOptions): GameAction[] {
  if (options.skipDryFire === false) return actions;
  if (state.pendingEffectChoice && !actions.some((a) => a.type === "skip_effect_choice")) return actions;
  const follow = (s: GameState) => pickCpuActionInner(s, playerId, { ...options, simulationDepth: 1, skipDryFire: false });
  const kept = actions.filter((a) => !isDryFire(state, playerId, a, follow));
  return kept.length > 0 ? kept : actions;
}

/** 局面の中身（ログなどを除く）。 */
function positionKey(state: GameState): string {
  return JSON.stringify([state.phase, state.activePlayer, state.players, state.pendingEffectChoice ?? null]);
}

/**
 * その手を打ち、続く自分の選択も CPU が選ぶとおりに進めたとき、局面が元に戻るか。
 * ミラーワールド（RK-016）のように、起動 → 任意の効果を見送る、で何も変わらない手を候補から外す。
 */
function isNoOpForCpu(state: GameState, playerId: PlayerId, action: GameAction, cpuOptions: PickCpuActionOptions): boolean {
  const before = positionKey(state);
  const first = applyAction(state, action);
  if (!first.ok) return true;
  let next = first.state;
  for (let i = 0; i < 8 && !next.winner && next.pendingEffectChoice?.playerId === playerId; i++) {
    const follow = pickCpuActionInner(next, playerId, { ...cpuOptions, simulationDepth: 1 });
    if (!follow) break;
    const r = applyAction(next, follow);
    if (!r.ok) break;
    next = r.state;
  }
  return positionKey(next) === before;
}

/**
 * 決めた順の候補から読みで選んだ手と、残りの合法手（remainingActions）で一番よい手を比べ、残りの手は
 * はっきり良いときだけ選ぶ。ライダーパスの入れ替えのように何度でも使える手が、同じ点のまま選ばれ続けて
 * 入れ替えを繰り返さないようにする（評価が上がる手だけなら、行って戻る繰り返しにはならない）。
 */
function pickBestWithRemaining(
  state: GameState,
  playerId: PlayerId,
  candidates: GameAction[],
  actions: GameAction[],
  options: SearchOptions | undefined,
  cpuOptions: PickCpuActionOptions,
): GameAction | null {
  return searchWithRemaining(state, playerId, candidates, actions, options, cpuOptions).pick;
}

/** pickBestWithRemaining の結果と、残りの合法手の中で一番よい手（rest。ターン単位の読みで候補に足す）。 */
function searchWithRemaining(
  state: GameState,
  playerId: PlayerId,
  candidates: GameAction[],
  actions: GameAction[],
  options: SearchOptions | undefined,
  cpuOptions: PickCpuActionOptions,
): { pick: GameAction | null; rest: GameAction | null } {
  const best = pickBestBySearch(state, playerId, candidates, options);
  const rest = remainingActions(state, playerId, candidates, actions).filter((a) => !isNoOpForCpu(state, playerId, a, cpuOptions));
  if (rest.length === 0) return { pick: best, rest: null };
  const bestRest = pickBestBySearch(state, playerId, rest, options);
  if (!bestRest) return { pick: best, rest: null };
  if (!best) return { pick: bestRest, rest: bestRest };
  const pick = scoreAction(state, playerId, bestRest, options) > scoreAction(state, playerId, best, options) ? bestRest : best;
  return { pick, rest: bestRest };
}

/**
 * ターン単位の読み（turnPlanSteps）。いつもの読みの一番よい手を先頭に、残りの合法手の一番よい手、決めた順の候補と並べて読む。
 */
function pickByTurnPlan(
  state: GameState,
  playerId: PlayerId,
  candidates: GameAction[],
  actions: GameAction[],
  options: SearchOptions | undefined,
  cpuOptions: PickCpuActionOptions,
  steps: number,
): GameAction | null {
  const { pick, rest } = searchWithRemaining(state, playerId, candidates, actions, options, cpuOptions);
  // 深い読み（試作 Lv6）は、Lv5 が候補から外した手（フェイズを終える手など）も含めて全部比べる。
  // 方策ネットワークも、深い読み（教師）と同じ候補の並びで比べる。
  // ただし支払いやゾード・セットアップを始める手で、CPU が最後まで払えずに取り消すもの（cpuWouldCancelProcedure）は除く
  // （深い読みの点が配り直しの運で揺れて、「始める→払えない→取り消す」を何千手もくり返していた。RS-386、2026-12-17）。
  const wide = (cpuOptions.deepPlan && !cpuOptions.deepPlan.narrow && !cpuOptions.deepPlan.chargeOnly) || (cpuOptions.policyPlan && getPolicyEvaluator()) ? actions.filter((a) => !wouldCancelForCpu(state, playerId, a)) : [];
  const ordered = [pick, rest, ...candidates, ...wide].filter((a): a is GameAction => a !== null);
  return pickBestByTurnPlan(state, playerId, ordered, TURN_PLAN_POLICY, steps, 8, cpuOptions.deepPlan, cpuOptions.policyPlan, cpuOptions.closeDeep) ?? pick;
}

function collectRushCandidates(
  state: GameState,
  playerId: PlayerId,
  actions: GameAction[],
): GameAction[] {
  const candidates: GameAction[] = [];
  const rushes = affordableRushes(state, playerId, actions);

  const rankedRushes = [...rushes].sort(
    (a, b) => scoreRushAction(state, b) - scoreRushAction(state, a),
  );

  for (const rush of rankedRushes) {
    const hold = pickHoldBeforeRush(state, playerId, actions, rush);
    if (hold) candidates.push(hold);
    candidates.push(rush);
  }

  if (rankedRushes.length === 0) {
    const categoryPay = pickRushCategoryPayment(state, playerId, actions);
    if (categoryPay) {
      candidates.push(categoryPay);
    } else if (!handHasRushUnits(state, playerId)) {
      const bestOp = pickBestOperation(state, actions);
      if (bestOp) {
        candidates.push(bestOp);
      } else {
        candidates.push(...actionsOfType(actions, "play_operation").slice(0, 4));
      }
    }
  }

  candidates.push(
    ...actionsOfType(actions, "begin_zord_setup").filter((a) => !cpuWouldCancelProcedure(state, playerId, a)),
  );
  candidates.push(...actionsOfType(actions, "play_operation").slice(0, 3));
  // RS-325【マジチケット】: コマンドゾーンのオペレーションの発動。
  candidates.push(...actionsOfType(actions, "use_magi_ticket").slice(0, 3));
  candidates.push(
    ...actionsOfType(actions, "initiate_command_payment")
      .filter((a) => !cpuWouldCancelProcedure(state, playerId, a))
      .slice(0, 4),
  );

  const end = endPhase(actions);
  if (end) candidates.push(end);

  return candidates;
}

/** 追加ドローで山札切れが早まるか。山札が少なく、相手より先に尽きそうなら引かない。 */
function avoidBonusDraw(state: GameState, playerId: PlayerId, threshold: number): boolean {
  const own = state.players[playerId].deck.length;
  const enemy = state.players[playerId === "player1" ? "player2" : "player1"].deck.length;
  return own <= threshold && own <= enemy + 1;
}

/** 手札の同じカードを置く手は結果が同じなので1つずつにする（読みの手間を減らす）。 */
function sameCardOnce(state: GameState, playerId: PlayerId, actions: GameAction[]): GameAction[] {
  const seen = new Set<string>();
  const hand = state.players[playerId].hand;
  return actions.filter((a) => {
    if (a.type !== "charge_power" && a.type !== "charge_command") return true;
    const cardId = hand.find((c) => c.instanceId === a.instanceId)?.cardId ?? a.instanceId;
    const key = `${a.type}:${cardId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function battleActionDelta(
  state: GameState,
  action: Extract<GameAction, { type: "battle" }>,
): number {
  const player = state.players[action.playerId];
  const enemy = state.players[opponent(action.playerId)];
  const attacker = player.battle.find((c) => c.instanceId === action.attackerInstanceId);
  const defender =
    enemy.battle.find((c) => c.instanceId === action.defenderInstanceId) ??
    enemy.rush.find((c) => c.instanceId === action.defenderInstanceId);
  if (!attacker || !defender) return Number.NEGATIVE_INFINITY;
  return (
    effectiveBp(state, action.playerId, attacker) -
    effectiveBp(state, opponent(action.playerId), defender)
  );
}

/** アタックしたユニット（バトルエリアか、ウイングならラッシュエリア）の BP が相手より低いバトル。 */
function isLosingBattle(state: GameState, action: Extract<GameAction, { type: "battle" }>): boolean {
  const player = state.players[action.playerId];
  const enemy = state.players[opponent(action.playerId)];
  const attacker = [...player.battle, ...player.rush].find((c) => c.instanceId === action.attackerInstanceId);
  const defender = [...enemy.battle, ...enemy.rush].find((c) => c.instanceId === action.defenderInstanceId);
  if (!attacker || !defender) return false;
  return effectiveBp(state, action.playerId, attacker) < effectiveBp(state, opponent(action.playerId), defender);
}

/** 呼び出し側（pickCpuActionInner のバトルフェイズ）で、出なければならないユニットが無いと確かめてから呼ぶ。 */
function collectBattleCandidates(
  state: GameState,
  playerId: PlayerId,
  actions: GameAction[],
): GameAction[] {
  const candidates: GameAction[] = [
    ...actionsOfType(actions, "strike"),
    ...actionsOfType(actions, "battle")
      .sort((a, b) => battleActionDelta(state, b) - battleActionDelta(state, a))
      .slice(0, 20),
    ...actionsOfType(actions, "move_to_battle")
      .sort((a, b) => {
        const player = state.players[playerId];
        const cardA =
          player.rush.find((c) => c.instanceId === a.instanceId) ??
          player.hand.find((c) => c.instanceId === a.instanceId);
        const cardB =
          player.rush.find((c) => c.instanceId === b.instanceId) ??
          player.hand.find((c) => c.instanceId === b.instanceId);
        const bpA = cardA ? effectiveBp(state, playerId, cardA) : 0;
        const bpB = cardB ? effectiveBp(state, playerId, cardB) : 0;
        return bpB - bpA;
      })
      .slice(0, 12),
    ...actionsOfType(actions, "mount_ride").slice(0, 12),
    ...actionsOfType(actions, "play_operation").slice(0, 4),
    ...actionsOfType(actions, "hold_for_wing").slice(0, 3),
  ];

  const end = endPhase(actions);
  if (end) candidates.push(end);

  return candidates;
}

/**
 * レベル1 CPU: ヒューリスティックと主要局面での相手応答シミュレーション。
 */
export function pickCpuAction(
  state: GameState,
  playerId: PlayerId = state.activePlayer,
  options: PickCpuActionOptions = {},
): GameAction | null {
  return (
    pickCpuActionInner(state, playerId, options) ??
    pickCpuFallbackAction(state, playerId)
  );
}

function pickCpuActionInner(
  state: GameState,
  playerId: PlayerId = state.activePlayer,
  options: PickCpuActionOptions = {},
): GameAction | null {
  const enableSearch = options.enableSearch ?? (options.maxCandidates ?? 0) > 0;
  // 読みの中（simulationDepth が入る）では行わない。
  const planning = options.simulationDepth ? 0 : (options.planSamples ?? 0);
  const turnPlan = options.simulationDepth ? 0 : (options.turnPlanSteps ?? 0);
  const plans = (kind: "charge" | "rush" | "entry") => (planning > 0 && (!options.planPhases || options.planPhases.includes(kind)) ? planning : 0);
  const simShallow = (): SearchOptions | undefined => tacticalSearchOptions(state, options);
  const simTactical = (actions: GameAction[]): SearchOptions | undefined =>
    deepSearchOptions(state, playerId, actions, options) ?? tacticalSearchOptions(state, options);

  if (state.winner) return null;

  const payment = pickCommandPaymentResolve(state, playerId);
  if (payment) return payment;

  const damagePay = pickDamagePayment(state, playerId);
  if (damagePay) return damagePay;

  const zordStep = pickZordSetupStep(state, playerId);
  if (zordStep) return zordStep;

  if (state.pendingLeave) {
    if (playerId !== state.pendingLeave.ownerPlayerId) return null;
    const actions = getLegalActions(state);
    return pickReactionAction(state, playerId, actions, "pass_leave_reaction", enableSearch, options);
  }

  // RS-255 巨大化爆弾の使用の窓（使うか見送るか）。
  if (state.pendingGiantBomb) {
    if (playerId !== state.pendingGiantBomb.ownerId) return null;
    const actions = getLegalActions(state);
    return pickReactionAction(state, playerId, actions, "pass_leave_reaction", enableSearch, options);
  }

  if (state.pendingRegister) {
    if (playerId !== state.pendingRegister.ownerPlayerId) return null;
    const actions = getLegalActions(state);
    const useRegister = actions.find((a) => a.type === "use_register");
    if (useRegister) return useRegister;
    return actions.find((a) => a.type === "pass_register") ?? null;
  }

  if (state.pendingChase) {
    if (playerId !== state.pendingChase.chaserPlayerId) return null;
    const actions = getLegalActions(state);
    return (
      pickBestChase(state, playerId, actions) ??
      actions.find((a) => a.type === "pass_chase") ??
      null
    );
  }

  if (state.pendingRideOffChoice) {
    if (playerId !== state.pendingRideOffChoice.playerId) return null;
    const actions = getLegalActions(state);
    if (enableSearch) {
      const choices = actions.filter((a) => a.type === "resolve_ride_off_choice");
      const searched = pickBestBySearch(state, playerId, choices, simShallow());
      if (searched) return searched;
    }
    return pickRideOffChoice(state, playerId, actions);
  }

  if (state.pendingEffectChoice) {
    if (playerId !== state.pendingEffectChoice.playerId) return null;
    const pending = state.pendingEffectChoice;
    // ウラ向きの捨札から選ぶ（RS-389・RS-475・XG3-049）: 中身は見えないので、読まずに選ぶ。
    const legal = getLegalActions(state);
    const blind = pickBlindDiscard(state, pending, legal);
    if (blind) return blind;
    const actions = withoutDryFires(state, playerId, withoutEndlessChoices(state, playerId, legal), options);

    // 配置するときに山札から重ねる選択（ライダーパス等）は読まずに上限まで重ねる（盤面評価では重ねない方が良く見える）。
    const deckStack = pickDeckStackChoice(state, pending, actions);
    if (deckStack) return deckStack;
    const mirrorStack = pickMirrorWorldChoice(state, playerId);
    if (mirrorStack) return mirrorStack;
    // RS-257【予告ホームラン】は読まずに決める（読みで比べると、ホールドできるのに見送っていた）。
    const homerun = pickHomerunChoice(state, pending, actions);
    if (homerun) return homerun;
    // XG6-048 リュウガ【鏡像の戦士】のコストは、常駐オペレーションそのものより重ねたカードを捨てる（常駐置き場を残して次のターンも出せるようにする。ユーザーの指摘 2026-12-02）。
    if (options.deckHabits && pending.effectId === "xg6048_mirror") {
      const ops = new Set(state.players[playerId].operation.map((c) => c.instanceId));
      const stacked = actions.find((a) => a.type === "resolve_effect_choice" && "instanceId" in a && !ops.has(a.instanceId as string));
      if (stacked) return stacked;
    }

    if (enableSearch && pending.kind === "deck_top_or_bottom") {
      const placements = actionsOfType(actions, "resolve_ruin_survey");
      if (placements.length > 0) {
        return pickBestBySearch(state, playerId, placements, simShallow()) ?? pickEffectChoice(state, pending, actions);
      }
    }

    if (pending.kind === "denji_machine") {
      return pickEffectChoice(state, pending, actions);
    }

    // XG2-011【虎の子大秘術】の宣言は読まずに決める（候補が全カード名で、読みでは差が出ず先頭の名前になっていた。
    // 相手が見せたカードで一番多い名前。ai/helpers.ts pickEffectChoice。2026-12-22）。
    // XG4-031 ロケットブースターの宣言も同じ（候補が全カード名）。
    if (pending.effectId === "xg2_011_tora_no_ko" || pending.effectId === "rocket_booster") {
      return pickEffectChoice(state, pending, actions);
    }

    if (pending.kind === "seabed_draw") {
      const placements = actionsOfType(actions, "resolve_seabed_draw");
      if (placements.length > 0) {
        return pickBestBySearch(state, playerId, placements, simShallow()) ?? placements[0] ?? null;
      }
    }

    if (enableSearch && pending.effectId === "earth_force" && pending.optional) {
      const pay = actions.find((a) => a.type === "resolve_effect_choice");
      const skip = actions.find((a) => a.type === "skip_effect_choice");
      if (pay && skip) {
        return pickBestBySearch(state, playerId, [pay, skip], simShallow());
      }
    }

    // 何体か選ぶ選択で 1 体目を選んだあと（RS-186 プロバイダーベースの「5 体まで山札の上に」等）は、選ぶたびに印が付くだけで
    // 盤面が変わらないので、読まずに簡易の選び方で続ける（行うか・1 体目は読みで決めている）。1 体ごとに全部の候補を読んで
    // 1 手 1 秒以上かかり、深い読みの中では 1 回の決定が数十秒になっていた（2026-12-20）。
    if ((pending.selectCount ?? 1) > 1 && (pending.selectedInstanceIds?.length ?? 0) > 0) {
      return pickEffectChoice(state, pending, actions);
    }

    // BP の合計の上限まで何体か選ぶ選択（RS-106【ジュウクンドー】等）は、選ぶたびに印が付くだけで盤面が変わらず、読みで比べると
    // 選んでは外すのを繰り返したので、簡易の選び方（上限まで選んで確定）に任せる。
    if (enableSearch && (pending.optional || pending.mayConfirm) && pending.kind !== "scry_keep_one" && pending.kind !== "select_units_bp_budget") {
      // 「～してもよい」の確認（confirm_effect_choice）も「行う」の手として比べる（以前は候補に無く、一度も選ばれなかった）。
      const pay = actions.filter((a) => a.type === "resolve_effect_choice" || a.type === "confirm_effect_choice");
      const skip = actions.find((a) => a.type === "skip_effect_choice");
      // 「好きな枚数選ぶ」の途中には見送りが無い（rules/singleUseConfirm.ts）ので、続けて選ぶ手と確定を比べる。
      if (pay.length > 0 && (skip || isMidMultiPick(pending))) {
        const searched = pickBestBySearch(state, playerId, skip ? [...pay, skip] : pay, simShallow());
        if (searched) return searched;
      }
    }

    return pickEffectChoice(state, pending, actions);
  }

  if (state.pendingRush) {
    if (playerId !== rushReactorId(state.pendingRush)) return null;
    const actions = getLegalActions(state);
    return pickReactionAction(state, playerId, actions, "pass_rush_reaction", enableSearch, options);
  }

  if (state.pendingBattle) {
    if (playerId !== state.pendingBattle.defenderPlayerId) return null;
    const actions = getLegalActions(state);
    return pickReactionAction(state, playerId, actions, "pass_battle_reaction", enableSearch, options);
  }

  if (state.pendingStrike) {
    if (playerId !== opponent(state.pendingStrike.strikerPlayerId)) return null;
    const actions = getLegalActions(state);
    return pickReactionAction(state, playerId, actions, "pass_strike_reaction", enableSearch, options);
  }

  if (state.pendingBattleEntry) {
    if (playerId !== state.pendingBattleEntry.playerId) return null;
    const actions = withoutDryFires(state, playerId, withoutEndlessLosingBattles(state, playerId, getLegalActions(state)), options);
    const lethal = pickBestStrike(state, playerId, actions);
    if (lethal) return lethal;
    // 出た直後に起動できる NC 効果（「「MA」の自軍コマンドを１つホールドして、次の効果を発動できる」等）は、
    // アタック・ストライクの前に使う（1ターンに1回）。
    const entryActivation = actions.find(
      (a) => a.type === "activate_field_unit_ability" && a.unitInstanceId === state.pendingBattleEntry!.instanceId,
    );
    if (entryActivation) return entryActivation;
    // 【ジュウクンドー】（アタックするかわりに敵ラッシュユニットを撃破。RS-106）も比べる（候補に無く、出た直後には一度も使わなかった）。
    // 撃破できるユニットがなく、発動して選ばずに終わると局面が戻る手は外す（外さないと発動と見送りを何千回も繰り返した）。
    const juuKunDo = () => actionsOfType(actions, "use_juu_kun_do").filter((a) => !isNoOpForCpu(state, playerId, a, options));

    if (plans("entry")) {
      const planned = pickBestByRollout(state, playerId, [
        ...actionsOfType(actions, "strike"),
        ...actionsOfType(actions, "battle"),
        ...juuKunDo(),
        ...actions.filter((a) => a.type === "pass_battle_entry"),
      ], plans("entry"), options.planTurns);
      if (planned) return planned;
    }

    if (enableSearch) {
      const candidates = [
        ...actionsOfType(actions, "strike"),
        ...actionsOfType(actions, "battle"),
        ...juuKunDo(),
        ...actions.filter((a) => a.type === "pass_battle_entry"),
      ];
      const searched = pickBestBySearch(state, playerId, candidates, simTactical(actions));
      if (turnPlan > 0) return pickBestByTurnPlan(state, playerId, searched ? [searched, ...candidates] : candidates, TURN_PLAN_POLICY, turnPlan, 8, options.deepPlan, options.policyPlan, options.closeDeep) ?? searched;
      if (searched) return searched;
    }

    return (
      pickWinningBattle(state, actions) ??
      pickFavorableBattle(state, actions) ??
      actions.find((a) => a.type === "pass_battle_entry") ??
      null
    );
  }

  if (state.activePlayer !== playerId) return null;

  const legalNow = withoutDryFires(state, playerId, withoutEndlessLosingBattles(state, playerId, withoutEndlessRushes(state, playerId, getLegalActions(state))), options);
  const actions = options.finisherPlan && state.phase === "rush" ? conserveRushForFinisher(state, playerId, legalNow) : legalNow;
  if (actions.length === 0) return null;

  switch (state.phase) {
    case "start": {
      // スタートフェイズに使える起動効果（場のユニットの起動など）は、いつもの進め方と読み比べる。
      const activations = actions.filter((a) => a.type === "activate_field_unit_ability" || a.type === "activate_resident_operation");
      if (enableSearch && activations.length > 0) {
        const usual = pickStartPhaseAction(state, playerId, actions, options);
        const best = pickBestBySearch(state, playerId, usual ? [...activations, usual] : activations, simShallow());
        if (best) return best;
      }
      return pickStartPhaseAction(state, playerId, actions, options);
    }

    case "charge": {
      const guardedCharges = options.keyCardGuard ? guardKeyCharges(state, playerId, actions) : actions;
      const chargeActions = options.deckHabits ? habitCharges(state, playerId, guardedCharges) : guardedCharges;
      const heuristicCharge = pickChargeAction(state, playerId, chargeActions) ?? endPhase(actions);
      if (plans("charge")) {
        const choices = options.planChargeTop
          ? chargeCandidates(state, playerId, chargeActions, options.planChargeTop)
          : sameCardOnce(state, playerId, chargeActions.filter((a) => a.type === "charge_power" || a.type === "charge_command" || a.type === "end_phase"));
        if (options.deckAwareCharge) {
          const self = state.players[playerId];
          // コマンドが 1 枚もないのに簡易判断がコマンドを置くなら従う（先読みはパワーを選びがちで、
          // コマンドが無いままラッシュできずに何ターンも過ごしていた。XG1 スターターC など）。
          if (self.command.length === 0 && heuristicCharge?.type === "charge_command") return heuristicCharge;
          // デッキで一番重いカードの必要パワーに届いたら、先読みせず簡易判断に従う。先読みは手札を減らす手を
          // 好み、使い道のないパワーを 10 枚以上溜めたり、後でラッシュできるユニットをコマンドに置いたりしていた。
          if (self.power.length >= deckProfile(state, playerId).maxPowerCost) return heuristicCharge;
        }
        if (options.policyPlan && options.policyPlan.mode !== "prior" && !options.deepPlan) {
          const policyPick = pickBestByPolicy(state, playerId, heuristicCharge ? [heuristicCharge, ...choices] : choices, options.policyPlan);
          if (policyPick) return policyPick;
        }
        if (options.deepPlan?.charge) {
          const deepChoices = dedupeActions(heuristicCharge ? [heuristicCharge, ...choices] : choices).filter((a) => a.playerId === playerId);
          const deepPick = deepChoices.length > 1 ? pickBestByDeepPlan(state, playerId, deepChoices, TURN_PLAN_POLICY, options.deepPlan) : deepChoices[0];
          if (deepPick) return deepPick;
        }
        const planned = pickBestByRollout(
          state,
          playerId,
          choices,
          plans("charge"),
          options.planTurns,
          options.planMaxSteps,
        );
        if (planned) return planned;
      }
      return heuristicCharge;
    }

    case "rush": {
      const mirror = pickMirrorWorldActivation(state, playerId, actions);
      if (mirror) return mirror;
      const beginZord = pickBeginZordSetup(state, playerId, actions);
      if (beginZord && !enableSearch) return beginZord;

      const affordable = affordableRushes(state, playerId, actions);
      if (plans("rush")) {
        const candidates = collectRushCandidates(state, playerId, actions);
        if (beginZord) candidates.unshift(beginZord);
        candidates.push(...remainingActions(state, playerId, candidates, actions).filter((a) => !isNoOpForCpu(state, playerId, a, options)));
        const planned = pickBestByRollout(state, playerId, candidates, plans("rush"), options.planTurns);
        if (planned) return planned;
      }
      if (enableSearch) {
        let candidates = collectRushCandidates(state, playerId, actions);
        if (beginZord) candidates.unshift(beginZord);
        if (
          affordable.length > 0 ||
          handHasRushUnits(state, playerId)
        ) {
          if (!(stopBias("rush") > 0)) candidates = candidates.filter((a) => a.type !== "end_phase");
        }
        candidates = dedupeActions(candidates);
        if (turnPlan > 0) return pickByTurnPlan(state, playerId, candidates, actions, simShallow(), options, turnPlan);
        const best = pickBestWithRemaining(state, playerId, candidates, actions, simShallow(), options);
        if (best) return best;
      }

      if (beginZord) return beginZord;

      const rush = pickBestRushByScore(state, affordable);
      if (rush) {
        const hold = pickHoldBeforeRush(state, playerId, actions, rush);
        return hold ?? rush;
      }

      const categoryPay = pickRushCategoryPayment(state, playerId, actions);
      if (categoryPay) return categoryPay;

      const bestOp = pickBestOperation(state, actions);
      if (bestOp) return bestOp;

      return endPhase(actions);
    }

    case "battle": {
      const hold = pickHoldBeforeBattle(state, playerId, actions);
      if (hold) return hold;

      const lethalStrike = pickBestStrike(state, playerId, actions);
      if (lethalStrike?.type === "strike") {
        const enemy = state.players[opponent(playerId)];
        const card = state.players[playerId].battle.find(
          (c) => c.instanceId === lethalStrike.instanceId,
        );
        if (card) {
          const damage = strikeDamageFor(state.definitions, card, state, playerId);
          if (enemy.damage + damage >= WIN_DAMAGE) return lethalStrike;
        }
      }

      // NC が成立する並べ方の最初の 1 体（comboOrder: 1 = 今成立する手だけ、2 = 後の NC のための先出しも）。
      // 「毎ターン、可能ならバトルエリアに出る」ユニットより先に見る。出る順番までは決まっていない（出ないまま
      // バトルフェイズを終えられないだけ）のに、先に出して NC の位置をふさいでいた（7弾スターターC の
      // ゴーオンレッド等。同デッキ同士の Lv2 対戦で 96% 勝つようになった、2026-10-21）。
      if (options.comboOrder) {
        const plan = planComboEntry(state, playerId, actions);
        if (plan && (plan.triggersNow || options.comboOrder >= 2)) return plan.move;
      }

      const mandatory = pickMandatoryBattleMove(state, playerId, actions);
      if (mandatory) return mandatory;

      if (enableSearch) {
        // 出なければならないユニットは上の pickMandatoryBattleMove で見て無かった（同じ状態・同じ合法手なので調べ直さない）。
        // 出ても何もできないユニットは候補から外す（残りの合法手からも外す。外さないと残りの手として選ばれる）。
        const entryBase = options.finisherPlan ? conserveForFinisher(state, playerId, actions) : actions;
        const usable = options.skipIdleEntry ? withoutIdleEntries(state, playerId, entryBase) : entryBase;
        let candidates = collectBattleCandidates(state, playerId, usable);
        const hasRushUnits = options.skipIdleEntry
          ? usable.some((a) => a.type === "move_to_battle" || a.type === "mount_ride" || a.type === "initiate_command_payment")
          : state.players[playerId].rush.length > 0;
        // 負けるだけのバトル（アタックしたユニットの BP が相手より低い）は「戦える」に数えない。数えるとフェイズを終える手が
        // 候補から外れ、ウイングでホールドしたユニットを格上に突っ込ませて全滅させていた（本番の対戦記録 2026-11-28 blue-nine-a）。
        const hasCombat =
          actionsOfType(actions, "strike").length > 0 ||
          actionsOfType(actions, "battle").some((a) => !isLosingBattle(state, a));
        // 試し（STOP_BIAS_BATTLE）: フェイズを終える手も候補に残して、読みで比べる。
        if ((hasRushUnits || hasCombat) && !(stopBias("battle") > 0 && !hasCombat)) {
          candidates = candidates.filter((a) => a.type !== "end_phase");
        }
        if (turnPlan > 0) return pickByTurnPlan(state, playerId, candidates, usable, simTactical(actions), options, turnPlan);
        const best = pickBestWithRemaining(state, playerId, candidates, usable, simTactical(actions), options);
        if (best) return best;
      }

      const entryActions = options.skipIdleEntry ? withoutIdleEntries(state, playerId, actions) : actions;
      const moveToBattle = actionsOfType(entryActions, "move_to_battle");
      // ストライクで点を取るには、出せるユニットはすべて出す（以前はバトルエリアが空のときだけで、
      // 1ターンに1体しか出ず NC が成立しないまま山札切れで終わっていた）。
      if (moveToBattle.length > 0) {
        return pickBestBattleEntry(state, playerId, entryActions);
      }

      const battle =
        pickWinningBattle(state, actions) ??
        pickFavorableBattle(state, actions);
      if (battle) return battle;
      return pickBestStrike(state, playerId, actions) ?? endPhase(actions);
    }

    case "end":
      return endPhase(actions);

    default:
      return endPhase(actions);
  }
}

/** スタートフェイズのいつもの進め方（コマンドを戻す → バトルエリアを戻す → ドロー → 追加ドロー）。 */
function pickStartPhaseAction(
  state: GameState,
  playerId: PlayerId,
  actions: GameAction[],
  options: PickCpuActionOptions,
): GameAction | null {
  const release = actions.find((action) => action.type === "release_start_commands");
  if (release) return release;
  // 既定は並び順で1体ずつすべて戻す（instanceId なし）。
  const returnBattle = actions.find(
    (action) => action.type === "return_all_battle_to_rush" && !action.instanceId,
  );
  if (returnBattle) return returnBattle;
  const draw = actions.find((action) => action.type === "draw");
  if (draw) return draw;
  const upkeep = actions.find((action) => action.type === "resolve_effect_choice");
  if (upkeep) return upkeep;
  const bonus = actions.find((action) => action.type === "bonus_draw");
  if (bonus && !(options.deckGuard && avoidBonusDraw(state, playerId, options.deckGuard))) return bonus;
  return actions.find((action) => action.type === "skip_bonus_draw") ?? bonus ?? null;
}

export function isCpuTurn(state: GameState, cpuPlayer: PlayerId = "player2"): boolean {
  if (state.winner) return false;
  // レジスト・チェイス・ライドオフの選択は、同時に開いている効果の選択や支払いより先（getLegalActions と同じ順）。
  const priority = getPriorityWindowPlayerId(state);
  if (priority) return priority === cpuPlayer;
  if (state.pendingCommandPayment) {
    return state.pendingCommandPayment.playerId === cpuPlayer;
  }
  if (state.pendingZordSetup) {
    return state.pendingZordSetup.playerId === cpuPlayer;
  }
  if (state.pendingDamagePayment) {
    return damagePaymentChoosingPlayer(state.pendingDamagePayment) === cpuPlayer;
  }
  if (state.pendingEffectChoice) {
    return state.pendingEffectChoice.playerId === cpuPlayer;
  }
  if (state.pendingLeave) {
    return state.pendingLeave.ownerPlayerId === cpuPlayer;
  }
  if (state.pendingGiantBomb) {
    return state.pendingGiantBomb.ownerId === cpuPlayer;
  }
  if (state.pendingRegister) {
    return state.pendingRegister.ownerPlayerId === cpuPlayer;
  }
  if (state.pendingChase) {
    return state.pendingChase.chaserPlayerId === cpuPlayer;
  }
  if (state.pendingRideOffChoice) {
    return state.pendingRideOffChoice.playerId === cpuPlayer;
  }
  if (state.pendingRush) {
    const defenderId = rushReactorId(state.pendingRush);
    return state.activePlayer === defenderId && defenderId === cpuPlayer;
  }
  if (state.pendingBattle) {
    const defenderId = state.pendingBattle.defenderPlayerId;
    return state.activePlayer === defenderId && defenderId === cpuPlayer;
  }
  if (state.pendingStrike) {
    const defenderId = opponent(state.pendingStrike.strikerPlayerId);
    return state.activePlayer === defenderId && defenderId === cpuPlayer;
  }
  if (state.pendingBattleEntry) {
    return state.pendingBattleEntry.playerId === cpuPlayer;
  }
  return state.activePlayer === cpuPlayer;
}

/** 仕上げの点数の見積もり（finisherPlan）。一番近い道筋の切り札の SP（無ければ 1）＋ほかのユニット 1 体分。部品が回収できないゾーンに減って道筋が組めなければ 0。 */
export function finisherDamage(state: GameState, playerId: PlayerId): { damage: number; pieces: ReadonlyMap<string, number>; finisher: string } | null {
  const prof = deckProfile(state, playerId);
  const p = state.players[playerId];
  const reach = [...p.hand, ...p.deck, ...p.rush, ...p.battle, ...(prof.commandRecovery ? p.command : [])];
  const owned = [...p.hand, ...p.rush, ...p.battle];
  const count = (cards: typeof p.hand, id: string) => cards.filter((c) => c.cardId === id).length;
  let best: { damage: number; pieces: ReadonlyMap<string, number>; finisher: string; missing: number } | null = null;
  for (const r of prof.routes) {
    let ok = true;
    let missing = 0;
    for (const [id, need] of r.pieces) {
      if (id === r.finisher) continue;
      if (count(reach, id) < need) ok = false;
      missing += Math.max(0, need - count(owned, id));
    }
    if (!ok || count([...reach, ...p.rush, ...p.battle], r.finisher) === 0) continue;
    const text = getDefinition(state.definitions, r.finisher)?.text ?? "";
    const sp = Math.max(1, ...[...text.matchAll(/SP(\d)/g)].map((m) => Number(m[1])));
    // 仕上げのターンに入る点数 = 切り札の SP ＋ 場にいるほかのユニット（素材以外）1 体につき 1。
    const others = [...p.rush, ...p.battle].filter((c) => c.cardId !== r.finisher && !r.pieces.has(c.cardId)).length;
    if (!best || missing < best.missing) best = { damage: process.env.FP_SP_ONLY ? sp : Math.min(WIN_DAMAGE, sp + others), pieces: r.pieces, finisher: r.finisher, missing };
  }
  return best;
}

/**
 * 仕上げの計画（finisherPlan）のラッシュ。相手のダメージが「7 − 仕上げの点数」に届くまでは、切り札の道筋の部品が手札と場に
 * 揃うまで、手札の部品をラッシュしない（揃ったら、または余りの 1 枚なら出してよい）。場に出すと除去されやすいので、手札で温存する。
 */
export function conserveRushForFinisher(state: GameState, playerId: PlayerId, actions: GameAction[]): GameAction[] {
  const plan = finisherDamage(state, playerId);
  if (!plan) return actions;
  const enemy = state.players[opponent(playerId)];
  if (enemy.damage >= WIN_DAMAGE - plan.damage) return actions;
  const p = state.players[playerId];
  const owned = [...p.hand, ...p.rush, ...p.battle];
  const count = (id: string) => owned.filter((c) => c.cardId === id).length;
  // ダメージレースで負けていて相手のバトルエリアにユニットがいるなら、除去のために出してよい。
  if (!process.env.FP_NOEXC && p.damage >= enemy.damage && enemy.battle.length > 0) return actions;
  const out = actions.filter((a) => {
    const id = a.type === "rush" ? a.instanceId : a.type === "initiate_command_payment" && a.kind === "category_use" ? a.sourceInstanceId : undefined;
    if (id === undefined) return true;
    const card = p.hand.find((c) => c.instanceId === id);
    if (!card || card.cardId === plan.finisher) return true;
    const need = plan.pieces.get(card.cardId);
    if (need === undefined) return true;
    return count(card.cardId) > need;
  });
  return out.length > 0 ? out : actions;
}

/**
 * 仕上げの計画（finisherPlan）。相手のダメージが「7 − 仕上げの点数」に届くまでは、切り札の素材（切り札そのものは除く）を
 * バトルエリアに出さない（要る枚数より多く持っている分は出してよい）。届いたら全部出す。外すと手が無くなるなら外さない。
 */
export function conserveForFinisher(state: GameState, playerId: PlayerId, actions: GameAction[]): GameAction[] {
  const plan = finisherDamage(state, playerId);
  if (!plan) return actions;
  const enemy = state.players[opponent(playerId)];
  if (enemy.damage >= WIN_DAMAGE - plan.damage) return actions;
  const p = state.players[playerId];
  const owned = [...p.hand, ...p.rush, ...p.battle];
  const bp = (c: (typeof p.rush)[number], owner: PlayerId = playerId) => effectiveBp(state, owner, c);
  const isPiece = (c: (typeof p.rush)[number]) => c.cardId !== plan.finisher && plan.pieces.has(c.cardId);
  // ダメージレースで負けている（自分のダメージが相手以上）なら、相手のバトルエリアのストライカーを除去するためには出してよい。
  // ただし、ほかのユニット（素材でないもの）で倒せる相手なら、そちらに任せて素材は温存する。
  const behind = p.damage >= enemy.damage && enemy.battle.length > 0;
  const othersBeat = (t: (typeof p.rush)[number]) => p.rush.some((c) => !isPiece(c) && bp(c) > bp(t, opponent(playerId)));
  const out = actions.filter((a) => {
    const entryId =
      a.type === "move_to_battle"
        ? a.instanceId
        : a.type === "mount_ride"
          ? a.riderInstanceId
          : a.type === "initiate_command_payment" && a.kind === "battle_entry"
          ? a.sourceInstanceId
          : undefined;
    if (entryId === undefined) return true;
    const card = p.rush.find((c) => c.instanceId === entryId);
    if (!card || !isPiece(card)) return true;
    const need = plan.pieces.get(card.cardId)!;
    if (owned.filter((c) => c.cardId === card.cardId).length > need) return true;
    return behind && enemy.battle.some((t) => bp(card) > bp(t, opponent(playerId)) && !othersBeat(t));
  });
  return out.length > 0 ? out : actions;
}

/**
 * ユーザーの指摘（2026-12-02）によるチャージの決まり（deckHabits）。
 * - コマンドゾーンにある間に効果を使えるカード（「これが自軍コマンドゾーンにある間」。XG5-016 シグナルキャノン等）は、パワーに置かずコマンドに置く。
 * - ビークルは除去されにくいので、チャージせずに場に出す。
 * 外すとチャージの手が無くなるなら外さない。
 */
export function habitCharges(state: GameState, playerId: PlayerId, actions: GameAction[]): GameAction[] {
  const p = state.players[playerId];
  const def = (iid: string) => {
    const c = p.hand.find((x) => x.instanceId === iid);
    return c ? getDefinition(state.definitions, c.cardId) : undefined;
  };
  const out = actions.filter((a) => {
    if (a.type !== "charge_power" && a.type !== "charge_command") return true;
    const d = def(a.instanceId);
    if (!d) return true;
    if (d.type === "vehicle") return false;
    if (a.type === "charge_power" && d.text?.includes("これが自軍コマンドゾーンにある間")) return !actions.some((b) => b.type === "charge_command" && b.instanceId === a.instanceId);
    return true;
  });
  return out.some((a) => a.type === "charge_power" || a.type === "charge_command") ? out : actions;
}

/**
 * 切り札の道筋を残すチャージ（keyCardGuard）。キーカード（deckProfile.keyCards）をチャージした後に、
 * 同じカードが手札・山札・ラッシュ・バトルに 1 枚も残らないなら、パワーには置かない。
 * コマンドに置くのは、コマンドを手札に戻す手段がデッキにあるか、他に残りがあるときだけ。
 */
export function guardKeyCharges(state: GameState, playerId: PlayerId, actions: GameAction[]): GameAction[] {
  const prof = deckProfile(state, playerId);
  if (prof.keyCards.size === 0) return actions;
  const p = state.players[playerId];
  const isCharge = (a: GameAction) => a.type === "charge_power" || a.type === "charge_command";
  const handCard = (a: GameAction) => ("instanceId" in a ? p.hand.find((c) => c.instanceId === a.instanceId) : undefined);
  const count = (cards: typeof p.hand, id: string) => cards.filter((c) => c.cardId === id).length;
  const owned = [...p.hand, ...p.rush, ...p.battle];
  const hasFeature = (cards: typeof p.hand, features: readonly string[]) =>
    cards.some((c) => getDefinition(state.definitions, c.cardId)?.features?.some((f) => features.includes(f)));
  // 切り札が複数あれば、手札と場から一番近い道筋（足りない部品が一番少ない、同じなら重い方、それも同じなら BP の高い方）だけを守る。遠い方の部品はチャージしてよい。
  let best: (typeof prof.routes)[number] | null = null;
  let bestMissing = Number.POSITIVE_INFINITY;
  for (const r of prof.routes) {
    let missing = 0;
    for (const [id, need] of r.pieces) missing += Math.max(0, need - count(owned, id));
    if (r.enablerFeatures.length > 0 && !hasFeature([...owned, ...p.command], r.enablerFeatures)) missing += 1;
    if (missing < bestMissing || (missing === bestMissing && best && (r.cost > best.cost || (r.cost === best.cost && r.bp > best.bp)))) {
      best = r;
      bestMissing = missing;
    }
  }
  if (best && best.enablerFeatures.length > 0 && !hasFeature([...p.command, ...p.rush, ...p.battle], best.enablerFeatures)) {
    // 条件のカード（XG3-027 スティラコサウルス）を手札に持ち、まだ条件を満たしていないなら、満たすカード（XG3-023 アバレマックス）をコマンドに置く。
    const gatedInHand = [...best.pieces.keys()].some((id) => count(p.hand, id) > 0 && !best!.enablers.has(id));
    const enable = actions.filter((a) => a.type === "charge_command" && best!.enablers.has(handCard(a)?.cardId ?? ""));
    if (gatedInHand && enable.length > 0) return enable;
  }
  const guarded = new Map<string, number>(best ? [...best.pieces] : []);
  if (best) for (const id of best.enablers) guarded.set(id, Math.max(guarded.get(id) ?? 0, 1));
  const out = actions.filter((a) => {
    if (!isCharge(a)) return true;
    const card = handCard(a);
    if (!card || !prof.keyCards.has(card.cardId)) return true;
    // 前からの決まり: 最後の 1 枚（手札・山札・場に残りが無い）は、回収できるゾーンにしか置かない。
    const left = [...p.hand, ...p.deck, ...p.rush, ...p.battle].filter((c) => c.cardId === card.cardId && c.instanceId !== card.instanceId).length;
    const recoverable = a.type === "charge_command" ? prof.commandRecovery : prof.powerRecoverable(card.cardId);
    if (left === 0 && !recoverable) return false;
    const need = guarded.get(card.cardId);
    if (need === undefined) return true; // 遠い道筋の部品
    if (best?.enablers.has(card.cardId) && a.type === "charge_command") return true; // 条件を満たすためにコマンドに置く
    // 3 枚まで入れられるので、要る枚数より多く持っていれば 1 枚はチャージしてよい。回収できるゾーンにも置いてよい。
    return count(owned, card.cardId) > need || recoverable;
  });
  return out.some((a) => isCharge(a) || a.type === "end_phase") ? out : actions;
}
