// 対人戦のカード名の宣言（XG4-031 ロケットブースター。2026-12-27 報告「好きなカードを宣言できるが、一部のカードに限られてしまう」）。
// 宣言の窓は使った人だけに出て、全カード名から選べる。宣言した名前のカードは、続けて使う RS-605 異次元からの翼の対象になる。
import { describe, expect, it } from "vitest";
import { getActionPlayerId } from "../core/legalActions";
import { declarableCardNames } from "../rules/declarableNames";
import type { GameAction } from "../types/actions";
import type { PlayerId } from "../types/game";
import { inst, powerCards, releasedCat, rushBoard } from "../cardSpec/XG6-001-022.helpers";
import { createMatch, joinMatch, matchAct, matchView, type MatchDeps, type MatchState } from "./match";

function setup() {
  let n = 0;
  const deps: MatchDeps = { now: 1_000_000, newAliasBody: () => (n++).toString(36) + "f", randomSeed: () => 7 };
  const m: MatchState = createMatch({ id: "nd", engineVersion: "t", hostDeck: { starter: "abarenoh" }, firstPlayer: "host", now: deps.now });
  joinMatch(m, { starter: "dekaranger" }, deps);
  const board = rushBoard(
    {
      hand: [inst("XG4-031", "rb"), inst("RS-605", "wing")],
      deck: [inst("RK-023", "d1"), inst("RS-012", "d2"), inst("RS-622", "d3")],
      command: releasedCat("OT", 2),
      power: powerCards(5),
    },
    {},
  );
  m.game = board;
  m.clock = { ...m.clock!, actor: getActionPlayerId(board) };
  let seq = 0;
  const view = (player: PlayerId) => matchView(m, player, deps).view!;
  const send = (want: (a: GameAction, real: (alias: string) => string) => boolean) => {
    const real = (alias: string) => m.aliases.player1.fromAlias[alias] ?? alias;
    const action = view("player1").legalActions.find((a) => want(a, real));
    if (!action) throw new Error("表示の合法手にない");
    expect(matchAct(m, "player1", { seq: ++seq, version: m.version, action }, deps)).toEqual({ ok: true });
  };
  const use = (id: string) => {
    send((a, real) => a.type === "initiate_command_payment" && real(a.sourceInstanceId) === id);
    for (let i = 0; i < 6 && m.game!.pendingCommandPayment; i++) send((a) => a.type === "resolve_command_payment");
  };
  return { m, view, send, use };
}

describe("対人戦: XG4-031 ロケットブースターの宣言", () => {
  it("使った人の表示に全カード名が出て、相手には合法手が渡らない。宣言すると、山札の同名カードが異次元からの翼の対象になる", () => {
    const { m, view, send, use } = setup();
    use("XG4-031:rb");
    const pending = view("player1").state.pendingEffectChoice!;
    expect(pending.effectId).toBe("rocket_booster");
    expect(pending.validInstanceIds).toEqual(declarableCardNames(m.game!));
    expect(view("player1").legalActions.filter((a) => a.type === "resolve_effect_choice")).toHaveLength(pending.validInstanceIds.length);
    expect(view("player2").legalActions).toEqual([]);
    send((a) => a.type === "resolve_effect_choice" && a.instanceId === "仮面ライダー1号");
    expect(m.game!.pendingEffectChoice).toBeUndefined();
    use("RS-605:wing");
    expect(m.game!.pendingEffectChoice?.effectId).toBe("rs605_wing_from_deck");
    expect([...m.game!.pendingEffectChoice!.validInstanceIds].sort()).toEqual(["RK-023:d1", "RS-622:d3"]);
    // 山札の中身は相手に見せない。
    expect(JSON.stringify(view("player2").state)).not.toContain("RS-012");
    send((a, real) => a.type === "resolve_effect_choice" && real(a.instanceId) === "RK-023:d1");
    expect(m.game!.players.player1.rush.map((c) => c.instanceId)).toContain("RK-023:d1");
  });
});
