/**
 * 選択が同じときに2つ以上重なる盤面を、全カードについて作る。
 *
 * 2026-12-29 報告: デモストをパワーゾーンからラッシュすると、自身の【暗黒剣】の選択が開いている間は RS-124 超電子レーダーの「1枚選んで」を
 * 聞かずに、先頭のカードを戻していた。同じ原因（ほかの選択が開いているので、聞かずに決める・効果ごと飛ばす）が、ほかのカードにもないかを見る。
 *
 * 選択を開くカード C ごとに、同じきっかけで選択を開くカード（PARTNERS）を1枚足し、C の選択が1つも減らないことを見る。
 * C は全カードから、1枚だけのときに選択を開いたものを集める（新しく足したカードも入る）。相手役の選択は「発動しない」を選ぶ
 * （発動すると盤面が変わり、C の選べるカードが無くなることがあるため）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { runAllWays, type Way } from "./allTriggers";
import { mk, type Probe, type Tweak } from "./effectBoard";

export type Partner = { id: string; owner: PlayerId; zone: "rush" | "battle" | "operation" | "hand" | "power" };
const at = (id: string, owner: PlayerId, zone: Partner["zone"]): Partner => ({ id, owner, zone });

/** 同じきっかけで選択を開く相手役。C の並び順（NC）と自軍のユニットの数え方が変わらない置き方を選んである。 */
export const PARTNERS: Partial<Record<Way, Partner[]>> = {
  rush: [
    at("RS-124", "player1", "operation"), // 超電子レーダー
    at("RK-053", "player2", "battle"), // 【ガタックバルカン】
    at("RK-293", "player2", "battle"), // 【捕縛する鞭】
    at("RS-558", "player1", "rush"), // キーホルダーの願い
    at("SR-006", "player1", "rush"), // 【超忍法・分身魔球】
  ],
  enter: [
    at("RS-504", "player1", "rush"), // 【臨獣カメレオン拳】
    at("RM-017", "player1", "operation"),
    at("RS-029", "player2", "operation"), // 勇気の魔法
    at("RK-272", "player2", "rush"),
    at("XG5-070", "player2", "rush"),
  ],
  nc: [at("RS-504", "player1", "rush"), at("RM-017", "player1", "operation"), at("XG1-038", "player2", "rush")],
  destroyed: [
    at("RS-238", "player1", "rush"),
    at("XG2-029", "player2", "rush"), // 【災魔ツリー】
    at("XG6-001", "player1", "operation"), // 火の山、吠える
    at("RK-303", "player1", "hand"), // 【擬態の解除】
    at("RK-003", "player1", "operation"),
  ],
  attack: [
    at("XG2-029", "player1", "rush"),
    at("XG6-001", "player2", "operation"),
    at("RK-303", "player2", "hand"),
    at("RK-081", "player1", "operation"), // ゲゲル
    at("XG7-012", "player2", "battle"), // 【荒ぶるダイノガッツ】
    at("RK-238", "player1", "rush"), // 【魂の捕獲】
    at("XP-016", "player2", "rush"),
    at("RS-583", "player2", "battle"),
  ],
  end: [
    at("XG7-042", "player1", "rush"),
    at("XG1-098", "player1", "rush"),
    at("XG1-098", "player2", "rush"),
    at("RK-260", "player1", "rush"),
    at("XG6-062", "player1", "rush"),
    at("XG4-039", "player1", "rush"),
    at("RS-413", "player2", "battle"),
    at("XG3-009", "player2", "rush"), // 【戦いの記録】（次のスタートフェイズの始め）
    at("RS-360", "player2", "rush"),
    at("RS-288", "player1", "rush"), // 【ドラゴンハーレー】
  ],
  effEnter: [at("RS-452", "player2", "battle"), at("RS-504", "player1", "rush")],
};

export const PARTNER_WAYS = Object.keys(PARTNERS) as Way[];

const DECLINE = /^skip_|^pass_|decline/;

export type Seen = { own: Set<string>; others: Set<string> };

/** card の選択（own）と、ほかのカードの選択（others。`カード番号::効果`）を記録する。card の選択は発動し、ほかは発動しない。 */
function recorder(card: CardDefinition, seen: Seen): Probe {
  const note = (s: GameState) => {
    const c = s.pendingEffectChoice;
    if (!c) return;
    if (c.sourceCardId === card.id) seen.own.add(c.effectId);
    else seen.others.add(`${c.sourceCardId}::${c.effectId}`);
  };
  return {
    pick: (s: GameState, actions: GameAction[]) => {
      note(s);
      const c = s.pendingEffectChoice;
      if (!c || c.effectId === "rush_trigger_order" || c.kind === "simultaneous_order") return undefined;
      const use = actions.filter((a) => !DECLINE.test(a.type));
      if (c.sourceCardId === card.id) return use[0] ?? actions[0];
      return actions.find((a) => DECLINE.test(a.type)) ?? use[0];
    },
    afterAction: (_before, after) => note(after),
  };
}

export function withPartner(partner: Partner): Tweak {
  return (s) => {
    const player = s.players[partner.owner];
    return { ...s, players: { ...s.players, [partner.owner]: { ...player, [partner.zone]: [...player[partner.zone], mk(partner.id)] } } };
  };
}

/** card を way で使い、開いた選択を返す。 */
export function choicesSeen(card: CardDefinition, way: Way, tweak?: Tweak): Seen {
  const seen: Seen = { own: new Set(), others: new Set() };
  runAllWays(card, "first", tweak, () => recorder(card, seen), new Set([way]));
  return seen;
}

export type Lost = { card: CardDefinition; way: Way; partner: Partner; missing: string[] };
export type Tally = { opened: Map<Way, Set<string>>; overlapped: number; lost: Lost[] };

/** 相手役を足すと、自軍のユニットの数の条件が変わって発動しなくなるもの（選択が消えたのではない）。 */
const COUNTS_UNITS = new Set(["RS-491::RS-504"]); // 【目覚めた凶暴性】「自軍Sユニットの数が敵軍Sユニットの数より少なければ」

/** card の選択が、相手役の選択と重なっても1つも消えないかを見る。 */
export function checkOverlaps(card: CardDefinition, ways: readonly Way[], tally: Tally): void {
  for (const way of ways) {
    const alone = choicesSeen(card, way);
    if (alone.own.size === 0) continue;
    (tally.opened.get(way) ?? tally.opened.set(way, new Set()).get(way)!).add(card.id);
    for (const partner of PARTNERS[way] ?? []) {
      if (partner.id === card.id || COUNTS_UNITS.has(`${card.id}::${partner.id}`)) continue;
      const both = choicesSeen(card, way, withPartner(partner));
      if (![...both.others].some((k) => k.startsWith(`${partner.id}::`))) continue;
      tally.overlapped += 1;
      const missing = [...alone.own].filter((id) => !both.own.has(id));
      if (missing.length > 0) tally.lost.push({ card, way, partner, missing });
    }
  }
}
