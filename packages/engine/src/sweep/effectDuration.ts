/**
 * 効果の期間の確認（effectDurationXg.test.ts）。カードの効果を使ったあとターンを進め、「何も使っていない同じ並びの盤面」と
 * BP・SP・合法手が同じに戻っているかを見る。違えば、「このターン」の効果が残っているか、次のターンに及ぶ効果が働いている。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { effectiveBp } from "../core/catalog";
import { strikeDamageFor } from "../rules/combo";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { enrichBoard } from "./effectBoard";
import { base, buildRushBoard } from "./rushBoard";
import { featuresIn } from "./traitSource";

export type Lingering = { from: string; at: string; what: string; after: unknown; fresh: unknown };

const CATS = ["OT", "ET", "MA", "WB", "DA"];
const NEVER = /cancel|end_phase|end_turn|undo/;
const DECLINE = /^skip_|^pass_|decline/;
const pending = (s: GameState) => Object.entries(s).some(([k, v]) => k.startsWith("pending") && v && (!Array.isArray(v) || v.length > 0));

/** 保留中の選択を最後まで進める。take: 自分から進んで選ぶ（false なら見送れるものは見送る）。stay: ライドしたままにする。 */
export function settle(s: GameState, take: boolean, stay = false): GameState | null {
  for (let i = 0; i < 40 && pending(s); i++) {
    const actor = getActionPlayerId(s);
    const legal = getLegalActions(s).filter((a) => a.playerId === actor && !NEVER.test(a.type));
    const acts = legal.filter((a) => !DECLINE.test(a.type));
    const skips = legal.filter((a) => DECLINE.test(a.type));
    // バトルエリアに出たあとの「続けてアタックするか」は見送る（選んだ相手を倒してしまうと、効果が残っているかを見られない）。
    const riding = stay ? legal.find((a) => a.type === "resolve_ride_off_choice" && !a.rideOff) : undefined;
    const next = riding ?? (take && (!s.pendingBattleEntry || s.pendingEffectChoice) ? (acts[0] ?? skips[0]) : (skips[0] ?? acts[0]));
    if (!next) return null;
    const r = applyAction(s, next);
    if (!r.ok) return null;
    s = r.state!;
  }
  return pending(s) ? null : s;
}

/** player のターンの phase まで進める（途中の選択は見送る）。 */
export function advance(s: GameState, player: PlayerId, phase: GameState["phase"], turn: number): GameState | null {
  for (let i = 0; i < 60; i++) {
    const done = settle(s, false);
    if (!done) return null;
    s = done;
    if (s.winner) return null;
    if (s.activePlayer === player && s.phase === phase && s.turn >= turn) return s;
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s));
    const next = legal.find((a) => a.type === "end_phase") ?? legal.find((a) => DECLINE.test(a.type)) ?? legal[0];
    if (!next) return null;
    const r = applyAction(s, next);
    if (!r.ok) return null;
    s = r.state!;
  }
  return null;
}

/** 同じ並びで、効果の記録を何も持たない盤面。 */
export function withoutEffects(s: GameState): GameState {
  const clean = (c: CardInstance): CardInstance => ({
    instanceId: c.instanceId,
    cardId: c.cardId,
    ...(c.commandHeld ? { commandHeld: true } : {}),
    ...(c.faceDown ? { faceDown: true } : {}),
    ...(c.mountedOnInstanceId ? { mountedOnInstanceId: c.mountedOnInstanceId } : {}),
    ...(c.stackedCards ? { stackedCards: c.stackedCards.map(clean) } : {}),
  });
  const player = (pid: PlayerId) => {
    const p = s.players[pid];
    const zones = Object.fromEntries((["battle", "rush", "command", "power", "hand", "deck", "discard", "operation", "exile"] as const).map((z) => [z, (p[z] ?? []).map(clean)]));
    return { ...base.players[pid], ...zones, damage: p.damage, modifiers: [], hasChargedThisTurn: p.hasChargedThisTurn };
  };
  return { ...base, definitions: s.definitions, turn: s.turn, phase: s.phase, activePlayer: s.activePlayer, log: [], players: { player1: player("player1"), player2: player("player2") } } as unknown as GameState;
}

const key = (a: GameAction) => JSON.stringify(a);
export function allInBattle(s: GameState): GameState {
  const go = (pid: PlayerId) => ({ ...s.players[pid], battle: [...s.players[pid].battle, ...s.players[pid].rush], rush: [] });
  return { ...s, players: { player1: go("player1"), player2: go("player2") } };
}
export function compare(from: string, at: string, s: GameState): Lingering[] {
  const fresh = withoutEffects(s);
  const out: Lingering[] = [];
  for (const pid of ["player1", "player2"] as const) {
    for (const c of [...s.players[pid].battle, ...s.players[pid].rush]) {
      const f = [...fresh.players[pid].battle, ...fresh.players[pid].rush].find((x) => x.instanceId === c.instanceId)!;
      const now = `${effectiveBp(s, pid, c)}/${strikeDamageFor(s.definitions, c, s, pid)}`;
      const was = `${effectiveBp(fresh, pid, f)}/${strikeDamageFor(fresh.definitions, f, fresh, pid)}`;
      if (now !== was) out.push({ from, at, what: `BP/SP ${pid} ${c.cardId}`, after: now, fresh: was });
    }
  }
  // ターンの始めにバトルエリアのユニットはラッシュエリアに戻っているので、アタック・ストライクの制限は、両軍の全員を
  // バトルエリアに並べた盤面でも見る。
  for (const [how, f] of [["", (x: GameState) => x], ["（全員がバトルエリア）", allInBattle]] as const) {
    const a = getLegalActions(f(s)).map(key);
    const b = getLegalActions(f(fresh)).map(key);
    const more = a.filter((x) => !b.includes(x));
    const less = b.filter((x) => !a.includes(x));
    if (more.length + less.length > 0) out.push({ from, at, what: `合法手${how}`, after: more.slice(0, 2), fresh: less.slice(0, 2) });
  }
  // スタートフェイズにリリースされなかったターンプレイヤーのコマンド（場のユニットはリリースされない。R-START-01）。
  const held = s.players[s.activePlayer].command.filter((c) => c.commandHeld).map((c) => c.cardId);
  if (held.length > 0) out.push({ from, at, what: "ホールドのまま", after: held, fresh: [] });
  return out;
}

