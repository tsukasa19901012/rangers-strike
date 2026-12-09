/**
 * 効果で直接バトルエリアに出たユニットへの敵軍のモーフ（R-KW-MORPH-01・R-RUSH-22）。
 *
 * 2026-12-09 報告（share uDCPUMBY）: RK-061 仮面ライダー電王RF【一本釣り】で敵軍パワーゾーンの S ユニットを敵軍バトルエリアに
 * 出しても、自軍の XG2-077 仮面ライダーディケイド（※モーフ）が反応しなかった。効果で出したユニットもラッシュされたユニット
 * （docs/verification/rk-judgments.md RK-061「ラッシュされたユニットとして扱う」、atwiki/page-166 カード評価「バトルフェイズ中に
 * 敵軍ユニットをラッシュできるので、自軍ターン中にモーフを発動する鍵にもなる」）なのに、applyAction の後処理 settleEffectRushes は
 * ラッシュエリアに出たユニットにしかモーフの窓を開いていなかった。
 * 全カードの横展開は src/sweep/morphOnEffectEntryAllCards.test.ts（RS-194・XG5-066・XG5-078 等）。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "./types/game";
import { act, inst, legal, mount, p1Battle, pick, rideOff, settle, skip, zoneOf } from "./cardSpec/RK3-043-063.helpers";
import { rcBoard } from "./cardSpec/XG2-042-061.helpers";
import { deckCards, st, enter } from "./cardSpec/RK1-001-021.helpers";

/** XG2-043 仮面ライダーW・CJ（※モーフ）と、置き換え先の同じカード（パワーゾーンにオモテ向き）。 */
const MORPH = (suf: string): CardInstance => inst("XG2-043", suf);
const MORPH_POWER = (suf: string): CardInstance => ({ ...inst("XG2-043", suf), faceDown: false });

/** 自軍（player1）バトルフェイズに RK-061 をマシンゼクトロンにライドさせて出し、ライドオフする（一本釣りの選択が開く）。 */
function fishing(p1: Partial<GameState["players"]["player1"]> = {}, p2: Partial<GameState["players"]["player2"]> = {}): GameState {
  const s = p1Battle(
    { ...p1, rush: [inst("RK-061", "rf"), inst("RK-058", "v"), ...(p1.rush ?? [])] },
    { power: [inst("TST-UNIT-0", "fish")], ...p2 },
  );
  return rideOff(mount(s, "RK-061:rf", "RK-058:v"), true);
}

const morphChoice = (s: GameState) =>
  s.pendingEffectChoice?.effectId === "morph_replacement" ? s.pendingEffectChoice : undefined;

