/**
 * シュリケンジャーFM（SR-006）【超忍法・分身魔球】「これが自軍エリアにある間、自軍山札の上のカードが1枚オモテになるたび…」は、
 * 山札の上をオモテにするどの効果にも割り込める（#189: フォッグマザー【孵化を迎える厄災】で使えなかった）。
 *
 * 文面に「山札の上」「オモテ」とある全カードを、両軍のラッシュエリアに SR-006 を置いて全部のきっかけで動かし、山札の一番上のカードが
 * オモテになったら、その山札の持ち主に分身魔球の選択が出ていることを見る。対象のカードは文面から集めるので、新しく足したカードも入る。
 */
import { describe, expect, it } from "vitest";
import { revealNotices } from "../rules/revealNotice";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameState, PlayerId } from "../types/game";
import { allCards, runAllWays } from "./allTriggers";
import { mk, type Tweak } from "./effectBoard";

const targets = allCards.filter((d) => /山札の(一番)?上|山札[^。]*オモテ|オモテ[^。]*山札/.test((d.text ?? "").normalize("NFKC")));
const SIDES = ["player1", "player2"] as const;

const withShurikenger: Tweak = (s) => {
  const put = (p: PlayerId) => ({ ...s.players[p], rush: [...s.players[p].rush, mk("SR-006", { instanceId: `SR-006~${p}` })] });
  return { ...s, players: { player1: put("player1"), player2: put("player2") } };
};

/** この1手で公開されたカードのうち、手の前に山札の一番上にあったもの（持ち主ごと）。前に見せたカード（戻し先を知らせる 2 回目の公開）は数えない。 */
function topsRevealed(before: GameState, after: GameState, seen: Set<string>): PlayerId[] {
  const from = before.lastReveal?.seq ?? 0;
  const shown = new Set(revealNotices(after).filter((n) => n.seq > from).flatMap((n) => n.cards.map((c) => c.instanceId)));
  const tops = SIDES.filter((p) => before.players[p].deck[0] && shown.has(before.players[p].deck[0]!.instanceId) && !seen.has(before.players[p].deck[0]!.instanceId));
  shown.forEach((id) => seen.add(id));
  return tops;
}

/** 分身魔球を使えるシュリケンジャーが自軍エリアに残っている（追加条件の素材にされていない）。 */
const onField = (s: GameState, p: PlayerId): boolean => [...s.players[p].rush, ...s.players[p].battle].some((u) => u.instanceId === `SR-006~${p}`);

describe("山札の上をオモテにする全カードに、分身魔球が割り込める", () => {
  it("オモテにした山札の持ち主に、分身魔球の選択が出る", async () => {
    const problems = new Set<string>();
    const swapped = new Set<string>();
    for (const card of targets) {
      await yieldToEventLoop();
      for (const policy of ["first", "last"] as const) {
        runAllWays(card, policy, withShurikenger, (way) => {
          // 公開の窓を閉じてから選択が出る効果もあるので、オモテになった後、次にオモテになるか動きが終わるまでに出ればよい。
          const seen = new Set<string>();
          const owed = new Set<PlayerId>();
          const report = () => {
            for (const p of owed) problems.add(`${card.id} ${card.name}［${way}］${p === "player1" ? "自軍" : "敵軍"}山札の上がオモテになった`);
            owed.clear();
          };
          const note = (s: GameState) => {
            if (!/^sr006_bunshin/.test(s.pendingEffectChoice?.effectId ?? "")) return;
            owed.delete(s.pendingEffectChoice!.playerId);
            swapped.add(card.id);
          };
          return {
            afterAction: (before, after) => {
              const tops = topsRevealed(before, after, seen).filter((p) => before.players[p].hand.length > 0 && onField(after, p));
              if (tops.length > 0) report();
              tops.forEach((p) => owed.add(p));
              note(before);
              note(after);
              if (!Object.entries(after).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0))) report();
            },
          };
        });
      }
    }
    if (process.env.SWEEP_SHOW) console.log([...swapped].join(" "), targets.filter((d) => !swapped.has(d.id)).map((d) => d.id).join(" "));
    expect(swapped.size).toBeGreaterThan(25);
    expect([...problems]).toEqual([]);
  }, 300_000);
});
