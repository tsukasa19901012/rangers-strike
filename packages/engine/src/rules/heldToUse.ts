import type { GameState } from "../types/game";

/**
 * 「このカードを使用するためにホールドしたコマンド」（支払いの記録 state.rk12OpPaid。リードでホールドしたユニットを含む）。
 *
 * プリズムパワー（RS-010・RS-248）で2つホールドして使ったときは、その2つを含めない。「…ラッシュするためにホールドされたのではなく
 * 「RS-010 プリズムパワー」の効果を得る為にホールドされたもの」（公式Q&A atwiki/page-276 Q2・page-2245 Q1）。
 */
export function commandsHeldToUse(state: GameState, operationInstanceId: string | undefined): string[] {
  const paid = state.rk12OpPaid;
  return paid && paid.instanceId === operationInstanceId && !paid.prism ? paid.commandIds : [];
}
