/**
 * 全カード: 「NCまたはRCの効果を、このユニットの効果として発動する」コピー（rules/copiedCombo.ts）が、ふつうに発動したときと同じように
 * 効果を起こすか。
 *
 * XG3-041 ディケイドCF【通りすがりの仮面ライダー】は DSL の NC しか探しておらず、RK-135 ドレイクMF【潜行捜索】（ライドオフの RC）を
 * コピーしても何も起きなかった（2026-12-14 報告、共有 TEm9GAQD）。DSL 以外（効果テーブル・レガシー・カード固有）で実装された
 * NC・RC の効果も、コピーで動くことを確かめる。
 *
 * NC か RC を持つ S ユニットのカードそれぞれについて、効果が盛りだくさんの盤面（effectBoard.enrichBoard）で
 *  1. ふつうの入口（RC: resolveRidingComboOnRideOff・NC: applyNumberComboEffect）でそのカード自身が発動すると何か起きるか
 *  2. そのカードの次に XG3-041 を出して「発動する」を選ぶと何か起きるか（「発動しない」を選んだときと盤面・選択が違うか）
 * を比べ、1 で起きて 2 で起きないカードが無いことを確かめる。
 */
import { describe, expect, it } from "vitest";
import { getNumberComboEffect, isSameCardIdentity, type CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState } from "../types/game";
import { applyAction } from "../core/applyAction";
import { RIDE_OFF_RC_MARK } from "../rules/legend1/set7NamedEffectsD";
import { applyNumberComboEffect } from "../rules/numberComboEffects";
import { resolveRidingComboOnRideOff } from "../rules/ridingComboEffects";
import { all, base, real } from "./rushBoard";
import { enrichBoard, mk } from "./effectBoard";
import { firedComboKind } from "../rules/copiedCombo";
import { listDslEffectsForTrigger } from "../dsl/effectLookup";

const cats = (d: CardDefinition) => (Array.isArray(d.category) ? d.category : [d.category]) as string[];

/** コピー元にできる（XG3-041 の条件を満たす）S ユニットのうち、NC か RC を持つカード。 */
const candidates = all.filter(
  (d) =>
    real(d) &&
    d.type === "unit" &&
    d.size === "S" &&
    cats(d).some((c) => c !== "DA") &&
    !isSameCardIdentity(d.id, "XG3-041") &&
    (d.comboNumber === "RC" || (typeof d.comboNumber === "number" && (getNumberComboEffect(d.id) !== undefined || listDslEffectsForTrigger(d.id, "nc").length > 0)))
);

function board(left: CardInstance): GameState {
  const s = enrichBoard({ ...base, turn: 5, activePlayer: "player1", phase: "battle", log: [], pendingEffectChoice: undefined });
  const p1 = s.players.player1;
  return { ...s, players: { ...s.players, player1: { ...p1, battle: [left], rush: [mk("XG3-041", { instanceId: "XG3-041~self" } as Partial<CardInstance>), ...p1.rush] } } };
}

const snapshot = (s: GameState) => JSON.stringify({ players: s.players, choice: s.pendingEffectChoice?.effectId ?? null });

/** そのカード自身が発動したら何か起きるか。 */
function directActs(left: CardInstance, kind: "nc" | "rc"): boolean {
  const s = board(left);
  const out = kind === "rc" ? resolveRidingComboOnRideOff(s, "player1", left) : applyNumberComboEffect(s, "player1", left, getNumberComboEffect(left.cardId));
  if (out.state.pendingEffectChoice) return true;
  // activatedNcEffects の印だけの違いは効果ではない
  const strip = (st: GameState) => snapshot({ ...st, players: { ...st.players, player1: { ...st.players.player1, battle: st.players.player1.battle.map(({ activatedNcEffects: _a, ...c }) => c) } } });
  return strip(out.state) !== strip(s);
}

/** XG3-041 を出して「発動する」「発動しない」を選んだ盤面。選択が出なければ null。 */
function copyBranches(left: CardInstance): { accept: GameState; decline: GameState } | null {
  const entered = applyAction(board(left), { type: "move_to_battle", playerId: "player1", instanceId: "XG3-041~self" });
  if (!entered.ok) return null;
  const s = entered.state;
  if (s.pendingEffectChoice?.effectId !== "xg3041_toorisugari") return null;
  const accept = applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "accept" });
  const decline = applyAction(s, { type: "skip_effect_choice", playerId: "player1" });
  if (!accept.ok || !decline.ok) return null;
  return { accept: accept.state, decline: decline.state };
}

describe("全カード: XG3-041 ディケイドCF のコピーで NC・RC の効果が起きる", () => {
  it(`NC・RC を持つ S ユニット（${candidates.length} 枚）: ふつうに発動して何か起きるなら、コピーでも何か起きる`, () => {
    const silent: string[] = [];
    const notOffered: string[] = [];
    let checked = 0;
    for (const d of candidates) {
      const plain = mk(d.id);
      const kind = firedComboKind(base, plain);
      if (!directActs(plain, kind)) continue;
      const marked = mk(d.id, { activatedNcEffects: kind === "rc" ? [RIDE_OFF_RC_MARK] : ["sweep_nc"] });
      const branches = copyBranches(marked);
      if (!branches) {
        notOffered.push(d.id);
        continue;
      }
      checked += 1;
      const acted = branches.accept.pendingEffectChoice !== undefined || snapshot(branches.accept) !== snapshot(branches.decline);
      if (!acted) silent.push(`${d.id} ${d.name}（${kind}）`);
    }
    expect(checked).toBeGreaterThan(50);
    expect(silent).toEqual([]);
    // 選択が出なかったのは、いまのカテゴリ等で XG3-041 の条件を満たさないカードだけのはず（一覧は調査用）。
    expect(notOffered.length).toBeLessThan(candidates.length / 2);
    // 手元で約 3 秒、CI では 8 秒ほどかかる（既定の 5 秒を超える）。
  }, 120_000);

  it("RK-135 ドレイクMF（ライドオフの RC）は RC として、XG3-022 アバレッド（NC）は NC としてコピーする", () => {
    expect(firedComboKind(base, mk("RK-135", { activatedNcEffects: [RIDE_OFF_RC_MARK] }))).toBe("rc");
    expect(firedComboKind(base, mk("XG3-022", { activatedNcEffects: ["x"] }))).toBe("nc");
  });
});
