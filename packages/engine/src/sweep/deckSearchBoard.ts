/**
 * 山札から選ぶ効果（rules/deckLook.ts isDeckSearchText）を全カードで使う盤面。
 * ふつうの盤面（allTriggers.ts）で働かないカードは SPECIAL に盤面を足す。deckPickAllCards・deckShuffleAllCards の共通部品。
 */
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { isDeckSearchText } from "../rules/deckLook";
import { allCards, runAllWays } from "./allTriggers";
import { mk, ownTurnBoard, type ChoicePolicy, type Probe, type Tweak } from "./effectBoard";
import { plainOperations, plainUnits } from "./rushBoard";

export const cardText = (id: string) => (allCards.find((d) => d.id === id)?.text ?? "").normalize("NFKC");
/** 山札全体から探すカード。 */
export const deckSearchCards = allCards.filter((d) => isDeckSearchText(d.text));

/**
 * 山札のカードを選ぶ窓を自分では開かないカード。
 * RS-359 デンジ犬アイシー: 合体などの素材を選ぶ窓に、補える山札のカードを場の素材と並べて出す（rules/legend1/icyLastResort.ts）。
 */
export const NO_DECK_WINDOW = new Set(["RS-359"]);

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

/** 山札（毎回、並びを変えて新しく作る）。 */
const deckOf = (ids: string[]) => ids.map((_, i) => mk(ids[(i * 7 + 3) % ids.length]!));
const withDeck = (ids: string[]): Tweak => (s) => patch(s, { deck: deckOf(ids) }, { deck: deckOf(ids) });

// XG5-085 グランナスカは、オモテになると【ワープ】が割り込むので山札に入れない。枚数は 7 で割り切れないようにする（deckOf）。
export const everyCard = allCards.map((d) => d.id).filter((id) => id !== "XG5-085");
export const RICH = everyCard.length % 7 === 0 ? everyCard.slice(1) : everyCard;

/** 選べるカード（picks）と、山札に触るカードを抜いた 12 枚の山札。 */
export const deckWithout = (picks: ReadonlySet<string>): string[] =>
  everyCard.filter((id) => !picks.has(id) && !cardText(id).includes("山札")).filter((_, k) => k % 37 === 0).slice(0, 12);

/** そのカードの効果を、この山札で全部のきっかけから使う。そのカードの選択が開くたびに、watch() の作った関数に盤面を渡す。 */
export function runDeckSearch(cardId: string, ids: string[], watch: () => (s: GameState) => void, policies: ChoicePolicy[] = ["first", "last"]): void {
  const special = SPECIAL[cardId];
  if (special) {
    runSpecial(cardId, special, deckOf(ids), watch());
    return;
  }
  const card = deckSearchCards.find((d) => d.id === cardId)!;
  for (const policy of policies) runAllWays(card, policy, withDeck(ids), () => ({ see: watch() }) as Probe);
}
