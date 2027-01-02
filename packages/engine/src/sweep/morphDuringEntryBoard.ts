/**
 * 自軍ユニットの「バトルエリアに出たとき」の効果の途中で敵軍ユニットが続けてラッシュされ、そのたびに自軍ユニットがモーフする盤面
 * （morphDuringEntryAllCards.*.test.ts）。
 *
 * 2027-01-02 報告（?s=9LdbWAQ4）: RS-284 ホワイトスワン【スワンウィング】で敵軍コマンドゾーンの S ユニットを4体出し、そのたびにキバをモーフしても、
 * RK-239 ウエイクアップ！・【ダークネスムーンブレイク】・RS-385【特殊消化弾】の選択が開かず、最後に【特殊消化弾】が1回開くだけだった。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { DEFS, inst, released, specState } from "../cardSpec/RS1-001-023.helpers";
import { applyAction, getLegalActions } from "../index";
import { getActionPlayerId } from "../core/legalActions";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { cards } from "./rushRoutes";

export const MORPH_TEXT = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";
/** モーフで出せるユニット全部（合体で出る L ユニットも、特徴が合えば置き換え先になる）。 */
export const allUnits = cards.filter((d) => d.type === "unit");
/** モーフ以外の選択への答え方（last = 使う・候補の最後を選ぶ、decline = 使わない）。 */
export type Policy = "last" | "decline";
export const POLICIES: Policy[] = ["last", "decline"];
const FOE = "TST-UNIT-0";
const held = (c: CardInstance): CardInstance => ({ ...c, commandHeld: true });

/**
 * player1 のバトルフェイズ。バトルエリアの1番目に u（モーフを持つことにする）、コマンドゾーンにホールド状態の u がもう1枚。
 * 3番目に出るホワイトスワンが、敵軍コマンドゾーンの S ユニットを foes 体出す。
 */
export function swanBoard(u: CardDefinition, foes: number, extra: { rush?: CardInstance[]; operation?: CardInstance[]; battle?: CardInstance[] } = {}): GameState {
  const s = specState([], {
    phase: "battle",
    activePlayer: "player1",
    player1: {
      battle: [inst(u.id, "a"), extra.battle?.[0] ?? inst(FOE, "second")],
      operation: extra.operation ?? [],
      rush: [inst("RS-284", "swan"), inst(FOE, "r1"), inst(FOE, "r2"), ...(extra.rush ?? [])],
      command: [held(inst(u.id, "b")), ...["WB", "MA", "OT", "ET", "DA"].map((c, i) => released(`CMD-${c}`, `c${i}`))],
      hand: [inst(FOE, "h1"), inst("TST-OP-ET", "h2")],
      power: Array.from({ length: 9 }, (_, i) => ({ ...inst("TST-OP-ET", `p${i}`), faceDown: false })),
      deck: Array.from({ length: 12 }, (_, i) => inst(i % 2 ? FOE : "TST-OP-ET", `d${i}`)),
      discard: [inst(FOE, "x1"), inst("TST-OP-ET", "x2")],
      hasChargedThisTurn: true,
    },
    // 1枚ごとに別の instanceId にする（両軍で同じだと、効果の結果のログが移動を取り違える。testing/effectResultGuard.setup.ts）。
    player2: {
      battle: [inst(FOE, "e1"), inst(FOE, "e2")],
      rush: [inst(FOE, "e3")],
      command: Array.from({ length: foes }, (_, i) => released(FOE, `f${i}`)),
      hand: [inst(FOE, "eh1"), inst("TST-OP-ET", "eh2")],
      power: Array.from({ length: 6 }, (_, i) => ({ ...inst("TST-OP-ET", `ep${i}`), faceDown: false })),
      deck: Array.from({ length: 12 }, (_, i) => inst(i % 2 ? FOE : "TST-OP-ET", `ed${i}`)),
      discard: [inst(FOE, "ex1"), inst("TST-OP-ET", "ex2")],
    },
  } as never);
  const op = DEFS["TST-OP-ET"]!;
  return {
    ...s,
    turn: 7,
    definitions: {
      ...s.definitions,
      ...Object.fromEntries(["WB", "MA", "OT", "ET", "DA"].map((c) => [`CMD-${c}`, { ...op, id: `CMD-${c}`, name: `コマンド${c}`, category: c } as CardDefinition])),
      [u.id]: { ...u, features: u.features?.length ? u.features : ["テスト"], text: `${MORPH_TEXT} ${u.text ?? ""}` } as CardDefinition,
    },
  };
}

