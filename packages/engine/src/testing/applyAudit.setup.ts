// カードのテスト（src/cardSpec/*.test.ts）で合法手を適用するたびに、テストが見ていない所も見張る（2026-12-23）。
//  - 盤面の決まり（stateIntegrity.ts）: カードが増えない・消えない・相手の側に移らない 等
//  - コマンドゾーンを離れて同じ操作で置き直されるカード: 置き直す効果が印を付けているか（rules/commandZoneChanges.ts）
//  - 選べるカード（selectionAudit.ts）: 選択が開いたら、条件を1つだけ外したカードを足して、文面どおりの候補かを見る
import { afterEach, beforeEach, expect } from "vitest";
import { setApplyAudit } from "../core/applyAudit";
import { recordedCommandReturns } from "../log/effectScope";
import { auditSelection, boardChangesSelections } from "./selectionAudit";
import { integrityProblems } from "./stateIntegrity";
import { yieldToEventLoop } from "./yieldToEventLoop";

const CARD_SPEC = /[\\/]cardSpec[\\/][^\\/]*\.test\.ts$/;
/** vitest 以外で動かすときは APPLY_AUDIT=1 で全テストを見張る。 */
const watched = () => !!process.env.APPLY_AUDIT || CARD_SPEC.test(expect.getState().testPath ?? "");
let problems: string[] = [];
/** コマンドゾーンのカードを戻して同じ操作で置き直す効果のうち、noteReturnedCommands を通しているもの。 */
const RETURNS_COMMANDS = new Set(["wall_shoot"]);

beforeEach(() => {
  problems = [];
  boardChangesSelections(null);
  if (!watched()) return;
  setApplyAudit((before, action, after) => {
    problems.push(...integrityProblems(before, after).map((p) => `${action.type}: ${p}`));
    const returned = recordedCommandReturns();
    if (returned.length > 0 && !RETURNS_COMMANDS.has(before.pendingEffectChoice?.effectId ?? "")) {
      problems.push(`${action.type}: ${returned.join("・")} がコマンドゾーンを離れて同じ操作で置き直された。rules/commandZoneChanges.ts の noteReturnedCommands を通してから RETURNS_COMMANDS に足す`);
    }
    const choice = after.pendingEffectChoice;
    if (!choice?.sourceCardId || choice.effectId === before.pendingEffectChoice?.effectId) return;
    if (choice.kind === "confirm" || choice.kind === "pick_effect_branch" || choice.kind === "declare_number") return;
    const r = auditSelection(before, action, after);
    if (r.kind === "unlisted") problems.push(`${choice.sourceCardId} の効果 ${choice.effectId} の選べる相手が testing/xgSelections.ts に無い。文面の「…を選ぶ」を書き写す`);
    if (r.kind === "bad") problems.push(r.lines.join("\n"));
  });
});

afterEach(async () => {
  setApplyAudit(null);
  const found = problems;
  problems = [];
  // 全カードの表のテストは1件が短い同期の処理なので、続けて回すと進捗の RPC が時間切れになる。1件ごとに譲る（yieldToEventLoop.ts）。
  await yieldToEventLoop();
  if (found.length > 0) throw new Error(`文面や盤面の決まりと違う:\n${[...new Set(found)].join("\n")}`);
});
