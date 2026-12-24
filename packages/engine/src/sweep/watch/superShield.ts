/**
 * ※超シールド進化で守ったユニットは、その効果では離れない・もう一度選ばされない（2026-12-08 #155: デモスト【雷の雄叫び】で、守ったあとに
 * 撃破の選択が開き直して、もう1体選べていた）。敵軍に超シールド進化を持つユニットを置き、使えるときは必ず使う。
 */
import { getLegalActions } from "../../core/legalActions";
import type { GameState } from "../../types/game";
import { mk, type DriveResult, type Probe, type Tweak } from "../effectBoard";

const P = (id: string, tag: string) => mk(id, { instanceId: `${id}~S${tag}` });
export const superShieldBoard: Tweak = (s) => {
  const p2 = s.players.player2;
  return {
    ...s,
    players: { ...s.players, player2: { ...p2, battle: [P("RS-052", "b1"), P("RS-055", "b2"), ...p2.battle], rush: [P("RS-052", "r1"), P("RS-055", "r2"), ...p2.rush] } },
  };
};

const onField = (s: GameState, id: string) => [...s.players.player2.rush, ...s.players.player2.battle].some((c) => c.instanceId === id);

export type SuperShieldWatch = Probe & { shielded: string[]; paid: Set<string> };
export type SuperShieldTally = { used: number; problems: Set<string> };

export function superShieldProbe(tally: SuperShieldTally, at: string): SuperShieldWatch {
  const w: SuperShieldWatch = {
    shielded: [],
    paid: new Set(),
    react: (s, actions) => {
      const shield = actions.find((a) => a.type === "use_super_shield" && !a.substituteInstanceId);
      if (!shield || !s.pendingLeave?.superShieldInstanceId) return undefined;
      w.shielded.push(s.pendingLeave.instanceId);
      w.paid.add(s.pendingLeave.superShieldInstanceId);
      tally.used += 1;
      return shield;
    },
    see: (s) => {
      const c = s.pendingEffectChoice;
      if (!c || c.playerId !== "player1") return;
      const legal = JSON.stringify(getLegalActions(s).filter((a) => a.playerId === "player1"));
      for (const id of w.shielded) if (onField(s, id) && legal.includes(`"${id}"`)) tally.problems.add(`${at} ${id} を守ったのに、${c.effectId} でもう一度選べる`);
    },
  };
  return w;
}

export function superShieldLost(r: DriveResult, w: SuperShieldWatch): string[] {
  if (r.kind === "error" || !r.state) return [];
  // BP が 0 以下のまま（XG3-023【大気爆裂マックスフィールド】の -2000）なら、守ってもまた撃破される。
  const byBp0 = (id: string) => r.state!.log.some((l) => l.includes("|rule_destroy|") && l.includes(`|${id.split("~")[0]}|`) && l.endsWith("|bp0"));
  return w.shielded.filter((id) => !w.paid.has(id) && !onField(r.state!, id) && !byBp0(id));
}
