// 相手のカードの効果で自分が答えるとき、ボタンに「発動する／発動しない」と出ると、相手の効果を発動させるかを決めているように
// 見えた（2026-12-26 の報告。RK-146 デネブ）。決めるのは自分の分だけなので、することをそのまま書く。
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions, type GameState } from "@rangers-strike/engine";
import { boukenPinkBoard, castleDoranBoard, denebBoard, generalShadowBoard } from "../testing/ownShareBoards";
import { describeAction } from "./labels";

const buttons = (s: GameState, player: string) =>
  getLegalActions(s)
    .filter((a) => a.playerId === player && (a.type === "confirm_effect_choice" || a.type === "skip_effect_choice"))
    .map((a) => describeAction(s, a))
    .sort();

const answer = (s: GameState, type: "confirm_effect_choice" | "skip_effect_choice") => {
  const r = applyAction(s, getLegalActions(s).find((a) => a.type === type)!);
  if (!r.ok) throw new Error(r.error);
  return r.state!;
};

describe("自分の分だけを答える確認のボタン", () => {
  const CASES: [string, () => GameState, string, string, string][] = [
    ["RK-146 デネブ", denebBoard, "deneb_candy_look", "自分の山札を見る", "自分の山札を見ない"],
    ["RK-238 キャッスルドラン", castleDoranBoard, "rk238_soul_capture", "1枚ドローする", "ドローしない"],
    ["RK-259 ジェネラルシャドウ", generalShadowBoard, "rk259_tarot_draw", "1枚ドローする", "ドローしない"],
    ["XG5-024 ボウケンピンク", () => boukenPinkBoard(), "xg5_024_precious", "自分の山札の下から1枚ひいてコマンドゾーンに置く", "置かない"],
    ["XG5-024 ボウケンピンク（コマンドゾーンが5枚）", () => boukenPinkBoard(5), "xg5_024_precious", "自分の山札の下から1枚ひいて手札に加える", "手札に加えない"],
  ];
  it.each(CASES)("%s: 相手のカードに自分が答える", (_name, make, effectId, yes, no) => {
    const s = make();
    expect(s.pendingEffectChoice).toMatchObject({ playerId: "player1", effectId });
    expect(buttons(s, "player1")).toEqual([yes, no].sort());
  });

  it("RK-146: 自分が「見ない」を選んでも、デネブを出した相手は自分の山札を見るか選べる（同じ言葉）", () => {
    const s = answer(denebBoard(), "skip_effect_choice");
    expect(s.pendingEffectChoice).toMatchObject({ playerId: "player2", effectId: "deneb_candy_look" });
    expect(buttons(s, "player2")).toEqual(["自分の山札を見る", "自分の山札を見ない"].sort());
  });

  it("XG5-024: ボタンの言葉どおりの場所に置かれる", () => {
    const placed = answer(boukenPinkBoard(), "confirm_effect_choice").players.player1;
    expect([placed.command.length, placed.hand.length]).toEqual([1, 0]);
    const full = answer(boukenPinkBoard(5), "confirm_effect_choice").players.player1;
    expect([full.command.length, full.hand.length]).toEqual([5, 1]);
  });
});
