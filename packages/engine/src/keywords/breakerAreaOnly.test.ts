/**
 * ブレイカーの「これが自軍エリアにある間、これは、ブレイカーを持たない、敵軍ユニットまたは敵軍ビークルの効果に選ばれない」は、
 * 自軍エリア（バトルエリア・ラッシュエリア）にある間だけ効く（R-KW-BREAKER-01/03）。
 * 2026-12-18 ユーザー報告「ゾーン等にある時にも発動してしまっている？」: 以前はパワーゾーン・コマンドゾーン・捨札・手札にある
 * ブレイカー持ちも守っていた（keywords/effectTargetability.ts isSelectableByOpponentEffect）。
 * ブレイカーを持つ全カード × 置き場所 × 効果の発生源（ブレイカーを持たない敵軍ユニット・ビークル／ブレイカーを持つユニット／オペレーション）で確かめる。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { isSelectableByOpponentEffect } from "./effectTargetability";
import { cardHasBattleKeyword } from "./battleKeywords";
import { all, base, real } from "../sweep/rushBoard";
import { createTestState } from "../testing/fixtures";

const breakerCards = all.filter((d) => real(d) && cardHasBattleKeyword(base.definitions, d.id, "breaker"));

const ZONES = ["battle", "rush", "power", "command", "discard", "hand"] as const;
type Zone = (typeof ZONES)[number];
const IN_AREA = new Set<Zone>(["battle", "rush"]);

/** 発生源（自軍 = player1 の場）: ブレイカーを持たないユニット・ビークル、ブレイカーを持つユニット、オペレーション。 */
const SOURCES = [
  { id: "RK-297", label: "ブレイカーを持たないユニット（仮面ライダーパンチホッパー）", blocks: true },
  { id: "RK-045", label: "ブレイカーを持たないビークル（オートバジンVM）", blocks: true },
  { id: "XG6-041", label: "ブレイカーを持つユニット（仮面ライダーエターナル）", blocks: false },
  { id: "RS-245", label: "オペレーション（ガオメインバスター）", blocks: false },
] as const;

function boardWith(target: CardDefinition, zone: Zone, sourceId: string): { s: GameState; targetId: string } {
  const t: CardInstance = { instanceId: `${target.id}~T`, cardId: target.id };
  const src: CardInstance = { instanceId: `${sourceId}~S`, cardId: sourceId };
  const enemy: Partial<GameState["players"]["player2"]> = { [zone]: [t] };
  const sourceIsOperation = base.definitions[sourceId]?.type === "operation";
  const s = createTestState({
    phase: "battle",
    definitions: base.definitions,
    player1: sourceIsOperation ? { command: [src] } : { battle: [src] },
    player2: enemy,
  });
  return { s, targetId: t.instanceId };
}

describe("ブレイカーの「選ばれない」は自軍エリアにある間だけ", () => {
  it("ブレイカーを持つカードが一覧にある（XG6-035 W・CJX 等）", () => {
    expect(breakerCards.map((d) => d.id)).toEqual(expect.arrayContaining(["XG6-035", "XG6-041", "XG7-031", "XP-029"]));
    expect(breakerCards.length).toBeGreaterThanOrEqual(11);
  });

  for (const target of breakerCards) {
    for (const source of SOURCES) {
      if (source.id === target.id) continue;
      it(`${target.id} ${target.name}: ${source.label}の効果 — バトルエリア・ラッシュエリアでは${source.blocks ? "選べない" : "選べる"}、ゾーン・捨札・手札では選べる`, () => {
        for (const zone of ZONES) {
          const { s, targetId } = boardWith(target, zone, source.id);
          const selectable = isSelectableByOpponentEffect(s, "player1" as PlayerId, targetId, source.id, source.id === "RS-245" ? undefined : "player1");
          const expected = IN_AREA.has(zone) ? !source.blocks : true;
          expect({ zone, selectable }).toEqual({ zone, selectable: expected });
        }
      });
    }
  }

  it("持ち主自身が選ぶ（敵軍ユニットの効果で「相手は自分自身の…を選び」）ときも、エリアでは選べず、ゾーンでは選べる", () => {
    for (const target of breakerCards) {
      for (const zone of ZONES) {
        const { s, targetId } = boardWith(target, zone, "RK-297");
        // 選ぶのはブレイカーの持ち主（player2）、効果の発生源は player1 の RK-297。
        const selectable = isSelectableByOpponentEffect(s, "player2", targetId, "RK-297", "player1");
        expect({ id: target.id, zone, selectable }).toEqual({ id: target.id, zone, selectable: !IN_AREA.has(zone) });
      }
    }
  });
});
