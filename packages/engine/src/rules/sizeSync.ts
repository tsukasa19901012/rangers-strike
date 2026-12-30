/**
 * 条件つきで「Lユニット」「Mユニット」になる継続効果のサイズを、行動の後（core/applyAction.ts の後処理）に場のカードの
 * sizeOverride に合わせる（XG6-053 仮面ライダーアークの※・XG2-029【災魔ツリー】と同じやり方）。
 *
 * サイズの判定の多く（isSmallUnit・unitOnlySize・unitSizeOf: M ユニットの追加条件の「自軍Sユニット」、RS-516 アースフォースの
 * 「SPが空欄のSユニット」、効果の「Sユニットを選ぶ」等）は印刷サイズと sizeOverride しか見ない。2026-12-10 報告: L ユニットに
 * なっている RS-558 ガンマジンが S ユニットとして選べた。
 *
 * 合わせるもの:
 * - 「※自分か相手のLユニットがあれば、これはLユニットになる」（RS-420 大剣人ズバーン・RS-454 ニンジャマン・RS-558 ガンマジン・
 *   RS-672 ゴローダーGT・XG3-003 ラジエッカーロボ）。同じ種類の能力で L になったユニットどうしは支え合わない（atwiki/page-799 コメント）。
 * - RS-539 ギョダーイ【再生巨大化能力】で L ユニットになっている「怪人」（atwiki/page-1164）。
 * - RS-527 バルジオン【反バイオ粒子砲】「これにライドしているユニットは「Lユニット」になり」（atwiki/page-1156）。
 * - XG3-029 魔導騎士ウルザード ※「自軍Mビークルがあれば、これはMユニットになり」（RK-013 Jパワーとの優先の選択がある場合は
 *   rules/xg3/xg3bEffects.ts が合わせるので触らない）。
 *
 * 付けたものには sizeFromSync を立て、条件が崩れたら・場を離れたら（山札・手札等では印刷どおりのカード: atwiki/page-1186 Q4）外す。
 * ほかの効果の sizeOverride（RK-154 の S、アーク・災魔ツリーの L 等）には触らない。
 */
import { isSameCardIdentity } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId, PlayerState } from "../types/game";
import { effectiveBp, getDefinition, unitSizeOf } from "../core/catalog";
import { zubaanIsLarge } from "./legend1/set6NamedEffectsB";
import { hasBecomesLAbility, regenGiantLarge } from "./legend1/set8NamedEffectsB";
import { ridingVehicleCardId } from "./legend1/set8NamedEffectsA";
import { urzardJPowerConflict, xg3SizeNow } from "./xg3/xg3Fields";
import { xg6ArkCouldBeLarge } from "./xg6/xg6Fields";
import { ARK_LARGE_CHOICE_KEY, loopWinner } from "./loopPriority";

type Size = "S" | "M" | "L";

/** 条件つきの継続効果で決まるいまのサイズ（なければ undefined = 印刷どおり）。 */
function syncedSize(state: GameState, ownerId: PlayerId, card: CardInstance, regenPresent: boolean): Size | undefined {
  if (getDefinition(state.definitions, card.cardId)?.type !== "unit") return undefined;
  const printed: CardInstance = { ...card, sizeOverride: undefined, sizeFromSync: undefined };
  // 重ねた J パワー等で L のもの（core/catalog.ts instanceSizeOverride）はそのまま。
  if (unitSizeOf(state.definitions, printed) === "L") return undefined;
  if (!urzardJPowerConflict(state, printed) && xg3SizeNow(state, printed) === "M") return "M";
  if (hasBecomesLAbility(state, card.cardId) && zubaanIsLarge(state, printed)) return "L";
  if (largeByRide(state, ownerId, card)) return "L";
  if (regenPresent && regenGiantLarge(state, ownerId, printed)) return "L";
  return undefined;
}

/** ライドしているユニットを「Lユニット」にするビークル（RS-527 バルジオン【反バイオ粒子砲】）。 */
const LARGE_RIDE_VEHICLE = "RS-527";

