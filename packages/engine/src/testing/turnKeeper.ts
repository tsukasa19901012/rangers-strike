/**
 * ターンの持ち主の見張り: 同じターンのあいだに、ターンが相手に移らない。
 *
 * 効果の選択・反応窓の間は activePlayer が応答する側に移るので、窓を開くときに phasePlayerId へ「効果の持ち主」を入れると、閉じたときに
 * ターンが相手に渡る（2026-11-12 報告: CPU のモーフ後。2026-12-24: RK-087 ゼクトマイザーで RS-115 ウルザード等を出したあと、相手の
 * バトルフェイズになる）。窓（pending…）が何も開いていないときの activePlayer がターンの持ち主なので、窓が開く前と全部閉じたあとで比べる。
 *
 * 窓が開いている間も、turnPlayerOf（core/helpers.ts）がターンの持ち主を答えるかを見る。効果はこれで「自軍ターン中」を判定し、続けて開く
 * 窓にも渡す（2026-12-25 報告: XG6-010 グレートタイタン【タイタンノバ】で相手がウラ返すパワーを選ぶ間、相手を答えていた）。
 *
 * ターンが進んだときは、advancePhase が決めた持ち主（turnStartedBy。RS-484【ハリーアップ！】の追加ターンなら同じプレイヤー）の番に
 * なっているかを見る（2026-12-25: 「ターンを終えるとき」の撃破に相手が応答すると、相手のターンが飛んでいた）。
 */
import { turnPlayerOf, windowOpen } from "../core/helpers";
import type { GameState, PlayerId } from "../types/game";

/** 窓が開いている状態 → 窓が開く前のターンの持ち主（見張りが見ていない状態から始まれば分からない）。 */
const ownerBeforeWindows = new WeakMap<GameState, PlayerId>();

/** この状態のターンの持ち主（見張りが窓の開く前から見ていなければ undefined）。turnPlayerOf を使わずに答える。 */
export function knownTurnOwner(state: GameState): PlayerId | undefined {
  return windowOpen(state) ? ownerBeforeWindows.get(state) : state.activePlayer;
}

/** 1つのアクションの前後を渡す。続けて呼ぶと、窓が何回続いても、開く前のターンの持ち主と比べる。 */
export function turnKeeperProblems(before: GameState, after: GameState): string[] {
  if (after.winner) return [];
  const was = before.turn === after.turn ? knownTurnOwner(before) : after.turnStartedBy;
  if (!was) return [];
  if (windowOpen(after)) {
    ownerBeforeWindows.set(after, was);
    const seen = turnPlayerOf(after);
    if (seen === was) return [];
    const windows = Object.entries(after).filter(([key, value]) => key.startsWith("pending") && value != null).map(([key]) => key);
    return [`窓（${windows.join("・")}）が開いている間、${was} のターンなのに ${seen} のターンとして扱っている（ターン${after.turn}・${after.phase}）`];
  }
  return was === after.activePlayer ? [] : [`ターンが ${was} から ${after.activePlayer} に移った（ターン${after.turn}・${after.phase}）`];
}
