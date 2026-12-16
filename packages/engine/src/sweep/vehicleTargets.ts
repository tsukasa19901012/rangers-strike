/**
 * 「ユニット」を選ぶ効果を持つカード（本文に「ユニット…選」があり、「ビークル」が無い）。ビークルを選べないことを
 * 確かめる sweep（vehicleNotUnit*.test.ts）が対象にするカードの一覧と、届いた数の確認（vehicleNotUnitCoverage.test.ts）に使う。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { allFieldCards, allOperations } from "./effectBoard";

export const choosesUnit = (d: CardDefinition) => {
  const t = (d.text ?? "").normalize("NFKC");
  return /ユニット[^。]*?選/.test(t) && !/ビークル/.test(t);
};

export function unitTargetCards(): CardDefinition[] {
  return [...allFieldCards, ...allOperations].filter(choosesUnit);
}

/**
 * sweep ごとの「選択画面まで届いた対象カード」の数の下限（2026-12-14 の測定値。793 枚中）。下がったら、盤面や進め方の
 * 変更で調べられなくなったカードがある。上がったら更新してよい。
 * - ALLCARDS: vehicleNotUnitAllCards（タイミングごとの決め打ち）
 * - FOCUSED: vehicleNotUnitFocused.part1〜4（カードごとの盤面からのランダムな進行）
 */
export const ALLCARDS_COVERED_MIN = 409;
export const FOCUSED_COVERED_MIN = [159, 169, 164, 152];
