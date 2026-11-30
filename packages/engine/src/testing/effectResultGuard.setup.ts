// 効果の結果のログ: カードの移動はその場で記録する（log/effectScope.ts）。差分の結果が移動を作ったら、その移動を記録していない
// 処理がある（players を直接書き換えた等）ので、そのテストを失敗にする（2026-11-30「効果ログを解決時点で記録する仕組みにする」）。
import { afterEach, beforeEach } from "vitest";
import { takeFallbackMoves } from "../log/effectResult";

beforeEach(() => {
  takeFallbackMoves();
});

afterEach(() => {
  const moves = takeFallbackMoves();
  if (moves.length > 0) {
    throw new Error(
      `効果の結果に、その場で記録していないカードの移動を差分で書いた: ${moves.join(" / ")}（core/helpers.ts の updatePlayer を通して書き換える）`,
    );
  }
});
