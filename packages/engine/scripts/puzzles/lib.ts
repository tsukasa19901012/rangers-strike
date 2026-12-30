// コンボのパズル（scripts/puzzles/）で共有する部品: 対戦から盤面を取る・カードを配り替える・自分のターンの手順を探す・手順を確かめる。
import { applyAction } from "../../src/core/applyAction";
import { getLegalActions, isLegalAction } from "../../src/core/legalActions";
import { opponent, turnPlayerOf } from "../../src/core/helpers";
import { heuristicEvaluate, pickCpuAction } from "../../src/ai/index";
import type { CpuLevel } from "../../src/ai/types";
import type { GameAction } from "../../src/types/actions";
import type { CardInstance, GameState, PlayerId } from "../../src/types/game";
import { createStarterGame } from "../../src/verticalSlice/createStarterGame";
import { arenaDeck } from "../arenaDecks";

export type Rng = () => number;
export function rng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(list: readonly T[], rand: Rng): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function newGame(deck1: string, deck2: string, seed: number): GameState {
  return createStarterGame({
    player1Starter: deck1 as never,
    player2Starter: deck2 as never,
    player1Deck: arenaDeck(deck1),
    player2Deck: arenaDeck(deck2),
    seed,
    firstPlayer: seed % 2 === 0 ? "player1" : "player2",
  });
}

/** CPU の手を、画面（client-core の session）と同じように適用する（指せない手なら他の合法手を順に試す）。 */
export function stepCpu(state: GameState, level: CpuLevel): { state: GameState; action: GameAction } | null {
  const legal = getLegalActions(state);
  const actor = legal[0]?.playerId;
  if (!actor) return null;
  const picked = pickCpuAction(state, actor, level);
  if (picked && isLegalAction(state, picked)) {
    const r = applyAction(state, picked);
    if (r.ok) return { state: r.state, action: picked };
  }
  for (const action of legal) {
    if (action.playerId !== actor) continue;
    const r = applyAction(state, action);
    if (r.ok) return { state: r.state, action };
  }
  return null;
}

/** 対戦を進めて、player1 のラッシュフェイズの始まりの盤面を順に返す。 */
export function harvest(deck1: string, deck2: string, seed: number, level: CpuLevel, maxTurn = 24): GameState[] {
  let state = newGame(deck1, deck2, seed);
  const out: GameState[] = [];
  let last = -1;
  for (let i = 0; i < 2500 && !state.winner && state.turn <= maxTurn; i++) {
    if (state.phase === "rush" && state.activePlayer === "player1" && turnPlayerOf(state) === "player1" && last !== state.turn) {
      last = state.turn;
      out.push(state);
    }
    const next = stepCpu(state, level);
    if (!next) break;
    state = next.state;
  }
  return out;
}

const clean = (c: CardInstance): CardInstance => ({ instanceId: c.instanceId, cardId: c.cardId });

/** 自分のターンの手順だけを問うために、相手の手札を山札の下に戻す（カウンターなど、見えない応手を無くす）。 */
export function clearEnemyHand(state: GameState, me: PlayerId): GameState {
  const foe = opponent(me);
  const p = state.players[foe];
  return { ...state, players: { ...state.players, [foe]: { ...p, hand: [], deck: [...p.deck, ...p.hand] } } };
}

/** 相手のダメージを n 点にする（足りなければオモテのパワー、無ければ山札の上を裏返す。多ければオモテに戻す）。 */
export function setDamage(state: GameState, pid: PlayerId, n: number): GameState {
  const p = state.players[pid];
  let power = [...p.power];
  let deck = [...p.deck];
  const down = () => power.filter((c) => c.faceDown).length;
  while (down() < n) {
    if (deck.length === 0) break;
    power.push({ ...clean(deck[deck.length - 1]!), faceDown: true });
    deck = deck.slice(0, -1);
  }
  while (down() > n) {
    const i = power.findIndex((c) => c.faceDown);
    deck = [clean(power[i]!), ...deck];
    power = power.filter((_, j) => j !== i);
  }
  return { ...state, players: { ...state.players, [pid]: { ...p, power, deck, damage: n } } };
}

export type Want = { zone: "hand" | "rush" | "discard" | "command"; cardId: string };

