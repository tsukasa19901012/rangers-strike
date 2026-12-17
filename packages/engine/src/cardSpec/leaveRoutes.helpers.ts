/**
 * エリアを離れる全ての動き（ROUTES）と、それを試すための盤面づくり。
 * cardSpec/leaveUnitRoutes.test.ts と cardSpec/leaveWordingRoutes.test.ts で共用する。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { attack, choiceIds, deckCards, enter, fillers, inst, pick, playOp, powerCards, releasedCat, resolveAll, sUnit, st } from "./XG6-001-022.helpers";
import { toLeave } from "./RM1-001-021.helpers";
import { accept, settle as settleAll } from "./RK10-190-210.helpers";
import { drain } from "./RK1-001-021.helpers";

export type Cat = "WB" | "MA" | "OT" | "ET" | "DA";
export const HOST_ID = "SPEC-HOST";
export const HOST = sUnit(HOST_ID, { category: ["WB", "ET"], bp: 1000, powerCost: 3, comboNumber: 3, features: ["怪人", "男"] } as never);
export const HOST_L = sUnit("SPEC-HOST-L", { category: "WB", bp: 4000, powerCost: 3, size: "L", sp: 1 } as never);
export const EXTRA: CardDefinition[] = [HOST, HOST_L];
export const OWNER: PlayerId = "player2";

export type Zone = "hand" | "discard" | "power" | "command" | "rush" | "battle" | "operation" | "deck" | "exile";
export function where(s: GameState, playerId: PlayerId, instanceId: string): Zone | "stacked" | null {
  const p = s.players[playerId];
  for (const zone of ["hand", "discard", "power", "command", "rush", "battle", "operation", "deck", "exile"] as const) {
    const list = (p as unknown as Record<string, CardInstance[] | undefined>)[zone] ?? [];
    if (list.some((c) => c.instanceId === instanceId)) return zone;
    if (list.some((c) => c.stackedCards?.some((x) => x.instanceId === instanceId))) return "stacked";
  }
  return null;
}

export function patch(s: GameState, playerId: PlayerId, f: (p: GameState["players"]["player1"]) => GameState["players"]["player1"]): GameState {
  return { ...s, players: { ...s.players, [playerId]: f(s.players[playerId]) } };
}

/** 自軍（player1）のターンのラッシュフェイズにする。 */
export function toPlayer1(s: GameState): GameState {
  return { ...s, activePlayer: "player1", phase: "rush", pendingEffectChoice: undefined };
}

/** 対象ユニットを敵軍バトルエリアに置き直す（重ねた組の記録は instanceId で結ばれているのでそのまま）。 */
export function intoBattle(s: GameState, unitId: string): GameState {
  return patch(s, OWNER, (p) => {
    const c = p.rush.find((x) => x.instanceId === unitId);
    return c ? { ...p, rush: p.rush.filter((x) => x.instanceId !== unitId), battle: [c, ...p.battle] } : p;
  });
}

// ---------------------------------------------------------------------------
// エリアを離れる手段（player1 が player2 のユニットに対して行う）
// ---------------------------------------------------------------------------
export type Finish = (s: GameState) => GameState;
export type Route = { name: string; to: Zone; run: (s: GameState, unitId: string, finish?: Finish) => GameState };

/** 離す側（player1）の対象選びだけを受ける。敵軍の留まる効果等の選択（対象が同じユニット）はここで選ばない。 */
export function pickIf(s: GameState, id: string): GameState {
  return s.pendingEffectChoice?.playerId === "player1" && choiceIds(s).includes(id) ? pick(s, id) : s;
}

export function useOp(s: GameState, opId: string, cat: Cat, cost: number, unitId: string, finish?: Finish, p1: Partial<GameState["players"]["player1"]> = {}): GameState {
  const ready = patch(s, "player1", (p) => ({ ...p, hand: [inst(opId, "op")], command: releasedCat(cat, 1, `r${cat}`), power: powerCards(cost, "rpw"), ...p1 }));
  const r = playOp(ready, "player1", `${opId}:op`, unitId);
  const t = pickIf(r.state, unitId);
  return finish ? finish(t) : resolveAll(t, [unitId]);
}

