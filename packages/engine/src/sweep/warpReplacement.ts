/**
 * XG5-085 グランナスカ【ワープ】の「そうしたとき、自軍山札の上から1枚をオモテにして、かわりに効果の対象にする。」を確かめる記録係。
 *
 * 効果を進める間の盤面を順に observe に渡すと、【ワープ】の確認が開いた時点で、出したときにかわりにオモテになるはずのカード
 * （オモテにする範囲のすぐ下＝山札の上から次の1枚。rules/promo/promo2Effects.ts）を覚え、出した後の盤面から
 * - かわりのカードを元の効果が使ったか（元の効果の公開の記録に出た／元の効果の選択の候補・見ているカードに出た／山札から動いた）
 * - グランナスカを元の効果がオモテにしたカードとして使っていないか（元の効果の公開の記録に出ていない）
 * を確かめる。利用者の依頼（2026-12-22）「起因となる処理に対して山札の上から1枚をオモテにして、かわりに効果の対象となってるかの網羅テスト」。
 */
import type { GameState, PlayerId, RevealNotice } from "../types/game";
import { revealNotices } from "../rules/revealNotice";

const WARP = /^xg5_085_warp/;
/** 割り込み（ワープ・分身魔球）自身の選択。元の効果の選択ではない。 */
const SWAP_CHOICE = /^(xg5_085_warp|sr006_bunshin)/;
/** client-core view/board.ts の VIEWED_META_KEYS と同じ（選択の付加情報のうち、見ている山札のカード）。 */
const VIEWED_META_KEYS = new Set(["top", "topId", "topInstanceId", "revealedId", "revealedInstanceIds", "picked", "remainingIds", "target", "ids"]);

type Warp = {
  owner: PlayerId;
  grannaska: string;
  /** 出したらかわりにオモテになるカード（山札が足りなければ無し）。 */
  replacement?: string;
  /** かわりのカードもグランナスカか（それなら続けて【ワープ】の確認が開くはず）。 */
  replacementIsGrannaska?: boolean;
  /** 出した（確定した）か。見送ったら確かめない。 */
  taken?: boolean;
  /** 確認が開いた時点の公開の記録の番号（これより後が出した後の記録）。 */
  seq: number;
  /** 出した後に、元の効果の選択で候補・見ているカードに出たもの。 */
  shown: Set<string>;
};

function choiceShows(s: GameState): string[] {
  const c = s.pendingEffectChoice;
  if (!c || SWAP_CHOICE.test(c.effectId) || c.revealGate) return [];
  const ids: unknown[] = [...c.validInstanceIds, ...(c.viewedInstanceIds ?? []), ...(c.deckLookInstanceIds ?? [])];
  for (const [k, v] of Object.entries(c)) {
    if (!k.endsWith("Meta") || !v || typeof v !== "object") continue;
    for (const [f, x] of Object.entries(v)) if (VIEWED_META_KEYS.has(f)) ids.push(...(Array.isArray(x) ? x : [x]));
  }
  return ids.filter((i): i is string => typeof i === "string");
}

export class WarpReplacementTracker {
  private readonly notices = new Map<number, RevealNotice>();
  private readonly warps: Warp[] = [];
  private openWarp: Warp | null = null;

  /** 効果を進める間の盤面（最初の盤面と、手を1つ適用するたびの盤面）。 */
  observe(s: GameState): void {
    for (const n of revealNotices(s)) if (!this.notices.has(n.seq)) this.notices.set(n.seq, n);
    // 前に開いていた【ワープ】の確認が閉じた: グランナスカがラッシュエリアに出ていれば出した。
    if (this.openWarp && !(s.pendingEffectChoice && WARP.test(s.pendingEffectChoice.effectId) && s.pendingEffectChoice.sourceInstanceId === this.openWarp.grannaska)) {
      const w = this.openWarp;
      w.taken = s.players[w.owner].rush.some((c) => c.instanceId === w.grannaska);
      this.openWarp = null;
    }
    const c = s.pendingEffectChoice;
    if (c && WARP.test(c.effectId) && !this.warps.some((w) => w.grannaska === c.sourceInstanceId && w.taken === undefined)) {
      // 共通の割り込み（promoMeta: オモテにする範囲 count のすぐ下がかわり）と、RS-367 の口（xg5Meta: グランナスカのすぐ下がかわり）。
      const meta = (c.promoMeta ?? {}) as { count?: number; top?: string };
      const deck = s.players[c.playerId].deck;
      const grannaska = meta.top ?? c.xg5Meta?.target ?? c.sourceInstanceId ?? "";
      const at = deck.findIndex((x) => x.instanceId === grannaska);
      const below = meta.count ?? (at >= 0 ? at + 1 : -1);
      const w: Warp = {
        owner: c.playerId,
        grannaska,
        replacement: below >= 0 ? deck[below]?.instanceId : undefined,
        replacementIsGrannaska: below >= 0 && deck[below]?.cardId === "XG5-085",
        seq: s.lastReveal?.seq ?? 0,
        shown: new Set(),
      };
      this.warps.push(w);
      this.openWarp = w;
    }
    for (const w of this.warps) if (w.taken) for (const id of choiceShows(s)) w.shown.add(id);
  }

  /** 【ワープ】で出して、かわりにオモテになるカードがあった回数（確かめた数）。 */
  get replacementCount(): number {
    return this.warps.filter((w) => w.taken && w.replacement).length;
  }

  /** かわりにオモテになったグランナスカで、続けて【ワープ】の確認が開いた回数。 */
  get chainCount(): number {
    return this.warps.filter((w) => this.warps.some((p) => p.taken && p.replacement === w.grannaska)).length;
  }

  /** 出したあと、かわりにオモテになったのもグランナスカなのに、続けて【ワープ】の確認が開かなかったもの。 */
  chainProblems(): string[] {
    return this.warps
      .filter((w) => w.taken && w.replacement && w.replacementIsGrannaska && !this.warps.some((x) => x.grannaska === w.replacement))
      .map((w) => `${w.replacement}: the Grannaska turned face up in place of ${w.grannaska} could not warp`);
  }

  /** 【ワープ】で出した回数。 */
  get warpCount(): number {
    return this.warps.filter((w) => w.taken).length;
  }

  /** 出したのに、かわりのカードを元の効果が使っていない／グランナスカを元の効果がオモテにしたカードとして使った、の一覧。 */
  problems(end: GameState): string[] {
    const out: string[] = [];
    for (const w of this.warps) {
      if (!w.taken) continue;
      const after = [...this.notices.values()].filter((n) => n.seq > w.seq && n.sourceCardId !== "XG5-085" && n.sourceCardId !== "SR-006");
      if (after.some((n) => n.cards.some((x) => x.instanceId === w.grannaska && x.destination !== "rush"))) {
        out.push(`${w.grannaska}: the original effect still used Grannaska`);
      }
      if (!w.replacement) continue;
      const inNotice = after.some((n) => n.cards.some((x) => x.instanceId === w.replacement));
      const inChoice = w.shown.has(w.replacement);
      // 山札から出た（手札・捨札・ラッシュエリア等に動かされた）。山札の中での順番の入れ替え（シャッフル）は数えない。
      const moved = !end.players[w.owner].deck.some((x) => x.instanceId === w.replacement);
      if (!inNotice && !inChoice && !moved) out.push(`${w.replacement}: the replacement was not used in place of ${w.grannaska}`);
    }
    return out;
  }
}
