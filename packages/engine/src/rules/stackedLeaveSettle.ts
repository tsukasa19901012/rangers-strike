/**
 * 「重ねたユニットがユニットでなくなるとき、このカードは捨札になる」（RK-013 Jパワー等）・「…持ち主の手札に戻す」（XG4-006 ドラゴンアーマー）
 * を、場を離れる手段によらず確実に処理する（ユーザー裁定 2026-12-15「ユニットで無くなるのはエリアを離れる時全てを指す。」）。
 *
 * それぞれのカードの後処理は「場以外のゾーンのカードの下に残っている重なり」を外していたが、ゲームから除外する効果の一部は
 * 除外したカードの下に重なりを残し、コマンドゾーンやパワーゾーンに置く効果の一部は重なりを先に捨札にしてしまう。
 * applyAction の前後を比べ、前は場のユニットの下にあり、ユニットが場を離れたカードを、決められた置き場に置き直す。
 */
import { isSameCardIdentity } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { updatePlayer } from "../core/helpers";
import { isStackedUnderUnitOperation } from "./rk/rk1Features";
import { isStackOntoLargeCard } from "./stackOntoLargeGrants";

type Dest = "discard" | "hand";

/** ユニットでなくなったときの置き場。対象外は null（RS-350 暗黒の鎧はパワーゾーンにダメージとして置く別の処理）。 */
function destinationOf(card: Pick<CardInstance, "cardId" | "faceDown">): Dest | null {
  const cardId = card.cardId;
  if (isSameCardIdentity(cardId, "XG4-006")) return "hand";
  // XG2-068 リュウタロス【憑依】（オモテ向きに重ねたもの。rules/xg2/xg2dEffects.ts）。
  if (isSameCardIdentity(cardId, "XG2-068")) return card.faceDown ? null : "discard";
  if (isSameCardIdentity(cardId, "RS-350")) return null;
  if (isStackedUnderUnitOperation(cardId) || isStackOntoLargeCard(cardId)) return "discard";
  return null;
}

const ZONES = ["hand", "deck", "discard", "power", "command", "operation", "exile", "rush", "battle"] as const;

function onField(state: GameState, ownerId: PlayerId, instanceId: string): boolean {
  const p = state.players[ownerId];
  return [...p.rush, ...p.battle].some((c) => c.instanceId === instanceId);
}

/** カードをいまの置き場から取り除く（直接あるか、どこかのカードの下に重なっている）。どこにあったか返す。 */
function take(state: GameState, instanceId: string): { state: GameState; at: "direct" | "stacked" | null; zone?: string; ownerId?: PlayerId } {
  for (const pid of ["player1", "player2"] as const) {
    const p = state.players[pid];
    for (const zone of ZONES) {
      const cards = (p[zone] ?? []) as CardInstance[];
      if (cards.some((c) => c.instanceId === instanceId)) {
        return { state: { ...state, ...updatePlayer(state, pid, { ...p, [zone]: cards.filter((c) => c.instanceId !== instanceId) }) }, at: "direct", zone, ownerId: pid };
      }
      if (cards.some((c) => c.stackedCards?.some((s) => s.instanceId === instanceId))) {
        // 場のユニットの下にまだあるなら（同じカードが別のユニットに重なり直した等）触らない。
        if (zone === "rush" || zone === "battle") return { state, at: null };
        const patched = cards.map((c) => {
          const rest = (c.stackedCards ?? []).filter((s) => s.instanceId !== instanceId);
          if (rest.length === (c.stackedCards ?? []).length) return c;
          const { stackedCards: _s, ...base } = c;
          return rest.length > 0 ? { ...base, stackedCards: rest } : (base as CardInstance);
        });
        return { state: { ...state, ...updatePlayer(state, pid, { ...p, [zone]: patched }) }, at: "stacked", zone, ownerId: pid };
      }
    }
  }
  return { state, at: null };
}

