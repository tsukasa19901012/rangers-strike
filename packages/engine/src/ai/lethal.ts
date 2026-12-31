// 「このターンに勝てるか」の探索（2026-12-31）。
//
// ターン単位の読み（simulation.ts pickBestByTurnPlan）は、候補 1 手ごとにその後を 1 通りしか指し進めないので、手順の途中の
// 組み合わせで勝つターンを見落とす（コンボのパズル scripts/puzzles で Lv7 は 113 問中 65 問。読む量を 10 倍にしても変わらない）。
// ここでは自分のターンの終わりまでを何度も指し進め、よかった手順の途中から変えて探し直す。見つけた手順は、相手の手札と両者の
// 山札を配り直した別の盤面でも通るかを確かめてから指す（本物の並び・本物の相手の手札は使わない）。
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { WIN_DAMAGE } from "../types/game";
import { applyAction, getEngineWork } from "../core/applyAction";
import { opponent, turnPlayerOf } from "../core/helpers";
import { getLegalActions, isLegalAction } from "../core/legalActions";
import { pickCpuAction } from "./level1";
import { heuristicEvaluate } from "./scoring";
import { hideDeckOrder, hideOpponentHand } from "./simulation";

export type LethalSearch = {
  /** 1 回の決定でエンジンが計算する回数の上限（時間ではなく回数で区切るので、端末の速さで手は変わらない）。 */
  work: number;
  /** 相手のダメージがこれ以上のときだけ探す。 */
  minDamage: number;
  /** 見つけた手順を確かめる、配り直した盤面の数。 */
  checks: number;
  /** そのうち、この割合以上で勝てる手順だけを指す。 */
  minWin: number;
};

const NO_SEARCH = { enableSearch: false };
const BACK = /^cancel_|^skip_|^pass_/;
const MAX_LINE = 160;
const KEEP = 12;
/** 新しい盤面が出ない指し進めがこの回数続いたら、手順を出し尽くしたとみてやめる（計算の使い回しで回数が増えず、終わらなくなるため）。 */
const MAX_IDLE = 40;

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

/** 見えない所（相手の手札・両者の山札の並び）を配り直した盤面。 */
function redeal(state: GameState, me: PlayerId, seed: number): GameState {
  return hideDeckOrder(hideOpponentHand(state, me, 0, seed), 0, seed ^ 0x5bd1e995);
}

/** 自分から見える盤面が同じかを比べるための文字列（見えない所は枚数だけ）。 */
function visibleKey(state: GameState, me: PlayerId): string {
  const zones = (["player1", "player2"] as const).map((id) => {
    const p = state.players[id];
    const cards = (list: GameState["players"]["player1"]["hand"]) =>
      list.map((c) => `${c.instanceId}${c.commandHeld ? "h" : ""}${c.registerHeld ? "r" : ""}${c.faceDown ? "d" : ""}${c.battleActed ? "a" : ""}${c.mountedOnInstanceId ?? ""}`).join(",");
    return [
      id === me ? cards([...p.hand].sort((a, b) => (a.instanceId < b.instanceId ? -1 : 1))) : p.hand.length,
      p.deck.length, cards(p.power), cards(p.command), cards(p.rush), cards(p.battle), cards(p.operation), cards(p.discard),
    ].join("/");
  });
  // 開いている選択は中身まで比べる（複数枚を 1 枚ずつ選ぶ効果は、1 枚目と 2 枚目で盤面が同じになるため）。見えないカードは伏せる。
  const foe = opponent(me);
  const hidden = new Set([...state.players[me].deck, ...state.players[foe].deck, ...state.players[foe].hand].map((c) => c.instanceId));
  const windows = Object.entries(state)
    .filter(([k, v]) => k.startsWith("pending") && v)
    .map(([k, v]) => `${k}:${JSON.stringify(v, (_, x) => (typeof x === "string" && hidden.has(x) ? "?" : x))}`);
  return [state.turn, state.phase, state.activePlayer, ...windows, ...zones].join("|");
}

/** 見つけた手順（盤面 → 次の自分の手）。盤面が手順どおりに進む間はこれを指し、外れたら探し直す。 */
let plan = new Map<string, GameAction>();

function sample(legal: readonly GameAction[], rand: () => number, greedy: number): GameAction {
  const acting = legal.filter((a) => a.type !== "end_phase" && !BACK.test(a.type));
  const pool = acting.length > 0 && rand() < greedy ? acting : legal;
  // 種類ごとに同じ確率で選んでから 1 手を選ぶ（合法手の多い種類に偏らないように）。
  const types = [...new Set(pool.map((a) => a.type))];
  const type = types[Math.floor(rand() * types.length)]!;
  const same = pool.filter((a) => a.type === type);
  return same[Math.floor(rand() * same.length)]!;
}

