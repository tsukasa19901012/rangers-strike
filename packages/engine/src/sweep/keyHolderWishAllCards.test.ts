/**
 * RS-558 ガンマジン【鍵の持ち主の願い】の全カード確認（2026-12-10 報告の横展開。個別のテストは src/gammajinReport.test.ts）。
 *
 * 必要パワーに「＋」を持つユニット全部について、追加条件を満たす盤面を本物のカードで組み（rushBoard.ts）、敵軍ラッシュエリアに
 * ガンマジンを置いて（「自分も相手も」）、
 *  - 手札からのラッシュ
 *  - 「必要パワーと追加条件は満たすこと」の効果のラッシュ（RS-005 ランドバルカン・SX-009 等と同じ rules/effectRush.ts）
 * のそれぞれで、追加条件を実行したら（場の状況を見るだけの state_gate 以外）ドローの選択がちょうど 1 回開き、
 * 場の状況を見るだけなら開かないことを確かめる（grnrngr/faq-card-8 RS-558 Q3）。「－」のユニットでは開かない。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { startEffectRush } from "../rules/effectRush";
import type { GameState } from "../types/game";
import { RushBoardSkip, allUnitCards, buildRushBoard, rushThroughLegalActions } from "./rushBoard";

const WISH = "rs558_key_holder_wish";
const NEVER_PICK = /cancel|end_phase|end_turn/;
const TIMEOUT = 120_000;

const plusUnits = allUnitCards.filter((d) => /\+|＋/.test(String(d.powerCost)) && d.rushAdditionalCondition);
const minusUnits = allUnitCards.filter((d) => /-|－/.test(String(d.powerCost)) && d.rushAdditionalCondition);

function withEnemyGammajin(s: GameState): GameState {
  const p2 = s.players.player2;
  return { ...s, players: { ...s.players, player2: { ...p2, rush: [...p2.rush, { instanceId: "RS-558#gm", cardId: "RS-558" }] } } };
}

/** 開いている処理を合法手の先頭で進め（ドローの選択は「ドローする」）、ドローの選択が開いた回数を返す。 */
function settleCountingWish(start: GameState): number {
  let s = start;
  let wishes = 0;
  for (let step = 0; step < 80; step++) {
    const pending = s.pendingEffectChoice ?? s.pendingCommandPayment ?? s.pendingZordSetup ?? s.pendingRush ?? s.pendingMorph ?? s.pendingEffectRush;
    if (!pending) break;
    if (s.pendingEffectChoice?.effectId === WISH) wishes += 1;
    const actor = getActionPlayerId(s);
    const actions = getLegalActions(s).filter((a) => !NEVER_PICK.test(a.type) && a.playerId === actor);
    const next =
      s.pendingEffectChoice?.effectId === WISH
        ? actions.find((a) => a.type === "resolve_effect_choice")
        : actions.find((a) => a.type !== "skip_effect_choice") ?? actions[0];
    if (!next) break;
    const r = applyAction(s, next);
    if (!r.ok) break;
    s = r.state!;
  }
  return wishes;
}

/** 手札からラッシュして、ドローの選択の回数。 */
function handRushWishes(unit: CardDefinition): number | string {
  const board = withEnemyGammajin(buildRushBoard(unit, { commands: "operation", extraPower: 2 }));
  const id = board.players.player1.hand[0]!.instanceId;
  let wishes = 0;
  // rushThroughLegalActions はラッシュできた時点で止まるので、同じ手順を自前で進める。
  const r = rushThroughLegalActions(board, id);
  if (!r.ok) return `ラッシュできない: ${r.why}`;
  const touches = (a: { type: string } & Record<string, unknown>) => a.sourceInstanceId === id || a.zordInstanceId === id || (a.type === "rush" && a.instanceId === id);
  const start = getLegalActions(board).find((a) => a.playerId === "player1" && touches(a as never));
  if (!start) return "ラッシュが合法手にない";
  const first = applyAction(board, start);
  if (!first.ok) return `開始できない: ${first.error}`;
  wishes += settleCountingWish(first.state!);
  return wishes;
}