const isPrompt = ([k, v]: [string, unknown]) => k.startsWith("pending") && k !== "pendingBattleEntry" && v != null && !(Array.isArray(v) && v.length === 0);
export const prompting = (s: GameState) => Object.entries(s).some(isPrompt);
const DECLINE = /^(skip|pass|decline)/;

export type Step = { before: GameState; after: GameState; action: GameAction };
export type Run = { swaps: Step[][]; end: GameState; error?: string };

/**
 * ホワイトスワンを出して【スワンウィング】を使い、モーフは必ず行って最後まで進める。
 * swaps[i] は、i 回目のモーフの置き換えを選んだ手から、次のモーフの選択が開くまでの手。
 */
export function runSwan(start: GameState, policy: Policy, pick?: Pick): Run {
  const swan = getLegalActions(start).find((a) => a.type === "move_to_battle" && a.instanceId === "RS-284:swan");
  // XG7-022 等でホワイトスワンがバトルエリアに出られない盤面は数えない。
  return swan ? drive(start, swan, policy, pick) : { swaps: [], end: start, error: "出られない" };
}

/** 比べる相手: ホワイトスワンはもう出ていて（出たときの処理の途中ではない）、敵軍ユニットが1体だけ効果でラッシュされた。 */
export function runPlain(start: GameState, policy: Policy, zones: Partial<GameState["players"]["player1"]> = {}, pick?: Pick): Run {
  const { player2 } = start.players;
  const player1 = { ...start.players.player1, ...zones };
  const swan = player1.rush.find((c) => c.instanceId === "RS-284:swan")!;
  const foe = player2.command[0]!;
  const r = finalizeEffectRush(
    {
      ...start,
      players: {
        player1: { ...player1, rush: player1.rush.filter((c) => c !== swan), battle: [...player1.battle, swan] },
        player2: { ...player2, command: player2.command.slice(1), rush: [...player2.rush, { instanceId: foe.instanceId, cardId: foe.cardId }] },
      },
    },
    "player2",
    [foe.instanceId],
    "player1",
  );
  return drive({ ...r.state, log: [...r.state.log, ...r.logs] }, undefined, policy, pick);
}

type Pick = (s: GameState, legal: GameAction[]) => GameAction | undefined;

function drive(start: GameState, first: GameAction | undefined, policy: Policy, pick?: Pick): Run {
  const swaps: Step[][] = [];
  let s = start;
  const fail = (error: string): Run => ({ swaps, end: s, error });
  const act = (action: GameAction | undefined, why: string): string | undefined => {
    if (!action) return `${why}の合法手がない`;
    const r = applyAction(s, action);
    if (!r.ok) return `${why}: ${r.error}`;
    if (s.pendingEffectChoice?.effectId === "morph_replacement") swaps.push([]);
    swaps.at(-1)?.push({ before: s, after: r.state, action });
    s = r.state;
    return undefined;
  };
  const moved = first && act(first, "ホワイトスワンを出す");
  if (moved) return fail(moved);
  for (let i = 0; prompting(s); i++) {
    if (i >= 400) return fail("400手で終わらない");
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && !/cancel/.test(a.type));
    const choice = s.pendingEffectChoice;
    const use = legal.filter((a) => !DECLINE.test(a.type));
    const must = /^(swan_wing|morph_replacement)/.test(choice?.effectId ?? "") || (!choice && legal.some((a) => a.type === "select_morph_unit"));
    const no = legal.find((a) => DECLINE.test(a.type));
    const next = pick?.(s, legal) ?? (must ? use[0] : !choice || policy === "decline" ? (no ?? use[0]) : use.at(-1)) ?? no;
    const error = act(next, choice?.effectId ?? "窓");
    if (error) return fail(error);
  }
  return { swaps, end: s };
}

/** その間に開いた、そのカードの効果の選択の数（同じ選択の途中で相手の支払いなどを先に答えた分は、まとめて1回と数える）。 */
export const openings = (steps: Step[], sourceCardId: string): number => {
  const at = steps.map(({ before }) => before.pendingEffectChoice?.sourceCardId === sourceCardId);
  return at.filter((on, i) => on && !at[i - 1]).length;
};

/** その間に答えた選択（開いた順）。モーフの置き換えの選択は含めない。 */
export const asked = (steps: Step[]): string[] =>
  steps.flatMap(({ before }) => (before.pendingEffectChoice && before.pendingEffectChoice.effectId !== "morph_replacement" ? [`${before.pendingEffectChoice.sourceCardId}:${before.pendingEffectChoice.effectId}`] : []));
