/**
 * XG7-044 仮面ライダーアクセル×仮面ライダーW・CJ【風都の護り手】×「撃破されて捨札になったとき、…自軍ラッシュエリアに出す」（2026-12-11 ユーザー報告）。
 * 「撃破されると強化前のユニットが帰って来るタイプのユニットを撃破しました。帰ってきたユニットに対してWアクセルの効果が発動しません」
 * 効果でラッシュエリアに出したユニットもラッシュされたユニット（R-RUSH-22。grnrngr/faq-card-1 RS-005 Q2 ほか）。【風都の護り手】は
 * 「相手の手札以外から敵軍Sユニットがラッシュされたとき」なので、捨札から出したボウケンレッドにも発動する。
 */
import { describe, expect, it } from "vitest";
import { attack, deckCards, drain, inst, released, settle, st, sUnit } from "./RS4-222-242.helpers";
import type { GameState } from "../types/game";

const E9 = sUnit("SPEC-E9", { bp: 9000 });
const WIND_CITY = "xg7044_wind_city";

/** 相手（player2）がボウケンレッドAT を撃破する。player2 のコマンドゾーンにリリース状態の XG7-044。 */
function destroyAt(p1Discard = [inst("RS-062", "red")]) {
  const s = st(
    {
      activePlayer: "player2",
      player1: { battle: [inst("RS-241", "at")], discard: p1Discard, deck: deckCards(5) },
      player2: { battle: [inst("SPEC-E9", "atk")], command: [released("XG7-044", "wa")], deck: deckCards(5, "e") },
    },
    [E9],
  );
  return settle(attack(s, "SPEC-E9:atk", "RS-241:at", "player2"));
}

/** 選択を順に進め、【風都の護り手】の選択が開いたらそこで止める。 */
function untilWindCity(s0: GameState): GameState {
  let s = s0;
  for (let i = 0; i < 10 && s.pendingEffectChoice?.effectId !== WIND_CITY; i++) {
    const before = s;
    s = settle(drain(s, "player1", ["RS-062:red"]));
    if (s.pendingEffectChoice?.effectId === WIND_CITY) break;
    s = settle(drain(s, "player2"));
    if (s === before) break;
  }
  return s;
}

describe("XG7-044【風都の護り手】× 撃破されて戻ってくるユニット", () => {
  it("ボウケンレッドAT が撃破されて捨札のボウケンレッドがラッシュエリアに出たとき、相手の【風都の護り手】が発動できる", () => {
    const s = untilWindCity(destroyAt());
    expect(s.players.player1.rush.map((c) => c.instanceId)).toContain("RS-062:red");
    expect(s.pendingEffectChoice).toMatchObject({ effectId: WIND_CITY, playerId: "player2" });
  });

  it("【風都の護り手】を使うと、XG7-044 がラッシュエリアに出て、戻ってきたボウケンレッドは持ち主のコマンドゾーンにホールド状態で置かれる", () => {
    let s = untilWindCity(destroyAt());
    s = settle(drain(s, "player2"));
    for (let i = 0; i < 4 && s.pendingEffectChoice; i++) s = settle(drain(drain(s, "player2"), "player1"));
    expect(s.players.player2.rush.map((c) => c.instanceId)).toContain("XG7-044:wa");
    const red = s.players.player1.command.find((c) => c.instanceId === "RS-062:red");
    expect(red?.commandHeld).toBe(true);
  });
});