export function startBoards(card: CardDefinition): Array<{ from: string; state: GameState; first: (a: GameAction) => boolean }> {
  const features = [...new Set([...featuresIn(card.text ?? ""), "メカ", "人型", "男", "女", "仮面ライダー"])];
  let n = 0;
  const defs: Record<string, CardDefinition> = {};
  const c = (over: Partial<Record<keyof CardDefinition, unknown>> = {}, at: Partial<CardInstance> = {}): CardInstance => {
    const id = `DUR-${JSON.stringify(over)}`;
    defs[id] = { id, name: id, type: "unit", size: "S", category: CATS, bp: 3000, sp: 1, powerCost: 2, features, text: "", rarity: "N", expansion: "dur", ...over } as unknown as CardDefinition;
    return { instanceId: `d${n++}`, cardId: id, ...at };
  };
  const pile = (k: number, at: Partial<CardInstance> = {}) => Array.from({ length: k }, (_, i) => c(i % 3 === 2 ? { type: "operation", size: undefined, bp: undefined } : { powerCost: 1 + (i % 6) }, at));
  const side = () => ({
    battle: [c(), c({ bp: 5000 }), c({ size: "M", bp: 4000 }), c({ size: "L", bp: 8000 })],
    rush: [c({ bp: 2000 }), c({ size: "L", bp: 7000 }), c({ type: "vehicle", bp: undefined })],
    command: [...pile(1, { commandHeld: true }), ...pile(3)],
    power: pile(8),
    hand: pile(3),
    deck: pile(20),
    discard: pile(8),
    operation: [], exile: [], modifiers: [], damage: 0, hasChargedThisTurn: true,
  });
  const self: CardInstance = { instanceId: "SELF", cardId: card.id };
  const make = (phase: GameState["phase"], me: object): GameState =>
    ({
      ...base, turn: 5, phase, activePlayer: "player1", log: [], definitions: { ...base.definitions, ...defs },
      players: { player1: { ...base.players.player1, ...side(), ...me }, player2: { ...base.players.player2, ...side() } },
    }) as unknown as GameState;
  const about = (a: GameAction) => key(a).includes('"SELF"');
  const fix = (s: GameState): GameState => ({ ...s, definitions: { ...base.definitions, ...defs } });
  const number = Number(card.comboNumber);
  const before = Array.from({ length: Number.isFinite(number) && number > 0 ? number - 1 : 1 }, () => c());
  const out = [{ from: "手札", state: fix(make("rush", { hand: [self, ...pile(3)] })), first: about }];
  if (card.type !== "operation") {
    // 追加条件・合体の素材をそろえた盤面（effectBoard.ts と同じ）でラッシュする。
    const rush = enrichBoard(buildRushBoard(card, { commands: "operation", extraPower: 2, minimalCommands: true }), "variety");
    const id = rush.players.player1.hand[0]!.instanceId;
    out.push({ from: "素材をそろえてラッシュ", state: rush, first: (a) => ("sourceInstanceId" in a && a.sourceInstanceId === id) || ("zordInstanceId" in a && a.zordInstanceId === id) });
    out.push({ from: "バトルエリアに出る", state: fix(make("battle", { battle: before, rush: [self, c({ bp: 2000 })] })), first: about });
    out.push({ from: "バトルエリア", state: fix(make("battle", { battle: [...before, self, c({ bp: 5000 })] })), first: about });
  }
  return out;
}

/** card の効果を使い、次の敵軍ターン・その次の自軍ターンに残っているものを集める。used: 使えた手の数。 */
export function lingeringEffects(card: CardDefinition): { lingering: Lingering[]; used: number } {
  const lingering: Lingering[] = [];
  let used = 0;
  for (const { from, state, first } of startBoards(card)) {
    const seen = new Set<string>();
    for (const a of getLegalActions(state).filter((x) => !NEVER.test(x.type) && first(x))) {
      if (seen.has(a.type)) continue;
      seen.add(a.type);
      const r = applyAction(state, a);
      const done = r.ok ? settle(r.state!, true) : null;
      if (!done) continue;
      used++;
      const where = `${from}:${a.type}`;
      const enemy = advance(done, "player2", "battle", state.turn);
      if (!enemy) continue;
      lingering.push(...compare(where, "次の敵軍ターン", enemy));
      const own = advance(enemy, "player1", "battle", enemy.turn + 1);
      if (own) lingering.push(...compare(where, "次の自軍ターン", own));
    }
  }
  return { lingering, used };
}
