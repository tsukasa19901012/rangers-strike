import type { GameState } from "../types/game";

/**
 * 「カード名を1つ宣言する」で宣言できるカード名（XG2-011 気伝武人ウォンタイガー・XG4-031 ロケットブースター）。
 *
 * ゲームのカード（定義）のカード名すべて。盤面・手札・山札にあるかどうかは問わない（本文に限定がない。atwiki/page-1804・page-2094）。
 * コマンダーカードは対象外（このゲームで使わない）。
 */
export function declarableCardNames(state: Pick<GameState, "definitions">): string[] {
  const names = new Set<string>();
  for (const def of Object.values(state.definitions)) {
    if (def?.name && (def.type === "unit" || def.type === "operation" || def.type === "vehicle")) names.add(def.name);
  }
  return [...names].sort();
}
