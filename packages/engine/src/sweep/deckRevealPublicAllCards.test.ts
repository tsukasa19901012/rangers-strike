/**
 * 「山札の上から…をオモテにする」効果は、オモテにしたカードをお互いに見せる（公開の記録 GameState.lastReveal。client-core の
 * 「オモテにしたカード」の窓・対人戦 viewFor の revealedCards）。
 * ユーザー報告（2026-12-20、共有盤面 GFw9Gn7e）「ウォンタイガー（RS-293）の効果で相手の山札3枚を表にするときに裏返しになって
 * たりする」と「他山札を見る場合にも横展開して」から。選ぶ窓は選ぶ本人にしか見えないので、オモテにしたカードを相手が選ぶ効果
 * （RS-237 トリプルリキッドボンバー・RS-294 乱れ山彦など）や、CPU が使って CPU が並べる効果では、選ぶ窓では見せたことにならない。
 * deckTopRevealAllCards.test.ts（見る効果も含め、選ぶ窓でも見せたことにする）より厳しく、公開の記録だけを数える。
 * 見ること: 効果が山札の上のカードを使った（山札が動いた・公開の記録が増えた）なら、効果の前の山札の上のカードのどれかが公開の記録にある。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { revealNotices } from "../rules/revealNotice";
import type { GameState, PlayerId } from "../types/game";
import { ncBoard } from "../cardSpec/XG7-001-023.helpers";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, type DriveResult, type Probe } from "./effectBoard";

const TOP = /その上から\d+枚をオモテ|山札の(一番)?上(から\d+枚)?をオモテ|山札の(一番)?上の\d+枚をオモテ/;
const targets = [...allFieldCards, ...allOperations].filter((d) => TOP.test((d.text ?? "").normalize("NFKC")));

/** client-core view/board.ts の VIEWED_META_KEYS と同じ（選択の付加情報のうち、見ている山札のカード）。 */
const VIEWED_META_KEYS = new Set(["top", "topId", "topInstanceId", "revealedId", "revealedInstanceIds", "picked", "remainingIds", "target", "ids"]);

/** その盤面で開いているそのカードの選択が、UI で見せているカード（発動の確認の間は何も見せない）。 */
function choiceShows(s: GameState, cardId: string): string[] {
  const c = s.pendingEffectChoice;
  if (!c || c.sourceCardId !== cardId || c.revealGate) return [];
  const ids: unknown[] = [...c.validInstanceIds, ...(c.viewedInstanceIds ?? []), ...(c.deckLookInstanceIds ?? [])];
  for (const [k, v] of Object.entries(c)) {
    if (!k.endsWith("Meta") || !v || typeof v !== "object") continue;
    for (const [f, x] of Object.entries(v)) if (VIEWED_META_KEYS.has(f)) ids.push(...(Array.isArray(x) ? x : [x]));
  }
  return ids.filter((i): i is string => typeof i === "string");
}

/** 効果の前の、お互いの山札の上 5 枚。 */
const topsOf = (s: GameState) => new Set((["player1", "player2"] as PlayerId[]).flatMap((p) => s.players[p].deck.slice(0, 5).map((c) => c.instanceId)));
const deckKey = (s: GameState) => (["player1", "player2"] as PlayerId[]).map((p) => s.players[p].deck.map((c) => c.instanceId).join(",")).join("|");

type Run = { where: string; start: GameState; end: GameState; shown: Set<string> };

function noticesSince(start: GameState, end: GameState): string[] {
  const from = start.lastReveal?.seq ?? 0;
  return revealNotices(end).filter((n) => n.seq > from).flatMap((n) => n.cards.map((c) => c.instanceId));
}

