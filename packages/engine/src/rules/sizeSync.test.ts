/**
 * 条件で L/M ユニットになる継続効果のサイズの同期（rules/sizeSync.ts。2026-12-10 ガンマジン報告の横展開）。
 * 印刷サイズしか見ない判定（isSmallUnit 等）でも、いまのサイズで扱われることを確かめる。
 */
import { describe, expect, it } from "vitest";
import { deckCards, inst, st } from "../cardSpec/RS8-538-559.helpers";
import type { CardInstance, GameState } from "../types/game";
import { isLargeUnit, isMediumUnit, isSmallUnit } from "../core/catalog";
import { syncConditionalSizes } from "./sizeSync";

const L_UNIT = (): CardInstance => inst("TST-UNIT-7", "big");
const field = (s: GameState, id: string) =>
  [...s.players.player1.rush, ...s.players.player1.battle, ...s.players.player2.rush, ...s.players.player2.battle].find((c) => c.instanceId === id)!;

describe("条件つきのサイズの同期", () => {
  for (const [id, name] of [["RS-672", "ゴローダーGT"], ["XG3-003", "ラジエッカーロボ"], ["RS-420", "大剣人ズバーン"], ["RS-454", "ニンジャマン"]] as const) {
    it(`${id} ${name}: ※「自分か相手のLユニットがあれば、これはLユニットになる」— L ユニットがあれば L、なければ印刷どおり`, () => {
      const on = syncConditionalSizes(st({ player1: { rush: [inst(id, "x")] }, player2: { battle: [L_UNIT()], deck: deckCards(2, "e") } }));
      expect(isLargeUnit(on.definitions, field(on, `${id}:x`))).toBe(true);
      const off = syncConditionalSizes({ ...on, players: { ...on.players, player2: { ...on.players.player2, battle: [] } } });
      expect(field(off, `${id}:x`).sizeOverride).toBeUndefined();
    });
  }

  it("RS-539 ギョダーイ【再生巨大化能力】: 本来の特徴「怪人」の自軍ユニットは、捨札に同名カードがあれば L ユニット（出典: atwiki/page-1164）", () => {
    const board = (withCopy: boolean) =>
      syncConditionalSizes(
        st({ player1: { rush: [inst("RS-539", "g"), inst("RK-093", "k")], discard: withCopy ? [inst("RK-093", "d")] : [], deck: deckCards(2) }, player2: { deck: deckCards(2, "e") } }),
      );
    expect(isSmallUnit(board(true).definitions, field(board(true), "RK-093:k"))).toBe(false);
    expect(isLargeUnit(board(true).definitions, field(board(true), "RK-093:k"))).toBe(true);
    expect(isSmallUnit(board(false).definitions, field(board(false), "RK-093:k"))).toBe(true);
  });

  it("RS-527 バルジオン【反バイオ粒子砲】: ライドしているユニットは L ユニット（出典: atwiki/page-1156）", () => {
    const s = syncConditionalSizes(
      st({ player1: { rush: [inst("RS-527", "v"), { ...inst("TST-UNIT-0", "r"), mountedOnInstanceId: "RS-527:v" }], deck: deckCards(2) }, player2: { deck: deckCards(2, "e") } }),
    );
    expect(isLargeUnit(s.definitions, field(s, "TST-UNIT-0:r"))).toBe(true);
  });

  it("XG3-029 魔導騎士ウルザード ※: 自軍 M ビークルがあれば M ユニット（出典: atwiki/page-211）", () => {
    const s = syncConditionalSizes(st({ player1: { rush: [inst("XG3-029", "u"), inst("RM-024", "mv")], deck: deckCards(2) }, player2: { deck: deckCards(2, "e") } }));
    expect(isMediumUnit(s.definitions, field(s, "XG3-029:u"))).toBe(true);
    expect(isSmallUnit(s.definitions, field(s, "XG3-029:u"))).toBe(false);
  });

  it("ほかの効果の sizeOverride（RK-154【頭が高い！】の S 等）には触らない", () => {
    const s0 = st({ player1: { rush: [{ ...inst("RS-558", "gm"), sizeOverride: "S" as const }] }, player2: { battle: [L_UNIT()], deck: deckCards(2, "e") } });
    expect(field(syncConditionalSizes(s0), "RS-558:gm").sizeOverride).toBe("S");
  });

  it("何も変わらなければ同じ状態を返す（行動のたびに呼ぶので作り直さない）", () => {
    const s0 = st({ player1: { rush: [inst("TST-UNIT-0", "a")], deck: deckCards(2) }, player2: { deck: deckCards(2, "e") } });
    expect(syncConditionalSizes(s0)).toBe(s0);
  });
});
