/**
 * 山札のカードを選ぶ・並べる・見る効果の選択窓（GUI）で、選ぶ本人が見ているカードがオモテで描かれるかを、本文で山札に触れるカード
 * 全部（敵軍・相手・お互いの山札を含む）で確かめる。
 * ユーザー報告（2026-12-20、共有盤面 GFw9Gn7e）「気伝獣ウォンタイガー（RS-293）の効果で相手の山札3枚を表にするときに裏返しに
 * なってたりする」: 敵軍山札の上を好きな順に戻す窓で、選べる（番号を付ける）カードを裏で描いていた。見るだけのカードはオモテだった。
 *
 * 盤面と効果の進め方は engine sweep/effectBoard.ts（ラッシュしたとき・出たとき・オペレーション・起動効果）。人の軍が答える窓ごとに、
 * 山札にあって窓が出しているカード（選べる・並べる・見ている）が「裏」（kind hidden）でないことを見る。2つの束から選ぶ窓（RS-580。
 * 束は裏で出す）と、ウラ向きのカードは除く。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "@rangers-strike/engine";
import { allFieldCards, allOperations, checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, type Probe, type Tweak } from "../../../engine/src/sweep/effectBoard";
import { plainOperations, plainUnits } from "../../../engine/src/sweep/rushBoard";
import { ncBoard } from "../../../engine/src/cardSpec/XG7-001-023.helpers";
import { applyAction, getActionPlayerId, getLegalActions } from "../../../engine/src/index";
import { AppController } from "../app/controller";
import { parseSharePayload } from "../app/share";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";

const DECK = /山札/;
const targets = [...allFieldCards, ...allOperations].filter((d) => DECK.test((d.text ?? "").normalize("NFKC")));
/** 本文で敵軍・相手・お互いの山札に触れるカード（敵軍の山札を見る窓が開くはずのもの）。 */
const ENEMY_DECK = /(敵軍|相手|お互い|両軍|それぞれ)[^。]{0,12}山札/;
const enemyTargets = targets.filter((d) => ENEMY_DECK.test((d.text ?? "").normalize("NFKC")));

// 山札は 3 通り（いろいろ混ぜたもの／オペレーションだけ／特徴の少ない S ユニットだけ）。お互いの山札を同じにする。
const withDeck = (cards: () => string[]): Tweak => (s) => ({
  ...s,
  players: {
    player1: { ...s.players.player1, deck: cards().map((id) => mk(id)) },
    player2: { ...s.players.player2, deck: cards().map((id) => mk(id)) },
  },
});
const DECKS: Array<Tweak | undefined> = [
  undefined,
  withDeck(() => Array.from({ length: 12 }, (_, i) => plainOperations[i % plainOperations.length]!.id)),
  withDeck(() => Array.from({ length: 12 }, (_, i) => plainUnits[i % plainUnits.length]!.id)),
];

function windows(cardId: string): GameState[] {
  const d = targets.find((x) => x.id === cardId)!;
  const seen: GameState[] = [];
  const probe = (): Probe => ({ injected: true, see: (s) => seen.push(s) });
  for (const tweak of DECKS)
    for (const policy of ["first", "last"] as const) {
      if (d.type === "operation") checkOperation(d, policy, undefined, tweak, probe());
      else {
        checkOnRush(d, policy, undefined, tweak, probe());
        checkEnterBattle(d, policy, undefined, tweak, probe());
        checkActivations(d, policy, tweak, probe);
      }
    }
  seen.push(...ncWindows(cardId));
  return seen.filter((s) => s.pendingEffectChoice?.playerId === "player1" && !s.pendingEffectChoice.revealGate);
}

/** NC（コンビネーション）: 前に 0〜5 体並べて、そのカードの選択が出た盤面から進め、選択の盤面を集める（deckTopRevealAllCards と同じ進め方）。 */
function ncWindows(cardId: string): GameState[] {
  const out: GameState[] = [];
  for (let n = 0; n < 6; n++) {
    let s: GameState;
    try {
      s = ncBoard(`${cardId}:x`, n) as GameState;
    } catch {
      continue;
    }
    if (s.pendingEffectChoice?.sourceCardId !== cardId) continue;
    for (let step = 0; step < 60; step++) {
      if (s.pendingEffectChoice) out.push(s);
      const actor = getActionPlayerId(s);
      const legal = getLegalActions(s).filter((a) => a.playerId === actor && !/cancel|end_phase|end_turn/.test(a.type));
      const pending = Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));
      if (!pending || legal.length === 0) break;
      const use = legal.filter((a) => !/^skip_|^pass_|decline/.test(a.type));
      const next = actor === "player1" ? (use[0] ?? legal[0])! : (legal.find((a) => /^skip_|^pass_|decline/.test(a.type)) ?? legal[0])!;
      const r = applyAction(s, next);
      if (!r.ok) break;
      s = r.state! as GameState;
    }
    return out;
  }
  return out;
}

function gui(): AppController {
  const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  return app;
}

describe("山札のカードを出す効果の選択窓（オモテで描く）", () => {
  it("対象のカードを読めている", () => {
    expect(targets.map((d) => d.id)).toEqual(expect.arrayContaining(["RS-293", "RS-387", "XG2-048", "XG3-063", "RS-605"]));
  });

  it("山札にあって窓が出しているカード（選べる・並べる・見ている）は、敵軍の山札でも裏にならない", async () => {
    const app = gui();
    const wrong: string[] = [];
    const enemyWindows = new Set<string>();
    let opened = 0;
    for (const [i, d] of targets.entries()) {
      if (i % 5 === 0) await new Promise((resolve) => setImmediate(resolve));
      for (const s of windows(d.id)) {
        app.startSharedMatch(parseSharePayload({ v: 1, cpuLevel: 1, state: s })!);
        const dialog = app.view().gui?.dialog;
        if (!dialog) continue;
        const c = s.pendingEffectChoice!;
        if (c.deckPiles) continue;
        opened++;
        const deckOf = new Map<string, string>();
        for (const p of ["player1", "player2"] as const) for (const card of s.players[p].deck) deckOf.set(card.instanceId, p);
        for (const card of dialog.cards) {
          const id = card.instanceId!;
          const owner = deckOf.get(id);
          if (!owner) continue;
          const faceDown = s.players[owner as "player1" | "player2"].deck.find((x) => x.instanceId === id)?.faceDown;
          if (faceDown) continue;
          if (owner === "player2") enemyWindows.add(`${d.id} ${c.effectId}`);
          if (card.kind === "hidden") wrong.push(`${d.id} ${d.name} (${c.effectId}): ${owner === "player2" ? "敵軍" : "自軍"}山札の ${id} が裏`);
        }
      }
    }
    expect(opened).toBeGreaterThan(100);
    expect([...enemyWindows].some((w) => w.startsWith("RS-293 "))).toBe(true);
    expect([...new Set(wrong)]).toEqual([]);
    const reached = new Set([...enemyWindows].map((w) => w.split(" ")[0]));
    console.log(`windows ${opened}; enemy deck windows ${enemyWindows.size}: ${[...enemyWindows].sort().join(" / ")}`);
    console.log(`enemy-deck text cards without an enemy deck window: ${enemyTargets.filter((d) => !reached.has(d.id)).map((d) => d.id).join(" ")}`);
  }, 900_000);
});
