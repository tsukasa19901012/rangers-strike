import type { GameState, PendingEffectChoice } from "../types/game";

/**
 * refreshOnOpen.key の選択を（再開で）開くとき候補を作り直す関数の登録先。
 * 循環 import の初期化順に影響されないよう、依存のない独立モジュールに置く。
 */
export type ChoiceRefresher = (state: GameState, choice: PendingEffectChoice) => PendingEffectChoice | null;

const CHOICE_REFRESHERS: Record<string, ChoiceRefresher> = {};
const ZONE_REFRESHER_KEYS = new Set<string>();
const WAITING_REFRESHER_KEYS = new Set<string>();

/** null を返すと選択を開かない。 */
export function registerChoiceRefresher(key: string, refresher: ChoiceRefresher): void {
  CHOICE_REFRESHERS[key] = refresher;
}

export function getChoiceRefresher(key: string): ChoiceRefresher | undefined {
  return CHOICE_REFRESHERS[key];
}

/**
 * 候補をゾーンから選ぶ選択を、開くときの盤面で作り直す（ids が空なら開かない）。選択に refreshOnOpen: { key } を付けて使う。
 * 同時に誘発した効果の後に回った選択は、先の効果でゾーンのカードが増えても減っても、開くときの盤面から選ぶ
 * （2026-12-11 報告: RM-017 オメデトロフィーで置いたコマンドを、XG5-020 ボウケンレッド【レッドゾーンクラッシュ】で選べなかった）。
 */
export function registerZoneChoiceRefresher(key: string, ids: (state: GameState, choice: PendingEffectChoice) => string[]): void {
  ZONE_REFRESHER_KEYS.add(key);
  registerChoiceRefresher(key, (state, choice) => {
    const next = ids(state, choice);
    return next.length > 0 ? { ...choice, validInstanceIds: next } : null;
  });
}

/**
 * 開いている選択を、割り込んだ効果（RM-017 オメデトロフィー等）の後ろに回すときに使う。
 * ゾーンから選ぶ選択（registerZoneChoiceRefresher の効果）は、再開するときの盤面で候補を作り直す。
 */
export function deferredForInterrupt(existing: PendingEffectChoice): PendingEffectChoice {
  if (existing.refreshOnOpen || !ZONE_REFRESHER_KEYS.has(existing.effectId)) return existing;
  return { ...existing, refreshOnOpen: { key: existing.effectId } };
}

/**
 * ほかの選択の後ろで待ったあとに開くとき、そのときの盤面で候補を作り直す効果（effectId ごと）。
 * 待っている選択には、アクションの終わりに refreshOnOpen: { key: effectId } が付く（rules/waitingChoiceCandidates.ts）。
 * 待っている間に場から消えたカードを外すのは全効果共通（同ファイル）。ここに登録した効果は、待っている間に
 * 新しく条件を満たしたカード（出てきたユニット・ホールドされたコマンド・パワーに置かれたカード等）も候補に入る。
 * 作り直しは選択を作るときと同じ候補の関数を使う（選択を作るときとずれないように）。null を返すと選択を開かない。
 */
export function registerWaitingChoiceRefresher(effectId: string, refresher: ChoiceRefresher): void {
  WAITING_REFRESHER_KEYS.add(effectId);
  registerChoiceRefresher(effectId, refresher);
}

export function refreshesWhileWaiting(effectId: string): boolean {
  return WAITING_REFRESHER_KEYS.has(effectId);
}

/** 待っている間の作り直しを登録した効果（テストで全部の効果を確かめるため）。 */
export function waitingRefreshEffectIds(): string[] {
  return [...WAITING_REFRESHER_KEYS];
}