/** ライドしているビークルの効果で L ユニットになっているか（XG6-053・XG2-029 は自分の後処理から見る）。 */
export function largeByRide(state: Pick<GameState, "players">, ownerId: PlayerId, card: CardInstance): boolean {
  return ridingVehicleCardId(state, ownerId, card) === LARGE_RIDE_VEHICLE;
}

/**
 * rider が vehicleInstanceId のビークルにライドした（undefined ならライドオフした）ときのカード。サイズもその時点のものにする。
 *
 * ライドするかどうかはユニットをバトルエリアに出す前に決まるので、出られるかの判定はライドした状態のサイズで行う
 * （atwiki/page-1156 Q2: DA の S ユニットはバルジオンにライドすると L ユニットになり、龍星王の【飛竜棍・大風車】の対象から外れて出られる。
 * page-576 カード評価: ヘルサターン総統の「ホールドしなければ出られない」も同じ）。2026-12-29 報告（?s=KNFJqY3M）: サイズを行動の後にだけ
 * 合わせていたので、バルジオンにライドして出るときもコマンドのホールドを求めていた。
 */
export function withRide(state: Pick<GameState, "players">, ownerId: PlayerId, rider: CardInstance, vehicleInstanceId: string | undefined): CardInstance {
  const { mountedOnInstanceId: _old, ...walking } = rider;
  const p = state.players[ownerId];
  const vehicle = vehicleInstanceId === undefined ? undefined : [...p.rush, ...p.battle].find((c) => c.instanceId === vehicleInstanceId);
  const next: CardInstance = vehicleInstanceId === undefined ? walking : { ...walking, mountedOnInstanceId: vehicleInstanceId };
  if (vehicle?.cardId === LARGE_RIDE_VEHICLE) {
    // アーク・サラマンデスは自分の後処理（sizeFromSync を付けない）でサイズを合わせる。
    if (managed(next)) return withSize(next, "L");
    return next.sizeOverride === undefined ? { ...next, sizeOverride: "L" } : next;
  }
  // バルジオンから降りた（乗り換えた）: 付けていた L を外す。ほかの条件でまだ L かどうかは後処理が決める。
  if (next.sizeOverride === "L" && largeByRide(state, ownerId, rider)) return withSize(next, undefined);
  return next;
}

function withSize(card: CardInstance, size: Size | undefined): CardInstance {
  const { sizeOverride: _size, sizeFromSync: _flag, ...rest } = card;
  return size ? { ...rest, sizeOverride: size, sizeFromSync: true } : (rest as CardInstance);
}

/** この後処理が管理するカードか（ほかの効果の sizeOverride を持たない）。 */
function managed(card: CardInstance): boolean {
  if (card.sizeOverride !== undefined && !card.sizeFromSync) return false;
  return !isSameCardIdentity(card.cardId, "XG6-053") && !isSameCardIdentity(card.cardId, "XG2-029");
}

const regenMemo = new WeakMap<object, Map<string, boolean>>();

/** 【再生巨大化能力】の文言を持つカードか（行動のたびに場のカードを見るので、定義表ごとにカード ID で覚える）。 */
function hasRegenGiantText(state: GameState, cardId: string): boolean {
  let memo = regenMemo.get(state.definitions);
  if (!memo) regenMemo.set(state.definitions, (memo = new Map()));
  let hit = memo.get(cardId);
  if (hit === undefined) {
    hit = /本来の特徴に「[^」]+」を持つ自軍ユニットは、自軍捨札に同じカード名のユニットカードがあれば/.test(getDefinition(state.definitions, cardId)?.text ?? "");
    memo.set(cardId, hit);
  }
  return hit;
}

