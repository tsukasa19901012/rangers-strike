// 効果の結果をその場で記録する仕組み（log/effectScope.ts）。2026-11-29「効果ログを解決時点で記録する仕組みにする」。
import { afterEach, describe, expect, it } from "vitest";
import { createStarterGame } from "../verticalSlice/createStarterGame";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import {
  consumeRecorded,
  effectResultSeq,
  noteLeaveStarted,
  recordCardMove,
  recordedCardsSince,
  recordedSince,
  resetEffectScope,
  withEffectBattleScope,
  withEffectScope,
  withRuleScope,
} from "./effectScope";

const base = createStarterGame({ seed: 1 });

/** player2 の battle に置いたカード（記録の行き先の確認用）。 */
function withCard(zone: "battle" | "discard" | "deck", id: string, owner: PlayerId = "player2"): GameState {
  const card: CardInstance = { instanceId: id, cardId: "TST" };
  const p = base.players[owner];
  return { ...base, players: { ...base.players, [owner]: { ...p, [zone]: [...p[zone], card] } } };
}

const leave = (id: string, to: "discard" | "deck" = "discard") =>
  recordCardMove(
    { instanceId: id, from: { owner: "player2", zone: "battle" }, to: { owner: "player2", zone: to }, faceDown: false, destroyed: to === "discard" },
    { epoch: 0, leave: true },
  );

afterEach(() => resetEffectScope());

describe("その場の記録（log/effectScope.ts）", () => {
  it("効果として始めた離場は記録され、行き先にあるカードだけを返す（試しに解決して捨てた盤面の記録は外す）", () => {
    const seq = effectResultSeq();
    noteLeaveStarted("X:a", false);
    leave("X:a");
    noteLeaveStarted("X:b", false);
    leave("X:b");
    const after = withCard("discard", "X:a");
    expect(recordedSince(seq, after).map((m) => m.instanceId)).toEqual(["X:a"]);
  });

  it("同じカードを2回記録したら（試しの解決と本当の解決）最後の記録だけ", () => {
    const seq = effectResultSeq();
    noteLeaveStarted("X:a", false);
    leave("X:a", "deck");
    noteLeaveStarted("X:a", false);
    leave("X:a");
    expect(recordedSince(seq, withCard("discard", "X:a")).map((m) => m.to.zone)).toEqual(["discard"]);
  });

  it("バトルの撃破・ルールの処理の中の移動・この操作で始めていない離場（前の操作で反応の窓を開いて待っていた離場）は効果の結果にしない", () => {
    const seq = effectResultSeq();
    noteLeaveStarted("X:battle", true);
    leave("X:battle");
    withRuleScope(() => {
      noteLeaveStarted("X:bp0", false);
      leave("X:bp0");
    });
    leave("X:deferred");
    const after = withCard("discard", "X:battle");
    const all = { ...after, players: { ...after.players, player2: { ...after.players.player2, discard: [...after.players.player2.discard, { instanceId: "X:bp0", cardId: "TST" }, { instanceId: "X:deferred", cardId: "TST" }] } } };
    expect(recordedSince(seq, all)).toEqual([]);
    // 差分の結果からは、どれも外す（同じカードの移動を二度書かない）。
    expect([...recordedCardsSince(seq).keys()].sort()).toEqual(["X:battle", "X:bp0", "X:deferred"]);
  });

  it("ルールの処理の中で開いた効果の区切り（撃破されたとき等）の離場は効果の結果", () => {
    const seq = effectResultSeq();
    withRuleScope(() =>
      withEffectScope(() => {
        noteLeaveStarted("X:a", false);
        leave("X:a");
      }),
    );
    expect(recordedSince(seq, withCard("discard", "X:a")).map((m) => m.instanceId)).toEqual(["X:a"]);
  });

  it("効果で行うバトルの撃破は、その効果の行（DSL・効果の選択）にだけ書く（バトルの処理の区切りのただ1つの効果の行には書かない）", () => {
    const seq = effectResultSeq();
    withEffectBattleScope(() => {
      noteLeaveStarted("X:a", true);
      leave("X:a");
    });
    const after = withCard("discard", "X:a");
    expect(recordedSince(seq, after, { anonymous: true })).toEqual([]);
    consumeRecorded(seq, { anonymous: true });
    expect(recordedSince(seq, after).map((m) => m.instanceId)).toEqual(["X:a"]);
  });

  it("書いた記録は使い済みにし、外側の区切りに二重に書かない", () => {
    const outer = effectResultSeq();
    noteLeaveStarted("X:a", false);
    const inner = effectResultSeq();
    leave("X:a");
    const after = withCard("discard", "X:a");
    expect(recordedSince(inner, after)).toHaveLength(1);
    consumeRecorded(inner);
    expect(recordedSince(outer, after)).toEqual([]);
  });

  it("区切りの中で例外が出ても、区切りは閉じる（ルールの処理のまま残らない）", () => {
    expect(() =>
      withRuleScope(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    const seq = effectResultSeq();
    noteLeaveStarted("X:a", false);
    leave("X:a");
    expect(recordedSince(seq, withCard("discard", "X:a"))).toHaveLength(1);
  });

  it("いちばん外側の操作の始め（resetEffectScope）で空になる", () => {
    noteLeaveStarted("X:a", false);
    leave("X:a");
    resetEffectScope();
    expect(effectResultSeq()).toBe(0);
  });
});
