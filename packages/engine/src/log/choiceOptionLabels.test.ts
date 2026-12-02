import { describe, expect, it } from "vitest";
import { formatGameLog } from "./formatLog";
import { noteChosenEffectOption } from "./choiceOptionLabels";
import type { GameState } from "../types/game";

// 効果の選択で選んだ選択肢（カードではないもの）が、選んだ側にも相手にもログで分かる（2026-11-29 RM-017 の報告から全体へ）。
describe("選んだ選択肢のログ（opt=）", () => {
  const defs = {};
  const labels = { player1: "あなた", player2: "相手" } as const;

  it("「…の効果を解決」だった行が「…の効果 → 選択：○○」になる", () => {
    expect(formatGameLog("player2|resolve_effect_choice|RM-017|オメデトロフィー|rm017_omedetrophy:deck_bottom|opt=rm017_omedetrophy:deck_bottom", defs, labels)).toBe(
      "相手の「オメデトロフィー」の効果 → 選択：山札の下",
    );
    // 印のない前の版のログも、行の最後のトークンから同じ文になる（2026-12-02 横展開。log/effectChoiceNotice.ts detailTokenNotice）。
    expect(formatGameLog("player2|resolve_effect_choice|RM-017|オメデトロフィー|rm017_omedetrophy:deck_bottom", defs, labels)).toBe(
      "相手の「オメデトロフィー」の効果 → 選択：山札の下",
    );
  });

  it("効果ごとの言葉（XG7-054 オーズドライバーのモード）、効果名の付く行、対象の付く行", () => {
    expect(formatGameLog("player2|resolve_effect_choice|XG7-054|オーズドライバー|xg7054_ooo_driver:mode2_cost|opt=xg7054_ooo_driver:mode2_cost", defs, labels)).toBe(
      "相手の「オーズドライバー」の効果 → 選択：次のカードの必要パワーを3減らす",
    );
    expect(formatGameLog("player2|resolve_effect_choice|RS-585|ボウケンシルバー|sagasupia:player1|opt=sagasupia:deck_enemy", defs, labels)).toBe(
      "相手の「ボウケンシルバー」のサガスピアー → 選択：敵軍の山札",
    );
    expect(formatGameLog("player2|resolve_effect_choice|RS-060|マジピンク|pink_storm:敵ユニット|opt=pink_storm:accept", defs, labels)).toBe(
      "相手の「マジピンク」がピンクストームを発動 → 「敵ユニット」を山札の上へ（選択：使う）",
    );
  });

  it("言葉の分からない印は付けても出さない", () => {
    expect(formatGameLog("player2|resolve_effect_choice|RM-017|オメデトロフィー|x|opt=rm017_omedetrophy:zzz", defs, labels)).toBe("相手の「オメデトロフィー」の効果を解決");
  });

  const withChoice = (validInstanceIds: string[], log: string[] = []) =>
    ({
      log,
      definitions: { "RM-017": { name: "オメデトロフィー" } },
      pendingEffectChoice: { playerId: "player2", effectId: "rm017_omedetrophy", sourceCardId: "RM-017", validInstanceIds },
    }) as unknown as GameState;
  const act = (instanceId: string) => ({ type: "resolve_effect_choice", playerId: "player2", instanceId }) as const;

  it("選んだのが選択肢のトークンのときだけ、その選択の行に印を足す（カードを選んだときは足さない）", () => {
    const before = withChoice(["deck_top", "deck_bottom", "RS-001-3"]);
    const after = { ...before, pendingEffectChoice: undefined, log: ["player2|resolve_effect_choice|RM-017|オメデトロフィー|rm017_omedetrophy:deck_top"] } as GameState;
    expect(noteChosenEffectOption(before, after, act("deck_top")).log).toEqual([
      "player2|resolve_effect_choice|RM-017|オメデトロフィー|rm017_omedetrophy:deck_top|opt=rm017_omedetrophy:deck_top",
    ]);
    expect(noteChosenEffectOption(before, after, act("RS-001-3")).log).toEqual(after.log);
    // 候補に無いトークン・相手の選択では足さない。
    expect(noteChosenEffectOption(before, after, act("to_command")).log).toEqual(after.log);
    expect(noteChosenEffectOption(before, after, { ...act("deck_top"), playerId: "player1" }).log).toEqual(after.log);
  });

  it("カードの付かない行しかないときは、効果のカード付きの行にする（無ければ足す）", () => {
    const before = withChoice(["deck_top", "deck_bottom"], ["old"]);
    const bare = { ...before, log: ["old", "player2|resolve_effect_choice|deck_bottom"] } as GameState;
    expect(noteChosenEffectOption(before, bare, act("deck_bottom")).log).toEqual([
      "old",
      "player2|resolve_effect_choice|RM-017|オメデトロフィー|rm017_omedetrophy|opt=rm017_omedetrophy:deck_bottom",
    ]);
    const none = { ...before, log: ["old", "player2|draw"] } as GameState;
    expect(noteChosenEffectOption(before, none, act("deck_bottom")).log).toEqual([
      "old",
      "player2|resolve_effect_choice|RM-017|オメデトロフィー|rm017_omedetrophy|opt=rm017_omedetrophy:deck_bottom",
      "player2|draw",
    ]);
    expect(formatGameLog(noteChosenEffectOption(before, none, act("deck_bottom")).log[1]!, {}, labels)).toBe("相手の「オメデトロフィー」の効果 → 選択：山札の下");
  });
});