/** midAction: 行動の途中で呼ぶとき。場を離れたカードの記録は、「撃破したユニットがLユニットだったなら」等が見るので行動の終わりまで残す。 */
export function syncConditionalSizes(state: GameState, midAction = false): GameState {
  let next = state;
  for (const pid of ["player1", "player2"] as const) {
    const player = next.players[pid];
    const regenPresent = [...player.rush, ...player.battle].some((c) => hasRegenGiantText(next, c.cardId));
    let patched: PlayerState | undefined;
    for (const zone of ["rush", "battle"] as const) {
      const cards = player[zone];
      let changed = false;
      const out = cards.map((c) => {
        if (!managed(c)) return c;
        const want = syncedSize(next, pid, c, regenPresent);
        const have = c.sizeFromSync ? c.sizeOverride : undefined;
        if (want === have) return c;
        changed = true;
        return withSize(c, want);
      });
      if (changed) patched = { ...(patched ?? player), [zone]: out };
    }
    for (const zone of midAction ? [] : (["hand", "deck", "discard", "power", "command"] as const)) {
      if (!player[zone].some((c) => c.sizeFromSync)) continue;
      patched = { ...(patched ?? player), [zone]: player[zone].map((c) => (c.sizeFromSync ? withSize(c, undefined) : c)) };
    }
    if (patched) next = { ...next, players: { ...next.players, [pid]: patched } };
  }
  return next;
}

/** 両軍の場のユニットの1体の sizeOverride を変える（undefined なら外す）。 */
function withFieldSize(state: GameState, ownerId: PlayerId, instanceId: string, size: "L" | undefined): { state: GameState; card?: CardInstance } {
  let card: CardInstance | undefined;
  const p = state.players[ownerId];
  const patch = (cards: CardInstance[]) =>
    cards.map((c) => {
      if (c.instanceId !== instanceId) return c;
      card = { ...c, sizeOverride: size };
      return card;
    });
  const player = { ...p, rush: patch(p.rush), battle: patch(p.battle) };
  return { state: { ...state, players: { ...state.players, [ownerId]: player } }, card };
}

function fieldUnitsNamed(state: GameState, cardId: string): Array<{ ownerId: PlayerId; card: CardInstance }> {
  return (["player1", "player2"] as const).flatMap((ownerId) => {
    const p = state.players[ownerId];
    return [...p.battle, ...p.rush].filter((c) => isSameCardIdentity(c.cardId, cardId)).map((card) => ({ ownerId, card }));
  });
}

/**
 * XG6-053 仮面ライダーアーク「※これ以外のユニットがSユニットだけなら、これはLユニットになり」のサイズを合わせる。
 *
 * 2体以上が同時に条件を満たしたら、どれを L ユニットにするかをターンプレイヤーが選ぶ（atwiki/page-2308 Q1「まず、ターンプレイヤーの任意の選択で
 * 1体目の…テキストを解決します。この時点で、場にはLユニットがあるので、2体目以降の…はSユニットのままになります」）。もう L ユニットになっている
 * アークがいるところに2体目が出たときは、1体目の L ユニットがあるので選ばない。選ぶまで（ほかの選択を待っている間など）は先に並んでいるほうを
 * L ユニットにしておき、選ぶ組を state.arkLargeChoice に残す（選択は rules/loopPriority.ts。core/applyAction.ts の後処理で開く）。
 */
export function syncArkSizes(state: GameState): GameState {
  const arks = fieldUnitsNamed(state, "XG6-053");
  if (arks.length === 0) return state.arkLargeChoice ? withoutArkChoice(state) : state;
  const rideLarge = new Set(arks.filter(({ ownerId, card }) => largeByRide(state, ownerId, card)).map(({ card }) => card.instanceId));
  const able = arks.filter(({ card }) => !rideLarge.has(card.instanceId) && xg6ArkCouldBeLarge(state, card, (c) => rideLarge.has(c.instanceId))).map(({ card }) => card);
  const chosen = state.arkLargeChoice && able.find((c) => c.instanceId === loopWinner(state, ARK_LARGE_CHOICE_KEY));
  const holder = able.find((c) => c.sizeOverride === "L");
  const large = chosen ?? holder ?? able[0];
  // 選ぶ組が残っている間（まだ選んでいない）と、L ユニットのアークがいないところで2体以上が同時に条件を満たしたときに、選ばせる。
  const undecided = able.length >= 2 && !chosen && (state.arkLargeChoice !== undefined || !holder) ? able.map((c) => c.instanceId) : undefined;
  let next = state;
  for (const { ownerId, card } of arks) {
    const want = rideLarge.has(card.instanceId) || card.instanceId === large?.instanceId;
    if (want && card.sizeOverride !== "L") next = withFieldSize(next, ownerId, card.instanceId, "L").state;
    else if (!want && card.sizeOverride === "L") next = withFieldSize(next, ownerId, card.instanceId, undefined).state;
  }
  if (!undecided) return next.arkLargeChoice ? withoutArkChoice(next) : next;
  return undecided.join() === next.arkLargeChoice?.join() ? next : { ...next, arkLargeChoice: undecided };
}