describe("RK-061【一本釣り】で出した敵軍ユニットに自軍のモーフが反応する（2026-12-09 報告）", () => {
  it("一本釣りで敵軍バトルエリアに出したユニットに、自軍ラッシュエリアのモーフ持ちが置き換えを選べる", () => {
    let s = fishing({ rush: [MORPH("m")], power: [MORPH_POWER("mp")] });
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RK-061");
    s = pick(s, "TST-UNIT-0:fish");
    expect(zoneOf(s, "player2", "TST-UNIT-0:fish")).toBe("battle");
    const choice = morphChoice(s);
    expect(choice?.playerId).toBe("player1");
    expect(choice?.validInstanceIds).toEqual(["XG2-043:mp"]);
    expect(s.pendingMorph?.rushedInstanceId).toBe("TST-UNIT-0:fish");
  });

  it("置き換えると入れ替わり、モーフは再び開かず（モーフで出たものはモーフ以外のラッシュではない）、電王RF の進入に戻る", () => {
    let s = pick(fishing({ rush: [MORPH("m")], power: [MORPH_POWER("mp")] }), "TST-UNIT-0:fish");
    s = pick(s, "XG2-043:mp");
    expect(zoneOf(s, "player1", "XG2-043:mp")).toBe("rush");
    expect(zoneOf(s, "player1", "XG2-043:m")).toBe("power");
    expect(s.pendingMorph).toBeUndefined();
    expect(morphChoice(s)).toBeUndefined();
    // 今までどおり、直接バトルエリアに出たユニットにはカウンターの窓を開かない。
    expect(s.pendingRush).toBeUndefined();
    expect(s.activePlayer).toBe("player1");
    expect(legal(s).some((a) => a.type === "battle" && a.attackerInstanceId === "RK-061:rf")).toBe(true);
  });

  it("置き換えなくてもよい（任意）。見送ると電王RF の進入に戻る", () => {
    let s = pick(fishing({ rush: [MORPH("m")], power: [MORPH_POWER("mp")] }), "TST-UNIT-0:fish");
    expect(morphChoice(s)).toBeDefined();
    s = skip(s);
    expect(s.pendingMorph).toBeUndefined();
    expect(zoneOf(s, "player1", "XG2-043:m")).toBe("rush");
    expect(s.activePlayer).toBe("player1");
    expect(legal(s).some((a) => a.type === "battle" && a.attackerInstanceId === "RK-061:rf")).toBe(true);
  });

  it("バトルエリアのモーフ持ちも反応できる", () => {
    const s = pick(fishing({ battle: [MORPH("mb")], power: [MORPH_POWER("mp")] }), "TST-UNIT-0:fish");
    expect(morphChoice(s)?.sourceInstanceId).toBe("XG2-043:mb");
  });

  it("出されたユニットの持ち主（相手）のモーフは反応しない（敵軍ユニットのラッシュではない）", () => {
    const s = pick(fishing({}, { power: [inst("TST-UNIT-0", "fish"), MORPH_POWER("ep")], rush: [MORPH("em")] }), "TST-UNIT-0:fish");
    expect(zoneOf(s, "player2", "TST-UNIT-0:fish")).toBe("battle");
    expect(s.pendingMorph).toBeUndefined();
    expect(morphChoice(s)).toBeUndefined();
  });

  it("一本釣りで出さなかったときはモーフが開かない", () => {
    const s = skip(fishing({ rush: [MORPH("m")], power: [MORPH_POWER("mp")] }));
    expect(s.pendingMorph).toBeUndefined();
    expect(morphChoice(s)).toBeUndefined();
  });

  it("置き換え先が無ければ窓は開かず、止まらない", () => {
    const s = pick(fishing({ rush: [MORPH("m")] }), "TST-UNIT-0:fish");
    expect(s.pendingMorph).toBeUndefined();
    expect(morphChoice(s)).toBeUndefined();
    expect(legal(s).some((a) => a.type === "battle" && a.attackerInstanceId === "RK-061:rf")).toBe(true);
  });
});

describe("横展開: ほかの「直接バトルエリアに出す」効果", () => {
  it("XG2-049 ギルス【デモンズファングクラッシャー】で敵軍山札の上から出したユニットに、自軍のモーフが反応する", () => {
    let s = rcBoard("XG2-049:g", { rush: [MORPH("m")], power: [MORPH_POWER("mp")] }, { deck: [inst("TST-UNIT-0", "top"), inst("TST-OP", "e2")] });
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG2-049");
    s = pick(s, "TST-UNIT-0:top");
    expect(zoneOf(s, "player2", "TST-UNIT-0:top")).toBe("battle");
    expect(morphChoice(s)?.playerId).toBe("player1");
  });

  it("RS-100 ハリケンイエロー【超忍法・舞獅子】で自軍山札から出したユニットに、敵軍のモーフが反応する", () => {
    let s = st({
      player1: { rush: [inst("RS-100", "y")], deck: [inst("RS-100", "d1"), ...deckCards(3)] },
      player2: { battle: [inst("TST-UNIT-0", "e")], rush: [MORPH("em")], power: [MORPH_POWER("ep")] },
    });
    s = enter(s, "RS-100:y");
    s = act(s, { type: "use_juu_kun_do", playerId: "player1", attackerInstanceId: "RS-100:y" });
    if (s.pendingEffectChoice?.validInstanceIds.includes("RS-100:d1")) {
      s = act(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: "RS-100:d1" });
    }
    expect(zoneOf(s, "player1", "RS-100:d1")).toBe("battle");
    const choice = morphChoice(s);
    expect(choice?.playerId).toBe("player2");
    expect(s.pendingMorph?.rushedInstanceId).toBe("RS-100:d1");
    // 相手が置き換えたら、ターンは自分（player1）に戻る。
    s = act(s, { type: "resolve_effect_choice", playerId: "player2", instanceId: "XG2-043:ep" });
    s = settle(s);
    expect(s.pendingMorph).toBeUndefined();
    expect(s.activePlayer).toBe("player1");
    expect(zoneOf(s, "player2", "XG2-043:ep")).toBe("rush");
  });
});
