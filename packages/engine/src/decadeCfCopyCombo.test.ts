/**
 * XG3-041 仮面ライダーディケイドCF【通りすがりの仮面ライダー】で、直前のユニットの RC の効果を、このユニットの効果として発動する。
 * 「このターン中にＮＣまたはRCの効果を発動した、カテゴリにDA以外を持つSユニットからコンビネーションするとき、次の効果を発動できる⇒
 *  コンビネーションするユニットのNCまたはRCの効果を、このユニットの効果として発動する。」（atwiki/page-2007）
 *
 * 利用者の報告（2026-12-14、共有 TEm9GAQD）: ドレイクMF（RK-135）がライドオフで RC【潜行捜索】を発動したあと、ディケイドCF を出して
 * 「発動する」を選んでも何も起きなかった。NC の効果（DSL の nc）しか探していなかったため。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "./types/game";
import { RIDE_OFF_RC_MARK } from "./rules/legend1/set7NamedEffectsD";
import { act, deckCards, enter, enterAny, inst, legal, pick, powerCards, releasedCat, spOf, st } from "./cardSpec/XG3-022-041.helpers";
import { rcOff } from "./cardSpec/XG5-061-080.helpers";

function decadeAfter(left: ReturnType<typeof inst>, deck = deckCards(5)): GameState {
  return st({
    player1: { battle: [left], rush: [inst("XG3-041", "d")], deck },
    player2: { deck: deckCards(5, "e") },
  });
}

function accept(s: GameState): GameState {
  const p = s.pendingEffectChoice;
  expect(p?.effectId).toBe("xg3041_toorisugari");
  return act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "accept" });
}

describe("XG3-041 ディケイドCF【通りすがりの仮面ライダー】— RC のコピー", () => {
  it("ライドオフで RC【潜行捜索】を発動したドレイクMF（RK-135）の次に出ると、潜行捜索の数字宣言が開く（ディケイドCF の効果として）", () => {
    const mf = { ...inst("RK-135", "mf"), activatedNcEffects: [RIDE_OFF_RC_MARK] };
    const s = accept(enter(decadeAfter(mf), "XG3-041:d"));
    const p = s.pendingEffectChoice;
    expect(p?.effectId).toBe("senko_sosa_declare");
    expect(p?.sourceInstanceId).toBe("XG3-041:d");
  });

  it("数字を宣言すると山札の下のカードをオモテにして、一致しなければ山札の下に戻し、止まらずにバトル進入の選択へ戻る", () => {
    const mf = { ...inst("RK-135", "mf"), activatedNcEffects: [RIDE_OFF_RC_MARK] };
    let s = accept(enter(decadeAfter(mf), "XG3-041:d"));
    const before = s.players.player1.deck.length;
    s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "12" });
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(s.players.player1.deck.length + s.players.player1.hand.length).toBe(before);
    expect(s.log.some((l) => l.includes("潜行捜索"))).toBe(true);
    // 進入のあとの選択（アタック・ストライク等）か、次の手に進める（固まらない）。
    expect(legal(s).length).toBeGreaterThan(0);
  });
});

// 横展開: 「RCの効果を、このユニットの効果として発動する」ほかのカードも、DSL 以外で実装された RC（RK-135【潜行捜索】等）を動かす。
describe("RC をコピーするほかのカード（RK-135 ドレイクMF【潜行捜索】をコピー）", () => {
  it("XG3-075 ディケイドCFジャンボフォーメーション【ファイナルカメンアタックフォームライド】: パワーの RK-135 を捨札にすると、潜行捜索の数字宣言が開く", () => {
    const faceUpMf = { ...inst("RK-135", "mf"), faceDown: false };
    let s = enterAny(st({ player1: { rush: [inst("XG3-075", "cf")], command: releasedCat("MA", 1), power: [faceUpMf], deck: deckCards(5) }, player2: { deck: deckCards(5, "e") } }), "XG3-075:cf");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG3-075");
    s = pick(s, "RK-135:mf");
    expect(s.players.player1.discard.some((c) => c.instanceId === "RK-135:mf")).toBe(true);
    expect(s.pendingEffectChoice?.effectId).toBe("senko_sosa_declare");
    expect(s.pendingEffectChoice?.sourceInstanceId).toBe("XG3-075:cf");
  });

  it("XG5-079 ディケイド RC【ライダーカード】: 敵軍捨札の RK-135 を選ぶと、潜行捜索の数字宣言が開く", () => {
    let s = rcOff(st({ player1: { rush: [inst("XG5-080", "md"), inst("XG5-079", "dc")], deck: deckCards(5) }, player2: { discard: [inst("RK-135", "mf")], deck: deckCards(5, "e") } }), "XG5-079:dc", "XG5-080:md");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG5-079");
    s = pick(s, "RK-135:mf");
    expect(s.pendingEffectChoice?.effectId).toBe("senko_sosa_declare");
    expect(s.pendingEffectChoice?.sourceInstanceId).toBe("XG5-079:dc");
  });
});

// 横展開: XG3-041 のコピーで、直す前は何も起きなかったカードの代表（全カードは src/sweep/copiedComboAllCards.test.ts）。
describe("XG3-041 ディケイドCF — 直す前は何も起きなかった NC・RC のコピー（代表）", () => {
  const copied = (id: string, kind: "nc" | "rc") => {
    const left = { ...inst(id, "l"), activatedNcEffects: [kind === "rc" ? RIDE_OFF_RC_MARK : "sweep_nc"] };
    const s = st({
      player1: { battle: [left], rush: [inst("XG3-041", "d")], deck: deckCards(5), power: powerCards(3) },
      player2: { deck: deckCards(5, "e"), battle: [inst("TST-UNIT-0", "e0")], rush: [inst("TST-UNIT-0", "e1")] },
    });
    return accept(enter(s, "XG3-041:d"));
  };

  it("RK-025 電波人間タックル（RC、効果テーブル）:【電波投げ】で敵軍山札の上 2 枚をオモテにし、相手が山札の上に戻す順を選ぶ", () => {
    const s = copied("RK-025", "rc");
    expect(s.pendingEffectChoice?.effectId).toBe("deck_top_order");
    // 「相手が好きな順で山札の上に戻す」
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    expect(s.pendingEffectChoice?.validInstanceIds).toHaveLength(2);
  });

  it("RS-059 マジブルー（NC、レガシー）: 山札から 1 枚手札に加える", () => {
    const s = copied("RS-059", "nc");
    expect(s.players.player1.hand.length).toBe(1);
    expect(s.log.some((l) => l.includes("number_combo") && l.includes("RS-059"))).toBe(true);
  });

  it("RS-090 レッドレーサー（NC、レガシー）: ディケイドCF が「SP1」になる", () => {
    expect(spOf(copied("RS-090", "nc"), "player1", "XG3-041:d")).toBe(1);
  });

  it("RS-336 レジェンドマジピンク（NC、カード固有）: 【マジボルト】の対象の選択が開き、候補は敵軍ユニット", () => {
    const s = copied("RS-336", "nc");
    expect(s.pendingEffectChoice?.effectId).toBe("magi_pink_bolt");
    expect([...(s.pendingEffectChoice?.validInstanceIds ?? [])].sort()).toEqual(["TST-UNIT-0:e0", "TST-UNIT-0:e1"]);
  });
});
