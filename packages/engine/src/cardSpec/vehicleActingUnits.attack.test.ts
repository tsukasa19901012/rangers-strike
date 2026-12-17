/**
 * ビークルとして扱うユニットのカード（RK-280・RK-281 はホールド状態かライドされている間、XG2-082 も同じ、RM-020・RM-023 はチェイスを持つ
 * 自軍ユニットがあるかライドされている間）は、ユニットではないので、アタック・ストライクできず、アタックの対象にもならない。
 *
 * 2026-12-17 X の不具合報告（?s=QCTkqg4U）「ホールド状態になっていることでSビークルになっているダークレイダーが、自軍ユニットをアタックしてきた」
 * の横展開。アタックできるかの判定がカードの種類（ユニット）しか見ておらず、ライドオフで残ったホールド状態の RK-280 がアタックしていた。
 * 出典: atwiki/page-1375（RK-280）・page-1376（RK-281）・XG2-082・RM-020・RM-023 の※「〜の間、Sビークル（Lビークル）として扱う」。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { canAttack, canStrike, inst, p1Battle, sUnit } from "./RK14-274-294.helpers";

const F1 = sUnit("SPEC-VA-F1", { bp: 1000, sp: 1 });
const board = (p1: Partial<GameState["players"]["player1"]> = {}, p2: Partial<GameState["players"]["player2"]> = {}) => p1Battle(p1, p2, [F1]);
const heldInst = (cardId: string, id: string) => ({ ...inst(cardId, id), commandHeld: true });

/** [カード, ビークルとして扱う形, ユニットとして扱う形, そのほかに場に置くカード] */
const CASES: Array<{ label: string; vehicle: (id: string) => ReturnType<typeof inst>; unit: (id: string) => ReturnType<typeof inst>; cardId: string; extra: Array<ReturnType<typeof inst>> }> = [
  { label: "RK-280 ダークレイダー（ホールド状態）", cardId: "RK-280", vehicle: (id) => heldInst("RK-280", id), unit: (id) => inst("RK-280", id), extra: [] },
  { label: "RK-281 ドラグランザー（ホールド状態）", cardId: "RK-281", vehicle: (id) => heldInst("RK-281", id), unit: (id) => inst("RK-281", id), extra: [] },
  { label: "XG2-082 電子星獣ドル（ホールド状態）", cardId: "XG2-082", vehicle: (id) => heldInst("XG2-082", id), unit: (id) => inst("XG2-082", id), extra: [] },
  { label: "RM-020 電子星獣ドル（チェイスを持つ自軍ユニットがある）", cardId: "RM-020", vehicle: (id) => inst("RM-020", id), unit: (id) => inst("RM-020", id), extra: [inst("RM-018", "chase")] },
  { label: "RM-023 スクーパー（チェイスを持つ自軍ユニットがある）", cardId: "RM-023", vehicle: (id) => inst("RM-023", id), unit: (id) => inst("RM-023", id), extra: [inst("RM-018", "chase")] },
];

describe("ビークルとして扱うユニットのカードはアタック・ストライクできず、アタックされない", () => {
  for (const c of CASES) {
    const v = `${c.cardId}:v`;
    it(`${c.label}: 自軍バトルエリアにあってもアタック・ストライクできない`, () => {
      const s = board({ battle: [c.vehicle("v")], rush: c.extra }, { battle: [inst("SPEC-VA-F1", "e")] });
      expect(canAttack(s, v, "SPEC-VA-F1:e")).toBe(false);
      expect(canStrike(s, v)).toBe(false);
    });
    it(`${c.label}: 敵軍バトルエリアにあってもアタックされない`, () => {
      const s = board({ battle: [inst("SPEC-VA-F1", "a")] }, { battle: [c.vehicle("v")], rush: c.extra });
      expect(canAttack(s, "SPEC-VA-F1:a", v)).toBe(false);
    });
    it(`${c.label}: ユニットとして扱う間（ホールド状態でない・チェイスを持つユニットがない）はアタックでき、アタックされる`, () => {
      const s = board({ battle: [c.unit("v")] }, { battle: [inst("SPEC-VA-F1", "e")] });
      expect(canAttack(s, v, "SPEC-VA-F1:e")).toBe(true);
      const t = board({ battle: [inst("SPEC-VA-F1", "a")] }, { battle: [c.unit("v")] });
      expect(canAttack(t, "SPEC-VA-F1:a", v)).toBe(true);
    });
  }
});
