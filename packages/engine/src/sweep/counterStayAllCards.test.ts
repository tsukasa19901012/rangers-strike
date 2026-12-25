/**
 * アタックされた側がカウンターを使い、その効果で「その場に留まる」ユニットが留まっても、ターンはアタックした側のまま —
 * 全部のカウンター × 「ユニットでなくなるとき…その場に留まる」効果を持つ全部のユニット。
 *
 * 2026-12-25: RK-009 二人の世紀王で XP-005 仮面ライダーディケイドCF・XG7-058 メタル・ドーパント等も手札に戻すとき、留まるかを選ぶと、
 * アタックした側のターンがカウンターを使った側に移っていた。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { setApplyAudit } from "../core/applyAudit";
import { getLegalActions } from "../core/legalActions";
import { turnKeeperProblems } from "../testing/turnKeeper";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState } from "../types/game";
import { allCards } from "./allTriggers";
import { mk } from "./effectBoard";
import { base, plainOperations } from "./rushBoard";

const text = (d: (typeof allCards)[number]) => (d.text ?? "").normalize("NFKC");
const counters = allCards.filter((d) => d.type === "operation" && /カウンター/.test(text(d)));
const stayers = allCards.filter((d) => d.type === "unit" && /でなくなるとき[^※【]*その場に留/.test(text(d)));
const cards = (ids: readonly string[], extra: Partial<CardInstance> = {}) => ids.map((id) => mk(id, extra));
const RIDERS = ["RK-104", "RK-025", "RK-205", "RK-072"];
const FILLER = ["RS-048", "RS-059", "RS-164", "RS-099", "RS-341", "RS-040", "RS-161", "RS-055"];

function board(counter: (typeof allCards)[number], stayerId: string): GameState {
  const zones = () => ({ hand: [], rush: [], battle: [], command: [], power: cards([...FILLER, ...RIDERS], { faceDown: false }), discard: cards(FILLER), operation: [], exile: [], damage: 0, deck: cards([...FILLER, ...FILLER]) });
  const pay = plainOperations.filter((d) => d.category === counter.category).slice(0, 3).map((d) => mk(d.id, { commandHeld: false }));
  return {
    ...base,
    turn: 5,
    phase: "battle",
    activePlayer: "player1",
    log: [],
    players: {
      player1: { ...base.players.player1, ...zones(), hasChargedThisTurn: true, battle: [mk("XG5-024", { instanceId: "ATTACKER" }), mk("RS-164")] },
      player2: { ...base.players.player2, ...zones(), hand: [mk(counter.id, { instanceId: "COUNTER" })], command: pay, battle: [mk("RS-161", { instanceId: "TARGET" }), mk(stayerId, { instanceId: "STAYER" })] },
    },
  };
}

describe("カウンターで「その場に留まる」ユニットが留まっても、ターンは移らない", () => {
  it("全部の組み合わせ", async () => {
    const problems = new Set<string>();
    const asked = new Set<string>();
    let where = "";
    try {
      for (const counter of counters) {
        for (const stayer of stayers) {
          await yieldToEventLoop();
          where = `${counter.id} ${counter.name} × ${stayer.id} ${stayer.name}`;
          setApplyAudit((before, _action, after) => turnKeeperProblems(before, after).forEach((p) => problems.add(`${where}: ${p}`)));
          let s = board(counter, stayer.id);
          for (let i = 0; i < 16 && s.turn === 5 && !s.winner; i++) {
            const legal = getLegalActions(s);
            const a =
              i === 0
                ? legal.find((x) => x.type === "battle" && x.attackerInstanceId === "ATTACKER" && x.defenderInstanceId === "TARGET")
                : (legal.find((x) => x.playerId === "player2" && JSON.stringify(x).includes("COUNTER")) ??
                  (Object.entries(s).some(([k, v]) => k.startsWith("pending") && v && typeof v === "object" && !Array.isArray(v)) ? (legal.find((x) => !/^(skip|pass)_|cancel|undo|^end_/.test(x.type)) ?? legal[0]) : undefined));
            if (!a) break;
            const r = applyAction(s, a);
            if (!r.ok) break;
            s = r.state;
            if (s.pendingEffectChoice?.sourceInstanceId === "STAYER") asked.add(`${counter.id}×${stayer.id}`);
          }
        }
      }
    } finally {
      setApplyAudit(null);
    }
    // 留まるかを選ぶ組み合わせが実際にあること（盤面が空振りしていないこと）。
    expect([...asked]).toContain("RK-009×XP-005");
    expect([...asked]).toContain("RK-009×XG7-058");
    expect([...problems]).toEqual([]);
  }, 600_000);
});
