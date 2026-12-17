/**
 * 場（バトル・ラッシュエリア）を離れたのに「ユニットでなくなった」イベントを出さなかったユニットの安全網。
 *
 * ルール: 「ユニットで無くなるのはエリアを離れる時全てを指す。」（2026-12-15 ユーザー裁定）
 * 効果で手札・山札・パワー・コマンド・除外・オペレーションへ移す処理の多くは、離場の共通処理（rules/operationCounters.ts
 * tryLeaveField）を通らず、カードを直接動かしていた（2026-12-17 全テストに検出を入れて約45種類の効果で見つかった）。
 * 操作が終わったら、いちばん外側の操作の前後を比べて、イベントを出さずに場を離れたユニットを次のように扱う。
 * - 「ユニットでなくなるとき、その場に留まる」効果（XG2-042 ディケイドCF の※・SK-004 クウガUF【凄まじき戦士】等）が使えるなら、
 *   場に戻して離場の共通処理に並べ直す（留まるかを選べる。見送れば同じ先へ移る）。
 * - そうでなければ、離れたあとの「ユニットでなくなった」イベントを出す（RS-580 ン・マの※等が発動する）。
 * コストとして場を離れたもの（起動効果の「このユニットを捨札にして」）は、留まればコストを払えないので並べ直さない。
 */
import type { CardInstance, GameState, PendingLeave, PlayerId } from "../types/game";
import { emitUnitLeftZoneAndResolve } from "../events/emitUnitLeftZone";
import { drainQueuedFieldLeaves } from "./fieldLeaveQueue";
import { silentFieldLeaves, type SilentLeave } from "./leaveAudit";
import { openUnitStayOnHandReturn } from "./operationCounters";
import { patchPlayer } from "./playerPatches";
import { applyXg2AfterUnitLeft } from "./xg2/xg2Core";

const PLAYERS: PlayerId[] = ["player1", "player2"];
const NON_FIELD = ["hand", "deck", "discard", "power", "command", "operation", "exile"] as const;

/** 離れた先（今の state で見たゾーン）を、離場の共通処理の行き先に直す。並べ直せない先なら null。 */
function leaveTarget(after: GameState, left: SilentLeave): Pick<PendingLeave, "toZone" | "powerDamage"> | null {
  const owner = after.players[left.owner];
  switch (left.toZone) {
    case "hand":
    case "discard":
    case "command":
    case "exile":
      return { toZone: left.toZone };
    case "power": {
      const card = owner.power.find((c) => c.instanceId === left.instanceId);
      return card?.faceDown ? { toZone: "power", powerDamage: true } : { toZone: "power" };
    }
    case "deck":
      return { toZone: owner.deck[0]?.instanceId === left.instanceId ? "deck_top" : "deck_bottom" };
    default:
      return null;
  }
}

function idsOf(card: CardInstance): string[] {
  return [card.instanceId, ...(card.stackedCards ?? []).flatMap(idsOf)];
}

/** before にあった場のユニットを、元の位置・重ねたカード・ライドのまま場に戻す（移した先からは取り除く）。 */
function restoreToField(before: GameState, after: GameState, left: SilentLeave): GameState {
  const card = before.players[left.owner][left.fromZone].find((c) => c.instanceId === left.instanceId)!;
  const index = before.players[left.owner][left.fromZone].indexOf(card);
  const ids = new Set(idsOf(card));
  let next = after;
  for (const pid of PLAYERS) {
    next = patchPlayer(next, pid, (p) => {
      const patch: Partial<typeof p> = {};
      for (const z of NON_FIELD) {
        const cards = (p[z] ?? []) as CardInstance[];
        if (cards.some((c) => ids.has(c.instanceId))) (patch as Record<string, CardInstance[]>)[z] = cards.filter((c) => !ids.has(c.instanceId));
      }
      return { ...p, ...patch };
    });
  }
  // これに乗っていた（mountedOnInstanceId がこれを指していた）カードは、場に残っていればライドを戻す。
  const mountedBefore = new Set(
    PLAYERS.flatMap((pid) => [...before.players[pid].battle, ...before.players[pid].rush])
      .filter((c) => c.mountedOnInstanceId === left.instanceId)
      .map((c) => c.instanceId),
  );
  for (const pid of PLAYERS) {
    next = patchPlayer(next, pid, (p) => {
      const remount = (cards: CardInstance[]) => cards.map((c) => (mountedBefore.has(c.instanceId) ? { ...c, mountedOnInstanceId: left.instanceId } : c));
      return { ...p, battle: remount(p.battle), rush: remount(p.rush) };
    });
  }
  return patchPlayer(next, left.owner, (p) => {
    const zone = [...p[left.fromZone]];
    zone.splice(Math.min(index, zone.length), 0, card);
    return { ...p, [left.fromZone]: zone };
  });
}