export function settleStackedOnUnitLeft(before: GameState, after: GameState): GameState {
  let next = after;
  for (const ownerId of ["player1", "player2"] as const) {
    for (const host of [...before.players[ownerId].rush, ...before.players[ownerId].battle]) {
      const mine = (host.stackedCards ?? []).filter((s) => destinationOf(s) !== null);
      if (mine.length === 0 || onField(next, ownerId, host.instanceId)) continue;
      for (const card of mine) {
        const dest = destinationOf(card)!;
        const found = take(next, card.instanceId);
        // もう決められた置き場にある（それぞれの後処理が済んでいる）か、場のユニットの下にあるなら、そのまま。
        if (found.at === "direct" && found.zone === dest) continue;
        if (found.at === null && instanceAnywhere(next, card.instanceId)) continue;
        // 別の置き場に直接ある（捨札になったが手札に戻すべき等）か、場以外のカードの下にある、またはどこにもない。
        if (found.at === "direct" && found.zone !== "discard") continue; // 捨札以外へ別の効果で動いたものは触らない
        const owner = found.state.players[ownerId];
        const placed: CardInstance = { instanceId: card.instanceId, cardId: card.cardId };
        next = { ...found.state, ...updatePlayer(found.state, ownerId, { ...owner, [dest]: [...owner[dest], placed] }) };
      }
    }
  }
  return next;
}

function instanceAnywhere(state: GameState, instanceId: string): boolean {
  const contains = (cards: CardInstance[] | undefined): boolean => !!cards?.some((c) => c.instanceId === instanceId || contains(c.stackedCards));
  return (["player1", "player2"] as const).some((pid) => ZONES.some((z) => contains(state.players[pid][z] as CardInstance[] | undefined)));
}

const OFF_FIELD = ["hand", "deck", "discard", "power", "command", "exile", "commander"] as const;

/**
 * 場以外（手札・山札・捨札・パワー・コマンド・除外）に移ったカードの下に残った重なりを外す（いちばん外側の操作の最後）。
 * 外したカードがほかの場所にあれば（それぞれの後処理がもう置いていれば）そのまま消し、どこにもなければ持ち主の捨札に置く。
 * 2026-12-22: 効果で撃破された重なりのあるユニット（RS-338 の下のリュウタロス・巨大邪神14 の下のカード等）が、捨札で下に重なりを
 * 持ったまま残り、同じカードが捨札にも置かれて2か所にあった（sweep の網羅テスト client-core/src/sweep/stackAllCards.test.ts）。
 */
export function settleOffFieldStacks(state: GameState): GameState {
  let found = false;
  for (const pid of ["player1", "player2"] as const) {
    for (const z of OFF_FIELD) if (((state.players[pid][z] ?? []) as CardInstance[]).some((c) => c.stackedCards?.length)) found = true;
  }
  if (!found) return state;
  const present = new Set<string>();
  const mark = (c: CardInstance, deep: boolean) => {
    present.add(c.instanceId);
    if (deep) for (const x of c.stackedCards ?? []) mark(x, true);
  };
  for (const pid of ["player1", "player2"] as const) {
    const p = state.players[pid];
    for (const c of [...p.rush, ...p.battle, ...p.operation]) mark(c, true);
    for (const z of OFF_FIELD) for (const c of (p[z] ?? []) as CardInstance[]) mark(c, false);
  }
  let next = state;
  for (const pid of ["player1", "player2"] as const) {
    const p = next.players[pid];
    const orphans: CardInstance[] = [];
    const patch: Partial<Record<(typeof OFF_FIELD)[number], CardInstance[]>> = {};
    for (const z of OFF_FIELD) {
      const cards = (p[z] ?? []) as CardInstance[];
      if (!cards.some((c) => c.stackedCards?.length)) continue;
      patch[z] = cards.map((c) => {
        if (!c.stackedCards?.length) return c;
        const walk = (list: CardInstance[]) => {
          for (const x of list) {
            if (!present.has(x.instanceId)) {
              present.add(x.instanceId);
              orphans.push({ instanceId: x.instanceId, cardId: x.cardId });
            }
            if (x.stackedCards?.length) walk(x.stackedCards);
          }
        };
        walk(c.stackedCards);
        const { stackedCards: _s, ...rest } = c;
        return rest as CardInstance;
      });
    }
    const merged = { ...p, ...patch };
    next = { ...next, ...updatePlayer(next, pid, orphans.length ? { ...merged, discard: [...merged.discard, ...orphans] } : merged) };
  }
  return next;
}
