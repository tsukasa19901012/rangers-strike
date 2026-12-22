/**
 * アタックでオモテにする山札の上への割り込み（XG5-085【ワープ】・SR-006【分身魔球】）。
 *
 * アタックの宣言で山札の上をオモテにする効果:
 * - RS-131 メッツラー【ミラージュビーム】「このユニットがバトルするとき、自軍山札の上から1枚をオモテにする」（アタックしたとき・されたとき）
 * - XG1-045 イカファイア【墨攻撃】「アタックするとき、バトルの前に自分自身の山札の上から1枚をオモテにする」（アタックした側の山札）
 * これらは core/applyAction.ts の attack で、その場でオモテにして続ける。オモテになるカードがグランナスカ（またはシュリケンジャーFM が
 * 場にある）なら、オモテにする前に割り込みの選択を開き、済んだらそのアタックをやり直す（GameState.attackRevealSwaps に済んだ数を残し、
 * やり直しでは済んだ割り込みを開かない）。グランナスカを出したら、山札の上の次の1枚がかわりにオモテになる（rules/promo/promo2Effects.ts）。
 *
 * 利用者の依頼（2026-12-22）: グランナスカの【ワープ】の横展開で、共通の盤面で確かめられなかったカードを条件をそろえて確かめた
 * （cardSpec/XG5-085.warpScenarios.test.ts）。
 */
import { findNamedEffectByEffectId, isSameCardIdentity } from "@rangers-strike/cards";
import type { BattleAction } from "../types/actions";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { opponent } from "../core/helpers";
import { registerDeckRevealStep, startDeckTopSwaps, type DeckRevealStepCtx } from "./promo/promoRegistry";

const KEY = "attack_reveal_swaps";

type Rerun = (state: GameState, action: BattleAction) => { ok: boolean; state?: GameState };
let rerun: Rerun | null = null;

/** core/applyAction.ts が登録する（アタックのやり直し）。 */
export function registerAttackRerun(fn: Rerun): void {
  rerun = fn;
}

type Ctx = DeckRevealStepCtx & { action: BattleAction; done: number };

type Reveal = { owner: PlayerId; from: number; sourceCardId: string; sourceInstanceId: string };

/** このアタックの宣言でオモテにする山札の上（オモテにする順）。 */
function attackReveals(
  state: GameState,
  playerId: PlayerId,
  attacker: CardInstance,
  defender: CardInstance,
  wingFromRush: boolean,
): Reveal[] {
  const enemyId = opponent(playerId);
  const out: Reveal[] = [];
  const attackerMirage = !!findNamedEffectByEffectId(attacker.cardId, "mirage_beam");
  if (attackerMirage) out.push({ owner: playerId, from: 0, sourceCardId: attacker.cardId, sourceInstanceId: attacker.instanceId });
  if (findNamedEffectByEffectId(defender.cardId, "mirage_beam")) {
    out.push({ owner: enemyId, from: 0, sourceCardId: defender.cardId, sourceInstanceId: defender.instanceId });
  }
  // XG1-045【墨攻撃】: バトルエリアからアタックするとき（rules/xg1/xg1cEffects.ts xg1cOnAttackDeclared）。ミラージュビームで先に1枚取っていれば、その次の1枚。
  const ika = state.players[enemyId].battle.find((c) => isSameCardIdentity(c.cardId, "XG1-045"));
  if (ika && !wingFromRush && state.players[playerId].battle.some((c) => c.instanceId === attacker.instanceId)) {
    out.push({ owner: playerId, from: attackerMirage ? 1 : 0, sourceCardId: "XG1-045", sourceInstanceId: ika.instanceId });
  }
  return out;
}

/**
 * 割り込みの選択を開いたら state（そのアタックはまだ始めない）。開くものがなければ null（そのままアタックを続ける）。
 * やり直しのアタック（attackRevealSwaps が同じアタッカー）では、済んだ数より後の割り込みだけを見る。
 */
export function openAttackRevealSwaps(
  state: GameState,
  action: BattleAction,
  attacker: CardInstance,
  defender: CardInstance,
  wingFromRush: boolean,
): GameState | null {
  const marker = state.attackRevealSwaps;
  const done = marker && marker.attackerInstanceId === action.attackerInstanceId ? marker.done : 0;
  const reveals = attackReveals(state, action.playerId, attacker, defender, wingFromRush);
  const base = marker ? { ...state, attackRevealSwaps: undefined } : state;
  for (let k = done; k < reveals.length; k++) {
    const r = reveals[k]!;
    if (base.players[r.owner].deck.length <= r.from) continue;
    const ctx: Ctx = { playerId: action.playerId, phasePlayerId: action.playerId, sourceCardId: r.sourceCardId, sourceInstanceId: r.sourceInstanceId, action, done: k + 1 };
    const orig: PendingEffectChoice = {
      playerId: r.owner,
      phasePlayerId: action.playerId,
      sourceCardId: r.sourceCardId,
      sourceInstanceId: r.sourceInstanceId,
      effectId: KEY,
      kind: "confirm",
      validInstanceIds: [],
      selectedInstanceIds: [],
      promoMeta: { stepCtx: ctx as unknown as Record<string, unknown> },
    };
    const opened = startDeckTopSwaps(base, orig, 1, KEY, r.from);
    if (opened) return opened;
  }
  return null;
}

/** 割り込みが済んだら、済んだ数を残してアタックをやり直す（断られたらそのまま）。 */
registerDeckRevealStep(KEY, (state: GameState, ctx: Ctx) => {
  if (!rerun) return state;
  const r = rerun({ ...state, attackRevealSwaps: { attackerInstanceId: ctx.action.attackerInstanceId, done: ctx.done } }, ctx.action);
  if (!r.ok || !r.state) return state;
  return r.state.attackRevealSwaps ? { ...r.state, attackRevealSwaps: undefined } : r.state;
});
