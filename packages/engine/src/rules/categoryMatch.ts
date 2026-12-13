/**
 * カテゴリの「同じ」「違う」の判定（R-CAT-04。2026-12-12 確定、TSU YA）。
 *
 * ユニットやカードが ○○ を持っていれば、そのカテゴリは ○○ であると判定する。複数を比べるときは、一方が他方をすべて含んでいれば
 * 同じカテゴリとする。
 * - (WB) と (ET+WB) は同じ
 * - (ET+WB) と (ET+WB+DA) は同じ
 * - (ET+DA) と (DA+MA) は違う
 * カテゴリを持たないカードは、どのカードとも同じにならない。
 */
export function categorySetsMatch(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  return a.every((c) => b.includes(c)) || b.every((c) => a.includes(c));
}

/** 「カテゴリがすべて同じ」: どの2枚を比べても、一方が他方をすべて含む。 */
export function allCategorySetsMatch(sets: ReadonlyArray<readonly string[]>): boolean {
  if (sets.length === 0) return false;
  for (let i = 0; i < sets.length; i += 1) {
    for (let j = i + 1; j < sets.length; j += 1) {
      if (!categorySetsMatch(sets[i]!, sets[j]!)) return false;
    }
  }
  return sets.every((s) => s.length > 0);
}