/**
 * デッキの中のカードを、手札・ラッシュエリアなどに配り替える（デッキの 40 枚は変えない）。手札へは、いらない手札 1 枚と入れ替える。
 * 足りなければ null。
 */
export function dealIn(state: GameState, pid: PlayerId, wants: Want[], rand: Rng): GameState | null {
  const p = { ...state.players[pid] };
  const fixed = new Set<string>();
  for (const w of wants) {
    const here = p[w.zone].find((c) => c.cardId === w.cardId && !fixed.has(c.instanceId));
    if (here) {
      fixed.add(here.instanceId);
      continue;
    }
    const from = (["deck", "discard", "hand"] as const).find((z) => z !== w.zone && p[z].some((c) => c.cardId === w.cardId && !fixed.has(c.instanceId)));
    if (!from) return null;
    const card = p[from].find((c) => c.cardId === w.cardId && !fixed.has(c.instanceId))!;
    fixed.add(card.instanceId);
    p[from] = p[from].filter((c) => c !== card);
    if (w.zone === "hand") {
      const spare = p.hand.filter((c) => !fixed.has(c.instanceId));
      const out = spare[Math.floor(rand() * spare.length)];
      if (out) {
        p.hand = p.hand.filter((c) => c !== out);
        p.deck = [...p.deck, clean(out)];
      }
    }
    p[w.zone] = [...p[w.zone], clean(card)];
  }
  return { ...state, players: { ...state.players, [pid]: p } };
}

const BACK = /^cancel_|^skip_|^pass_/;

export type Line = { actions: GameAction[]; end: GameState; score: number };

/** 手順の途中の 1 手（探すとき用の重みつきの無作為）。 */
function sample(state: GameState, legal: GameAction[], rand: Rng, greedy: number): GameAction {
  const acting = legal.filter((a) => a.type !== "end_phase" && !BACK.test(a.type));
  const pool = acting.length > 0 && rand() < greedy ? acting : legal;
  // 種類ごとに同じ確率で選んでから、その中の 1 手を選ぶ（合法手の多い種類に偏らないように）。
  const types = [...new Set(pool.map((a) => a.type))];
  const type = types[Math.floor(rand() * types.length)]!;
  const same = pool.filter((a) => a.type === type);
  return same[Math.floor(rand() * same.length)]!;
}

export type SolveOptions = {
  budgetMs: number;
  seed: number;
  /** 起きてはいけないこと（コンボを封じた比較用）。true を返すログの行が増える手は指さない。 */
  ban?: (line: string) => boolean;
  /** 盤面の点（既定: 相手のダメージ → 手書きの評価）。 */
  goal?: (end: GameState) => number;
  /** この点に届いたら探すのをやめる。 */
  stopAt?: number;
};

/** 相手の選択は、いつも探索なしの CPU（Lv1）が選ぶ。 */
export function enemyMove(state: GameState, enemy: PlayerId, legal: GameAction[]): GameAction {
  const a = pickCpuAction(state, enemy, 1);
  return a && isLegalAction(state, a) ? a : legal[0]!;
}

