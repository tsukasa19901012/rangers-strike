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
 * オモテにした（公開の記録に出た）なら【ワープ】の確認が開いたことを確かめる。出したときは、山札の上から次の1枚がかわりにオモテになり、
 * 元の効果がそれを使い、グランナスカをオモテにしたカードとして使っていないことも確かめる（sweep/warpReplacement.ts。利用者の依頼 2026-12-22）。
 */
import { describe, expect, it } from "vitest";
import { revealNotices } from "../rules/revealNotice";
import type { GameState, PlayerId } from "../types/game";
import { WarpReplacementTracker } from "./warpReplacement";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type DriveResult, type Probe } from "./effectBoard";

const TOP = /山札の(一番)?上から[^。]*?オモテに|その上から\d+枚をオモテ/;
const targets = [...allFieldCards, ...allOperations].filter((d) => d.id !== "XG5-085" && TOP.test((d.text ?? "").normalize("NFKC")));

/** お互いの山札の上に n 枚のグランナスカを積む（n が多ければ、かわりにオモテになるカードもグランナスカになる）。 */
const stacked = (n: number) => (s: GameState): GameState => {
  const players = { ...s.players };
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    players[pid] = { ...players[pid], deck: [...Array.from({ length: n }, () => mk("XG5-085")), ...players[pid].deck] };
  }
  return { ...s, players };
};
const withGrannaska = stacked(1);
/** 続けて【ワープ】の確認用: オモテにする枚数（多くて5枚）より多く積み、かわりのカードもグランナスカにする。 */
const withGrannaskaStack = stacked(6);

type Seen = { warped: boolean; tracker: WarpReplacementTracker };
const newSeen = (): Seen => ({ warped: false, tracker: new WarpReplacementTracker() });
const probe = (seen: Seen): Probe => ({
  afterAction: (before, after) => {
    seen.tracker.observe(before);
    seen.tracker.observe(after);
    if (after.pendingEffectChoice?.effectId?.startsWith("xg5_085_warp")) seen.warped = true;
  },
  // 相手（player2）の山札のグランナスカも出す（かわりのカードを確かめるため）
  react: (s, actions) => (s.pendingEffectChoice?.effectId?.startsWith("xg5_085_warp") ? actions.find((a) => a.type === "confirm_effect_choice") : undefined),
});

function revealedGrannaska(o: DriveResult): boolean {
  if (!o.start || !o.state) return false;
  const tops = new Set((["player1", "player2"] as PlayerId[]).map((p) => o.start!.players[p].deck[0]?.instanceId));
  const from = o.start.lastReveal?.seq ?? 0;
  return revealNotices(o.state).some((n) => n.seq > from && n.cards.some((c) => tops.has(c.instanceId)));
}

function runs(cardId: string, tweak: (s: GameState) => GameState = withGrannaska): Array<{ where: string; o: DriveResult; seen: Seen }> {
  const d = targets.find((x) => x.id === cardId)!;
  const out: Array<{ where: string; o: DriveResult; seen: Seen }> = [];
  const go = (where: string, f: (p: Probe) => DriveResult) => {
    const seen = newSeen();
    out.push({ where, o: f(probe(seen)), seen });
  };
  if (d.type === "operation") {
    go("op", (p) => checkOperation(d, "first", undefined, tweak, p));
    return out;
  }
  go("rush", (p) => checkOnRush(d, "first", undefined, tweak, p));
  go("enter", (p) => checkEnterBattle(d, "first", undefined, tweak, p));
  const seens: Seen[] = [];
  for (const a of checkActivations(d, "first", tweak, () => {
    const seen = newSeen();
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
      const all = runs(d.id);
      const missed = all.filter((r) => revealedGrannaska(r.o) && !r.seen.warped).map((r) => r.where);
      expect(missed).toEqual([]);
      // 出したら、山札の上から次の1枚がかわりにオモテになり、元の効果がそれを使う（グランナスカは使わない）
      const notReplaced = all.flatMap((r) => (r.o.state ? r.seen.tracker.problems(r.o.state).map((p) => `${r.where}: ${p}`) : []));
      expect(notReplaced).toEqual([]);
      if (all.some((r) => r.seen.warped)) expect(all.reduce((n, r) => n + r.seen.tracker.replacementCount, 0)).toBeGreaterThan(0);
    });
  }
});

/**
 * かわりにオモテになったカードもグランナスカなら、それも「オモテになった」カードなので続けて【ワープ】できる
 * （利用者の決定 2026-12-22「1でお願い。横展開確認のテストも追加して。」。atwiki/page-2220 コメント「プロバイダーベースで積み込んで乗車拒否をすれば3体ラッシュ」）。
 * お互いの山札の上に6枚積んだ盤面で、出したあとかわりにオモテになったグランナスカでも【ワープ】の確認が開くことを確かめる。
 */
describe("かわりにオモテになったのもグランナスカなら、続けて【ワープ】できる", () => {
  for (const d of targets) {
    it(`${d.id} ${d.name}: かわりのグランナスカでも【ワープ】の確認が開く`, () => {
      const all = runs(d.id, withGrannaskaStack);
      const notChained = all.flatMap((r) => r.seen.tracker.chainProblems().map((p) => `${r.where}: ${p}`));
      expect(notChained).toEqual([]);
      const notReplaced = all.flatMap((r) => (r.o.state ? r.seen.tracker.problems(r.o.state).map((p) => `${r.where}: ${p}`) : []));
      expect(notReplaced).toEqual([]);
      // 【ワープ】で出したなら、かわりにオモテになったグランナスカでも開いている（オモテにする範囲が6枚以上のものは、かわりのカードがグランナスカでない）
      const chainable = all.some((r) => r.seen.tracker.warpCount > 0 && r.seen.tracker.chainCount + r.seen.tracker.chainProblems().length > 0);
      if (all.some((r) => r.seen.warped) && chainable) expect(all.reduce((n, r) => n + r.seen.tracker.chainCount, 0)).toBeGreaterThan(0);
    });
  }
});
