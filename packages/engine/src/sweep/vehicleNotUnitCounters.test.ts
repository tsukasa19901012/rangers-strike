/**
 * 「ユニット」を選ぶカウンター（アタックされたときに手札から使うオペレーション）でビークルを選べない（ビークルはユニットではない。R-TGT-01）。
 * 2026-12-14 報告「ドラゴンレンジャーのアタックに隠流忍術を使われて、ビークルのブルースペイダーがバトルさせられた」（share MrJ2xy7p。
 * RS-018 の代わりにバトルさせるユニットの候補 rules/operationCounters.ts collectHiddenNinjaSubstitutes がビークルを外していなかった）。
 * vehicleNotUnitAllCards.test.ts は自軍ターンの効果しか見ていないので、ここでは敵軍のアタックを受けた盤面で全オペレーションを
 * （と手札から使えるユニット）を手札に持ち、使うときの対象（play_counter の substituteInstanceId 等）と、使ったあとの効果の選択にビークルが入らないかを見る。
 * 本文に「ビークル」「カード」とある効果は除く。
 */
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState } from "../types/game";
import type { GameAction } from "../types/actions";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { allFieldCards, allOperations, drive, mk, type Probe } from "./effectBoard";
import { base, plainOperations, plainUnits } from "./rushBoard";

const VEHICLE_ID = /"[A-Z0-9]+-\d+~V[a-z]+"/g;
const mayPickVehicle = (text: string) => /ビークル/.test(text);
const sUnitWithBp = (bp: number) => plainUnits.find((d) => d.bp === bp) ?? plainUnits[0]!;

/** 敵軍（player2）のバトルフェイズ。player2 の S ユニットが player1 の S ユニットにアタックした直後（カウンターを使える）。 */
function attacked(counter: CardDefinition): { s: GameState; card: ReturnType<typeof mk> } | null {
  const card = mk(counter.id);
  const op = (c: string) => mk(plainOperations.filter((d) => d.category === c)[0]!.id, { commandHeld: false });
  const p1 = base.players.player1;
  const p2 = base.players.player2;
  const defender = mk(sUnitWithBp(3000).id, { instanceId: "DEF" });
  const attacker = mk(sUnitWithBp(5000).id, { instanceId: "ATK" });
  const s0: GameState = {
    ...base,
    turn: 6,
    phase: "battle",
    activePlayer: "player2",
    log: [],
    players: {
      player1: {
        ...p1,
        hand: [card],
        battle: [defender, mk(sUnitWithBp(1000).id), mk("RK-045", { instanceId: "RK-045~Vob" })],
        rush: [mk(sUnitWithBp(2000).id), mk("RM-024", { instanceId: "RM-024~Vor" })],
        command: ["WB", "MA", "OT", "ET", "DA"].map(op),
        power: Array.from({ length: 8 }, (_, i) => mk(plainUnits[i % plainUnits.length]!.id, { faceDown: false })),
        discard: [mk(plainUnits[3]!.id)],
        deck: Array.from({ length: 20 }, (_, i) => mk(plainUnits[(i * 7) % plainUnits.length]!.id)),
        operation: [],
        exile: [],
      },
      player2: {
        ...p2,
        hand: [],
        battle: [attacker, mk(sUnitWithBp(1500).id), mk("RK-045", { instanceId: "RK-045~Veb" })],
        rush: [mk(sUnitWithBp(2000).id), mk("RM-024", { instanceId: "RM-024~Ver" })],
        command: [],
        power: Array.from({ length: 6 }, (_, i) => mk(plainUnits[(i + 4) % plainUnits.length]!.id, { faceDown: false })),
        deck: Array.from({ length: 20 }, (_, i) => mk(plainUnits[(i * 5) % plainUnits.length]!.id)),
        operation: [],
        exile: [],
      },
    },
  };
  const r = applyAction(s0, { type: "battle", playerId: "player2", attackerInstanceId: "ATK", defenderInstanceId: "DEF" });
  return r.ok ? { s: r.state, card } : null;
}

const vehicleIdsIn = (a: GameAction) => JSON.stringify(a).match(VEHICLE_ID) ?? [];

it("アタックされたときのカウンターの対象・効果の選択にビークルが入らない（全オペレーション・手札から使うユニット）", async () => {
  const hits = new Set<string>();
  const covered = new Set<string>();
  let offered = 0;
  // 手札から使うユニット（RK-172 ルリオオカミ等）も手札に持たせて確かめる。
  for (const d of [...allOperations, ...allFieldCards]) {
    // カード 1 枚ごとに処理を返す（vitest の onTaskUpdate の時間切れを避ける）。
    await new Promise((resolve) => setImmediate(resolve));
    if (mayPickVehicle(d.text ?? "")) continue;
    const board = attacked(d);
    if (!board) continue;
    const uses = getLegalActions(board.s).filter((a) => a.playerId === "player1" && JSON.stringify(a).includes(`"${board.card.instanceId}"`));
    if (uses.length > 0) offered += 1;
    if (uses.some((a) => /substituteInstanceId|targetInstanceId/.test(JSON.stringify(a)))) covered.add(d.id);
    for (const a of uses) for (const id of vehicleIdsIn(a)) hits.add(`${d.id} ${d.name} (play) ${a.type} ${id}`);
    for (const policy of ["first", "last"] as const) {
      const first = policy === "first" ? uses[0] : uses[uses.length - 1];
      if (!first) continue;
      const probe: Probe = {
        see: (s) => {
          const c = s.pendingEffectChoice;
          if (!c) return;
          covered.add(d.id);
          for (const a of getLegalActions(s)) {
            if (/^(battle|attack|strike|ride|move_to_battle)/.test(a.type)) continue;
            for (const id of vehicleIdsIn(a)) hits.add(`${d.id} ${d.name} (${c.effectId}) ${a.type} ${id}`);
          }
        },
      };
      try {
        drive(board.s, first, board.card, policy, undefined, probe);
      } catch {
        // 進め方の失敗はこの確認の対象外（effectsAllCards.test.ts が見る）
      }
    }
  }
  // 盤面が組めていること（隠流忍術を含め、アタックされたときのカウンターが使える）。
  if (process.env.VEHICLE_COVERAGE_OUT) writeFileSync(`${process.env.VEHICLE_COVERAGE_OUT}/counters.json`, JSON.stringify([...covered]));
  expect(offered).toBeGreaterThan(5);
  expect([...hits].sort()).toEqual([]);
}, 600_000);
