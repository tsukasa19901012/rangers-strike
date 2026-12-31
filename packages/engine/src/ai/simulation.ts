import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { applyAction, getEngineWork } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { memoizeInSearch } from "../core/searchCache";
import { opponent } from "../core/helpers";
import { pickEffectChoice, quickActionPriority } from "./helpers";
import { isCpuTurn, pickCpuAction, type PickCpuActionOptions } from "./level1";
import { evaluateState, getValueEvaluator, setValueEvaluator } from "./scoring";

export type SearchOptions = {
  maxCandidates?: number;
  maxResponseDepth?: number;
  /** 探索の入れ子深さ。1以上で相手応答は浅い探索に切り替え（再帰防止）。 */
  simulationDepth?: number;
  /** 2以上で相手の次手まで読む（ルートのみ）。 */
  searchPly?: number;
  /**
   * ルートで評価の高い上位この数の手だけ、その後を簡易 CPU（探索なし）で
   * 相手の次のターンの終わりまで進めてから評価し直す（0／省略で行わない）。
   */
  rolloutTopK?: number;
};

const ROLLOUT_MAX_STEPS = 400;

function mix(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 山札の並びは CPU には見えないので、読みの中では両者の山札を混ぜ直す
 * （本物の並びを使うと、これから引くカードを知っている読みになる）。
 */
export function hideDeckOrder(state: GameState, sample = 0, seed?: number): GameState {
  const rng = mix(seed ?? (state.turn * 7919 + state.log.length + sample * 104_729) | 0);
  const shuffled = (deck: GameState["players"]["player1"]["deck"]) => {
    const out = [...deck];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  return {
    ...state,
    players: {
      player1: { ...state.players.player1, deck: shuffled(state.players.player1.deck) },
      player2: { ...state.players.player2, deck: shuffled(state.players.player2.deck) },
    },
  };
}

/**
 * 相手の手札の中身は CPU には見えないので、相手の手札と山札を混ぜて、同じ枚数を配り直す
 * （枚数は見えているのでそのまま）。読みの前にこれを通すと、相手の手札を覗かずに読む。
 */
export function hideOpponentHand(state: GameState, playerId: PlayerId, sample = 0, seed?: number): GameState {
  const enemyId = opponent(playerId);
  const enemy = state.players[enemyId];
  if (enemy.hand.length === 0) return state;
  const rng = mix(seed ?? (state.turn * 6151 + state.log.length * 31 + sample * 92_821) | 0);
  const pool = [...enemy.hand, ...enemy.deck];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return {
    ...state,
    players: { ...state.players, [enemyId]: { ...enemy, hand: pool.slice(0, enemy.hand.length), deck: pool.slice(enemy.hand.length) } },
  };
}

/** 探索なしの CPU で、相手の次のターンが終わるまで（または決着まで）進める。 */
function rollout(state: GameState, playerId: PlayerId, startTurn: number, sample = 0, turns = 2, maxSteps = ROLLOUT_MAX_STEPS): GameState {
  let current = hideDeckOrder(state, sample);
  // turns=2: 自分のターン中なら、残りと相手の次のターン。相手のターン中ならそのターンの終わりまで。
  const endTurn = startTurn + (state.activePlayer === playerId ? turns : Math.max(1, turns - 1));
  for (let i = 0; i < maxSteps; i++) {
    if (current.winner || current.turn >= endTurn) break;
    const legal = getLegalActions(current);
    const actor = legal[0]?.playerId;
    if (!actor) break;
    const action = pickCpuAction(current, actor, { enableSearch: false }) ?? legal[0]!;
    const result = applyAction(current, action);
    if (!result.ok) break;
    current = result.state;
  }
  return current;
}

const DEFAULT_MAX_CANDIDATES = 64;
const DEFAULT_MAX_RESPONSE_DEPTH = 28;
const OPPONENT_SEARCH_MAX_CANDIDATES = 16;
const OPPONENT_SEARCH_MAX_RESPONSE_DEPTH = 6;
const INNER_PLY_CANDIDATE_RATIO = 0.38;

function actionKey(action: GameAction): string {
  switch (action.type) {
    case "battle":
      return `${action.type}:${action.attackerInstanceId}:${action.defenderInstanceId}`;
    case "rush": {
      const holds = [...(action.zordMothershipHoldInstanceIds ?? [])].sort().join(",");
      return `${action.type}:${action.instanceId}:${action.zordMaterialInstanceId ?? ""}:${action.zordMaterialDestination ?? ""}:${holds}`;
    }
    case "mount_ride":
      return `${action.type}:${action.riderInstanceId}:${action.vehicleInstanceId}`;
    case "play_operation":
      return `${action.type}:${action.instanceId}:${action.targetInstanceId ?? ""}:${action.extraInstanceId ?? ""}`;
    case "use_magi_ticket":
      return `${action.type}:${action.instanceId}:${action.targetInstanceId ?? ""}:${action.extraInstanceId ?? ""}`;
    case "use_super_shield":
      return `${action.type}:${action.substituteInstanceId ?? ""}`;
    case "move_to_battle":
      return `${action.type}:${action.instanceId}:${action.rideOff ?? false}`;
    case "five_tech_intercept":
      return `${action.type}:${action.interceptInstanceId}`;
    case "play_counter":
      return `${action.type}:${action.instanceId}:${action.substituteInstanceId ?? ""}`;
    case "resolve_effect_choice":
      return `${action.type}:${action.instanceId}`;
    case "resolve_ruin_survey":
      return `${action.type}:${action.placement}`;
    default:
      if ("instanceId" in action) {
        return `${action.type}:${action.instanceId}`;
      }
      return action.type;
  }
}

export function dedupeActions(actions: GameAction[]): GameAction[] {
  const seen = new Set<string>();
  const unique: GameAction[] = [];
  for (const action of actions) {
    const key = actionKey(action);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(action);
  }
  return unique;
}

function innerCandidateLimit(options: SearchOptions | undefined): number {
  const maxCandidates = options?.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
  return Math.max(
    8,
    Math.min(OPPONENT_SEARCH_MAX_CANDIDATES, Math.floor(maxCandidates * INNER_PLY_CANDIDATE_RATIO)),
  );
}

function opponentSearchOptions(
  options: SearchOptions | undefined,
  simulationDepth: number,
): PickCpuActionOptions {
  if (simulationDepth >= 2) {
    return { enableSearch: false };
  }

  const maxCandidates = options?.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
  const maxResponseDepth = options?.maxResponseDepth ?? DEFAULT_MAX_RESPONSE_DEPTH;
  if (maxCandidates <= 0 || maxResponseDepth <= 0) {
    return { enableSearch: false };
  }

  const innerCandidates = innerCandidateLimit(options);
  const innerDepth = Math.min(
    OPPONENT_SEARCH_MAX_RESPONSE_DEPTH,
    Math.max(4, Math.floor(maxResponseDepth * 0.45)),
  );

  return {
    enableSearch: true,
    maxCandidates: innerCandidates,
    maxResponseDepth: innerDepth,
    searchPly: 1,
    simulationDepth: simulationDepth + 1,
  };
}

/** 相手のリアクションウィンドウを解決。浅い探索で相手の最善手も考慮する。 */
export function resolveOpponentResponses(
  state: GameState,
  playerId: PlayerId,
  options?: SearchOptions,
): GameState {
  // 同じ状態からの読みは同じ結果になる（探索の間だけ使い回す。core/searchCache.ts）。
  return memoizeInSearch(state, `responses:${playerId}:${JSON.stringify(options ?? null)}`, () =>
    resolveOpponentResponsesUncached(state, playerId, options),
  );
}

function resolveOpponentResponsesUncached(
  state: GameState,
  playerId: PlayerId,
  options?: SearchOptions,
): GameState {
  let current = state;
  const enemyId = playerId === "player1" ? "player2" : "player1";
  const maxDepth = options?.maxResponseDepth ?? DEFAULT_MAX_RESPONSE_DEPTH;
  const simulationDepth = options?.simulationDepth ?? 0;
  const opponentOptions = opponentSearchOptions(options, simulationDepth);

  for (let i = 0; i < maxDepth; i++) {
    if (current.winner) return current;
    if (!isCpuTurn(current, enemyId)) break;

    const action = pickCpuAction(current, enemyId, opponentOptions);
    if (!action) break;

    const result = applyAction(current, action);
    if (!result.ok) break;
    current = result.state;
  }

  return current;
}

export function rankCandidatesForSearch(
  state: GameState,
  playerId: PlayerId,
  candidates: GameAction[],
  options?: SearchOptions,
  candidateCap?: number,
): GameAction[] {
  const maxCandidates = candidateCap ?? options?.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
  return dedupeActions(candidates)
    .filter((action) => action.playerId === playerId)
    .sort(
      (a, b) =>
        quickActionPriority(state, playerId, b) - quickActionPriority(state, playerId, a),
    )
    .slice(0, maxCandidates);
}

/**
 * 手の後に自分の選択が続くなら（「〜してもよい。そうしたとき…選ぶ」の後半、常駐の起動で開く重ねたカードの選択など）、簡易の選び方で
 * 済ませてから評価する。途中の盤面で評価すると、払った分（RS-634 ユガンデの敵軍コマンドのリリース等）だけが見えて得が見えず、
 * 「行う」が一度も選ばれなかった（RK-080 超変身・RK-082・RK-022 ライダーパスの置き換え、RS-634 など。2026-10-26 の見直し）。
 */
const SETTLE_STEPS = 6;

function settleOwnChoices(state: GameState, playerId: PlayerId): GameState {
  let next = state;
  for (let i = 0; i < SETTLE_STEPS && !next.winner && next.pendingEffectChoice?.playerId === playerId; i++) {
    const choice = pickEffectChoice(next, next.pendingEffectChoice, getLegalActions(next));
    if (!choice) break;
    const r = applyAction(next, choice);
    if (!r.ok) break;
    next = r.state;
  }
  return next;
}

function scoreAfterAction(
  state: GameState,
  playerId: PlayerId,
  action: GameAction,
  options?: SearchOptions,
): { ok: true; state: GameState } | { ok: false } {
  const result = applyAction(state, action);
  if (!result.ok) return { ok: false };
  const resolved = resolveOpponentResponses(settleOwnChoices(result.state, playerId), playerId, {
    ...options,
    simulationDepth: options?.simulationDepth ?? 0,
  });
  return { ok: true, state: resolved };
}

/** 相手の応手を読む 2-ply 評価（非再帰・ルート専用）。 */
function scoreActionWithOpponentReply(
  state: GameState,
  playerId: PlayerId,
  action: GameAction,
  options: SearchOptions,
): number {
  const after = scoreAfterAction(state, playerId, action, options);
  if (!after.ok) return Number.NEGATIVE_INFINITY;
  if (after.state.winner) return evaluateState(after.state, playerId);

  const enemyId = opponent(playerId);
  const enemyLegal = getLegalActions(after.state).filter((a) => a.playerId === enemyId);
  const enemyCandidates = rankCandidatesForSearch(
    after.state,
    enemyId,
    enemyLegal,
    options,
    innerCandidateLimit(options),
  );

  if (enemyCandidates.length === 0) {
    return evaluateState(after.state, playerId);
  }

  let worst = Number.POSITIVE_INFINITY;
  for (const reply of enemyCandidates) {
    const afterReply = scoreAfterAction(after.state, enemyId, reply, {
      ...options,
      simulationDepth: 1,
      searchPly: 1,
    });
    const score = afterReply.ok
      ? evaluateState(afterReply.state, playerId)
      : evaluateState(after.state, playerId);
    worst = Math.min(worst, score);
  }

  return worst;
}

function scoreActionShallow(
  state: GameState,
  playerId: PlayerId,
  action: GameAction,
  options?: SearchOptions,
): number {
  const after = scoreAfterAction(state, playerId, action, options);
  if (!after.ok) return Number.NEGATIVE_INFINITY;
  return evaluateState(after.state, playerId);
}

export function scoreAction(
  state: GameState,
  playerId: PlayerId,
  action: GameAction,
  options?: SearchOptions,
): number {
  const ply = options?.searchPly ?? 1;
  const simDepth = options?.simulationDepth ?? 0;
  if (ply > 1 && simDepth === 0) {
    return scoreActionWithOpponentReply(state, playerId, action, options ?? { searchPly: ply });
  }
  return scoreActionShallow(state, playerId, action, options);
}

export function pickBestBySearch(
  state: GameState,
  playerId: PlayerId,
  candidates: GameAction[],
  options?: SearchOptions,
): GameAction | null {
  const unique = rankCandidatesForSearch(state, playerId, candidates, options);
  // 候補が 1 つなら読んでも同じ手になるので、適用できるかだけ確かめる（相手の応手の読み・評価を省く。
  // パスしかないリアクションの窓などで多く、Lv5 の思考時間の約 2 割だった）。
  if (unique.length === 1) return applyAction(state, unique[0]!).ok ? unique[0]! : null;
  let best: GameAction | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  const scored: { action: GameAction; score: number }[] = [];

  for (const action of unique) {
    const score = scoreAction(state, playerId, action, options);
    scored.push({ action, score });
    if (score > bestScore) {
      bestScore = score;
      best = action;
    }
  }

  const topK = options?.rolloutTopK ?? 0;
  if (topK <= 0 || (options?.simulationDepth ?? 0) > 0 || scored.length < 2) return best;
  if (bestScore >= 100_000) return best;

  // 上位の手だけ先まで進めて比べ直す。
  let rolloutBest = best;
  let rolloutScore = Number.NEGATIVE_INFINITY;
  for (const { action } of scored.sort((a, b) => b.score - a.score).slice(0, topK)) {
    const after = scoreAfterAction(state, playerId, action, options);
    if (!after.ok) continue;
    const score = evaluateState(rollout(after.state, playerId, state.turn), playerId);
    if (score > rolloutScore) {
      rolloutScore = score;
      rolloutBest = action;
    }
  }
  return rolloutBest;
}

/**
 * 手番の大きな決定（チャージ・ラッシュ・バトルへの進入後の行動）を、それぞれの手のあと
 * 探索なしの CPU で相手の次のターンの終わりまで進めて（山札の並びは伏せて samples 通り）比べる。
 */
export function pickBestByRollout(
  state: GameState,
  playerId: PlayerId,
  candidates: GameAction[],
  samples: number,
  turns = 2,
  maxSteps = ROLLOUT_MAX_STEPS,
): GameAction | null {
  const unique = dedupeActions(candidates).filter((a) => a.playerId === playerId);
  if (unique.length <= 1) return unique[0] ?? null;
  let best: GameAction | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const action of unique) {
    const result = applyAction(state, action);
    if (!result.ok) continue;
    let total = 0;
    for (let i = 0; i < samples; i++) {
      total += evaluateState(rollout(result.state, playerId, state.turn, i, turns, maxSteps), playerId);
    }
    const score = total / samples;
    if (score > bestScore) {
      bestScore = score;
      best = action;
    }
  }
  return best;
}

/**
 * 自分のターンの残りを、ownPolicy の CPU（相手のリアクションは探索なしの CPU）で、相手の手番になるまで（または決着まで）進める。
 * 山札の並びは伏せる。budget.steps（指した手の数）を使い切ったら null。
 */
function playOutTurn(
  state: GameState,
  playerId: PlayerId,
  ownPolicy: PickCpuActionOptions,
  budget: { steps: number },
  turn: number,
): GameState | null {
  let current = hideDeckOrder(state);
  for (;;) {
    if (current.winner || current.turn !== turn) return current;
    if (budget.steps <= 0) return null;
    budget.steps -= 1;
    const legal = getLegalActions(current);
    const actor = legal[0]?.playerId;
    if (!actor) return current;
    const action = pickCpuAction(current, actor, actor === playerId ? ownPolicy : { enableSearch: false }) ?? legal[0]!;
    const result = applyAction(current, action);
    if (!result.ok) return current;
    current = result.state;
  }
}

/**
 * ターン単位の読み: 候補の手それぞれについて、そのあと自分のターンの終わりまで ownPolicy の CPU で指し進め、
 * ターンの終わりの盤面の評価で比べる（1 手ずつの読みでは途中の手が悪く見える、手順で勝つ動きのため）。
 * 並べた順（先頭はいつもの読みの一番よい手）に読み、指し進めた手の数の合計が budgetSteps に達したら、読み終えた手の中から選ぶ
 * （時間ではなく手の数で区切るので、端末の速さで選ぶ手は変わらない）。
 */
/**
 * 試し（2026-12-02、人の対戦記録で人がバトル・ラッシュを早めに終えていた）: ターン単位の読みで、フェイズを終える手に足す点。
 * 環境変数 STOP_BIAS_BATTLE / STOP_BIAS_RUSH（対戦台の A 側だけで試すため）。既定 0。
 */
const STOP_BIAS: Record<string, number> = {
  battle: Number((typeof process !== "undefined" && process.env?.STOP_BIAS_BATTLE) || 0),
  rush: Number((typeof process !== "undefined" && process.env?.STOP_BIAS_RUSH) || 0),
};
export function stopBias(phase: string): number {
  return STOP_BIAS[phase] ?? 0;
}

/**
 * 深い読み（試作 Lv6、2026-12-02。自己対戦の教師データを作るためのもので、遅くてよい）の設定。
 * samples: 相手の手札（と両者の山札の並び）を配り直す回数。candidates: 比べる候補の数の上限（Lv5 は 8）。
 * steps: 候補 1 つ・配り直し 1 回あたりに指し進める手の数の上限（自分のターンの残りと相手の次のターンの合計）。
 */
export type DeepPlan = {
  samples: number;
  candidates: number;
  steps: number;
  /** チャージの決定も深い読みで比べる。 */
  charge?: boolean;
  /** 試し（速くする、2026-12-17）: 相手のターンの相手の手は探索なしの CPU で読む（深い読みの時間の約 7 割が相手のターン）。 */
  opponentNoSearch?: boolean;
  /** 試し（速くする、2026-12-17）: 読みの途中の手選びは手書きの評価だけで行い、価値ネットワークは最後の盤面の評価にだけ使う。 */
  heuristicInside?: boolean;
  /**
   * 切り分け（2026-12-19）: ラッシュフェイズの決定で、Lv6 が候補に入れていない合法手（フェイズを終える手など）を足さず、
   * Lv6 のターン単位の読みと同じ候補だけを深い読みで比べる。
   */
  narrow?: boolean;
  /** チャージの決定だけを深い読みで比べ、ラッシュ・バトルはいつものターン単位の読みにする（2026-12-19、切り分けでチャージが効いていたため）。 */
  chargeOnly?: boolean;
  /**
   * 1 回の決定で指し進める手の数の合計の上限（候補 × 配り直しの全部で数える。省略で上限なし）。並べた順（いつもの読みの一番の手が先頭）に読み、
   * 上限に届いたら、読み終えた候補の中から選ぶ（先頭の候補は必ず読み終える）。時間ではなく手の数で区切るので、端末の速さで手は変わらない。
   */
  budget?: number;
  /**
   * 1 回の決定でエンジンが計算する回数（core/applyAction.ts getEngineWork、探索の使い回しは数えない）の上限。計算の回数は時間とよく比例する
   * （1 回あたり約 1.6 ms、2026-12-20 の計測）。上限に届いたら読みかけの候補は捨てて、読み終えた候補から選ぶ。読み終えた候補が
   * 2 つに満たなければ null を返し、呼び出し側のいつもの決め方に任せる（端末の速さで手が変わらないよう、時間ではなく回数で区切る）。
   */
  workBudget?: number;
};

/**
 * 候補の手のあと、自分のターンの残りを ownPolicy、相手の次のターンを同じ強さの CPU で指し進め、
 * 相手のターンの終わり（または決着）の盤面を評価する。相手の手札は sample ごとに配り直す。
 */
/** 試し: 深い読みの点に、自分のターンの終わりの盤面の評価をこの割合で混ぜる（環境変数 DEEP_MIX、既定 0）。 */
const DEEP_MIX = Number((typeof process !== "undefined" && process.env?.DEEP_MIX) || 0);

const NO_SEARCH_POLICY: PickCpuActionOptions = { enableSearch: false };

function playThroughOpponentTurn(state: GameState, playerId: PlayerId, ownPolicy: PickCpuActionOptions, turn: number, seed: number, steps: number, ownEnd?: { score: number }, deep?: DeepPlan, trace?: { ownEnd: GameState | null }): GameState {
  if (!deep?.heuristicInside) return playThroughOpponentTurnInner(state, playerId, ownPolicy, turn, seed, steps, ownEnd, deep, trace);
  const evaluator = getValueEvaluator();
  setValueEvaluator(null);
  try {
    return playThroughOpponentTurnInner(state, playerId, ownPolicy, turn, seed, steps, ownEnd, deep, trace);
  } finally {
    setValueEvaluator(evaluator);
  }
}

function playThroughOpponentTurnInner(state: GameState, playerId: PlayerId, ownPolicy: PickCpuActionOptions, turn: number, seed: number, steps: number, ownEnd: { score: number } | undefined, deep: DeepPlan | undefined, trace?: { ownEnd: GameState | null }): GameState {
  // 配り直しの乱数は根の局面と sample だけで決める（候補どうしで同じ配り方を使い、配り方の運で候補の順位が入れ替わらないように）。
  let current = hideDeckOrder(hideOpponentHand(state, playerId, 0, seed), 0, seed ^ 0x5bd1e995);
  // 試し: DEEP_TURNS=3 で自分の次のターンの終わりまで読む（既定 2: 相手の次のターンの終わり）。
  const endTurn = turn + Number((typeof process !== "undefined" && process.env?.DEEP_TURNS) || 2);
  for (let i = 0; i < steps; i++) {
    deepSteps++;
    if (getEngineWork() > deepWorkLimit) {
      deepWorkExceeded = true;
      break;
    }
    if (ownEnd && (current.winner || current.turn !== turn) && Number.isNaN(ownEnd.score)) ownEnd.score = evaluateState(current, playerId);
    if (trace && !trace.ownEnd && (current.winner || current.turn !== turn)) trace.ownEnd = current;
    if (current.winner || current.turn >= endTurn) break;
    const legal = getLegalActions(current);
    const actor = legal[0]?.playerId;
    if (!actor) break;
    const action = pickCpuAction(current, actor, deep?.opponentNoSearch && actor !== playerId ? NO_SEARCH_POLICY : ownPolicy) ?? legal[0]!;
    const result = applyAction(current, action);
    if (!result.ok) break;
    current = result.state;
  }
  return current;
}

/**
 * 深い読みで比べた候補 1 つ（方策ネットワーク・蒸留の教師データ用）。after は候補を指した直後の盤面、score は深い読みの点。
 * samples は配り直しごとの読みの筋（観察者がいるときだけ）: ownEnd は自分のターンを終えた盤面（相手のターンに入った最初の盤面、
 * 読みの途中で決着したらその盤面、手数の上限で届かなければ null）、end は評価した盤面（相手のターンの終わりか決着）。
 */
export type DeepPlanCandidate = { action: GameAction; after: GameState; score: number; samples?: { ownEnd: GameState | null; end: GameState }[] };
type DeepPlanObserver = (state: GameState, playerId: PlayerId, candidates: DeepPlanCandidate[], chosen: number) => void;
let deepPlanObserver: DeepPlanObserver | null = null;
/** 深い読みの決定ごとに、比べた候補と選んだ手を受け取る（scripts/selfplay.ts --policy-out）。null で外す。 */
export function setDeepPlanObserver(observer: DeepPlanObserver | null): void {
  deepPlanObserver = observer;
}
let turnPlanObserver: DeepPlanObserver | null = null;
/**
 * ターン単位の読み（turnPlanSteps）の決定ごとに、読んだ候補（点はターンの終わりの評価）と選んだ手を受け取る
 * （scripts/selfplay.ts --policy-out --policy-source turn。深い読みより安い教師）。null で外す。
 */
export function setTurnPlanObserver(observer: DeepPlanObserver | null): void {
  turnPlanObserver = observer;
}

/** チャージなど、ターン単位の読みを使わない決定で方策ネットワークの一番の手を選ぶ（無ければ null）。 */
export function pickBestByPolicy(state: GameState, playerId: PlayerId, candidates: GameAction[], policy: PolicyPlan): GameAction | null {
  if (!policyEvaluator) return null;
  const all = dedupeActions(candidates).filter((a) => a.playerId === playerId);
  if (all.length <= 1) return all[0] ?? null;
  return rankByPolicy(state, playerId, all, policy.candidates)[0]?.action ?? null;
}

/** 深い読みで指し進めた手の数（budget の数え方用。読みの中の読みも含む）。 */
let deepSteps = 0;
/** workBudget の上限（getEngineWork の値）。超えたら読みの筋を打ち切り、deepWorkExceeded を立てる。 */
let deepWorkLimit = Number.POSITIVE_INFINITY;
let deepWorkExceeded = false;
/** 深い読みで指し進めた手の数の累計（計測用）。 */
export function getDeepSteps(): number {
  return deepSteps;
}

export function pickBestByDeepPlan(state: GameState, playerId: PlayerId, ordered: GameAction[], ownPolicy: PickCpuActionOptions, deep: DeepPlan): GameAction | null {
  if (!deep.workBudget) return pickBestByDeepPlanInner(state, playerId, ordered, ownPolicy, deep);
  const saved = { limit: deepWorkLimit, exceeded: deepWorkExceeded };
  deepWorkLimit = Math.min(deepWorkLimit, getEngineWork() + deep.workBudget);
  deepWorkExceeded = false;
  try {
    return pickBestByDeepPlanInner(state, playerId, ordered, ownPolicy, deep);
  } finally {
    deepWorkLimit = saved.limit;
    deepWorkExceeded = saved.exceeded;
  }
}

function pickBestByDeepPlanInner(state: GameState, playerId: PlayerId, ordered: GameAction[], ownPolicy: PickCpuActionOptions, deep: DeepPlan): GameAction | null {
  let best: GameAction | null = ordered[0]!;
  let bestScore = Number.NEGATIVE_INFINITY;
  const seen: DeepPlanCandidate[] | null = deepPlanObserver ? [] : null;
  let chosen = -1;
  const startSteps = deepSteps;
  let read = 0;
  for (const action of ordered.slice(0, deep.candidates)) {
    if (deep.budget && read > 0 && deepSteps - startSteps >= deep.budget) break;
    const result = applyAction(state, action);
    if (!result.ok) continue;
    let total = 0;
    const samples: DeepPlanCandidate["samples"] = seen ? [] : undefined;
    for (let k = 0; k < deep.samples; k++) {
      const seed = (state.turn * 7919 + state.log.length * 31 + (k + 1) * 104_729) | 0;
      const ownEnd = { score: Number.NaN };
      const trace = samples ? { ownEnd: null as GameState | null } : undefined;
      const end = playThroughOpponentTurn(result.state, playerId, ownPolicy, state.turn, seed, deep.steps, DEEP_MIX > 0 ? ownEnd : undefined, deep, trace);
      const after = evaluateState(end, playerId);
      samples?.push({ ownEnd: trace!.ownEnd, end });
      total += DEEP_MIX > 0 && !Number.isNaN(ownEnd.score) ? (1 - DEEP_MIX) * after + DEEP_MIX * ownEnd.score : after;
    }
    // 計算の回数の上限に届いた候補は、読みかけなので比べない。
    if (deepWorkExceeded) break;
    const score = total / deep.samples;
    read++;
    seen?.push({ action, after: result.state, score, samples });
    if (score > bestScore) {
      bestScore = score;
      best = action;
      chosen = (seen?.length ?? 0) - 1;
    }
  }
  if (deep.workBudget && deepWorkExceeded && read < 2) return null;
  if (deepPlanObserver && seen && seen.length > 1 && chosen >= 0) deepPlanObserver(state, playerId, seen, chosen);
  return best;
}

/**
 * 方策ネットワーク（scripts/nn/train_policy.py。深い読みの手を真似たもの）の使い方。
 * candidates: 点をつける候補の数の上限（教師データと同じく深い読みと同じ候補の並び）。
 * mode "pick": 方策の点が一番高い手をそのまま指す（読まない）。
 * mode "bonus": 方策の点の高い順に並べた上位をいつものターン単位の読みで比べ、読みの点に weight × 方策の logit × 5000 を足す。
 * mode "prior"（p2 用、2026-12-16）: 読む候補を選ぶだけに使う。いつもの読みの一番の手（先頭）に、方策の上位 top 手を足して
 *   ターン単位の読みで比べる（読みの点は足さない。weight があれば bonus と同じく足す）。方策の手をそのまま指さないので、
 *   p1 の pick のように間違いが積み重なってループすることがない。
 */
export type PolicyPlan = { candidates: number; mode: "pick" | "bonus" | "prior"; weight?: number; top?: number };
/**
 * 方策の点。p1（ai/valueNet.ts で読む）は指した直後の盤面 `after` だけを見る。
 * p2（ai/policyNet.ts）は指す前の盤面と手（ctx）も見る。
 */
type PolicyEvaluator = (after: GameState, playerId: PlayerId, ctx: { before: GameState; action: GameAction }) => number;
let policyEvaluator: PolicyEvaluator | null = null;
/** 方策ネットワークの点（指した直後の盤面の logit）。null で外す。 */
export function setPolicyEvaluator(evaluator: PolicyEvaluator | null): void {
  policyEvaluator = evaluator;
}
export function getPolicyEvaluator(): PolicyEvaluator | null {
  return policyEvaluator;
}

/** 候補を指した直後の盤面を方策ネットワークで採点し、点の高い順に並べる（指せない手は外す）。 */
function rankByPolicy(state: GameState, playerId: PlayerId, ordered: GameAction[], limit: number): { action: GameAction; logit: number }[] {
  const scored: { action: GameAction; logit: number }[] = [];
  for (const action of ordered.slice(0, limit)) {
    const result = applyAction(state, action);
    if (!result.ok) continue;
    const after = result.state;
    const logit = after.winner ? (after.winner === playerId ? 1e6 : -1e6) : policyEvaluator!(after, playerId, { before: state, action });
    scored.push({ action, logit });
  }
  return scored.sort((a, b) => b.logit - a.logit);
}

export function pickBestByTurnPlan(
  state: GameState,
  playerId: PlayerId,
  candidates: GameAction[],
  ownPolicy: PickCpuActionOptions,
  budgetSteps: number,
  maxCandidates = 8,
  deep?: DeepPlan,
  policy?: PolicyPlan,
  closeDeep?: CloseDeepPlan,
): GameAction | null {
  if (deep?.chargeOnly) deep = undefined;
  if (deep) {
    const all = dedupeActions(candidates).filter((a) => a.playerId === playerId);
    if (all.length <= 1) return all[0] ?? null;
    return pickBestByDeepPlan(state, playerId, all, ownPolicy, deep);
  }
  let bonus: Map<GameAction, number> | null = null;
  let pool = candidates;
  if (policy && policyEvaluator) {
    const all = dedupeActions(candidates).filter((a) => a.playerId === playerId);
    if (all.length <= 1) return all[0] ?? null;
    const ranked = rankByPolicy(state, playerId, all, policy.candidates);
    if (policy.mode === "pick") return ranked[0]?.action ?? all[0]!;
    pool = ranked.slice(0, policy.top ?? (policy.mode === "prior" ? maxCandidates - 1 : maxCandidates)).map((r) => r.action);
    if (policy.mode === "prior") {
      // いつもの読みの一番の手（candidates の先頭）は必ず読む。
      const head = all[0]!;
      pool = [head, ...pool.filter((a) => a !== head)];
      if (policy.weight) bonus = new Map(ranked.map((r) => [r.action, policy.weight! * Math.max(-20, Math.min(20, r.logit)) * 5_000]));
    } else {
      bonus = new Map(ranked.map((r) => [r.action, (policy.weight ?? 1) * Math.max(-20, Math.min(20, r.logit)) * 5_000]));
    }
  }
  const deduped = dedupeActions(pool).filter((a) => a.playerId === playerId);
  // フェイズを終える手は読みが短いので先に比べる（予算を使い切って、比べないまま他の手を選んでいた）。
  const ordered = [...deduped.filter((a) => a.type === "end_phase"), ...deduped.filter((a) => a.type !== "end_phase")].slice(0, maxCandidates);
  if (ordered.length <= 1) return ordered[0] ?? null;
  const budget = { steps: budgetSteps };
  let best: GameAction | null = ordered[0]!;
  let bestScore = Number.NEGATIVE_INFINITY;
  const seen: DeepPlanCandidate[] | null = turnPlanObserver ? [] : null;
  const scored: { action: GameAction; score: number }[] = [];
  let chosen = -1;
  let complete = true;
  for (const action of ordered) {
    const result = applyAction(state, action);
    if (!result.ok) continue;
    // 候補の手でターンが終わったら、そこで止める（相手のターンまで指し進めて、ターンを終える手だけ相手の攻撃を受けた盤面で比べていた）。
    const end = playOutTurn(result.state, playerId, ownPolicy, budget, state.turn);
    if (!end) {
      complete = false;
      break;
    }
    const score = evaluateState(end, playerId) + (action.type === "end_phase" ? stopBias(state.phase) : 0) + (bonus?.get(action) ?? 0);
    seen?.push({ action, after: result.state, score });
    scored.push({ action, score });
    if (score > bestScore) {
      bestScore = score;
      best = action;
      chosen = (seen?.length ?? 0) - 1;
    }
  }
  // 予算が尽きて読めなかった候補がある決定は、教師にしない（読まなかった手を悪い手として教えてしまう）。
  if (turnPlanObserver && seen && complete && seen.length > 1 && chosen >= 0) turnPlanObserver(state, playerId, seen, chosen);
  if (closeDeep && scored.length > 1) {
    const close = closeDeepCandidates(scored, closeDeep);
    if (close) return pickBestByDeepPlan(state, playerId, close, ownPolicy, { ...closeDeep, candidates: close.length }) ?? best;
  }
  return best;
}

/**
 * 迷う場面だけ深く読む（Lv7 の試し、2026-12-18）。ターン単位の読みの一番と二番の点の差が margin より小さいときだけ、
 * 点の上位 top 手を深い読み（DeepPlan: 相手の次のターンの終わりまで、手札を配り直して）で比べ直す。
 * 点がまったく同じ（指したあとの盤面が同じなど）ときは読み直さない。決着する手があるときも読み直さない。
 */
export type CloseDeepPlan = Omit<DeepPlan, "candidates" | "charge"> & { margin: number; top: number };

export function closeDeepCandidates(scored: { action: GameAction; score: number }[], plan: CloseDeepPlan): GameAction[] | null {
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const gap = sorted[0]!.score - sorted[1]!.score;
  if (!(gap > 0) || gap >= plan.margin || Math.abs(sorted[0]!.score) >= 50_000) return null;
  return sorted.slice(0, Math.max(2, plan.top)).map((x) => x.action);
}
