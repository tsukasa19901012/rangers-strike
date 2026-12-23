/** XG の文面の表（xgStatConditions・xgRestrictions 等）で使う盤面づくり。u() は条件に何も当てはまらない S ユニット。 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { bpOf, spOf, st } from "../cardSpec/XG7-047-068.helpers";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import type { CardInstance, GameState, PlayerState } from "../types/game";

const defs = new Map<string, CardDefinition>();
type Over = Partial<Record<"type" | "size" | "category" | "bp" | "sp" | "powerCost" | "comboNumber" | "features" | "text" | "name", unknown>>;
let n = 0;
export function u(over: Over = {}, at: Partial<CardInstance> = {}): CardInstance {
  const id = `STAT-${JSON.stringify(over)}`;
  if (!defs.has(id)) defs.set(id, { id, name: id, type: "unit", size: "S", category: "WB", bp: 1000, powerCost: 1, features: ["見張り用"], text: "", rarity: "N", expansion: "stat", ...over } as unknown as CardDefinition);
  return { instanceId: `u${n++}`, cardId: id, ...at };
}
export const op = (over: Over = {}, at: Partial<CardInstance> = {}) => u({ type: "operation", size: undefined, bp: undefined, features: [], ...over }, at);
export const v = (over: Over = {}, at: Partial<CardInstance> = {}) => u({ type: "vehicle", bp: undefined, ...over }, at);
export const k = (cardId: string, at: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}#${n++}`, cardId, ...at });
export const H = { commandHeld: true };
export const DOWN = { faceDown: true };
export const many = (count: number, make: () => CardInstance) => Array.from({ length: count }, make);
export const on = (vehicle: CardInstance, rider: CardInstance) => [vehicle, { ...rider, mountedOnInstanceId: vehicle.instanceId }];

export type Side = Partial<Pick<PlayerState, "battle" | "rush" | "command" | "power" | "discard" | "hand" | "operation" | "damage" | "exile">>;
export type Opt = { turn?: "敵軍"; phase?: GameState["phase"] };
export function S(me: Side, foe: Side = {}, opt: Opt = {}): GameState {
  const deck = () => many(5, () => op());
  return st({ player1: { deck: deck(), ...me }, player2: { deck: deck(), ...foe }, activePlayer: opt.turn ? "player2" : "player1", phase: opt.phase ?? "battle" }, [...defs.values()]);
}
export const find = (s: GameState, id: string) => (["player1", "player2"] as const).find((p) => [...s.players[p].battle, ...s.players[p].rush].some((c) => c.instanceId === id))!;
export const bp = (s: GameState, c: CardInstance) => bpOf(s, find(s, c.instanceId), c.instanceId);
export const sp = (s: GameState, c: CardInstance) => spOf(s, find(s, c.instanceId), c.instanceId);
export type Case = [何を: string, 値: () => number, 期待: number];
export function card(id: string, clause: string, cases: (self: CardInstance) => (Case | [string, () => boolean, boolean])[]): void {
  describe(`${id}「${clause}」`, () => {
    for (const [i] of cases(k(id)).entries()) {
      const name = cases(k(id))[i]![0];
      it(`${id}: ${name}`, () => {
        const [, value, want] = cases(k(id))[i]!;
        expect(value()).toBe(want);
      });
    }
  });
}

type AnyAction = { type: string; attackerInstanceId?: string; defenderInstanceId?: string; instanceId?: string; kind?: string; sourceInstanceId?: string; driverCommandInstanceId?: string };
export const L = (s: GameState) => getLegalActions(s) as unknown as AnyAction[];
/** 自軍バトルフェイズに a が d にアタックできるか（バトルエリアから・ウイング等どの出し方でも）。 */
export const canHit = (me: Side, foe: Side, a: CardInstance, d: CardInstance) => L(S(me, foe)).some((x) => x.attackerInstanceId === a.instanceId && x.defenderInstanceId === d.instanceId);
/** 自軍バトルフェイズに a がストライクできるか。 */
export const canStrike = (me: Side, foe: Side, a: CardInstance) => L(S(me, foe)).some((x) => x.type === "strike" && x.instanceId === a.instanceId);
/** 自軍バトルフェイズにラッシュエリアの a をバトルエリアに出せるか。 */
export const canMove = (me: Side, foe: Side, a: CardInstance) => L(S(me, foe)).some((x) => (x.type === "move_to_battle" && x.instanceId === a.instanceId) || (x.type === "initiate_command_payment" && x.kind === "battle_entry" && x.sourceInstanceId === a.instanceId));
/** 「可能ならバトルエリアに出る」ために、まだバトルフェイズを終えられないか。 */
export const must = (me: Side, foe: Side) => !L(S(me, foe)).some((x) => x.type === "end_phase");
/** x を自軍バトルエリアの n 番目に出した直後に、そのカードの選択が開くか。 */
export function asksOnEnter(x: CardInstance, n: number, foe: Side): boolean {
  const s = S({ battle: many(n - 1, () => u()), rush: [x] }, foe);
  const r = applyAction(s, { type: "move_to_battle", playerId: "player1", instanceId: x.instanceId } as never);
  if (!r.ok) throw new Error(r.error);
  return r.state!.pendingEffectChoice?.sourceCardId === x.cardId;
}
/** x を自軍バトルエリアの n 番目に出し（ナンバーコンビネーション）、選択を見送って落ち着いた盤面。 */
export function nc(x: CardInstance, n: number, me: Side = {}, foe: Side = {}): GameState {
  let s = S({ ...me, battle: [...(me.battle ?? []), ...many(n - 1 - (me.battle?.length ?? 0), () => u())], rush: [x, ...(me.rush ?? [])], command: me.command ?? [] }, foe);
  const r = applyAction(s, { type: "move_to_battle", playerId: "player1", instanceId: x.instanceId } as never);
  if (!r.ok) throw new Error(r.error);
  s = r.state!;
  for (let i = 0; i < 20 && s.pendingEffectChoice; i++) {
    const a = getLegalActions(s).filter((q) => q.playerId === getActionPlayerId(s)).find((q) => /^(skip_|confirm_|resolve_)/.test(q.type));
    const next = a && applyAction(s, a);
    if (!next?.ok) break;
    s = next.state!;
  }
  return s;
}