function withoutArkChoice(state: GameState): GameState {
  const { arkLargeChoice: _choice, ...rest } = state;
  return rest;
}

/** XG2-029 幽魔王サラマンデスの S ユニットとしての BP と L ユニットとしての BP。 */
export function saimaTreeBps(state: GameState, ownerId: PlayerId, instanceId: string): { asS: number; asL: number } | undefined {
  const s = withFieldSize(state, ownerId, instanceId, undefined);
  const l = withFieldSize(state, ownerId, instanceId, "L");
  if (!s.card || !l.card) return undefined;
  return { asS: effectiveBp(s.state, ownerId, s.card), asL: effectiveBp(l.state, ownerId, l.card) };
}

export const saimaTrees = (state: GameState) => fieldUnitsNamed(state, "XG2-029");

/** XG2-029【災魔ツリー】「BP8000以上のとき、Lユニットになり」のサイズを合わせる（ループの扱いは rules/xg2/xg2bEffects.ts）。 */
export function syncSaimaTreeSizes(state: GameState): GameState {
  let next = state;
  for (const { ownerId, card } of saimaTrees(state)) {
    const bps = saimaTreeBps(next, ownerId, card.instanceId);
    if (!bps) continue;
    // バルジオンにライドしている間は BP によらず L ユニット。
    const large = largeByRide(next, ownerId, card) || (bps.asS >= 8000 && bps.asL >= 8000);
    if (large && card.sizeOverride !== "L") next = withFieldSize(next, ownerId, card.instanceId, "L").state;
    else if (!large && card.sizeOverride === "L") next = withFieldSize(next, ownerId, card.instanceId, undefined).state;
  }
  return next;
}

/**
 * 条件・ライドで決まるサイズをすべて、いまの盤面に合わせる。変わらなければ同じ state を返す。
 *
 * サイズは場のカードに書いておくので、同じ行動の中で条件が変わったあと（ユニットが出た・離れた・ライドした）に、サイズを見る効果を
 * 処理する前に呼ぶ。行動の終わりの後処理だけでは、その間の効果が変わる前のサイズを見る（2026-12-29 報告 ?s=KNFJqY3M の横展開）。
 */
export function settleUnitSizes(state: GameState): GameState {
  return syncArkSizes(syncConditionalSizes(syncSaimaTreeSizes(state), true));
}

/** unit をビークルにライドさせて出すときの盤面とカード（出られるか・何をホールドするかの判定に使う）。盤面のほうもライドした状態にする。 */
export function rideEntryView(state: GameState, ownerId: PlayerId, unit: CardInstance, vehicleInstanceId: string): { state: GameState; unit: CardInstance } {
  const p = state.players[ownerId];
  const riding = withRide(state, ownerId, unit, vehicleInstanceId);
  const swap = (cards: CardInstance[]) => cards.map((c) => (c.instanceId === unit.instanceId ? riding : c));
  const next = settleUnitSizes({ ...state, players: { ...state.players, [ownerId]: { ...p, rush: swap(p.rush), battle: swap(p.battle) } } });
  const q = next.players[ownerId];
  return { state: next, unit: [...q.rush, ...q.battle].find((c) => c.instanceId === unit.instanceId) ?? riding };
}
