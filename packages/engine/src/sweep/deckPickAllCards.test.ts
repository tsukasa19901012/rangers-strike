/**
 * 山札から選ぶ効果は全部、山札の全部を選ぶ人に見せる（rules/deckLook.ts）。
 * ユーザー要望 2026-12-26: 「山札から選ぶ処理は全て、対象がなくても山札の全カードは対象外で表示するよう統一して」。
 *
 * 「自軍山札を見て…選び」と「自軍山札から…を1枚選び」のカードを全部、2 通りの山札で使う。
 *  1. 全カードを1枚ずつ入れた山札: 選べるカードがあり、残りの山札も全部見えている。
 *  2. 1. で選べたカードを抜いた山札: 選べるカードがなく、それでも山札の全部が見えている。
 * どちらも、見るだけのカードは山札の並びのままでは出ない（カード番号順）。効果が一度も働かなかったカードがあれば落ちる。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { DECK_LOOK_EFFECT_ID } from "../rules/deckLook";
import { deckSearchCards as targets, deckWithout, NO_DECK_WINDOW, RICH, runDeckSearch } from "./deckSearchBoard";
import { wholeDeckShownTo } from "./effectBoard";

type Seen = { picks: Set<string>; hidden: Set<string>; unsorted: Set<string>; looked: boolean };
const newSeen = (): Seen => ({ picks: new Set(), hidden: new Set(), unsorted: new Set(), looked: false });

/** 山札のカードを選ぶ窓と、山札を見るだけの窓を記録する。 */
function watch(seen: Seen): (s: GameState) => void {
  return (s) => {
    const p = s.pendingEffectChoice!;
    if (p.deckOrderMeta || p.revealGate) return;
    const deck = s.players[p.playerId].deck;
    const cardOf = new Map(deck.map((c) => [c.instanceId, c.cardId]));
    const picks = p.validInstanceIds.filter((id) => cardOf.has(id));
    const whole = wholeDeckShownTo(s) !== null;
    // 山札のカードを選ばない窓（代償の手札・コマンドなど）。
    if (picks.length === 0 && p.effectId !== DECK_LOOK_EFFECT_ID && !whole) return;
    for (const id of picks) seen.picks.add(cardOf.get(id)!);
    if (!whole) seen.hidden.add(p.effectId);
    else if (picks.length === 0) seen.looked = true;
    // 先にオモテにした数枚（RK-190 フォッグマザーの山札の上2枚など）は、オモテにした順のまま先頭に出る。
    for (const ids of [p.viewedInstanceIds ?? [], p.deckLookInstanceIds ?? []]) {
      const shown = ids.filter((id) => !p.validInstanceIds.includes(id)).map((id) => cardOf.get(id) ?? "");
      if (shown.length > 5 && shown.some((id, i) => i > 0 && shown[i - 1]! > id)) seen.unsorted.add(p.effectId);
    }
  };
}

function run(cardId: string, ids: string[]): Seen {
  const seen = newSeen();
  runDeckSearch(cardId, ids, () => watch(seen));
  return seen;
}

describe("山札から選ぶ効果は、選べるカードがあってもなくても、山札の全部を見せる", () => {
  it("対象のカードを読めている（「山札を見て」「山札から…選び」「山札か、…選び」）", () => {
    expect(targets.length).toBeGreaterThanOrEqual(72);
    expect(targets.map((d) => d.id)).toEqual(expect.arrayContaining(["XG3-063", "RS-404", "BK-001", "BK-018", "RK-022", "RM-010", "RS-411", "RS-472"]));
    // 山札の上のカードから選ぶ効果は入らない。
    expect(targets.map((d) => d.id)).not.toEqual(expect.arrayContaining(["RS-237"]));
  });

  it("全カード: 選べるカードがあるとき・ないとき", async () => {
    const wrong: string[] = [];
    for (const [i, d] of targets.entries()) {
      if (i % 3 === 0) await new Promise((resolve) => setImmediate(resolve));
      if (NO_DECK_WINDOW.has(d.id)) continue;
      const rich = run(d.id, RICH);
      if (rich.picks.size === 0) wrong.push(`${d.id} ${d.name}: 選べるカードがあっても窓が開かない`);
      if (rich.hidden.size > 0) wrong.push(`${d.id} ${d.name}: 山札の残りが見えない ${[...rich.hidden]}`);
      if (rich.unsorted.size > 0) wrong.push(`${d.id} ${d.name}: 山札の並びのまま見えている ${[...rich.unsorted]}`);
      const none = run(d.id, deckWithout(rich.picks));
      if (none.picks.size > 0) wrong.push(`${d.id} ${d.name}: 選べるカードが残っている ${[...none.picks]}`);
      if (!none.looked || none.hidden.size > 0) wrong.push(`${d.id} ${d.name}: 選べるカードがないと山札が見えない ${[...none.hidden]}`);
      if (none.unsorted.size > 0) wrong.push(`${d.id} ${d.name}: 選べるカードがないとき、山札の並びのまま見えている`);
    }
    expect(wrong).toEqual([]);
  }, 300_000);
});
