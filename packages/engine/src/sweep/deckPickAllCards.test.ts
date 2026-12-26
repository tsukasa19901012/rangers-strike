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
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { DECK_LOOK_EFFECT_ID, isDeckSearchText } from "../rules/deckLook";
import { allCards, runAllWays } from "./allTriggers";
import { mk, ownTurnBoard, wholeDeckShownTo, type ChoicePolicy, type Probe, type Tweak } from "./effectBoard";
import { plainOperations, plainUnits } from "./rushBoard";

const text = (id: string) => (allCards.find((d) => d.id === id)?.text ?? "").normalize("NFKC");
const targets = allCards.filter((d) => isDeckSearchText(d.text));

/**
 * 山札のカードを選ぶ窓を自分では開かないカード。
 * RS-359 デンジ犬アイシー: 合体などの素材を選ぶ窓に、補える山札のカードを場の素材と並べて出す（rules/legend1/icyLastResort.ts）。
 */
const NO_DECK_WINDOW = new Set(["RS-359"]);

type Board = (deck: CardInstance[]) => GameState;
type Special = { board: Board; start: (a: GameAction, s: GameState) => boolean };
const patch = (s: GameState, p1: Partial<GameState["players"]["player1"]>, p2: Partial<GameState["players"]["player2"]> = {}): GameState => ({
  ...s,
  players: { player1: { ...s.players.player1, ...p1 }, player2: { ...s.players.player2, ...p2 } },
});
const down = (n: number) => Array.from({ length: n }, () => mk(plainUnits[0]!.id, { faceDown: true }));
const unitsWith = (...features: string[]) => features.map((f) => mk(plainUnits.find((d) => (d.features ?? []).includes(f))?.id ?? allCards.find((d) => d.type === "unit" && d.size === "S" && (d.features ?? []).includes(f))!.id));
const released = (cat: string, n: number) => Array.from({ length: n }, () => mk(plainOperations.find((d) => d.category === cat)!.id, { commandHeld: false }));
const mentions = (cardId: string) => (a: GameAction) => JSON.stringify(a).includes(`"${cardId}~`);

/** ふつうの盤面（allTriggers）では働かない効果の盤面。 */
const SPECIAL: Record<string, Special> = {
  // 1番目に出て、アタックするかわりに
  "RS-100": { board: (deck) => patch(ownTurnBoard("battle", {}, 8), { battle: [], rush: [mk("RS-100")], deck }), start: (a) => a.type === "move_to_battle" || a.type === "use_juu_kun_do" },
  "RS-307": { board: (deck) => patch(ownTurnBoard("battle", {}, 8), { battle: [], rush: [mk("RS-307")], deck }), start: (a) => a.type === "move_to_battle" || a.type === "use_juu_kun_do" },
  // 敵軍のラッシュに、カウンターを持つオペレーション（RS-247 疾風流超忍法）を使って捨札になったとき
  "RS-582": {
    board: (deck) => {
      const rushed = mk(plainUnits[0]!.id);
      const s = patch(ownTurnBoard("rush", {}, 8), { battle: [], rush: [mk("RS-582")], hand: [mk("RS-247")], command: released("MA", 2), deck }, { battle: [], rush: [rushed] });
      return { ...s, activePlayer: "player2", pendingRush: { rusherPlayerId: "player2", rushedInstanceId: rushed.instanceId, phasePlayerId: "player2" } };
    },
    start: mentions("RS-247"),
  },
  // ラッシュフェイズを行うかわりに、DA の自軍コマンドを3つホールドして
  "XG3-024": { board: (deck) => patch(ownTurnBoard("rush", {}, 8), { battle: [], rush: [mk("XG3-024")], hand: [], command: released("DA", 3), deck }), start: mentions("XG3-024") },
  "XG3-025": { board: (deck) => patch(ownTurnBoard("rush", {}, 8), { battle: [], rush: [mk("XG3-025")], hand: [], command: released("DA", 3), deck }), start: mentions("XG3-025") },
  // 2番目に出て、自軍コマンドが4つ以下
  "XG5-008": { board: (deck) => patch(ownTurnBoard("battle", {}, 8), { battle: [mk(plainUnits[0]!.id)], rush: [mk("XG5-008")], command: released("ET", 3), deck }), start: mentions("XG5-008") },
  // パワーゾーンのオモテ向きのカードがこれだけ
  "XG6-014": { board: (deck) => patch(ownTurnBoard("rush", {}, 1), { battle: [], rush: [], hand: [], power: [mk("XG6-014", { faceDown: false }), ...down(8)], deck }), start: mentions("XG6-014") },
  // 敵軍山札の上に「獣」がある（自軍ダメージ1点）
  "RM-004": {
    board: (deck) => {
      const s = ownTurnBoard("rush", {}, 9);
      return patch(s, { battle: [], rush: [], hand: [mk("RM-004")], command: released("OT", 2), power: [...s.players.player1.power, ...down(1)], deck }, { deck: [...unitsWith("獣"), ...s.players.player2.deck] });
    },
    start: mentions("RM-004"),
  },
  // 常駐: 「男」と「女」の自軍 S ユニットを捨札にして
  "RS-519": { board: (deck) => patch(ownTurnBoard("rush", {}, 8), { battle: [], rush: unitsWith("男", "女"), hand: [], operation: [mk("RS-519")], deck }), start: (a) => a.type === "activate_resident_operation" },
  // 常駐: 手札の RS-529 チェンジロボを見せ、オモテ向きの自軍パワーを2枚捨札にして
  "RS-525": { board: (deck) => patch(ownTurnBoard("rush", {}, 8), { battle: [], rush: [], hand: [mk("RS-529")], operation: [mk("RS-525")], deck }), start: (a) => a.type === "activate_resident_operation" },
  // バトルエリアからラッシュエリアに戻るとき（RK-156 はライドされていれば）
  "RK-156": {
    board: (deck) => {
      const bike = mk("RK-156");
      return patch(ownTurnBoard("start", {}, 8), { battle: [bike, mk(plainUnits[0]!.id, { mountedOnInstanceId: bike.instanceId })], rush: [], deck });
    },
    start: (a) => a.type === "return_all_battle_to_rush",
  },
  "XG3-098": { board: (deck) => patch(ownTurnBoard("start", {}, 8), { battle: [mk("XG3-098")], rush: [], deck }), start: (a) => a.type === "return_all_battle_to_rush" },
};

