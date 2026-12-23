/**
 * 並びの確認（neighborRidingXg.test.ts）。ライド中のビークルとユニットは1つの並び（R-ADD-05）なので、隣（直前・直後）のユニットが
 * ビークルに乗っていても乗っていなくても、「隣り合う」「○○からコンビネーションする」の結果は同じになる。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { effectiveBp } from "../core/catalog";
import { getLegalActions } from "../core/legalActions";
import { strikeDamageFor } from "../rules/combo";
import type { CardInstance, GameState } from "../types/game";
import { base } from "./rushBoard";
import { settle } from "./effectDuration";
import { featuresIn } from "./traitSource";

const CATS = ["OT", "ET", "MA", "WB", "DA"];

export function neighborBoards(card: CardDefinition, size: string, name: string, riding: "なし" | "隣" | "自分"): Record<string, GameState> {
  const features = [...new Set([...featuresIn(card.text ?? ""), "メカ", "人型", "男", "女", "仮面ライダー"])];
  const defs: Record<string, CardDefinition> = {};
  const c = (instanceId: string, over: Partial<Record<keyof CardDefinition, unknown>> = {}, at: Partial<CardInstance> = {}): CardInstance => {
    const id = `NB-${JSON.stringify(over)}`;
    defs[id] = { id, name: id, type: "unit", size: "S", category: CATS, bp: 3000, sp: 1, powerCost: 2, features, text: "", rarity: "N", expansion: "nb", ...over } as unknown as CardDefinition;
    return { instanceId, cardId: id, ...at };
  };
  const pair = (id: string): CardInstance[] => {
    const rider = c(id, { size, bp: 5000, ...(name ? { name } : {}) });
    return riding === "隣" ? [c(`car-${id}`, { type: "vehicle", size, bp: undefined, features: [] }), { ...rider, mountedOnInstanceId: `car-${id}` }] : [rider];
  };
  const pile = (key: string, n: number) => Array.from({ length: n }, (_, i) => c(`${key}${i}`, { powerCost: 1 + (i % 6) }));
  const side = (key: string) => ({ battle: [c(`${key}b0`), c(`${key}b1`, { size: "M" }), c(`${key}b2`, { size: "L" }), c(`${key}b3`, { bp: 2000, category: ["OT"] })], rush: [c(`${key}r0`)], command: pile(`${key}c`, 4), power: pile(`${key}p`, 8), hand: pile(`${key}h`, 3), deck: pile(`${key}d`, 12), discard: pile(`${key}x`, 7), operation: [], exile: [], modifiers: [], damage: 0, hasChargedThisTurn: true });
  const self: CardInstance[] =
    card.type === "vehicle"
      ? [{ instanceId: "SELF", cardId: card.id }, c("rider", { size: card.size }, { mountedOnInstanceId: "SELF" })]
      : riding === "自分"
      ? [c("car-self", { type: "vehicle", size: card.size, bp: undefined, features: [] }), { instanceId: "SELF", cardId: card.id, mountedOnInstanceId: "car-self" }]
      : [{ instanceId: "SELF", cardId: card.id }];
  const make = (me: object, active: "player1" | "player2" = "player1"): GameState => {
    const players = { player1: { ...base.players.player1, ...side("a"), ...me }, player2: { ...base.players.player2, ...side("e") } };
    return { ...base, turn: 5, phase: "battle", activePlayer: active, log: [], definitions: { ...base.definitions, ...defs }, players } as unknown as GameState;
  };
  const number = Number(card.comboNumber);
  // ナンバーが数字のカードは、その並びに出るように前を埋める（直前は prev）。
  const fill = Number.isFinite(number) && number > 1 ? Array.from({ length: number - 2 }, (_, i) => c(`fill${i}`, { features: [], category: ["OT"] })) : [];
  const lines = { 右だけ: [...self, ...pair("next")], 左だけ: [...pair("prev"), ...self], 両隣: [...pair("prev"), ...self, ...pair("next")] };
  const out: Record<string, GameState> = {
    出る: make({ battle: [...fill, ...pair("prev")], rush: self }),
    次に出る: make({ battle: self, rush: pair("next") }),
  };
  for (const [at, battle] of Object.entries(lines)) {
    out[`${at}・自軍ターン`] = make({ battle });
    out[`${at}・敵軍ターン`] = make({ battle }, "player2");
  }
  return out;
}

/** 盤面のうち、隣のビークルを除いた中身。 */
export function lineSignature(s: GameState): unknown {
  // カード名を選ぶ効果の選択肢（盤面のカード名）は、ビークルを足した分だけ増えるので比べない。
  const noCar = (id: unknown) => !/^(car-|NB-)/.test(String(id));
  const units = (["player1", "player2"] as const).flatMap((pid) => [...s.players[pid].battle, ...s.players[pid].rush].filter((c) => noCar(c.instanceId)).map((c) => `${c.instanceId} ${effectiveBp(s, pid, c)}/${strikeDamageFor(s.definitions, c, s, pid)}${c.commandHeld ? " H" : ""}`)).sort();
  const zones = (["player1", "player2"] as const).map((pid) => (["command", "power", "hand", "discard", "deck", "operation"] as const).map((z) => s.players[pid][z].filter((c) => noCar(c.instanceId)).map((c) => c.instanceId + (c.faceDown ? "v" : "")).join(" ")));
  const attacks = getLegalActions(s).flatMap((a) => (["battle", "strike"].includes(a.type) ? [JSON.stringify(a)] : [])).sort();
  const choice = s.pendingEffectChoice;
  return { units, zones, attacks, choice: choice && [choice.effectId, [...(choice.validInstanceIds ?? [])].filter(noCar).sort()] };
}

/** id をバトルエリアに出したところと、選べるものを選び終えたところ。 */
export function enterLine(s: GameState, id: string): unknown[] | null {
  const a = getLegalActions(s).find((x) => x.type === "move_to_battle" && x.instanceId === id && !x.rideOff);
  if (!a) return null;
  const r = applyAction(s, a);
  if (!r.ok) return [r.error];
  let after = r.state;
  if (after.pendingRideOffChoice) {
    const stay = applyAction(after, { type: "resolve_ride_off_choice", playerId: "player1", rideOff: false });
    if (!stay.ok) return [stay.error];
    after = stay.state;
  }
  const done = settle(after, true, true);
  return [lineSignature(after), done && lineSignature(done)];
}
