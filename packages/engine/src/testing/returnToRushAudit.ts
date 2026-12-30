/**
 * 「敵軍Sユニットがバトルエリアからラッシュエリアに戻るたび」（RS-417 冥府神サイクロプス【消滅の緋色】）の見張り。
 *
 * ユニットを戻すカードは20枚以上あり、戻す処理は効果ごとに書かれている。サイクロプスは、スタートフェイズと RS-141 紐男爵で戻ったときしか
 * 発動していなかった（2026-12-30）。そこで、S ユニットが戻った操作を、相手のラッシュエリアにサイクロプス・常駐置き場にカードを足した盤面で
 * もう一度適用し、発動すること、見送れば足さないときと同じ盤面に戻ること、選べばそのユニットが撃破されることを見る。
 */
import { getFullPlayableCardById } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { opponent, windowOpen } from "../core/helpers";
import { getLegalActions } from "../core/legalActions";
import { CYCLOPS_SCARLET_EFFECT_ID } from "../rules/cyclopsScarlet";
import { isReturningOneByOne } from "../rules/legend1/set7NamedEffectsA";
import { isSmallUnitOnField } from "../rules/unitNow";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";

const CYCLOPS: CardInstance = { instanceId: "return-audit~cyclops", cardId: "RS-417" };
const RESIDENT: CardInstance = {
  instanceId: "return-audit~resident",
  cardId: "RS-256",
  stackedCards: Array.from({ length: 6 }, (_, i) => ({ instanceId: `return-audit~s${i}`, cardId: "RS-161", faceDown: true })),
};
const PLANTED = ["RS-417", "RS-256", "RS-161"];

const plant = (s: GameState, pid: PlayerId): GameState => ({
  ...s,
  definitions: { ...s.definitions, ...Object.fromEntries(PLANTED.map((id) => [id, getFullPlayableCardById(id)!])) },
  players: { ...s.players, [pid]: { ...s.players[pid], rush: [...s.players[pid].rush, CYCLOPS], operation: [...s.players[pid].operation, RESIDENT] } },
});

/** 開いている・この後に開く選択の全部。 */
export function openedAndWaiting(s: GameState): PendingEffectChoice[] {
  const out: PendingEffectChoice[] = [];
  const walk = (c: PendingEffectChoice | undefined) => {
    for (; c; c = c.resumeChoice) out.push(c);
  };
  walk(s.pendingEffectChoice);
  for (const t of s.deferredDestroyTriggers ?? []) if (t.kind === "open_choice") walk(t.pending);
  return out;
}

/** この操作でバトルエリアからラッシュエリアに戻った S ユニット。 */
export function returnedSmallUnits(before: GameState, after: GameState): Array<{ owner: PlayerId; card: CardInstance }> {
  // 「3体まで選び、戻す」（RS-444【トロピカルダンス】）は、選び終えたところで戻した全部の誘発が開く。
  if (isReturningOneByOne(after.pendingEffectChoice)) return [];
  const picked = isReturningOneByOne(before.pendingEffectChoice) ? (before.pendingEffectChoice!.set7aMeta?.queue ?? []) : [];
  return (["player1", "player2"] as const).flatMap((owner) => {
    const inRush = new Set(before.players[owner].rush.map((c) => c.instanceId));
    const had = new Set([...before.players[owner].battle.map((c) => c.instanceId).filter((id) => !inRush.has(id)), ...picked]);
    return after.players[owner].rush.filter((c) => had.has(c.instanceId) && isSmallUnitOnField(after, c)).map((card) => ({ owner, card }));
  });
}

const isScarlet = (c: PendingEffectChoice | undefined, unitId?: string): boolean =>
  c?.effectId === CYCLOPS_SCARLET_EFFECT_ID && (!unitId || c.sourceInstanceId === unitId) && !!c.processedInstanceIds?.includes(CYCLOPS.instanceId);

/** 待っている選択の印・テストの見張り用の印など、進み具合ではないもの。 */
const NOT_PROGRESS = new Set(["waitingFrom", "refreshOnOpen", "endTurnReturnPlayerId", "turnStartedBy", "pendingBattleToRushPhasePlayerId", "effectStack", "hasReturnedBattleThisStart"]);
/** スタートフェイズの戻しがまだ残っているか（残りが戻せないユニットだけなら済んでいる。rules/startPhase.ts）。 */
const canStillReturn = (s: GameState): boolean => !windowOpen(s) && getLegalActions(s).some((a) => a.type === "return_all_battle_to_rush");

/** 足したカードを除いた、ゲームの進み具合（サイクロプスを見送ったあとが、足さないときと同じかを比べる）。 */
function progress(s: GameState): string {
  const { definitions: _d, log: _l, rngState: _r, boardHistory: _b, ...rest } = s as GameState & { boardHistory?: unknown };
  return JSON.stringify(rest, (key, value) => {
    if (NOT_PROGRESS.has(key)) return undefined;
    // 選択が開いている間は待つ処理（rules/operationCounters.ts）。開いた順で、いつ済むかだけが違う。
    if (key === "battleDestroyFx" && s.pendingEffectChoice) return undefined;
    if (!Array.isArray(value)) return value;
    const kept = value.filter((c) => !(typeof c === "string" && c.includes("return-audit~")) && !(c && typeof c === "object" && String((c as CardInstance).instanceId ?? "").startsWith("return-audit~")));
    return kept.length > 0 ? kept : undefined;
  });
}

