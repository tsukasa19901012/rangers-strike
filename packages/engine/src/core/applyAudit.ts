import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";

/** 合法手を1つ適用した前後の盤面を見る、テスト用の見張り（testing/applyAudit.setup.ts）。本番では何も登録しない。 */
export type ApplyAudit = (before: GameState, action: GameAction, after: GameState) => void;

let current: ApplyAudit | null = null;

export function setApplyAudit(audit: ApplyAudit | null): void {
  current = audit;
}

/** 見張りの中で適用した手は見張らない。 */
export function runApplyAudit(before: GameState, action: GameAction, after: GameState): void {
  const audit = current;
  if (!audit) return;
  current = null;
  try {
    audit(before, action, after);
  } finally {
    current ??= audit;
  }
}
