// 価値ネットのカード埋め込み（試し、2026-12-05 ユーザー「カードの埋め込み(A)」）用に、見えているカードの ID をゾーンごとに並べる。
// valueFeatures.ts の特徴はカードを性能（BP・SP・コスト等）だけで表すので、同じ性能の別カード（効果の違い）を見分けられない。
// ここではゾーンごとのカード ID を枠に入れ、学習側（scripts/nn/train.py --embed）がカードごとのベクトルを学んでゾーンごとに足す。
// 相手の手札・山札は入れない（見えない）。自分の山札は順番が分からないが、デッキリストから残りの顔ぶれは分かるので入れる。
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { opponent } from "../core/helpers";

/** ゾーンと枠の数。枠より多いカードは入らない（並びは場に出た順など、ゾーンの並びのまま）。 */
export const CARD_ZONES = [
  ["self_battle", 8],
  ["self_rush", 6],
  ["self_hand", 12],
  ["self_deck", 40],
  ["self_discard", 40],
  ["self_command", 10],
  ["self_power", 12],
  ["self_exile", 10],
  ["enemy_battle", 8],
  ["enemy_rush", 6],
  ["enemy_discard", 40],
  ["enemy_command", 10],
  ["enemy_power", 12],
  // 除外されたカード（オモテで公開。2026-12-05 ユーザー「互いの除外されたカードも」。対戦の約 15% で出る）。
  ["enemy_exile", 10],
] as const satisfies readonly (readonly [string, number])[];

export const CARD_SLOT_COUNT = CARD_ZONES.reduce((a, [, n]) => a + n, 0);

function zoneCards(state: GameState, playerId: PlayerId, zone: (typeof CARD_ZONES)[number][0]): readonly CardInstance[] {
  const self = state.players[playerId];
  const enemy = state.players[opponent(playerId)];
  switch (zone) {
    case "self_battle": return self.battle;
    case "self_rush": return self.rush;
    case "self_hand": return self.hand;
    case "self_deck": return self.deck;
    case "self_discard": return self.discard;
    case "self_command": return self.command;
    // パワーゾーンのウラのカードは自分には見える。
    case "self_power": return self.power;
    case "self_exile": return self.exile ?? [];
    case "enemy_battle": return enemy.battle;
    case "enemy_rush": return enemy.rush;
    case "enemy_discard": return enemy.discard;
    case "enemy_command": return enemy.command;
    case "enemy_power": return enemy.power.filter((c) => !c.faceDown);
    case "enemy_exile": return enemy.exile ?? [];
  }
}

/**
 * 見えているカードを、ゾーンごとの枠（CARD_ZONES の順、合計 CARD_SLOT_COUNT）に、indexOf(cardId) の値で入れる。
 * 空いた枠と、indexOf が 0 以下を返したカード（語彙に無いカード）は 0。
 */
export function encodeCardSlots(state: GameState, playerId: PlayerId, indexOf: (cardId: string) => number): Uint16Array {
  const out = new Uint16Array(CARD_SLOT_COUNT);
  let k = 0;
  for (const [zone, n] of CARD_ZONES) {
    const cards = zoneCards(state, playerId, zone);
    for (let i = 0; i < n; i++) out[k + i] = i < cards.length ? Math.max(0, indexOf(cards[i]!.cardId)) : 0;
    k += n;
  }
  return out;
}
