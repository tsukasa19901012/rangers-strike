/**
 * 常駐置き場を離れた常駐オペレーションの安全網。
 *
 * 「これが常駐置き場を離れるとき、…」（RK-016/RK-075 ミラーワールドの重ねたカードを手札に、RS-435 アレの撃破、RS-437 白熱する実況の
 * L ユニットの下のウラ向きのカードを捨札に、ほかの9枚の重ねたカードを捨札に）は、新しい常駐を置いて押し出したとき
 * （rules/permanentOperation.ts）だけ発動し、効果で常駐置き場から捨札・手札・山札・パワー・コマンドへ移す約15か所の処理では
 * 発動しなかった（2026-12-17、「常駐置き場のカードはユニットではないけど、処理大丈夫？」で調べて見つかった）。
 * 操作が終わったら、いちばん外側の操作の前後を比べて、常駐置き場から消えた常駐オペレーションについて次を行う。
 * - 「常駐置き場を離れるとき、重ねたカードはすべて手札に加える／捨札になる」: 重ねていたカードがほかの場所にあれば、その先へ移す。
 * - 「常駐置き場を離れるとき」の効果（RS-435・RS-437。rules/legend1/set7NamedEffectsA.ts afterResidentOperationsLeft）をまだ
 *   行っていなければ行う。
 */
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { resolvePlayableCard } from "@rangers-strike/cards";
import { getDefinition } from "../core/catalog";
import { afterResidentOperationsLeft } from "./legend1/set7NamedEffectsA";
import { patchPlayer } from "./playerPatches";
import { stripForZone } from "./rm/rm1Effects";

const PLAYERS: PlayerId[] = ["player1", "player2"];
const ZONES = ["hand", "deck", "discard", "power", "command", "exile", "battle", "rush"] as const;
const STACK_TO_HAND = /これが常駐置き場を離れるとき、重ねたカードはすべて手札に加える/;
const STACK_TO_DISCARD = /これが常駐置き場を離れるとき、重ねたカードはすべて捨札にな[るり]/;

function textOf(state: GameState, cardId: string): string {
  return (getDefinition(state.definitions, cardId)?.text ?? resolvePlayableCard(cardId)?.text ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, "");
}

/**
 * 重ねていたカードを、書かれた行き先（手札／捨札）へ移す。
 * - ほかの場所に単独で置かれていれば、そこから移す（すでに行き先にあれば何もしない）。
 * - 常駐オペレーションごと移されて、その下に重なったまま残っていれば、外して行き先へ移す。
 * - どこにも見つからなければ（移す処理が落としていたら）、行き先へ置く。
 * - 場（ラッシュエリア・バトルエリア）にあるもの、場のユニットの下に重なっているものは、常駐置き場を離れる前に効果で
 *   重なりから出たもの（アークル・置き換えで出したユニット、【凄まじき戦士】で UF の下に重ねたカード）なので動かさない。
 *   2026-12-22: アークルで超変身の上から出したクウガUFが、追加条件で超変身を捨札にした後でまとめて捨札にされ、UF の下に
 *   重ねたカードも消えていた（ユーザー報告 ?s=yMFPMJdU）。
 */
function moveStacked(state: GameState, ownerId: PlayerId, opId: string, stacked: CardInstance[], to: "hand" | "discard"): GameState {
  const ids = new Set(stacked.map((c) => c.instanceId));
  const p = state.players[ownerId];
  const moving = new Map<string, CardInstance>();
  const present = new Set<string>();
  const patch: Partial<Record<(typeof ZONES)[number], CardInstance[]>> = {};
  for (const z of ZONES) {
    const cards = (p[z] ?? []) as CardInstance[];
    const field = z === "battle" || z === "rush";
    let changed = false;
    const kept: CardInstance[] = [];
    for (const c of cards) {
      if (ids.has(c.instanceId)) {
        if (z === to || field) {
          present.add(c.instanceId);
          kept.push(c);
        } else {
          moving.set(c.instanceId, c);
          changed = true;
        }
        continue;
      }
      if (c.instanceId === opId && c.stackedCards?.some((x) => ids.has(x.instanceId))) {
        const { stackedCards: _s, ...rest } = c;
        kept.push(rest as CardInstance);
        changed = true;
        continue;
      }
      // ほかのカードの下に重なっているもの（場のユニットの下に重ね直した等）は、そこにあるので動かさない。
      for (const x of c.stackedCards ?? []) if (ids.has(x.instanceId)) present.add(x.instanceId);
      kept.push(c);
    }
    if (changed) patch[z] = kept;
  }
  for (const c of stacked) {
    if (!moving.has(c.instanceId) && !present.has(c.instanceId)) moving.set(c.instanceId, c);
  }
  if (moving.size === 0 && Object.keys(patch).length === 0) return state;
  const arrivals = [...moving.values()].map(stripForZone);
  return patchPlayer(state, ownerId, (pl) => {
    const merged = { ...pl, ...patch } as typeof pl;
    const power = merged.power ?? [];
    return {
      ...merged,
      damage: Math.min(pl.damage, power.filter((c) => c.faceDown).length),
      [to]: [...(to === "hand" ? merged.hand : merged.discard), ...arrivals],
    };
  });
}

export function settleResidentLeaves(before: GameState, after: GameState): GameState {
  let next = after;
  const done = new Set(after.residentLeaveDone ?? []);
  for (const pid of PLAYERS) {
    const still = new Set(next.players[pid].operation.map((c) => c.instanceId));
    const removed = before.players[pid].operation.filter((op) => !still.has(op.instanceId));
    if (removed.length === 0) continue;
    for (const op of removed) {
      const text = textOf(next, op.cardId);
      const stacked = op.stackedCards ?? [];
      if (stacked.length === 0) continue;
      if (STACK_TO_HAND.test(text)) next = moveStacked(next, pid, op.instanceId, stacked, "hand");
      else if (STACK_TO_DISCARD.test(text)) next = moveStacked(next, pid, op.instanceId, stacked, "discard");
    }
    const pending = removed.filter((op) => !done.has(op.instanceId));
    if (pending.length > 0) next = afterResidentOperationsLeft(next, pid, pending);
  }
  if (next.residentLeaveDone) {
    const { residentLeaveDone: _d, ...rest } = next;
    next = rest as GameState;
  }
  return next;
}