export function useNc(s: GameState, unitCardId: string, position: number, unitId: string, finish?: Finish): GameState {
  const ready = patch({ ...s, phase: "battle" }, "player1", (p) => ({ ...p, battle: fillers(position - 1), rush: [inst(unitCardId, "nc")] }));
  const t = pickIf(enter(ready, `${unitCardId}:nc`), unitId);
  return finish ? finish(t) : resolveAll(t, [unitId]);
}

export const ROUTES: Route[] = [
  {
    name: "バトルで撃破されて捨札",
    to: "discard",
    run: (s, u, finish) => {
      const ready = patch({ ...s, phase: "battle" }, "player1", (p) => ({ ...p, battle: [inst("TST-UNIT-7", "atk")] }));
      const t = attack(ready, "TST-UNIT-7:atk", u, "player1");
      return finish ? finish(t) : resolveAll(toLeave(t));
    },
  },
  { name: "RS-245 ガオメインバスター（効果で撃破されて捨札）", to: "discard", run: (s, u, f) => useOp(s, "RS-245", "WB", 5, u, f) },
  {
    name: "RS-458 ニンジャホワイト（持ち主の手札に戻る）",
    to: "hand",
    run: (s, u, f) => useNc(patch(s, OWNER, (p) => ({ ...p, power: p.power.filter((c) => !c.faceDown && c.cardId !== "TST-P") })), "RS-458", 4, u, f),
  },
  { name: "RS-007 ダイナマイトパワー（持ち主のコマンドゾーンにホールド状態で置かれる）", to: "command", run: (s, u, f) => useOp(s, "RS-007", "ET", 6, u, f) },
  { name: "XG5-016 シグナルキャノン（持ち主のパワーゾーンに送られる）", to: "power", run: (s, u, f) => useOp(s, "XG5-016", "OT", 4, u, f) },
  { name: "XG7-011 ハリケンレッド（持ち主の山札の上に戻る）", to: "deck", run: (s, u, f) => useNc(s, "XG7-011", 5, u, f) },
  {
    name: "XG5-058 ロイヤルストレートフラッシュ（ゲームから除外）",
    to: "exile",
    run: (s, u, f) => useOp(s, "XG5-058", "WB", 6, u, f, { deck: [...fillers(5, "dk").map((c) => ({ ...c, cardId: "TST-UNIT-7" })), ...deckCards(3, "rest")] }),
  },
];


export function opStack(id: string, cat: Cat, cost: number): GameState {
  const s = st(
    {
      phase: "rush",
      activePlayer: OWNER,
      player1: { deck: deckCards(8) },
      player2: { deck: deckCards(8, "e"), hand: [inst(id, "op")], command: releasedCat(cat, 1, "e"), power: powerCards(cost + 1, "epw"), battle: [inst(HOST_ID, "h")] },
    },
    EXTRA,
  );
  const r = playOp(s, OWNER, `${id}:op`, `${HOST_ID}:h`);
  if (!r.ok) throw new Error(`${id}: ${r.error}`);
  return toPlayer1(intoBattle(resolveAll(pickIf(r.state, `${HOST_ID}:h`), [`${HOST_ID}:h`]), `${HOST_ID}:h`));
}

/** 留まる効果の選択が出たら受ける（コストのカード選び・確定も続けて行う）。ほかの選択は既定どおり解決する。 */
export function stayFinish(stayCardId: string, unitId: string): Finish {
  return (s0) => {
    let n = settleAll(s0);
    for (let i = 0; i < 16; i++) {
      const p = n.pendingEffectChoice;
      if (!p) break;
      const before = n;
      n = settleAll(p.sourceCardId === stayCardId ? accept(n, p.validInstanceIds.includes(unitId) ? unitId : undefined) : drain(n, p.playerId, [unitId]));
      if (n === before) break;
    }
    return n;
  };
}

export const KR_POWER = () => ({ ...inst("XG1-077", "kr"), faceDown: false });
export const faceDown = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ instanceId: `TST-OP:${prefix}${i}`, cardId: "TST-OP", faceDown: true }));
