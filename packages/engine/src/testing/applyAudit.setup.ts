// カードのテスト（src/cardSpec/*.test.ts）で合法手を適用するたびに、テストが見ていない所も見張る（2026-12-23）。
//  - 盤面の決まり（stateIntegrity.ts）: カードが増えない・消えない・相手の側に移らない 等
//  - 同じ操作の中で、ゾーンを離れて戻ったカード・置かれてすぐ離れたカード・バトルエリアに出てすぐ離れたカード: 印が付いているか（rules/zoneTransits.ts）
//  - ターンの持ち主（turnKeeper.ts）: 同じターンのあいだに、ターンが相手に移らない
//  - ダメージでウラ返すパワーを選ぶ窓（damageWindow.ts）: 受ける側にオモテ向きのパワーを足しても、ターンの持ち主が変わらない
//  - 「バトルエリアに出たとき」（battleEntryAudit.ts）: 新しく出たユニットの出たときの処理が、出し方によらず行われる
//  - 「バトルエリアからラッシュエリアに戻るたび」（returnToRushAudit.ts）: S ユニットが戻ったら、戻し方によらず相手の冥府神サイクロプスが発動する
//  - 常駐置き場（residentZone.ts）: 常駐は1枚か、タッグを含む2枚。どちらを残してもよければ、捨札にする1枚を選んでいる
//  - 選べるカード（selectionAudit.ts）: 選択が開いたら、条件を1つだけ外したカードを足して、文面どおりの候補かを見る
import { afterEach, beforeEach, expect } from "vitest";
import { setApplyAudit } from "../core/applyAudit";
import { auditSelection, boardChangesSelections } from "./selectionAudit";
import { battleEntryProblems } from "./battleEntryAudit";
import { damageWindowProblems } from "./damageWindow";
import { residentZoneProblems } from "./residentZone";
import { integrityProblems } from "./stateIntegrity";
import { turnKeeperProblems } from "./turnKeeper";
import { returnToRushProblems } from "./returnToRushAudit";
import { yieldToEventLoop } from "./yieldToEventLoop";
import { unnotedTransits } from "./zoneRoundTrips";

const CARD_SPEC = /[\\/]cardSpec[\\/][^\\/]*\.test\.ts$/;
/** vitest 以外で動かすときは APPLY_AUDIT=1 で全テストを見張る。 */
const watched = () => !!process.env.APPLY_AUDIT || CARD_SPEC.test(expect.getState().testPath ?? "");
let problems: string[] = [];

beforeEach(() => {
  problems = [];
  boardChangesSelections(null);
  if (!watched()) return;
  setApplyAudit((before, action, after) => {
    problems.push(...integrityProblems(before, after).map((p) => `${action.type}: ${p}`));
    problems.push(...unnotedTransits(before, after).map((p) => `${action.type}（${before.pendingEffectChoice?.effectId ?? ""}）: ${p}`));
    // 直前の操作で付いた印を見るので、操作を適用し直す damageWindowProblems より先に見る。
    problems.push(...battleEntryProblems(before, after).map((p) => `${action.type}（${before.pendingEffectChoice?.effectId ?? ""}）: ${p}`));
    problems.push(...turnKeeperProblems(before, after).map((p) => `${action.type}（${before.pendingEffectChoice?.effectId ?? ""}）: ${p}`));
    problems.push(...damageWindowProblems(before, action, after).map((p) => `${action.type}（${before.pendingEffectChoice?.effectId ?? ""}）: ${p}`));
    problems.push(...returnToRushProblems(before, action, after).map((p) => `${action.type}（${before.pendingEffectChoice?.effectId ?? ""}）: ${p}`));
    problems.push(...residentZoneProblems(before, action, after).map((p) => `${action.type}（${before.pendingEffectChoice?.effectId ?? ""}）: ${p}`));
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