export function returnToRushProblems(before: GameState, action: GameAction, after: GameState, onReturn?: (unit: CardInstance, planted: GameState) => void): string[] {
  const problems: string[] = [];
  for (const { owner, card } of returnedSmallUnits(before, after)) {
    const r = applyAction(plant(before, opponent(owner)), action);
    // 足した盤面では、先に戻った別のユニットの選択で止まり、まだ戻っていないことがある。
    if (!r.ok || !r.state.players[owner].rush.some((c) => c.instanceId === card.instanceId)) continue;
    onReturn?.(card, r.state);
    const opened =
      openedAndWaiting(r.state).some((c) => isScarlet(c, card.instanceId)) ||
      // スタートフェイズの戻しは、1体ずつ順に解決する（rules/startPhase.ts）。
      (r.state.pendingBattleToRushQueue ?? []).some((e) => e.startsWith(`cyclops_scarlet::${CYCLOPS.instanceId}::`) && e.endsWith(`::${card.instanceId}`));
    if (!opened) {
      problems.push(`${owner} の ${card.cardId} が戻ったのに、敵軍の冥府神サイクロプスが発動しない`);
      continue;
    }
    const choice = r.state.pendingEffectChoice;
    if (!choice || !isScarlet(choice, card.instanceId)) continue;
    // 重ねたカードを1枚捨札にすれば、そのユニットを撃破する（レジスト・チェイス等の窓が開くこともある）。
    const picked = applyAction(r.state, { type: "resolve_effect_choice", playerId: choice.playerId, instanceId: "return-audit~s0" });
    if (!picked.ok) problems.push(`${card.cardId} に発動した冥府神サイクロプスで、常駐に重ねたカードを選べない: ${picked.error}`);
    else if (picked.state.players[owner].rush.some((c) => c.instanceId === card.instanceId) && !windowOpen(picked.state) && !stays(before, card)) {
      problems.push(`冥府神サイクロプスで常駐置き場のカードを捨札にしても、戻った ${card.cardId} が撃破されない`);
    }
    // 見送れば、サイクロプスがいないときと同じように進む（戻した効果の残り・ターンの終わりの続きが落ちない）。
    let s = r.state;
    for (let i = 0; i < 20 && isScarlet(s.pendingEffectChoice); i++) {
      const skipped = applyAction(s, { type: "skip_effect_choice", playerId: s.pendingEffectChoice!.playerId });
      if (!skipped.ok) {
        problems.push(`冥府神サイクロプスを見送れない: ${skipped.error}`);
        break;
      }
      s = skipped.state;
    }
    // スタートフェイズの戻しは、発動した所で止まる。解決したら、残りのユニットも戻す（もう一度同じ操作。1体だけを戻す操作なら残りは戻さない）。
    for (let i = 0; action.type === "return_all_battle_to_rush" && !action.instanceId && i < 10 && s.phase === "start" && !windowOpen(s) && !s.players[owner].hasReturnedBattleThisStart; i++) {
      let next = applyAction(s, { type: "return_all_battle_to_rush", playerId: owner });
      while (next.ok && isScarlet(next.state.pendingEffectChoice)) next = applyAction(next.state, { type: "skip_effect_choice", playerId: next.state.pendingEffectChoice!.playerId });
      if (!next.ok) break;
      s = next.state;
    }
    // 「ターンを終えるとき」の確認のあと、ターンを渡すのが次の操作になる効果がある（RK-095）。そこまで進めて比べる。
    const end = after.turn < s.turn && after.phase === "end" && !windowOpen(after) ? getLegalActions(after).find((a) => a.type === "end_phase") : undefined;
    const plain = end ? applyAction(after, end) : undefined;
    const expected = plain?.ok ? plain.state : after;
    // 効果の循環で優先する側を選んである盤面（RS-558 と XG6-053 のサイズ等）は、2体の間でサイクロプスを解決すると循環がほどけるので比べない。
    if (before.loopPriority) continue;
    if (canStillReturn(s) !== canStillReturn(expected)) problems.push(`${card.cardId} が戻り、敵軍の冥府神サイクロプスを見送ると、残りのユニットを戻す所がいないときと違う`);
    if (progress(s) !== progress(expected)) problems.push(`${firstDifference(progress(s), progress(expected))} ${card.cardId} が戻り、敵軍の冥府神サイクロプスを見送ると、いないときと違う盤面になる（${action.type}）`);
  }
  return problems;
}

/** 撃破されても場に留まる（SK-004 等の「その場に留める」を持つ・重ねたカードが守る）ユニットは、撃破の結果を見ない。 */
const stays = (s: GameState, card: CardInstance): boolean => /留める|留まる/.test([card.cardId, ...(card.stackedCards ?? []).map((c) => c.cardId)].map((id) => s.definitions[id]?.text ?? "").join());

function firstDifference(a: string, b: string): string {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `「…${a.slice(Math.max(0, i - 60), i + 80)}」と「…${b.slice(Math.max(0, i - 60), i + 80)}」`;
}
