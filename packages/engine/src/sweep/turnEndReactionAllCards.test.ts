/**
 * 「ターンを終えるとき」の効果に相手が応答しても、次は相手のターンになる — 「ターンを終えるとき」の全カード × 撃破された・場を離れた
 * とき等に働く全部のユニット。
 *
 * 2026-12-25: XG6-062 戦闘ワンセブン【グラビトン攻撃】で RS-670 等を撃破し、相手がパワーゾーンに置くかを選ぶと、ターンを渡したあとに効果の
 * 続きを処理して番が自分に戻り、相手のターンが飛んでいた（core/applyAction.ts finalizeTurnEnd）。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { setApplyAudit } from "../core/applyAudit";
import { getLegalActions } from "../core/legalActions";
import { leaveCards, turnEndCards } from "../testing/randomTurns";
import { turnKeeperProblems } from "../testing/turnKeeper";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState } from "../types/game";
import { mk } from "./effectBoard";
import { base } from "./rushBoard";

const reactors = leaveCards.filter((d) => d.type === "unit");
const FILLER = ["RS-048", "RS-059", "RS-164", "RS-099", "RS-341", "RS-040", "RS-161", "RS-055"];
const cards = (ids: readonly string[], extra: Partial<CardInstance> = {}) => ids.map((id) => mk(id, extra));

/** 自分のバトルフェイズ。自分に ender、相手に reactor を1枚ずつ置く。 */
function board(ender: (typeof turnEndCards)[number], zone: "rush" | "battle", reactorId: string): GameState {
  const zones = () => ({ hand: cards(["RS-048"]), rush: [], battle: [], command: cards(["RS-164", "RS-059"]), power: cards(FILLER, { faceDown: false }), discard: cards(FILLER), operation: [], exile: [], damage: 0, deck: cards([...FILLER, ...FILLER]) });
  const mine = { ...base.players.player1, ...zones(), hasChargedThisTurn: true, [ender.type === "operation" ? "operation" : zone]: [mk(ender.id)] };
  return { ...base, turn: 5, phase: "battle", activePlayer: "player1", log: [], players: { player1: mine, player2: { ...base.players.player2, ...zones(), rush: [mk(reactorId)] } } };
}

describe("「ターンを終えるとき」の効果に相手が応答しても、次は相手のターン", () => {
  it("全部の組み合わせ", async () => {
    const problems = new Set<string>();
    const answered = new Set<string>();
    let where = "";
    try {
      for (const ender of turnEndCards) {
        for (const reactor of reactors) {
          await yieldToEventLoop();
          for (const zone of ender.type === "operation" ? (["rush"] as const) : (["rush", "battle"] as const)) {
            where = `${ender.id} ${ender.name}（${zone}）× ${reactor.id} ${reactor.name}`;
            // 他のテストの見張り（applyAudit.setup.ts）と同じく、番を直す前の状態を見る。
            setApplyAudit((before, _action, after) => turnKeeperProblems(before, after).forEach((p) => problems.add(`${where}: ${p}`)));
            let s = board(ender, zone, reactor.id);
            for (let i = 0; i < 24 && s.turn === 5 && !s.winner; i++) {
              if (s.pendingEffectChoice?.playerId === "player2") answered.add(ender.id);
              const legal = getLegalActions(s);
              // バトルフェイズはすぐ終える（「可能なら出る」ユニットは先に出し、アタックはしない）。選択は、見送らずに最初の候補を選ぶ。
              const end = s.phase === "battle" ? legal.find((x) => x.type === "end_phase" || x.type === "pass_battle_entry") : undefined;
              const a = end ?? legal.find((x) => x.type !== "end_phase" && !/^(skip|pass)_|cancel|undo/.test(x.type)) ?? legal[0];
              if (!a) break;
              const r = applyAction(s, a);
              if (!r.ok) break;
              s = r.state;
            }
            if (s.turn === 5 && !s.winner) problems.add(`${where}: ターンが終わらない`);
          }
        }
      }
    } finally {
      setApplyAudit(null);
    }
    expect(reactors.length).toBeGreaterThan(100);
    // 相手が応答する組み合わせが実際にあること（盤面が空振りしていないこと）。
    expect([...answered]).toContain("XG6-062");
    expect([...problems]).toEqual([]);
  }, 600_000);
});
