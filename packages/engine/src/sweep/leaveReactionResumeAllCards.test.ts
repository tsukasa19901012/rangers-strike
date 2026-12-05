/**
 * 撃破が離場の反応（RS-052【超シールド進化】）で止まったあと、確定済みの撃破の選択が開き直したり、守ったユニットまで撃破したり
 * しないか（2026-12-05 の報告「デモストの効果が2回発動している」の横展開。XG3-083【暗黒剣】の選択が開き直し、選び直すと
 * 超シールド進化で守った爆竜トリケラトプスも撃破していた）。
 *
 * 敵軍バトルエリア・ラッシュエリアに爆竜トリケラトプス（RS-052。WB の M）とアバレブルー（RS-055。WB の S）を置き、全カードの効果を
 * 試す。敵軍のユニットが撃破されるときに【超シールド進化】を使えるなら必ず使い、そのあと
 *  - 守ったユニットを候補に持つ、同じカードの効果の選択が自軍に開いた（開き直し）
 *  - 守ったユニットが最後に場にいない（効果がもう一度撃破した）
 * を拾う。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type DriveResult, type Probe, type Tweak } from "./effectBoard";

const P = (id: string, tag: string, extra: Partial<CardInstance> = {}) => mk(id, { instanceId: `${id}~S${tag}`, ...extra });

const tweak: Tweak = (s) => {
  const p2 = s.players.player2;
  return {
    ...s,
    players: {
      ...s.players,
      player2: {
        ...p2,
        battle: [P("RS-052", "b1"), P("RS-055", "b2"), ...p2.battle],
        rush: [P("RS-052", "r1"), P("RS-055", "r2"), ...p2.rush],
      },
    },
  };
};

const onField = (s: GameState, id: string) => [...s.players.player2.rush, ...s.players.player2.battle].some((c) => c.instanceId === id);

/**
 * 守ったユニットが残らなくてもよいもの（守ったあとに別の処理で場を離れる効果）。理由を書いて足す。
 */
const ALLOWED: Record<string, string> = {};

type Def = { id: string; name: string; type: string };
type Watch = Probe & { protectedIds: string[]; substitutes: Set<string> };
type Trigger = "rush" | "enter" | "act" | "op";

/** カード d の効果を trigger・policy で進め、超シールド進化を使った回数と、開き直し・守ったユニットの撃破を返す。 */
function probeCard(d: Def, trigger: Trigger, policy: "first" | "last"): { shields: number; hits: string[] } {
  const hits: string[] = [];
  let shields = 0;
  const where = `${trigger}/${policy}`;
  const watch = (): Watch => {
    const w: Watch = {
      protectedIds: [],
      // かわりに捨札にしたトリケラ（前に守られたユニットが、あとで別のユニットのかわりに捨札になるのは正しい）。
      substitutes: new Set<string>(),
      react: (s, actions) => {
        const shield = actions.find((a) => a.type === "use_super_shield" && !("substituteInstanceId" in a && a.substituteInstanceId));
        if (shield && s.pendingLeave?.superShieldInstanceId) {
          w.protectedIds.push(s.pendingLeave.instanceId);
          w.substitutes.add(s.pendingLeave.superShieldInstanceId);
          shields += 1;
          return shield;
        }
        return undefined;
      },
      see: (s) => {
        const c = s.pendingEffectChoice;
        if (!c || c.playerId !== "player1") return;
        for (const id of w.protectedIds) {
          if (c.validInstanceIds.includes(id) && onField(s, id)) hits.push(`${d.id} ${d.name} (${where}, ${c.effectId}) 開き直し ${id}`);
        }
      },
    };
    return w;
  };
  const check = (w: Watch | undefined, outcome: DriveResult, at = where) => {
    if (!w || outcome.kind === "error" || !outcome.state || ALLOWED[d.id]) return;
    for (const id of w.protectedIds) {
      if (w.substitutes.has(id)) continue;
      if (!onField(outcome.state, id)) hits.push(`${d.id} ${d.name} (${at}) 守ったユニットが場にない ${id}`);
    }
  };
  const def = d as Parameters<typeof checkOnRush>[0];
  if (trigger === "act") {
    for (const a of checkActivations(def, policy, tweak, watch)) check(a.probe as Watch | undefined, a.outcome, `${where}/${a.where}`);
  } else {
    const w = watch();
    const run = trigger === "op" ? checkOperation : trigger === "rush" ? checkOnRush : checkEnterBattle;
    check(w, run(def, policy, undefined, tweak, w));
  }
  return { shields, hits };
}