function emitAfterTheFact(before: GameState, next: GameState, left: SilentLeave, phasePlayerId: PlayerId): GameState {
  const card = before.players[left.owner][left.fromZone].find((c) => c.instanceId === left.instanceId)!;
  const toZone = left.toZone;
  const emitted = emitUnitLeftZoneAndResolve(next, {
    ownerPlayerId: left.owner,
    instanceId: left.instanceId,
    cardId: left.cardId,
    fromZone: left.fromZone,
    toZone: toZone as Parameters<typeof emitUnitLeftZoneAndResolve>[1]["toZone"],
    phasePlayerId,
    destroyed: false,
  });
  const settled = applyXg2AfterUnitLeft(emitted.state, { ownerPlayerId: left.owner, card, phasePlayerId });
  return { ...settled, log: [...settled.log, ...emitted.logs] };
}

/**
 * before（いちばん外側の操作の前）→ after の間にイベントを出さずに場を離れたユニットを処理する。emitted はこの操作で離場のイベントを
 * 出したカード。costLeave はコストとして場を離れる操作（留まる効果は出さない）。
 */
export function settleMissedFieldLeaves(
  before: GameState,
  after: GameState,
  emitted: ReadonlySet<string>,
  phasePlayerId: PlayerId,
  costLeave: boolean,
): GameState {
  if (after.winner) return after;
  const missed = silentFieldLeaves(before, after, emitted);
  if (missed.length === 0) return after;
  let next = after;
  const requeue: PendingLeave[] = [];
  for (const left of missed) {
    // どこにも見当たらない（トークン等が消えた）ものは扱わない。
    if (left.toZone === "gone") continue;
    // この操作が、そのユニットの留まる効果などの選択を見送ったもの（見送ってから直接動かした）なら、もう一度は聞かない。
    const declinedHere = before.pendingEffectChoice?.sourceInstanceId === left.instanceId;
    const target = costLeave || declinedHere ? null : leaveTarget(next, left);
    if (target) {
      const restored = restoreToField(before, next, left);
      const intent: PendingLeave = {
        ownerPlayerId: left.owner,
        instanceId: left.instanceId,
        fromZone: left.fromZone,
        leavingCardId: left.cardId,
        phasePlayerId,
        notDestruction: true,
        skipRegister: true,
        waitForIdle: true,
        ...target,
      };
      if (openUnitStayOnHandReturn({ ...restored, pendingEffectChoice: undefined }, intent)) {
        next = restored;
        requeue.push(intent);
        continue;
      }
    }
    next = emitAfterTheFact(before, next, left, phasePlayerId);
  }
  if (requeue.length === 0) return next;
  return drainQueuedFieldLeaves({ ...withoutRestoredIds(next, requeue), queuedFieldLeaves: [...(next.queuedFieldLeaves ?? []), ...requeue] });
}

/**
 * 場に戻したユニットを、移したあとの状態で作られた開いている選択の候補から外す。
 * 例: RS-565 轟雷旋風神【ローリングサンダーハリケーン】の「相手は手札から1枚選び山札に戻す」で、場に戻した XG2-042 が手札のカードとして候補に残っていた。
 * 留まる効果の選択は、開いている選択が済んでから開く（離場の順番待ち、rules/fieldLeaveQueue.ts）。
 */
function withoutRestoredIds(state: GameState, restored: readonly PendingLeave[]): GameState {
  const choice = state.pendingEffectChoice;
  if (!choice?.validInstanceIds?.length) return state;
  const ids = new Set<string>();
  for (const r of restored) {
    ids.add(r.instanceId);
    const card = [...state.players[r.ownerPlayerId].battle, ...state.players[r.ownerPlayerId].rush].find((c) => c.instanceId === r.instanceId);
    for (const c of card?.stackedCards ?? []) ids.add(c.instanceId);
  }
  const kept = choice.validInstanceIds.filter((id) => !ids.has(id));
  if (kept.length === choice.validInstanceIds.length || kept.length === 0) return state;
  return { ...state, pendingEffectChoice: { ...choice, validInstanceIds: kept } };
}
