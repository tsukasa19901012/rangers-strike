/**
 * 「選ばれない」敵軍のカードは、どのカードの効果でも選べない。
 * ユーザー報告（2026-11-25）「パトアーマーの効果で選ばれないサソードRFを選ぶことができる」（RS-046【アーマーアタック】の候補に
 * XG3-066 仮面ライダーサソードRF が入っていた）から、全カードの効果を 3 通りの盤面で確かめる（rules/pendingChoices.ts
 * withoutOpponentProtectedTargets）。
 *
 * - field: 敵軍バトルエリア・ラッシュエリアに「※これは（アタックされる以外では）相手に選ばれない。」ユニット（RK-057 BP1000・
 *   XG3-066 BP2500・XG5-051 BP3000）、コマンドゾーンにホールド状態の XG3-066。
 * - breaker: 敵軍バトルエリア・ラッシュエリアにブレイカー（XG6-035。ブレイカーを持たない敵軍ユニット・ビークルの効果に選ばれない。
 *   R-KW-BREAKER-01/03）。「相手は自分自身のユニットを1体選び」のように持ち主が選ぶときも選べない。オペレーションとブレイカー持ちの効果では選べる。
 * - shown: 敵軍のオモテ向きのパワー・捨札に XG3-066 等（相手が見て選ぶなら場以外でも効く。docs/rules/README.md §5.7 j）。
 *
 * そのカードの効果の選択が開くたびに、合法手（アタック・ストライク以外）にそれらが入っていないかを見る。
 */
import { describe, expect, it } from "vitest";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation } from "./effectBoard";
import { NOT_SELECTABLE_BOARDS, notSelectableProbe } from "./watch/notSelectable";

describe("「選ばれない」敵軍のカードは、どのカードの効果でも選べない", () => {
  for (const [board, tweak] of Object.entries(NOT_SELECTABLE_BOARDS)) {
    it(`全カードの効果の選択に入らない（${board}）`, async () => {
      const hits = new Set<string>();
      const targets = [...allFieldCards, ...allOperations];
      for (const [i, d] of targets.entries()) {
        if (i % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
        for (const policy of ["first", "last"] as const) {
          if (d.type === "operation") {
            checkOperation(d, policy, undefined, tweak, notSelectableProbe(board, hits, d, "op"));
            continue;
          }
          checkOnRush(d, policy, undefined, tweak, notSelectableProbe(board, hits, d, "rush"));
          checkEnterBattle(d, policy, undefined, tweak, notSelectableProbe(board, hits, d, "enter"));
          checkActivations(d, policy, tweak, () => notSelectableProbe(board, hits, d, "act"));
        }
      }
      expect([...hits].sort()).toEqual([]);
    }, 600_000);
  }
});