/** 特別な盤面で、始める手を打ち、そのカードの選択を先頭の候補で進める。選択が開くたびに see に渡す。 */
function runSpecial(cardId: string, { board, start }: Special, deck: CardInstance[], see: (s: GameState) => void): GameState {
  let s = board(deck);
  let started = false;
  for (let step = 0; step < 60; step++) {
    if (s.pendingEffectChoice?.sourceCardId === cardId) see(s);
    const actor = getActionPlayerId(s);
    const actions = getLegalActions(s).filter((a) => a.playerId === actor && !/cancel|end_phase|end_turn/.test(a.type));
    const begin = actions.filter((a) => start(a, s));
    let next: GameAction | undefined;
    if (s.pendingEffectChoice) {
      const own = actor === "player1" && s.pendingEffectChoice.sourceCardId === cardId;
      next = own ? (actions.find((a) => !/^skip_|decline/.test(a.type)) ?? actions[0]) : (actions.find((a) => /^skip_|decline/.test(a.type)) ?? actions[0]);
    } else if (!started || begin.length > 0) {
      next = begin[0];
      started = true;
    } else {
      // 支払い・見送り（カウンターの窓など）だけ進める。ふつうの手は打たない。
      next = actions.find((a) => /^(resolve_command_payment|pass_|skip_|confirm_|toggle_|select_)/.test(a.type));
    }
    if (!next) return s;
    const r = applyAction(s, next);
    if (!r.ok || !r.state) throw new Error(`${cardId}: ${next.type} ${r.ok ? "" : r.error}`);
    s = r.state;
  }
  throw new Error(`${cardId}: 60 手で終わらない（${s.pendingEffectChoice?.effectId ?? s.phase}）`);
}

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

/** 山札（毎回、並びを変えて新しく作る）。 */
const deckOf = (ids: string[]) => ids.map((_, i) => mk(ids[(i * 7 + 3) % ids.length]!));
const withDeck = (ids: string[]): Tweak => (s) => patch(s, { deck: deckOf(ids) }, { deck: deckOf(ids) });

function run(cardId: string, ids: string[]): Seen {
  const seen = newSeen();
  const special = SPECIAL[cardId];
  if (special) {
    runSpecial(cardId, special, deckOf(ids), watch(seen));
    return seen;
  }
  const card = targets.find((d) => d.id === cardId)!;
  for (const policy of ["first", "last"] as ChoicePolicy[]) runAllWays(card, policy, withDeck(ids), () => ({ see: watch(seen) }) as Probe);
  return seen;
}

// XG5-085 グランナスカは、オモテになると【ワープ】が割り込むので山札に入れない。枚数は 7 で割り切れないようにする（deckOf）。
const everyCard = allCards.map((d) => d.id).filter((id) => id !== "XG5-085");
const RICH = everyCard.length % 7 === 0 ? everyCard.slice(1) : everyCard;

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
      const rest = everyCard.filter((id) => !rich.picks.has(id) && !text(id).includes("山札")).filter((_, k) => k % 37 === 0).slice(0, 12);
      const none = run(d.id, rest);
      if (none.picks.size > 0) wrong.push(`${d.id} ${d.name}: 選べるカードが残っている ${[...none.picks]}`);
      if (!none.looked || none.hidden.size > 0) wrong.push(`${d.id} ${d.name}: 選べるカードがないと山札が見えない ${[...none.hidden]}`);
      if (none.unsorted.size > 0) wrong.push(`${d.id} ${d.name}: 選べるカードがないとき、山札の並びのまま見えている`);
    }
    expect(wrong).toEqual([]);
  }, 300_000);
});
