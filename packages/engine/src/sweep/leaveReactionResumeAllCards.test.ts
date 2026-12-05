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

describe("超シールド進化で守ったあと、撃破の選択が開き直さない・守ったユニットが残る（全カード）", () => {
  it("全カードの効果", async () => {
    const hits = new Set<string>();
    let shields = 0;
    type Watch = Probe & { protectedIds: string[]; substitutes: Set<string> };
    const watch = (d: { id: string; name: string }, where: string): Watch => {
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
            if (c.validInstanceIds.includes(id) && onField(s, id)) hits.add(`${d.id} ${d.name} (${where}, ${c.effectId}) 開き直し ${id}`);
          }
        },
      };
      return w;
    };
    const check = (d: { id: string; name: string }, where: string, w: Watch | undefined, outcome: DriveResult) => {
      if (!w || outcome.kind === "error" || !outcome.state || ALLOWED[d.id]) return;
      for (const id of w.protectedIds) {
        if (w.substitutes.has(id)) continue;
        if (!onField(outcome.state, id)) hits.add(`${d.id} ${d.name} (${where}) 守ったユニットが場にない ${id}`);
      }
    };
    const one = (d: { id: string; name: string }, where: string, go: (probe: Probe) => DriveResult) => {
      const w = watch(d, where);
      check(d, where, w, go(w));
    };
    const targets = [...allFieldCards, ...allOperations];
    for (const [i, d] of targets.entries()) {
      if (i % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
      for (const policy of ["first", "last"] as const) {
        if (d.type === "operation") {
          one(d, `op/${policy}`, (probe) => checkOperation(d, policy, undefined, tweak, probe));
          continue;
        }
        one(d, `rush/${policy}`, (probe) => checkOnRush(d, policy, undefined, tweak, probe));
        one(d, `enter/${policy}`, (probe) => checkEnterBattle(d, policy, undefined, tweak, probe));
        for (const a of checkActivations(d, policy, tweak, () => watch(d, `act/${policy}`))) {
          check(d, `act/${policy}/${a.where}`, a.probe as Watch | undefined, a.outcome);
        }
      }
    }
    // 検査が空振りしていない（超シールド進化を使う局面が十分に出た）。
    console.log("SHIELDS", shields);
    expect(shields).toBeGreaterThan(50);
    expect([...hits].sort()).toEqual([]);
  }, 900_000);
});
