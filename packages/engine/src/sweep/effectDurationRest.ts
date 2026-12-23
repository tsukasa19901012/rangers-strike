/** 効果の期間（XG 以外の全カード。effectDurationXg.*.test.ts と同じ見方）。枚数が多いので分けて npm run test:sim:cards で回す。 */
import { describe, expect, it } from "vitest";
import { lingeringEffects } from "./effectDuration";
import { all } from "./rushBoard";

/** 文面で次のターンにも効く（場にある間ずっと効く・状態が残る）カード。 */
const NEXT_TURN: Record<string, string> = {
  "RK-010": "オモテにしたカードが山札の上にある間、同じカテゴリの自軍SユニットはBP+1000",
  "RS-356": "次の相手ターン、必要パワーの数字が3以下の敵軍ユニットはバトルエリアに出られない",
  "RS-413": "これが自軍バトルエリアにある間、相手はコマンドゾーンのSユニットのカードをリリースできない",
  "RS-464": "次の相手ターン、相手はこのユニットを選べない",
  "SR-004": "相手がOTかETのカードをリリース状態で置いたとき、ホールドする",
  "SR-007": "スタートフェイズ中、バトルエリアのユニットをラッシュエリアに戻せない",
};

export function effectDurationRestSuite(part: [number, number]): void {
  describe("効果はそのターンだけで終わる", () => {
    for (const card of all.filter((d) => !/^XG/.test(d.id)).filter((_, i) => i % part[1] === part[0])) {
      it(`${card.id} ${card.name}`, () => {
        const { lingering } = lingeringEffects(card);
        if (NEXT_TURN[card.id]) expect(lingering.length, NEXT_TURN[card.id]).toBeGreaterThan(0);
        else expect(lingering).toEqual([]);
      }, 60000);
    }
  });
}
