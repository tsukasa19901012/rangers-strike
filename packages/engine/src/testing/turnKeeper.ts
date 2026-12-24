/**
 * ターンの持ち主の見張り: 同じターンのあいだに、ターンが相手に移らない。
 *
 * 効果の選択・反応窓の間は activePlayer が応答する側に移るので、窓を開くときに phasePlayerId へ「効果の持ち主」を入れると、閉じたときに
 * ターンが相手に渡る（2026-11-12 報告: CPU のモーフ後。2026-12-24: RK-087 ゼクトマイザーで RS-115 ウルザード等を出したあと、相手の
 * バトルフェイズになる）。窓（pending…）が何も開いていないときの activePlayer がターンの持ち主なので、窓が開く前と全部閉じたあとで比べる。
 */
import type { GameState, PlayerId } from "../types/game";

/** 窓（pending…）が開いているか。空の配列は数えない。 */
function windowOpen(s: GameState): boolean {
  return Object.entries(s).some(([key, value]) => key.startsWith("pending") && value != null && !(Array.isArray(value) && value.length === 0));
}

/** 窓が開いている状態 → 窓が開く前のターンの持ち主（見張りが見ていない状態から始まれば分からない）。 */
const ownerBeforeWindows = new WeakMap<GameState, PlayerId>();

/** 1つのアクションの前後を渡す。続けて呼ぶと、窓が何回続いても、開く前のターンの持ち主と比べる。 */
export function turnKeeperProblems(before: GameState, after: GameState): string[] {
  if (after.winner || before.turn !== after.turn || before.phase === "end" || after.phase === "end") return [];
  const was = windowOpen(before) ? ownerBeforeWindows.get(before) : before.activePlayer;
  if (!was) return [];
  if (windowOpen(after)) {
    ownerBeforeWindows.set(after, was);
    return [];
  }
  return was === after.activePlayer ? [] : [`ターンが ${was} から ${after.activePlayer} に移った（ターン${after.turn}・${after.phase}）`];
}
