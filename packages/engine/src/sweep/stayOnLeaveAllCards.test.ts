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
import type { CardInstance, GameState } from "../types/game";
import { filthyAirActive } from "../rules/legend1/otherLinesNamedEffects";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type DriveResult, type Probe, type Tweak } from "./effectBoard";

const faceDown = (tag: string, n = 4): CardInstance[] => Array.from({ length: n }, (_, i) => ({ instanceId: `TST-OP~FD${tag}${i}`, cardId: "TST-OP", faceDown: true }));
const fieldIds = (base: string) => [`${base}~Sb`, `${base}~Sr`];

function withP2(s: GameState, f: (p: GameState["players"]["player2"]) => Partial<GameState["players"]["player2"]>): GameState {
  return { ...s, players: { ...s.players, player2: { ...s.players.player2, ...f(s.players.player2) } } };
}

/** 敵軍に置く「ユニットでなくなるとき…その場に留まる」カードの盤面。canStay はその時点で留まる効果を使える状態か。 */
type StayBoard = { name: string; ids: string[]; tweak: Tweak; canStay: (s: GameState, card: CardInstance) => boolean };

const BOARDS: StayBoard[] = [
  {
    // SK-004 クウガUF【凄まじき戦士】（重ねたウラ向きのカードを1枚捨札にして留める。強制）・XG2-042 ディケイドCF の※（オモテ向きの「仮面ライダー」のパワーを1枚捨札）
    name: "クウガUF・ディケイドCF",
    ids: [...fieldIds("SK-004"), ...fieldIds("XG2-042")],
    tweak: (s) =>
      withP2(s, (p2) => ({
        battle: [mk("SK-004", { instanceId: "SK-004~Sb", stackedCards: faceDown("b") }), mk("XG2-042", { instanceId: "XG2-042~Sb" }), ...p2.battle],
        rush: [mk("SK-004", { instanceId: "SK-004~Sr", stackedCards: faceDown("r") }), mk("XG2-042", { instanceId: "XG2-042~Sr" }), ...p2.rush],
        power: [...p2.power, ...["k1", "k2"].map((t) => mk("XG1-077", { instanceId: `XG1-077~S${t}`, faceDown: false }))],
      })),
    canStay: (s, card) => {
      if (card.cardId === "SK-004") return (card.stackedCards ?? []).some((c) => c.faceDown);
      if (filthyAirActive(s)) return false;
      return s.players.player2.power.some((c) => !c.faceDown && c.cardId === "XG1-077");
    },
  },
  {
    // XG6-031 ジョーカーアンデッドの※（自軍捨札を3枚除外）
    name: "ジョーカーアンデッド",
    ids: fieldIds("XG6-031"),
    tweak: (s) =>
      withP2(s, (p2) => ({
        battle: [mk("XG6-031", { instanceId: "XG6-031~Sb" }), ...p2.battle],
        rush: [mk("XG6-031", { instanceId: "XG6-031~Sr" }), ...p2.rush],
        discard: [...p2.discard, ...Array.from({ length: 6 }, (_, i) => mk("TST-OP", { instanceId: `TST-OP~JD${i}` }))],
      })),
    canStay: (s) => s.players.player2.discard.length >= 3,
  },
  {
    // RS-437 白熱する実況（常駐）: L ユニットは下に重ねたウラ向きのカードを1枚捨札にすれば留まる
    name: "白熱する実況",
    ids: fieldIds("RS-330"),
    tweak: (s) =>
      withP2(s, (p2) => ({
        battle: [mk("RS-330", { instanceId: "RS-330~Sb", stackedCards: faceDown("lb", 2) }), ...p2.battle],
        rush: [mk("RS-330", { instanceId: "RS-330~Sr", stackedCards: faceDown("lr", 2) }), ...p2.rush],
        operation: [...p2.operation, mk("RS-437", { instanceId: "RS-437~SR" })],
      })),
    canStay: (s, card) => s.players.player2.operation.some((c) => c.cardId === "RS-437") && (card.stackedCards ?? []).some((c) => c.faceDown),
  },
];

function fieldCard(s: GameState, id: string): CardInstance | undefined {
  const p = s.players.player2;
  return [...p.battle, ...p.rush].find((c) => c.instanceId === id);
}

/** 留まる効果を使えない理由がある（理由を書いて足す）。 */
const ALLOWED: Record<string, string> = {};
/** ユニット自身の※の「留まる」だけを使えなくする効果（常駐の「白熱する実況」では留まれる）。 */
const UNNAMED_TEXT_OFF: Record<string, string> = { "XG5-058": "選ばれたユニットが持つ効果名を持たないテキストは無効になり、発動もできない" };

type Trigger = "rush" | "enter" | "act" | "op";
type Def = { id: string; name: string; type: string };

function probeCard(d: Def, trigger: Trigger, board: StayBoard = BOARDS[0]!): { stays: number; hits: string[] } {
  const hits: string[] = [];
  let stays = 0;
  const probe = (where: string): Probe => ({
    react: (s, actions) => {
      const c = s.pendingEffectChoice;
      if (!c || c.playerId !== "player2") return undefined;
      const source = c.sourceInstanceId ?? "";
      if (!board.ids.includes(source) && source !== "RS-437~SR") return undefined;
      const take = actions.find((a) => !/^skip_|^pass_|decline/.test(a.type));
      if (take) stays += 1;
      return take;
    },
    afterAction: (before, after) => {
      for (const id of board.ids) {
        const was = fieldCard(before, id);
        if (!was) continue;
        if (fieldCard(after, id)) continue;
        if (UNNAMED_TEXT_OFF[d.id] && board.name !== "白熱する実況") continue;
        if (board.canStay(before, was) && !ALLOWED[d.id]) hits.push(`${d.id} ${d.name} (${where}) ${id} が留まる効果を選べずに場を離れた`);
      }
    },
  });
  const def = d as Parameters<typeof checkOnRush>[0];
  if (trigger === "act") {
    checkActivations(def, "first", board.tweak, () => probe("act"));
  } else {
    const run = trigger === "op" ? checkOperation : trigger === "rush" ? checkOnRush : checkEnterBattle;
    const out: DriveResult = run(def, "first", undefined, board.tweak, probe(trigger));
    void out;
  }
  return { stays, hits };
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

  for (const board of BOARDS) {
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
