/**
 * XG5-085 超時空戦闘母艦グランナスカ【ワープ】は、どの効果で山札のカードがオモテになっても割り込める。
 * 「これが自軍山札にある間、このカードがオモテになったとき、これを効果の対象にする前に自軍ラッシュエリアに出してもよい。
 *  そうしたとき、自軍山札の上から1枚をオモテにして、かわりに効果の対象にする。」（atwiki/page-2220。カード評価「乗車拒否や
 *  ボウケンシルバー（2nd）とプロバイダーベースを組み合わせればかなり容易く発動する」）
 *
 * 利用者の報告（2026-12-22 ?s=uGt4hc3C）: プロバイダーベースで山札の上に積んだグランナスカを乗車拒否でオモテにしても、
 * 【ワープ】せずに山札の下に戻った（RS-367 ゾロー兵だけ対応していた）。
 *
 * 本文に「山札の上から…オモテにする」があるカードを全部、お互いの山札の上にグランナスカを置いた盤面で使い、グランナスカを
 * オモテにした（公開の記録に出た）なら【ワープ】の確認が開いたことを確かめる。
 */
import { describe, expect, it } from "vitest";
import { revealNotices } from "../rules/revealNotice";
import type { GameState, PlayerId } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type DriveResult, type Probe } from "./effectBoard";

const TOP = /山札の(一番)?上から[^。]*?オモテに|その上から\d+枚をオモテ/;
const targets = [...allFieldCards, ...allOperations].filter((d) => d.id !== "XG5-085" && TOP.test((d.text ?? "").normalize("NFKC")));

const withGrannaska = (s: GameState): GameState => {
  const players = { ...s.players };
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    players[pid] = { ...players[pid], deck: [mk("XG5-085"), ...players[pid].deck] };
  }
  return { ...s, players };
};

type Seen = { warped: boolean };
const probe = (seen: Seen): Probe => ({
  afterAction: (_b, after) => {
    if (after.pendingEffectChoice?.effectId?.startsWith("xg5_085_warp")) seen.warped = true;
  },
});

function revealedGrannaska(o: DriveResult): boolean {
  if (!o.start || !o.state) return false;
  const tops = new Set((["player1", "player2"] as PlayerId[]).map((p) => o.start!.players[p].deck[0]?.instanceId));
  const from = o.start.lastReveal?.seq ?? 0;
  return revealNotices(o.state).some((n) => n.seq > from && n.cards.some((c) => tops.has(c.instanceId)));
}

function runs(cardId: string): Array<{ where: string; o: DriveResult; seen: Seen }> {
  const d = targets.find((x) => x.id === cardId)!;
  const out: Array<{ where: string; o: DriveResult; seen: Seen }> = [];
  const go = (where: string, f: (p: Probe) => DriveResult) => {
    const seen: Seen = { warped: false };
    out.push({ where, o: f(probe(seen)), seen });
  };
  if (d.type === "operation") {
    go("op", (p) => checkOperation(d, "first", undefined, withGrannaska, p));
    return out;
  }
  go("rush", (p) => checkOnRush(d, "first", undefined, withGrannaska, p));
  go("enter", (p) => checkEnterBattle(d, "first", undefined, withGrannaska, p));
  const seens: Seen[] = [];
  for (const a of checkActivations(d, "first", withGrannaska, () => {
    const seen: Seen = { warped: false };
    seens.push(seen);
    return probe(seen);
  })) {
    out.push({ where: `act ${a.where}`, o: a.outcome, seen: seens.shift()! });
  }
  return out;
}

describe("山札をオモテにする効果で、オモテになったグランナスカは【ワープ】できる", () => {
  it("対象のカードがある", () => {
    expect(targets.length).toBeGreaterThan(40);
  });
  for (const d of targets) {
    it(`${d.id} ${d.name}: グランナスカをオモテにしたら【ワープ】の確認が開く`, () => {
      const missed = runs(d.id).filter((r) => revealedGrannaska(r.o) && !r.seen.warped).map((r) => r.where);
      expect(missed).toEqual([]);
    });
  }
});
