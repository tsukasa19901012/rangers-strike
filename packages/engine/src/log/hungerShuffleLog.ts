import type { GameState, PlayerId } from "../types/game";

/**
 * RS-580 絶対神ン・マ の※「ユニットでなくなるとき、各プレイヤーは捨札をすべて山札に戻してシャッフルする」のログ。
 * 行: `owner|named_effect|RS-580|絶対神ン・マ|hunger_cease_shuffle:<player1の枚数>:<player2の枚数>`
 * 文: 「あなたの「絶対神ン・マ」の効果 → あなたの捨札3枚とCPUの捨札5枚を山札に戻してシャッフル」（持ち主の捨札を先に書く）。
 */
export const HUNGER_SHUFFLE_DETAIL = "hunger_cease_shuffle";

export function hungerShuffleDetail(player1: number, player2: number): string {
  return `${HUNGER_SHUFFLE_DETAIL}:${player1}:${player2}`;
}

const DETAIL_RE = new RegExp(`^${HUNGER_SHUFFLE_DETAIL}:(\\d+):(\\d+)$`);

export function parseHungerShuffleDetail(detail: string | undefined): Record<PlayerId, number> | null {
  const m = detail ? DETAIL_RE.exec(detail) : null;
  return m ? { player1: Number(m[1]), player2: Number(m[2]) } : null;
}

export function formatHungerShuffleLine(
  owner: PlayerId,
  player: string,
  cardName: string,
  counts: Record<PlayerId, number>,
  labels: Readonly<Record<PlayerId, string>>,
): string {
  const other: PlayerId = owner === "player1" ? "player2" : "player1";
  const part = (pid: PlayerId) => `${labels[pid] ?? pid}の捨札${counts[pid]}枚`;
  return `${player}の「${cardName}」の効果 → ${part(owner)}と${part(other)}を山札に戻してシャッフル`;
}

/**
 * 相討ちでン・マのテキストを先に実行して山札に入った相手ユニットを捨札に戻したとき（rules/operationCounters.ts
 * restoreHungerGodMutualPartner）、ログの枚数からその分を引く。
 */
export function uncountHungerShuffle(state: GameState, playerId: PlayerId, count: number): GameState {
  if (count <= 0) return state;
  for (let i = state.log.length - 1; i >= 0; i--) {
    const parts = state.log[i]!.split("|");
    if (parts[1] !== "named_effect" || parts[2] !== "RS-580") continue;
    const counts = parseHungerShuffleDetail(parts[4]);
    if (!counts) continue;
    counts[playerId] = Math.max(0, counts[playerId] - count);
    parts[4] = hungerShuffleDetail(counts.player1, counts.player2);
    const log = [...state.log];
    log[i] = parts.join("|");
    return { ...state, log };
  }
  return state;
}
