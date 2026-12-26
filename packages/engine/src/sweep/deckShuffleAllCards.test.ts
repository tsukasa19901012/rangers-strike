/**
 * 「…自軍山札から…選び…てもよい。その後、山札をシャッフルする」は、山札を見たら、選ばなくても・選べるカードがなくてもシャッフルする。
 * 出典: 公式Q&A（RS-251 ブン・ターの特訓「山札に１枚も無かった場合でも、その後山札をシャッフルしなければなりませんか？」「はい、シャッフル
 * してください」、atwiki/page-672 Q2 RK-146 デネブ）。
 * ユーザー報告・依頼 2026-12-26: 「選ばない」で閉じるとシャッフルしないカード（RS-404 マーフィーK9 など）があった。
 *
 * 山札から選ぶカード（deckSearchBoard.ts）を全部、選べるカードがある山札とない山札で使い、山札を見る窓が開くたびに、その盤面の写しで
 * 「選ばない」・1枚選んでやめる・選べるだけ選ぶ、を最後まで進めて、窓を開いた後に、その山札がシャッフルされたことを確かめる。
 */
import { describe, expect, it } from "vitest";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { applyAction } from "../core/applyAction";
import { currentShuffleEpoch, deckShuffledSince } from "../core/deckShuffle";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { cardText, deckSearchCards, deckWithout, NO_DECK_WINDOW, RICH, runDeckSearch } from "./deckSearchBoard";
import { wholeDeckShownTo } from "./effectBoard";

/** 「置いてもよい。そうしたとき、山札をシャッフルした後で」: 選ばなければシャッフルしない。 */
const ONLY_WHEN_PICKED = new Set(["RS-526", "PR-025"]);

/**
 * 山札をシャッフルしてから見せる効果（選ぶ前にシャッフルを済ませている）。持ち主も山札の順を知らないままなので、選んだ後のシャッフルと変わらない。
 * 窓を開く前のシャッフルから数える。
 */
const SHUFFLED_BEFORE = new Set(["RS-249", "RS-251", "RS-366", "XG2-087", "XG3-024", "XG3-025"]);

/** 選択ではない途中の印（スタートフェイズで戻す途中・バトルに出た直後）。ここで次の手を打つと、ほかの効果のシャッフルを数えてしまう。 */
const NOT_A_CHOICE = new Set(["pendingBattleToRushPhasePlayerId", "pendingBattleEntry"]);

const DECLINE = /^(skip_|pass_)|decline/;
type Way = "decline" | "one" | "all";

/** その窓に way で答え、残りの選択を見送って、開いている選択がなくなるまで進める。答えられなければ null。 */
function answered(state: GameState, way: Way): GameState | null {
  const cardId = state.pendingEffectChoice!.sourceCardId;
  let s = state;
  let picked = 0;
  for (let step = 0; step < 60; step++) {
    if (!Object.entries(s).some(([k, v]) => /^pending/.test(k) && !NOT_A_CHOICE.has(k) && v != null && !(Array.isArray(v) && v.length === 0))) return s;
    const actor = getActionPlayerId(s);
    const actions = getLegalActions(s).filter((a) => a.playerId === actor && !/cancel|end_phase|end_turn/.test(a.type));
    const own = s.pendingEffectChoice?.sourceCardId === cardId && wholeDeckShownTo(s) !== null;
    const decline = actions.find((a) => DECLINE.test(a.type));
    const finish = decline ?? actions.find((a) => a.type === "confirm_effect_choice");
    let next: GameAction | undefined;
    if (own && step === 0 && way === "decline") {
      if (!decline) return null;
      next = decline;
    } else if (own && way !== "decline" && (way === "all" || picked === 0)) {
      next = actions.find((a) => a.type === "resolve_effect_choice") ?? finish;
      if (next?.type === "resolve_effect_choice") picked++;
      else if (picked === 0) return null;
    } else next = finish ?? actions[0];
    if (!next) return s;
    const r = applyAction(s, next);
    if (!r.ok || !r.state) throw new Error(`${cardId} ${way}: ${next.type} ${r.ok ? "" : r.error}`);
    s = r.state;
  }
  throw new Error(`${cardId} ${way}: 60 手で終わらない（${s.pendingEffectChoice?.effectId ?? s.phase}）`);
}

type Found = { picks: Set<string>; windows: number; missing: Set<string> };

function check(cardId: string, ids: string[]): Found {
  const found: Found = { picks: new Set(), windows: 0, missing: new Set() };
  runDeckSearch(cardId, ids, () => {
    const start = currentShuffleEpoch();
    let done = false;
    return (s) => {
      const p = s.pendingEffectChoice!;
      const owner = wholeDeckShownTo(s) as PlayerId | null;
      if (!owner || p.deckOrderMeta || p.revealGate) return;
      const cardOf = new Map(s.players[owner].deck.map((c) => [c.instanceId, c.cardId]));
      const picks = p.validInstanceIds.filter((id) => cardOf.has(id));
      for (const id of picks) found.picks.add(cardOf.get(id)!);
      if (done) return;
      done = true;
      found.windows++;
      // 選べるカードがないときは、シャッフルしてから見せる効果もある（見せる順はカード番号順）。
      const since = picks.length > 0 && !SHUFFLED_BEFORE.has(cardId) ? currentShuffleEpoch() : start;
      for (const way of (picks.length > 0 ? ["decline", "one", "all"] : ["decline"]) as Way[]) {
        if (way === "decline" && picks.length > 0 && ONLY_WHEN_PICKED.has(cardId)) continue;
        const end = answered(s, way);
        if (end && !deckShuffledSince(end, owner, since)) found.missing.add(picks.length > 0 ? way : "none");
      }
    };
  });
  return found;
}

describe("山札を見て選ぶ効果は、選ばなくても、その後に山札をシャッフルする", () => {
  it("対象のカードの文面は、全部「その後、山札をシャッフル」か、選んだときのシャッフル", () => {
    const odd = deckSearchCards.map((d) => d.id).filter((id) => !/(その後|置いた後|そうしたとき)、?[^。]*(山札をシャッフル|山札に戻してシャッフル)/.test(cardText(id)));
    expect(odd).toEqual([]);
  });

  it("全カード: 選ばない・1枚だけ選ぶ・選べるだけ選ぶ・選べるカードがない", async () => {
    const wrong: string[] = [];
    for (const [i, d] of deckSearchCards.entries()) {
      if (i % 3 === 0) await new Promise((resolve) => setImmediate(resolve));
      if (NO_DECK_WINDOW.has(d.id)) continue;
      const rich = check(d.id, RICH);
      const none = check(d.id, deckWithout(rich.picks));
      if (rich.windows === 0 || none.windows === 0) wrong.push(`${d.id} ${d.name}: 窓が開かない（${rich.windows}・${none.windows}）`);
      const missing = [...rich.missing, ...(ONLY_WHEN_PICKED.has(d.id) ? [] : none.missing)];
      if (missing.length > 0) wrong.push(`${d.id} ${d.name}: シャッフルしない（${missing.join("・")}）`);
    }
    expect(wrong).toEqual([]);
  }, 300_000);
});
