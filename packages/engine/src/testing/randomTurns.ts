/**
 * 無作為の盤面から合法手を無作為に進めて、ターンの持ち主が入れ替わらないかを見る（sweep/turnOwnerRandomBoards.test.ts）。
 *
 * カードごとのテストは1枚のカードの効果だけを見るので、自分の効果に相手のカードが応答した組み合わせ（2026-12-25: XG6-062 の撃破に
 * RS-670 が応答すると相手のターンが飛んだ）には気づけなかった。両軍に全部のカードから無作為に置いて、組み合わせを通す。
 * 盤面も手も番号（seed）だけで決まるので、見つかった例はその番号で同じように再現できる。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { setApplyAudit } from "../core/applyAudit";
import { turnPlayerOf } from "../core/helpers";
import { getLegalActions } from "../core/legalActions";
import { all, base, real } from "../sweep/rushBoard";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { turnKeeperProblems } from "./turnKeeper";
import { sweepRng } from "./turnOwnerGame";

const cards = all.filter(real);
const units = cards.filter((d) => d.type === "unit");
const small = units.filter((d) => d.size === "S");
const operations = cards.filter((d) => d.type === "operation");
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
/** 「ターンを終えるとき」等の効果を持つカード。 */
export const turnEndCards = cards.filter((d) => /ターンを終える|ターン終了|エンドフェイズ|ターンの終わり/.test(text(d)));
/** 撃破された・場を離れたとき等に働くカード。 */
export const leaveCards = cards.filter((d) => d.type !== "operation" && /撃破され|でなくな|離れ|手札に戻|捨札にな|捨札に置かれ|パワーゾーンに置/.test(text(d)));

export type RandomGame = { seed: number; rand: () => number; state: GameState };

/** 両軍の全部のゾーンに、無作為のカードを置いた盤面。focus があれば、そのカードをどちらかの側に置く。 */
export function randomBoard(seed: number, focus?: CardDefinition): RandomGame {
  const rand = sweepRng(seed * 7919 + 13);
  let n = 0;
  const pick = <T>(from: readonly T[]): T => from[Math.floor(rand() * from.length)]!;
  const mk = (d: CardDefinition, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${d.id}~${n++}`, cardId: d.id, ...extra });
  const some = (count: number, from: readonly CardDefinition[], extra: () => Partial<CardInstance> = () => ({})) => Array.from({ length: count }, () => mk(pick(from), extra()));
  const field = (count: number) => Array.from({ length: count }, () => mk(pick(rand() < 0.6 ? small : units)));
  const side = () => ({
    ...base.players.player1,
    hand: [...some(2, small), ...some(2, units), ...some(3, operations)],
    power: some(6 + Math.floor(rand() * 3), units, () => ({ faceDown: rand() < 0.15 })),
    command: some(4, rand() < 0.5 ? units : cards, () => ({ commandHeld: rand() < 0.2 })),
    rush: field(1 + Math.floor(rand() * 4)),
    battle: field(Math.floor(rand() * 4)),
    deck: some(20, cards),
    discard: some(5, cards),
    operation: [],
    exile: [],
    damage: Math.floor(rand() * 3),
  });
  const phase = pick(["start", "charge", "rush", "rush", "battle", "battle"] as const);
  const p1 = { ...side(), hasChargedThisTurn: phase !== "start" && phase !== "charge" };
  const p2 = side();
  if (focus) {
    const mine = rand() < 0.5 ? p1 : p2;
    if (focus.type === "operation") mine.hand = [mk(focus), ...mine.hand.slice(1)];
    else if (rand() < 0.5) mine.rush = [mk(focus), ...mine.rush.slice(1)];
    else mine.battle = [mk(focus), ...mine.battle.slice(1)];
    mine.command = [mk(focus, { commandHeld: false }), ...mine.command.slice(1)];
  }
  return { seed, rand, state: { ...base, turn: 5, phase, activePlayer: "player1", log: [], players: { player1: { ...p1, id: "player1" }, player2: { ...p2, id: "player2" } } } };
}

/** 自分の「ターンを終えるとき」のカードと、相手の「場を離れたとき」等のカードを置いた、自分のバトルフェイズの盤面。 */
export function turnEndBoard(seed: number): RandomGame {
  const game = randomBoard(seed);
  const { rand, state } = game;
  let n = 500;
  const pick = (from: readonly CardDefinition[]) => from[Math.floor(rand() * from.length)]!;
  const mk = (d: CardDefinition): CardInstance => ({ instanceId: `${d.id}~${n++}`, cardId: d.id });
  const mine = { ...state.players.player1, hasChargedThisTurn: true, battle: state.players.player1.battle.slice(0, 1), rush: [] as CardInstance[], operation: [] as CardInstance[] };
  const put = (d: CardDefinition) => (d.type === "operation" ? mine.operation : rand() < 0.5 ? mine.battle : mine.rush).push(mk(d));
  put(turnEndCards[seed % turnEndCards.length]!);
  if (rand() < 0.5) put(pick(turnEndCards));
  const enemy = { ...state.players.player2, battle: [mk(pick(leaveCards))], rush: [mk(pick(leaveCards)), mk(pick(leaveCards)), mk(pick(leaveCards))] };
  return { ...game, state: { ...state, phase: "battle", players: { player1: mine, player2: enemy } } };
}

const PASSES = /^skip_|^pass_|decline/;

/** 盤面から maxSteps 手まで進め、ターンの持ち主の間違いを返す。endFirst なら最初にターンを終える。 */
export function playRandomTurns(game: RandomGame, opts: { maxSteps?: number; endFirst?: boolean } = {}): { problems: string[]; steps: number } {
  const { rand } = game;
  let state = game.state;
  const problems: string[] = [];
  let steps = 0;
  const raw: { problems: string[] } = { problems: [] };
  setApplyAudit((before, _action, after) => raw.problems.push(...turnKeeperProblems(before, after)));
  try {
    for (let i = 0; i < (opts.maxSteps ?? 50) && !state.winner && state.turn <= 7; i++) {
      const legal = getLegalActions(state).filter((a) => !/undo|cancel/.test(a.type));
      if (legal.length === 0) break;
      const ends = legal.filter((a) => a.type === "end_phase");
      const rest = legal.filter((a) => a.type !== "end_phase");
      let from: GameAction[] = rest;
      const types = [...new Set(rest.map((a) => a.type))];
      if (types.length > 1 && rand() < 0.6) {
        const type = types[Math.floor(rand() * types.length)]!;
        from = rest.filter((a) => a.type === type);
      }
      if (rand() < 0.6) {
        const acting = from.filter((a) => !PASSES.test(a.type));
        if (acting.length > 0) from = acting;
      }
      if (from.length === 0 || (ends.length > 0 && ((opts.endFirst && i === 0) || rand() < 0.12))) from = ends;
      const action = from[Math.floor(rand() * from.length)];
      if (!action) break;
      raw.problems = [];
      const r = applyAction(state, action);
      if (!r.ok) continue;
      steps++;
      const where = `seed ${game.seed} の ${i} 手目 ${action.type}（${state.pendingEffectChoice?.sourceCardId ?? ""} ${state.pendingEffectChoice?.effectId ?? ""}）`;
      problems.push(...raw.problems.map((p) => `${where}: ${p}`));
      if (r.state.turnStartedBy) problems.push(`${where}: turnStartedBy が残っている`);
      if (action.type === "end_phase" && action.playerId !== turnPlayerOf(state)) problems.push(`${where}: ターンの持ち主でない側がフェイズを終えた`);
      state = r.state;
    }
  } finally {
    setApplyAudit(null);
  }
  return { problems, steps };
}
