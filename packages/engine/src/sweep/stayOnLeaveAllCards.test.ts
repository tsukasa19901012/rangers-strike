/**
 * 全カードの効果で敵軍ユニットを場から離すとき、「ユニットでなくなるとき…その場に留まる」効果を選べるか。
 * 要望（2026-12-17）: ディケイドCF・クウガUF の留まる効果が、どの離れ方でもちゃんと発動できるように。
 * ルール: 「ユニットで無くなるのはエリアを離れる時全てを指す。」（2026-12-15 ユーザー裁定）
 *
 * 要望（2026-12-17）: 「とどまる効果のカード他にもあるよね？…白熱した実況とか。」
 *
 * 敵軍（player2）のバトルエリア・ラッシュエリアに、どの離れ方でも留まれる効果のカードを置き（盤面は BOARDS）、全カードの効果を試す。
 *  - SK-004 仮面ライダークウガUF【凄まじき戦士】（重ねたウラ向きのカードを1枚捨札にして留める。強制）
 *  - XG2-042 仮面ライダーディケイドCF の※（オモテ向きの「仮面ライダー」のパワーを1枚捨札）
 *  - XG6-031 ジョーカーアンデッドの※（自軍捨札を3枚除外）
 *  - RS-437 白熱する実況（常駐。L ユニットは下に重ねたウラ向きのカードを1枚捨札）
 * 留まる効果を選べるときは必ず選び、留まれる状態のまま場を離れたら拾う。ほかの留まる効果（特定の離れ方だけのもの、
 * 準備に手順が要るもの）は cardSpec/leaveWordingRoutes.test.ts で離れ方ごとに確かめる。
 * 離場の共通処理（rules/operationCounters.ts tryLeaveField）を通らない移動は、操作の最後に場に戻して共通処理に並べ直す
 * （rules/missedLeaveNet.ts）。
 */
import { describe, expect, it } from "vitest";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type DriveResult, type Probe } from "./effectBoard";
import { STAY_BOARDS, stayProbe, type StayBoard, type StayTally } from "./watch/stayOnLeave";

type Trigger = "rush" | "enter" | "act" | "op";
type Def = { id: string; name: string; type: string };

function probeCard(d: Def, trigger: Trigger, board: StayBoard = STAY_BOARDS[0]!): StayTally {
  const tally: StayTally = { stays: 0, hits: [] };
  const probe = (where: string): Probe => stayProbe(d, where, board, tally);
  const def = d as Parameters<typeof checkOnRush>[0];
  if (trigger === "act") {
    checkActivations(def, "first", board.tweak, () => probe("act"));
  } else {
    const run = trigger === "op" ? checkOperation : trigger === "rush" ? checkOnRush : checkEnterBattle;
    const out: DriveResult = run(def, "first", undefined, board.tweak, probe(trigger));
    void out;
  }
  return tally;
}

/**
 * 修正前（2026-12-17）に、留まる効果を選べずに場を離れていた離れ方の例。
 * 離場のイベントを出さない移動（安全網で拾う）、効果の選択の解決中の離場、まとめて離すときの2体目以降、カード個別の除外。
 */
const FOUND: Array<{ id: string; note: string }> = [
  { id: "RS-209", note: "離場のイベントを出さない移動" },
  { id: "RS-330", note: "離場のイベントを出さない移動" },
  { id: "RS-565", note: "手札に戻す（離場のイベントを出さない移動）" },
  { id: "SX-008", note: "除外（離場のイベントを出さない移動）" },
  { id: "XP-021", note: "効果で撃破（選択の解決中）" },
  { id: "RS-095", note: "まとめて手札に戻す（2体目以降）" },
  { id: "RS-566", note: "効果で場を離す（選択の解決中）" },
  { id: "XG3-012", note: "除外（カード個別の除外処理）" },
  { id: "XG6-057", note: "除外（カード個別の除外処理）" },
];

/** 各盤面で留まる効果を使った回数の下限。 */
const MIN_STAYS: Record<string, number> = { "クウガUF・ディケイドCF": 60, ジョーカーアンデッド: 10, 白熱する実況: 10 };

function triggersOf(d: Def): Trigger[] {
  return d.type === "operation" ? ["op"] : ["rush", "enter", "act"];
}

describe("留まる効果は、全カードの効果のどの離れ方でも選べる", () => {
  const defs = new Map([...allFieldCards, ...allOperations].map((d) => [d.id, d]));
  for (const c of FOUND) {
    it(`${c.id} ${c.note}`, () => {
      const d = defs.get(c.id);
      expect(d, c.id).toBeDefined();
      const rs = triggersOf(d!).map((t) => probeCard(d!, t));
      expect(rs.reduce((n, r) => n + r.stays, 0), "留まる効果を使う局面が出ない").toBeGreaterThan(0);
      expect(rs.flatMap((r) => r.hits)).toEqual([]);
    });
  }

  for (const board of STAY_BOARDS) {
    it(`全カードの効果 × ${board.name}`, async () => {
      const hits: string[] = [];
      let stays = 0;
      const targets = [...allFieldCards, ...allOperations];
      for (const d of targets) {
        await new Promise((resolve) => setImmediate(resolve));
        for (const t of triggersOf(d)) {
          const r = probeCard(d, t, board);
          stays += r.stays;
          hits.push(...r.hits);
        }
      }
      // 検査が空振りしていない（留まる効果を使う局面が十分に出た）。
      expect(stays).toBeGreaterThan(MIN_STAYS[board.name] ?? 20);
      expect([...new Set(hits)].sort()).toEqual([]);
    }, 900_000);
  }
});