/** 「必要パワーと追加条件は満たすこと」の効果のラッシュで手札から出して、ドローの選択の回数。 */
function effectRushWishes(unit: CardDefinition): number | string {
  const board = withEnemyGammajin(buildRushBoard(unit, { commands: "operation", extraPower: 2 }));
  const id = board.players.player1.hand[0]!.instanceId;
  const s = startEffectRush(board, {
    playerId: "player1",
    phasePlayerId: "player1",
    effectId: "sweep_effect_rush",
    sourceCardId: "RS-005",
    sourceInstanceId: "RS-005#sweep",
    fromZone: "hand",
    candidates: [id],
    maxCount: 1,
    requireConditions: true,
    mandatory: true,
    forced: true,
  });
  const wishes = settleCountingWish(s);
  const placed = [...s.players.player1.rush, ...s.players.player1.battle].some((c) => c.instanceId === id);
  return placed || wishes > 0 ? wishes : "出せなかった";
}

/** 長い同期のループは vitest のワーカーの RPC を止める（"Timeout calling onTaskUpdate"）ので、数枚ごとにイベントループへ戻す。 */
async function survey(units: CardDefinition[], run: (u: CardDefinition) => number | string, expected: (u: CardDefinition) => number): Promise<string[]> {
  const out: string[] = [];
  for (const [i, unit] of units.entries()) {
    if (i % 5 === 0) await new Promise((resolve) => setImmediate(resolve));
    try {
      const got = run(unit);
      if (typeof got === "string") continue; // 盤面の都合で出せないカードは rushAllUnits.test.ts の領分
      const want = expected(unit);
      if (got !== want) out.push(`${unit.id} ${unit.name} (${unit.rushAdditionalCondition?.conditionId}): ドロー ${got} 回（期待 ${want}）`);
    } catch (e) {
      if (!(e instanceof RushBoardSkip)) out.push(`${unit.id} ${unit.name}: ${String(e).slice(0, 120)}`);
    }
  }
  return out;
}

/**
 * 追加条件を実行するか（場の状況を見るだけの「〜がある」「〜以上」は実行しない: grnrngr/faq-card-8 RS-558 Q3）。conditionId は
 * 文の読み違いがある（RS-327「自軍捨札に「魔導騎士ウルザード」がある」が discard_named_unit）ので文でも見る。
 */
const executed = (u: CardDefinition) => {
  const cond = u.rushAdditionalCondition;
  if (!cond || cond.conditionId === "state_gate") return 0;
  return /(がある|があれば|以上|だけ)。?$/.test((cond.text ?? "").normalize("NFKC").trim()) ? 0 : 1;
};

describe("RS-558【鍵の持ち主の願い】全カード", () => {
  it("「＋」のユニットは 300 枚以上ある", () => {
    expect(plusUnits.length).toBeGreaterThan(300);
  });

  it("手札からのラッシュ: 追加条件を実行したら 1 回、場の状況を見るだけなら 0 回", async () => {
    expect(await survey(plusUnits, handRushWishes, executed)).toEqual([]);
  }, TIMEOUT);

  it("効果のラッシュ（追加条件は満たすこと）: 追加条件を実行したら 1 回、場の状況を見るだけなら 0 回", async () => {
    expect(await survey(plusUnits, effectRushWishes, executed)).toEqual([]);
  }, TIMEOUT);

  it("「－」のユニット（ゾードダウン）は追加条件を実行してもドローしない（出典: atwiki/page-1186「必要パワーに「＋」を持つ」）", async () => {
    expect(await survey(minusUnits, handRushWishes, () => 0)).toEqual([]);
    expect(await survey(minusUnits, effectRushWishes, () => 0)).toEqual([]);
  }, TIMEOUT);
});
