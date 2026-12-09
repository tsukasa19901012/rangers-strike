/**
 * 後から「選べない」制約を足す盤面（sweep/laterRestrictionAllCards.test.ts・cardSpec/laterRestrictionCards.test.ts）。
 * 制約を足すと効果の選択の候補が減り、0 になることもある。そのとき強制の選択でも固まらずに終わることを見る。
 *
 * - mirror: RK-016 ミラーワールド。敵軍（player2）のオペレーションに RK-016、その下に敵軍の場のユニットと同じカードを 6 枚ずつ重ねる
 *   （能力 6 つ＝コマンドを 6 つホールドしなければ選べない。コマンドは最大 5 つなので必ず払えない。rules/mirrorWorldSelection.ts）。
 *   候補は legalActions で外れ、選択は開いたまま skip だけが出る。
 * - untouchable: 「相手に選ばれない」を後から足す効果をまとめて効かせる（rules/pendingChoices.ts guardOpponentProtectedTargets が候補から
 *   外し、0 なら選択を閉じる）。敵軍バトルエリアに XG2-093 ソルドーザー（コマンドゾーン）・XG1-081 磁雷神（常駐置き場）、パワーゾーンに
 *   オモテ向きの XG2-033 デカブライト（ほかのパワー）、場のユニットすべてに RS-464 花忍者ユリ【斬撃の回避】の「次の相手ターン選べない」。
 */
import type { GameState } from "../types/game";
import { mk, type Tweak } from "./effectBoard";

export const mirrorWorldBoard: Tweak = (s: GameState) => {
  const p2 = s.players.player2;
  const names = [...new Set([...p2.rush, ...p2.battle].map((c) => c.cardId))];
  const stacked = names.flatMap((id) => Array.from({ length: 6 }, () => mk(id)));
  return { ...s, players: { ...s.players, player2: { ...p2, operation: [...p2.operation, mk("RK-016", { stackedCards: stacked })] } } };
};

export const untouchableBoard: Tweak = (s: GameState) => {
  const p2 = s.players.player2;
  const battle = [...p2.battle, mk("XG2-093"), mk("XG1-081")];
  const units = [...p2.rush, ...battle];
  const zangeki = units.map((c) => ({
    kind: "rule" as const,
    ruleId: "rs464_not_selectable_next_turn",
    scope: "turn" as const,
    fromNextTurn: true,
    sourceCardId: "RS-464",
    payload: { instanceId: c.instanceId },
  }));
  return {
    ...s,
    players: {
      ...s.players,
      player2: {
        ...p2,
        battle,
        power: [mk("XG2-033", { faceDown: false }), ...p2.power],
        modifiers: [...(p2.modifiers ?? []), ...zangeki] as GameState["players"]["player2"]["modifiers"],
      },
    },
  };
};

export const LATER_RESTRICTION_BOARDS: Record<string, Tweak> = { mirror: mirrorWorldBoard, untouchable: untouchableBoard };