function enemyMove(state: GameState, enemy: PlayerId, legal: readonly GameAction[]): GameAction {
  const a = pickCpuAction(state, enemy, NO_SEARCH);
  return a && isLegalAction(state, a) ? a : legal[0]!;
}

/** 自分の手を手順どおりに指して勝てるか（相手の手はその盤面の相手が選ぶ）。 */
function wins(root: GameState, me: PlayerId, own: readonly GameAction[]): boolean {
  let state = root;
  let i = 0;
  for (let n = 0; n < MAX_LINE && !state.winner; n++) {
    const legal = getLegalActions(state);
    const actor = legal[0]?.playerId;
    if (!actor) return false;
    const action = actor === me ? own[i++] : enemyMove(state, actor, legal);
    if (!action || !isLegalAction(state, action)) return false;
    const r = applyAction(state, action);
    if (!r.ok) return false;
    state = r.state;
  }
  return state.winner === me;
}

type Line = { states: GameState[]; actions: GameAction[]; score: number };

/** このターンに勝てる手順があれば、その次の手を返す（無ければ null で、いつもの決め方に任せる）。 */
export function pickLethal(state: GameState, me: PlayerId, config: LethalSearch): GameAction | null {
  if (state.winner || turnPlayerOf(state) !== me || (state.phase !== "rush" && state.phase !== "battle")) return null;
  const foe = opponent(me);
  if (state.players[foe].damage < Math.min(config.minDamage, WIN_DAMAGE - 1)) return null;
  const legal = getLegalActions(state);
  if (legal[0]?.playerId !== me) return null;
  const planned = plan.get(visibleKey(state, me));
  if (planned && isLegalAction(state, planned)) return planned;
  if (legal.length < 2) return null;

  const limit = getEngineWork() + config.work;
  const seed = (state.turn * 7919 + state.log.length * 31) | 0;
  const rand = mix(seed);
  let world = 0;
  let root = redeal(state, me, seed + 1);
  let top: Line[] = [];
  let idle = 0;
  let lastWork = getEngineWork();
  while (getEngineWork() < limit && idle < MAX_IDLE) {
    const base = top.length > 0 && rand() < 0.8 ? top[Math.floor(rand() * rand() * top.length)]! : null;
    const cut = base ? Math.floor(rand() * base.actions.length) : 0;
    const states = base ? base.states.slice(0, cut + 1) : [root];
    const actions = base ? base.actions.slice(0, cut) : [];
    const greedy = 0.6 + 0.4 * rand();
    // 簡易の CPU の手も混ぜる（支払いやストライクで外れないように）。
    const lazy = rand() < 0.5 ? 0.15 + rand() * 0.6 : 0;
    let current = states[states.length - 1]!;
    let dead = false;
    for (let n = 0; n < MAX_LINE && !current.winner && current.turn === root.turn; n++) {
      if (getEngineWork() >= limit) {
        dead = true;
        break;
      }
      const options = getLegalActions(current);
      const actor = options[0]?.playerId;
      if (!actor) break;
      let action: GameAction;
      if (actor === foe) action = enemyMove(current, foe, options);
      else {
        const easy = rand() < lazy ? pickCpuAction(current, me, NO_SEARCH) : null;
        action = easy && isLegalAction(current, easy) ? easy : sample(options, rand, greedy);
      }
      const r = applyAction(current, action);
      if (!r.ok) {
        dead = true;
        break;
      }
      current = r.state;
      states.push(current);
      actions.push(action);
    }
    idle = getEngineWork() === lastWork ? idle + 1 : 0;
    lastWork = getEngineWork();
    if (dead) continue;
    if (current.winner === me) {
      const own = actions.filter((a) => a.playerId === me);
      let won = 0;
      for (let k = 0; k < config.checks; k++) if (wins(redeal(state, me, seed + 1000 + k * 7717), me, own)) won++;
      if (won >= config.checks * config.minWin) {
        plan = new Map();
        actions.forEach((a, i) => {
          if (a.playerId === me) plan.set(visibleKey(states[i]!, me), a);
        });
        return own[0] ?? null;
      }
      // 配り方の運に頼った手順だったので、別の配り方で探し直す。
      world++;
      root = redeal(state, me, seed + 1 + world * 104_729);
      top = [];
      continue;
    }
    const score = current.winner ? -1e6 : current.players[foe].damage * 1000 + heuristicEvaluate(current, me) / 100;
    if (top.some((t) => t.score === score && t.actions.length <= actions.length)) continue;
    top = [...top.filter((t) => t.score !== score), { states, actions, score }].sort((a, b) => b.score - a.score).slice(0, KEEP);
  }
  return null;
}
