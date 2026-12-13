/**
 * RK-016 ミラーワールドで選べない（ホールドを払えない）敵軍ユニットは、どのカードの「選ぶ」効果でも場から動かない（全カード）。
 * ユーザー指示（2026-12-09）: 選択の窓を開かずに対象を決める効果（使うときに対象を決めるオペレーション、候補 1 体の自動選択）も
 * 洗い出して自動テストに入れる。
 *
 * 盤面（sweep/laterRestrictionBoards.ts）: 敵軍の場のユニットすべてにミラーワールドの能力 6 つ（必ず払えない）。候補が 1 体だけの
 * ときに窓を開かずに決める作りも見るため、敵軍の場をラッシュエリアの S・バトルエリアの S・バトルエリアの L の 1 体だけにした盤面でも回す。
 * 2026-12-09 の洗い出し（12 盤面 × first/last）で動かしていたのは、RS-007・RS-009・RS-028・RS-250・RS-245・RS-252（使うときに対象を
 * 決めるオペレーション）、RS-658（2体まで選ぶのに「すべて出す」扱い）、SX-006（「可能な限りすべて選び」）。
 *
 * 選んでいないので動いてよいカード（ALLOWED）だけを除く。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type DriveResult, type Tweak } from "./effectBoard";
import { mirrorWorldBoard, mirrorWorldSingleBoard } from "./laterRestrictionBoards";

const ALL = "「すべて」（選んでいない）";
const OWNER = "「相手は自分自身の…を選び」（持ち主が選ぶ。ミラーワールドは相手が選ぶのを止める）";
const ALLOWED: Record<string, string> = {
  "RK-087": ALL, "RK-207": ALL, "RK-209": ALL, "RK-286": ALL, "RS-095": ALL, "RS-144": ALL, "RS-302": ALL, "RS-319": ALL,
  "RS-330": ALL, "RS-365": ALL, "RS-396": ALL, "RS-546": ALL, "RS-565": ALL, "RS-566": ALL, "XG1-075": ALL, "XG4-038": ALL,
  "XG5-065": ALL, "XG6-009": ALL, "XG7-041": ALL,
  "PR-026": OWNER, "RS-572": OWNER, "RK-201": OWNER, "RK-290": OWNER, "RS-209": OWNER, "RS-328": OWNER, "RS-462": OWNER,
  "RS-491": OWNER, "RS-679": OWNER, "XG4-091": OWNER,
  "RK-298": "「敵軍バトルエリアのユニットがSユニット1体だけなら、そのユニットを…」（選んでいない）",
};

/** 基本の盤面の敵軍の場: ラッシュエリア 0〜2、バトルエリア 3〜（10 は L ユニット）。 */
const BOARDS: Record<string, Tweak> = {
  multi: mirrorWorldBoard,
  "single-rush-S": mirrorWorldSingleBoard(0),
  "single-battle-S": mirrorWorldSingleBoard(3),
  "single-battle-L": mirrorWorldSingleBoard(10),
};

const fieldZones = (s: GameState) =>
  new Map<string, string>([...s.players.player2.rush.map((c) => [c.instanceId, "rush"] as const), ...s.players.player2.battle.map((c) => [c.instanceId, "battle"] as const)]);

describe("ミラーワールドで選べない敵軍ユニットは、どの「選ぶ」効果でも動かない", () => {
  for (const [board, tweak] of Object.entries(BOARDS)) {
    it(`全カード（${board}）`, async () => {
      const hits: string[] = [];
      for (const [i, d] of [...allFieldCards, ...allOperations].entries()) {
        if (i % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
        if (ALLOWED[d.id]) continue;
        for (const policy of ["first", "last"] as const) {
          const runs: [string, DriveResult][] = [];
          if (d.type === "operation") runs.push(["op", checkOperation(d, policy, undefined, tweak)]);
          else {
            runs.push(["rush", checkOnRush(d, policy, undefined, tweak)]);
            runs.push(["enter", checkEnterBattle(d, policy, undefined, tweak)]);
            for (const a of checkActivations(d, policy, tweak)) runs.push([`act/${a.where}`, a.outcome]);
          }
          for (const [way, r] of runs) {
            if (!r.start || !r.state) continue;
            const before = fieldZones(r.start);
            const after = fieldZones(r.state);
            const moved = [...before].filter(([id, z]) => after.get(id) !== z).map(([id]) => id);
            if (moved.length > 0) hits.push(`${d.id} ${d.name} ${way}/${policy}: ${moved.join(",")}`);
          }
        }
      }
      expect(hits).toEqual([]);
    }, 1_800_000);
  }
});
