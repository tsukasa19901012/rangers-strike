/**
 * 全カードの効果で敵軍ユニットを場から離すとき、「ユニットでなくなるとき…その場に留まる」効果を選べるか。
 * 要望（2026-12-17）: ディケイドCF・クウガUF の留まる効果が、どの離れ方でもちゃんと発動できるように。
 * ルール: 「ユニットで無くなるのはエリアを離れる時全てを指す。」（2026-12-15 ユーザー裁定）
 *
 * 敵軍（player2）のバトルエリア・ラッシュエリアに
 *  - SK-004 仮面ライダークウガUF（ウラ向きのカードを4枚重ねる。【凄まじき戦士】は重ねたカードを1枚捨札にして留まる。強制）
 *  - XG2-042 仮面ライダーディケイドCF（※ オモテ向きの「仮面ライダー」のパワーを1枚捨札にすれば留まる。任意）
 * を置き、全カードの効果を試す。留まる効果を選べるときは必ず選び、留まれる状態のまま場を離れたら拾う。
 * 離場の共通処理（rules/operationCounters.ts tryLeaveField）を通らない移動は、操作の最後に場に戻して共通処理に並べ直す
 * （rules/missedLeaveNet.ts）。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { filthyAirActive } from "../rules/legend1/otherLinesNamedEffects";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type DriveResult, type Probe, type Tweak } from "./effectBoard";

const faceDown = (tag: string): CardInstance[] => Array.from({ length: 4 }, (_, i) => ({ instanceId: `TST-OP~FD${tag}${i}`, cardId: "TST-OP", faceDown: true }));
const KUUGA = (tag: string) => mk("SK-004", { instanceId: `SK-004~S${tag}`, stackedCards: faceDown(tag) });
const DECADE = (tag: string) => mk("XG2-042", { instanceId: `XG2-042~S${tag}` });
const STAY_IDS = ["SK-004~Sb", "SK-004~Sr", "XG2-042~Sb", "XG2-042~Sr"];

const tweak: Tweak = (s) => {
  const p2 = s.players.player2;
  return {
    ...s,
    players: {
      ...s.players,
      player2: {
        ...p2,
        battle: [KUUGA("b"), DECADE("b"), ...p2.battle],
        rush: [KUUGA("r"), DECADE("r"), ...p2.rush],
        power: [...p2.power, ...["k1", "k2"].map((t) => mk("XG1-077", { instanceId: `XG1-077~S${t}`, faceDown: false }))],
      },
    },
  };
};

function fieldCard(s: GameState, id: string): CardInstance | undefined {
  const p = s.players.player2;
  return [...p.battle, ...p.rush].find((c) => c.instanceId === id);
}

/** その時点で、留まる効果を使える状態か（クウガUF は重ねたウラ向きのカードがある、ディケイドCF は「仮面ライダー」のパワーがある）。 */
function canStay(s: GameState, card: CardInstance): boolean {
  if (card.cardId === "SK-004") return (card.stackedCards ?? []).some((c) => c.faceDown);
  if (filthyAirActive(s)) return false;
  return s.players.player2.power.some((c) => !c.faceDown && c.cardId === "XG1-077");
}

/** 留まる効果を使えない理由がある（理由を書いて足す）。 */
const ALLOWED: Record<string, string> = {};

type Trigger = "rush" | "enter" | "act" | "op";
type Def = { id: string; name: string; type: string };

function probeCard(d: Def, trigger: Trigger): { stays: number; hits: string[] } {
  const hits: string[] = [];
  let stays = 0;
  const probe = (where: string): Probe => ({
    react: (s, actions) => {
      const c = s.pendingEffectChoice;
      if (!c || c.playerId !== "player2" || !STAY_IDS.includes(c.sourceInstanceId ?? "")) return undefined;
      return actions.find((a) => !/^skip_|^pass_|decline/.test(a.type));
    },
    afterAction: (before, after) => {
      for (const id of STAY_IDS) {
        const was = fieldCard(before, id);
        if (!was) continue;
        const now = fieldCard(after, id);
        if (now) {
          if ((now.stackedCards?.length ?? 0) < (was.stackedCards?.length ?? 0)) stays += 1;
          continue;
        }
        if (after.players.player2.discard.some((c) => c.cardId === "XG1-077") && !before.players.player2.discard.some((c) => c.cardId === "XG1-077")) stays += 1;
        if (canStay(before, was) && !ALLOWED[d.id]) hits.push(`${d.id} ${d.name} (${where}) ${id} が留まる効果を選べずに場を離れた`);
      }
    },
  });
  const def = d as Parameters<typeof checkOnRush>[0];
  if (trigger === "act") {
    checkActivations(def, "first", tweak, () => probe("act"));
  } else {
    const run = trigger === "op" ? checkOperation : trigger === "rush" ? checkOnRush : checkEnterBattle;
    const out: DriveResult = run(def, "first", undefined, tweak, probe(trigger));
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

function triggersOf(d: Def): Trigger[] {
  return d.type === "operation" ? ["op"] : ["rush", "enter", "act"];
}

describe("留まる効果（クウガUF・ディケイドCF）は、全カードの効果のどの離れ方でも選べる", () => {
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

  it("全カードの効果", async () => {
    const hits: string[] = [];
    let stays = 0;
    const targets = [...allFieldCards, ...allOperations];
    for (const d of targets) {
      await new Promise((resolve) => setImmediate(resolve));
      for (const t of triggersOf(d)) {
        const r = probeCard(d, t);
        stays += r.stays;
        hits.push(...r.hits);
      }
    }
    // 検査が空振りしていない（留まる効果を使う局面が十分に出た。修正前 49 回、修正後 84 回）。
    expect(stays).toBeGreaterThan(60);
    expect([...new Set(hits)].sort()).toEqual([]);
  }, 900_000);
});