/** effectBoard の盤面で使う（発動する／候補の最初を選ぶ）。 */
function boardRuns(cardId: string): Run[] {
  const d = targets.find((x) => x.id === cardId)!;
  const out: Run[] = [];
  const probe = (): Probe & { ids: Set<string> } => {
    const ids = new Set<string>();
    return { ids, see: () => {} };
  };
  const push = (where: string, o: DriveResult, p: { ids: Set<string> }) => {
    if (!o.start || !o.state) return;
    noticesSince(o.start, o.state).forEach((i) => p.ids.add(i));
    out.push({ where, start: o.start, end: o.state, shown: p.ids });
  };
  if (d.type === "operation") {
    const p = probe();
    push("op", checkOperation(d, "first", undefined, undefined, p), p);
    return out;
  }
  const r = probe();
  push("rush", checkOnRush(d, "first", undefined, undefined, r), r);
  const e = probe();
  push("enter", checkEnterBattle(d, "first", undefined, undefined, e), e);
  const probes: Array<Probe & { ids: Set<string> }> = [];
  for (const a of checkActivations(d, "first", undefined, () => {
    const p = probe();
    probes.push(p);
    return p;
  })) {
    push(`act ${a.where}`, a.outcome, probes.shift()!);
  }
  return out;
}

/** NC（コンビネーション）: 前に 0〜5 体並べて、そのカードの選択が出た盤面から進める。 */
function ncRun(cardId: string): Run | null {
  for (let n = 0; n < 6; n++) {
    let s: GameState;
    try {
      s = ncBoard(`${cardId}:x`, n);
    } catch {
      continue;
    }
    if (s.pendingEffectChoice?.sourceCardId !== cardId) continue;
    const start = s;
    const shown = new Set<string>();
    for (let step = 0; step < 60; step++) {
      const actor = getActionPlayerId(s);
      const legal = getLegalActions(s).filter((a) => a.playerId === actor && !/cancel|end_phase|end_turn/.test(a.type));
      const pending = Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));
      if (!pending || legal.length === 0) break;
      const use = legal.filter((a) => !/^skip_|^pass_|decline/.test(a.type));
      const next = actor === "player1" ? (use[0] ?? legal[0])! : (legal.find((a) => /^skip_|^pass_|decline/.test(a.type)) ?? legal[0])!;
      const r = applyAction(s, next);
      if (!r.ok) break;
      s = r.state!;
    }
    noticesSince(start, s).forEach((i) => shown.add(i));
    return { where: `nc(${n})`, start, end: s, shown };
  }
  return null;
}

/** その盤面で効果が山札の上のカードを使ったか: 山札が動いたか、公開の記録が増えたか、そのカードの選択が山札のカードを見せたか。 */
function used(run: Run): boolean {
  if (deckKey(run.start) !== deckKey(run.end)) return true;
  if ((run.end.lastReveal?.seq ?? 0) > (run.start.lastReveal?.seq ?? 0)) return true;
  return false;
}


describe("山札の上をオモテにする効果は、オモテにしたカードを公開の記録でお互いに見せる", () => {
  it("対象のカードを読めている", () => {
    expect(targets.map((d) => d.id)).toEqual(expect.arrayContaining(["RS-293", "RS-237", "RS-294"]));
  });

  it("山札の上のカードをオモテにした効果は、そのカードを公開の記録に残す", async () => {
    const hidden: string[] = [];
    const checked = new Set<string>();
    for (const [i, d] of targets.entries()) {
      if (i % 5 === 0) await new Promise((resolve) => setImmediate(resolve));
      const runs = boardRuns(d.id);
      const nc = ncRun(d.id);
      if (nc) runs.push(nc);
      for (const run of runs) {
        if (!used(run)) continue;
        checked.add(d.id);
        const tops = topsOf(run.start);
        if ([...run.shown].some((id) => tops.has(id))) continue;
        hidden.push(`${d.id} ${d.name} (${run.where})`);
      }
    }
    console.log(`checked ${checked.size}/${targets.length}: ${[...checked].sort().join(" ")}`);
    console.log(`not reached: ${targets.filter((d) => !checked.has(d.id)).map((d) => d.id).join(" ")}`);
    expect(hidden).toEqual([]);
  }, 300_000);
});
