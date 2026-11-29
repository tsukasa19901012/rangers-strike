import type { GameState } from "../types/game";

/**
 * ログの行の文（効果の結果を足す前）。log/formatLog.ts が登録し、log/effectResult.ts が使う（formatLog.ts は effectResult.ts を
 * 読むので、effectResult.ts からは formatLog.ts を import しない。読み込みの循環で初期化前に呼ばれないよう、依存のないこのファイルに置く）。
 */
let format: (line: string, definitions: GameState["definitions"]) => string = () => "";

export function registerLineText(fn: (line: string, definitions: GameState["definitions"]) => string): void {
  format = fn;
}

export function lineText(line: string, definitions: GameState["definitions"]): string {
  return format(line, definitions);
}