/**
 * 修正の前（2026-12-05 の main）にこの検査で見つかったカード。カードごとに、超シールド進化を使う局面が出ること（空振りしない）と、
 * 開き直し・守ったユニットの撃破が無いことを確かめる。★は守ったユニットまで撃破していたもの。
 */
const FOUND: Array<{ id: string; trigger: Trigger; policy: "first" | "last"; note: string }> = [
  { id: "RK-209", trigger: "enter", policy: "first", note: "エラスモテリウムオルフェノク" },
  { id: "RK-214", trigger: "enter", policy: "first", note: "仮面ライダーランス" },
  { id: "RK-234", trigger: "enter", policy: "first", note: "仮面ライダーケタロス" },
  { id: "RS-423", trigger: "rush", policy: "first", note: "ゲキタイガー" },
  { id: "RS-498", trigger: "rush", policy: "first", note: "ゲキウルフ" },
  { id: "RS-545", trigger: "rush", policy: "first", note: "究極大獣神" },
  { id: "RS-592", trigger: "enter", policy: "first", note: "エンジンオーG6" },
  { id: "XG1-050", trigger: "op", policy: "first", note: "ライダーシンドローム" },
  { id: "XG1-059", trigger: "enter", policy: "first", note: "仮面ライダーブレイドKF" },
  { id: "XG2-095", trigger: "enter", policy: "last", note: "ブラックビート" },
  { id: "XG3-014", trigger: "enter", policy: "first", note: "★ガオマッスル" },
  { id: "XG3-027", trigger: "rush", policy: "first", note: "★スティラコサウルス" },
  { id: "XG3-050", trigger: "rush", policy: "first", note: "★仮面ライダーゾルダ" },
  { id: "XG3-056", trigger: "enter", policy: "first", note: "★仮面ライダー響鬼" },
  { id: "XG3-083", trigger: "rush", policy: "first", note: "★宇宙忍デモスト" },
  { id: "XG3-084", trigger: "enter", policy: "first", note: "★大甲神カブテリオス" },
  { id: "XG3-090", trigger: "rush", policy: "first", note: "★スーパーブルービート" },
  { id: "XG4-089", trigger: "enter", policy: "first", note: "仮面ライダーW・JJ" },
  { id: "XG5-065", trigger: "op", policy: "first", note: "タイムベント" },
  { id: "XG7-041", trigger: "rush", policy: "first", note: "仮面ライダーW・CJGX" },
  { id: "XG7-063", trigger: "act", policy: "first", note: "シャークラーSM" },
];

describe("超シールド進化で守ったあと、撃破の選択が開き直さない・守ったユニットが残る（修正前に見つかったカード）", () => {
  const defs = new Map([...allFieldCards, ...allOperations].map((d) => [d.id, d]));
  for (const c of FOUND) {
    it(`${c.id} ${c.note}（${c.trigger}/${c.policy}）`, () => {
      const d = defs.get(c.id);
      expect(d, c.id).toBeDefined();
      const r = probeCard(d!, c.trigger, c.policy);
      expect(r.shields, "超シールド進化を使う局面が出ない").toBeGreaterThan(0);
      expect(r.hits).toEqual([]);
    });
  }
});

describe("超シールド進化で守ったあと、撃破の選択が開き直さない・守ったユニットが残る（全カード）", () => {
  it("全カードの効果", async () => {
    const hits: string[] = [];
    let shields = 0;
    const add = (r: { shields: number; hits: string[] }) => {
      shields += r.shields;
      hits.push(...r.hits);
    };
    const targets = [...allFieldCards, ...allOperations];
    for (const [i, d] of targets.entries()) {
      if (i % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
      for (const policy of ["first", "last"] as const) {
        if (d.type === "operation") {
          add(probeCard(d, "op", policy));
          continue;
        }
        for (const t of ["rush", "enter", "act"] as const) add(probeCard(d, t, policy));
      }
    }
    // 検査が空振りしていない（超シールド進化を使う局面が十分に出た。2026-12-05 は 72 回）。
    expect(shields).toBeGreaterThan(50);
    expect([...new Set(hits)].sort()).toEqual([]);
  }, 900_000);
});