/** 自分のターンの終わりまでの手順を、よい手順の途中から変えて伸ばすことを繰り返して探す。 */
export function solveTurn(root: GameState, me: PlayerId, opts: SolveOptions): { best: Line | null; plays: number; steps: number } {
  const rand = rng(opts.seed);
  const foe = opponent(me);
  const goal = opts.goal ?? ((end: GameState) => (end.winner === me ? 1e6 : end.winner ? -1e6 : end.players[foe].damage * 1000 + heuristicEvaluate(end, me) / 100));
  const start = performance.now();
  // 上位の手順（途中の盤面つき）を残して、その途中から枝分かれさせる。
  let top: { states: GameState[]; actions: GameAction[]; score: number }[] = [];
  let plays = 0;
  let steps = 0;
  while (performance.now() - start < opts.budgetMs) {
    const base = top.length > 0 && rand() < 0.8 ? top[Math.floor(rand() * rand() * top.length)]! : null;
    const cut = base ? Math.floor(rand() * base.actions.length) : 0;
    const states = base ? base.states.slice(0, cut + 1) : [root];
    const actions = base ? base.actions.slice(0, cut) : [];
    const greedy = 0.6 + 0.4 * rand();
    let state = states[states.length - 1]!;
    // 後半は簡易 CPU に任せる手順も混ぜる（支払い・ストライクの後始末で外れないように）。
    const lazy = rand() < 0.5 ? 0.15 + rand() * 0.6 : 0;
    let dead = false;
    for (let i = 0; i < 160 && !state.winner && state.turn === root.turn; i++) {
      const legal = getLegalActions(state);
      const actor = legal[0]?.playerId;
      if (!actor) break;
      let r: ReturnType<typeof applyAction> | null = null;
      let action: GameAction = legal[0]!;
      if (actor === foe) {
        action = enemyMove(state, foe, legal);
        r = applyAction(state, action);
        steps++;
      } else {
        let open = legal;
        let lv1 = rand() < lazy ? pickCpuAction(state, me, 1) : null;
        if (lv1 && !isLegalAction(state, lv1)) lv1 = null;
        // 封じたことが起きる手・指せない手は外して選び直す。
        for (let tries = 0; tries < 8 && open.length > 0; tries++) {
          action = lv1 ?? sample(state, open, rand, greedy);
          lv1 = null;
          r = applyAction(state, action);
          steps++;
          if (r.ok && !(opts.ban && r.state.log.slice(state.log.length).some(opts.ban))) break;
          const tried = action;
          open = open.filter((a) => a !== tried);
          r = null;
        }
      }
      if (!r?.ok) {
        dead = true;
        break;
      }
      state = r.state;
      states.push(state);
      actions.push(action);
    }
    plays++;
    if (dead) continue;
    const score = goal(state);
    if (top.length < 12 || score > top[top.length - 1]!.score) {
      if (!top.some((t) => t.score === score && t.actions.length <= actions.length)) {
        top = [...top.filter((t) => t.score !== score), { states, actions, score }].sort((a, b) => b.score - a.score).slice(0, 12);
      }
    }
    if (opts.stopAt !== undefined && top[0] && top[0].score >= opts.stopAt) break;
  }
  const b = top[0];
  return { best: b ? { actions: b.actions, end: b.states[b.states.length - 1]!, score: b.score } : null, plays, steps };
}

/** 手順をそのまま指し直す。山札を混ぜ直した盤面でも同じ手順が通るか（引いたカードの運に頼っていないか）を見るのに使う。 */
export function replay(root: GameState, actions: GameAction[]): { ok: boolean; end: GameState; at: number } {
  let state = root;
  for (let i = 0; i < actions.length; i++) {
    if (state.winner) return { ok: true, end: state, at: i };
    if (!isLegalAction(state, actions[i]!)) return { ok: false, end: state, at: i };
    const r = applyAction(state, actions[i]!);
    if (!r.ok) return { ok: false, end: state, at: i };
    state = r.state;
  }
  return { ok: true, end: state, at: actions.length };
}

export function reshuffle(state: GameState, seed: number): GameState {
  const rand = rng(seed);
  return {
    ...state,
    players: {
      player1: { ...state.players.player1, deck: shuffle(state.players.player1.deck, rand) },
      player2: { ...state.players.player2, deck: shuffle(state.players.player2.deck, rand) },
    },
  };
}

/** CPU に自分のターンの終わりまで指させる（相手の選択は enemyMove）。 */
export function cpuTurn(root: GameState, me: PlayerId, level: CpuLevel): Line {
  let state = root;
  const actions: GameAction[] = [];
  const foe = opponent(me);
  for (let i = 0; i < 300 && !state.winner && state.turn === root.turn; i++) {
    const legal = getLegalActions(state);
    const actor = legal[0]?.playerId;
    if (!actor) break;
    let next: { state: GameState; action: GameAction } | null;
    if (actor === foe) {
      const action = enemyMove(state, foe, legal);
      const r = applyAction(state, action);
      next = r.ok ? { state: r.state, action } : null;
    } else next = stepCpu(state, level);
    if (!next) break;
    state = next.state;
    actions.push(next.action);
  }
  return { actions, end: state, score: state.winner === me ? 1 : 0 };
}
