/**
 * 場（バトル・ラッシュエリア）から消えたのに「ユニットでなくなった」イベントを出さなかったユニットを見つける。
 * ルール: 「ユニットで無くなるのはエリアを離れる時全てを指す。」（2026-12-15 ユーザー裁定）
 */
import type { CardInstance, GameState, PlayerId } from "../types/game";

const PLAYERS: PlayerId[] = ["player1", "player2"];
const AFTER_ZONES = ["hand", "deck", "discard", "power", "command", "operation", "exile"] as const;

function fieldUnits(state: GameState): Map<string, { card: CardInstance; owner: PlayerId; from: "battle" | "rush" }> {
  const out = new Map<string, { card: CardInstance; owner: PlayerId; from: "battle" | "rush" }>();
  for (const owner of PLAYERS) {
    for (const from of ["battle", "rush"] as const) {
      for (const card of state.players[owner][from]) {
        if (state.definitions[card.cardId]?.type !== "unit") continue;
        out.set(card.instanceId, { card, owner, from });
      }
    }
  }
  return out;
}

function onField(state: GameState, instanceId: string): boolean {
  const has = (cards: readonly CardInstance[]): boolean => cards.some((c) => c.instanceId === instanceId || (c.stackedCards ? has(c.stackedCards) : false));
  return PLAYERS.some((p) => has(state.players[p].battle) || has(state.players[p].rush));
}

function whereNow(state: GameState, instanceId: string): { owner: PlayerId; zone: (typeof AFTER_ZONES)[number] } | null {
  const has = (cards: readonly CardInstance[] | undefined): boolean => !!cards?.some((c) => c.instanceId === instanceId || has(c.stackedCards));
  for (const owner of PLAYERS) {
    for (const zone of AFTER_ZONES) {
      if (has(state.players[owner][zone] as CardInstance[] | undefined)) return { owner, zone };
    }
  }
  return null;
}

export type SilentLeave = { owner: PlayerId; instanceId: string; cardId: string; fromZone: "battle" | "rush"; toZone: string };

/** before → after の間に場を離れ、emitted に無いユニット。 */
export function silentFieldLeaves(before: GameState, after: GameState, emitted: ReadonlySet<string>): SilentLeave[] {
  const out: SilentLeave[] = [];
  for (const [id, { card, owner, from }] of fieldUnits(before)) {
    if (emitted.has(id) || onField(after, id)) continue;
    const now = whereNow(after, id);
    out.push({ owner, instanceId: id, cardId: card.cardId, fromZone: from, toZone: now?.zone ?? "gone" });
  }
  return out;
}
