import type { GameState, PlayerId, PlayerState, SeabedDrawMeta } from "../types/game";
import { hasOperationEffect } from "../core/catalog";
import { requestDrawFromDeck } from "../rules/drawFromDeck";

export type SuperBrainDrawResult = {
  state: GameState;
  detail: string;
  pending?: boolean;
};

/**
 * ドローフェイズのドロー（RS-008 超頭脳があれば2枚ひいて1枚を捨札）。
 * 自軍ラッシュエリアの RS-122 ゴーゴーマリン【海底探査】で開く「上か下か」の選択の発動カードは、海底探査を持つ RS-122
 * （rules/pendingChoices.ts tryStartSeabedDrawChoice の既定）。以前は "RS-014"（ファイブテクター）を渡していて、海底探査の
 * 選択にファイブテクターのカードとテキストが出ていた（2026-12-15 X の報告）。
 */
export function applySuperBrainDraw(
  state: GameState,
  playerId: PlayerId,
  player: PlayerState,
  phasePlayerId: PlayerId,
  /** 海底ドロー等の選択が割り込んだとき、その解決後に再開する選択。 */
  seabedResume?: NonNullable<SeabedDrawMeta["resume"]>,
): SuperBrainDrawResult {
  const usesSuperBrain = hasOperationEffect(
    player,
    "super_brain",
    state.definitions,
  );

  if (!usesSuperBrain || player.deck.length < 2) {
    if (player.deck.length === 0) {
      // ルール: R-START-05, R-WIN-03 — ドローすべきときに引けなければ敗北（deckedOut を立てる）。
      const failed = requestDrawFromDeck(state, playerId, phasePlayerId, { count: 1 });
      return { state: failed.state, detail: "empty_deck" };
    }
    const result = requestDrawFromDeck(state, playerId, phasePlayerId, {
      count: 1,
      seabedResume,
    });
    if (result.pending) {
      return { state: result.state, detail: "seabed_pending", pending: true };
    }
    return { state: result.state, detail: "draw:1" };
  }

  const result = requestDrawFromDeck(state, playerId, phasePlayerId, {
    count: 2,
    superBrainDiscardSecond: true,
    seabedResume,
  });
  if (result.pending) {
    return { state: result.state, detail: "seabed_pending", pending: true };
  }
  return { state: result.state, detail: "super_brain:1" };
}
