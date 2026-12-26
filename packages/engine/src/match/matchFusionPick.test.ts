// 対人戦でも合体の素材を選ぶ窓を出す（2026-12-16 ユーザー「対人戦にも入れて」）。
// サーバー（match.ts）が選べる手に pick_fusion_materials を足し（matchLegalActions / viewFor の extraLegal）、
// 盤面の GameState.fusionPickPlayers を両者にする（効果で合体ユニットを出すときも窓を開く）。
// それより前に作った部屋（fusionPick の印なし）は、操作の記録を作り直しても同じ対戦になるよう自動のまま。
import { describe, expect, it } from "vitest";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { GameState, PlayerId } from "../types/game";
import { inst, powerCards, releasedCat, rushBoard, settle, zoneOf } from "../cardSpec/XG6-001-022.helpers";
import * as G from "../cardSpec/XG5-001-020.helpers";
import {
  createMatch,
  deadlineOf,
  joinMatch,
  matchAct,
  matchLegalActions,
  matchRecord,
  matchResign,
  matchTick,
  matchView,
  replayMatch,
  serializeMatch,
  deserializeMatch,
  createRematch,
  type MatchDeps,
  type MatchState,
} from "./match";

function makeDeps(start = 1_000_000): MatchDeps {
  let n = 0;
  let s = start >>> 0;
  return {
    now: start,
    newAliasBody: () => (n++).toString(36) + "f",
    randomSeed: () => {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      return s;
    },
  };
}

function started(deps = makeDeps()): MatchState {
  const m = createMatch({ id: "fp", engineVersion: "t", hostDeck: { starter: "abarenoh" }, firstPlayer: "host", now: deps.now });
  joinMatch(m, { starter: "dekaranger" }, deps);
  return m;
}

/** 対戦の盤面を差し替える（時計の操作番も合わせる）。 */
function useBoard(m: MatchState, board: GameState): void {
  m.game = board;
  m.clock = { ...m.clock!, actor: getActionPlayerId(board), actorSince: m.clock!.actorSince };
}

/** キラーアバレンオー（XG6-003）の素材が2通り（アバレンオー＋キラーオー / ティラノ・トリケラ・プテラ＋キラーオー）そろったラッシュフェイズ。 */
function twoRoutes(pickers: PlayerId[] | undefined): GameState {
  const s = rushBoard(
    {
      hand: [inst("XG6-003", "k")],
      rush: [inst("RS-050", "a"), inst("RS-051", "t"), inst("RS-052", "c"), inst("RS-053", "p"), inst("RS-226", "ko")],
      command: releasedCat("WB", 1),
      power: powerCards(7),
    },
    {},
  );
  return pickers ? { ...s, fusionPickPlayers: pickers } : s;
}

/**
 * ゴーグルジェット2体（j・j2）・タンク・ダンプがいて、ダンプの NC【ゴーゴーチェンジ】でコマンドゾーンのゴーグルロボ（XG5-006）を
 * 合体で出すところ（効果の合体。素材の組み合わせは2通り）。cardSpec/XG5-001-020.b.test.ts gogoChange と同じ盤面。
 */
function gogoChange(): GameState {
  let s = G.st({
    player1: {
      deck: G.deckCards(5),
      rush: [inst("XG5-007", "j"), inst("XG5-007", "j2"), inst("XG5-008", "t"), inst("XG5-009", "d")],
      command: [G.released("XG5-006", "robo")],
      power: G.powerCards(5),
    },
    player2: { deck: G.deckCards(5, "e") },
  });
  s = { ...s, fusionPickPlayers: ["player1", "player2"] };
  s = G.enterSeq(s, ["XG5-007:j", "XG5-008:t"]);
  s = G.enter(G.passEntry(G.resolveAll(G.skip(s))), "XG5-009:d");
  return G.pick(s, "XG5-006:robo");
}

/** player の表示の合法手から、本物の ID に戻した形が want に合う手（表示の別 ID のまま）を探す。 */
function viewAction(m: MatchState, player: PlayerId, deps: MatchDeps, want: (a: GameAction, real: (alias: string) => string) => boolean) {
  const view = matchView(m, player, deps);
  const real = (alias: string) => m.aliases[player].fromAlias[alias] ?? alias;
  const action = view.view!.legalActions.find((a) => want(a, real));
  return { view, action };
}

let seqs = 0;
function send(m: MatchState, player: PlayerId, deps: MatchDeps, action: GameAction | undefined) {
  if (!action) throw new Error("no such action in the view");
  return matchAct(m, player, { seq: ++seqs, version: m.version, action }, deps);
}

describe("対人戦の合体の素材を選ぶ窓（2026-12-16「対人戦にも入れて」）", () => {
  it("新しく作った部屋は印が付き、盤面の fusionPickPlayers は両者", () => {
    const m = started();
    expect(m.fusionPick).toBe(true);
    expect(m.game!.fusionPickPlayers).toEqual(["player1", "player2"]);
  });

  it("素材が2通り以上の合体ユニットは、表示の合法手に「素材を選ぶ」が入り、送ると窓が開き、選んだ素材でラッシュする", () => {
    const deps = makeDeps();
    const m = started(deps);
    useBoard(m, twoRoutes(["player1", "player2"]));
    expect(matchLegalActions(m, m.game!).some((a) => a.type === "pick_fusion_materials")).toBe(true);

    const isPick = (a: GameAction, real: (s: string) => string) => a.type === "pick_fusion_materials" && real(a.instanceId) === "XG6-003:k";
    const { action: pickAction } = viewAction(m, "player1", deps, isPick);
    expect(pickAction).toBeDefined();
    // 表示の手は別 ID（本物の ID は見せない）。
    expect((pickAction as { instanceId: string }).instanceId).not.toBe("XG6-003:k");
    expect(send(m, "player1", deps, pickAction)).toEqual({ ok: true });
    expect(m.game!.pendingEffectChoice?.effectId).toBe("fusion_material_pick");

    // 窓の中で選べるのは合体の素材になるカードだけ（表示にも窓が出る）。
    const opened = matchView(m, "player1", deps).view!;
    expect(opened.state.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    for (const id of ["RS-051:t", "RS-052:c", "RS-053:p", "RS-226:ko"]) {
      const { action } = viewAction(m, "player1", deps, (a, real) => a.type === "resolve_effect_choice" && real(a.instanceId) === id);
      expect(send(m, "player1", deps, action)).toEqual({ ok: true });
    }
    const { action: confirm } = viewAction(m, "player1", deps, (a) => a.type === "confirm_effect_choice");
    expect(send(m, "player1", deps, confirm)).toEqual({ ok: true });
    // 支払いは表示の合法手から順に送る。
    for (let i = 0; i < 6 && m.game!.pendingCommandPayment; i++) {
      const { action } = viewAction(m, "player1", deps, (a) => a.type === "resolve_command_payment");
      expect(send(m, "player1", deps, action)).toEqual({ ok: true });
    }
    const done = settle(m.game!);
    expect(zoneOf(done, "player1", "XG6-003:k")).toBe("rush");
    for (const id of ["RS-051:t", "RS-052:c", "RS-053:p", "RS-226:ko"]) expect(zoneOf(done, "player1", id)).toBe("discard");
    // 選ばなかったアバレンオーは残る（自動ならアバレンオーを素材にする組を使っていた）。
    expect(zoneOf(done, "player1", "RS-050:a")).toBe("rush");
  });

  it("窓を開いた人が時間切れになっても、自動で進めて無効試合にならない（窓は閉じる）", () => {
    const deps = makeDeps();
    const m = started(deps);
    useBoard(m, twoRoutes(["player1", "player2"]));
    const { action } = viewAction(m, "player1", deps, (a) => a.type === "pick_fusion_materials");
    expect(send(m, "player1", deps, action)).toEqual({ ok: true });
    expect(m.game!.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    deps.now = deadlineOf(m.clock!);
    matchTick(m, deps);
    expect(m.result?.reason).not.toBe("void");
    expect(m.timeouts.player1).toBe(1);
    expect(m.game!.pendingEffectChoice?.effectId).not.toBe("fusion_material_pick");
  });

  it("効果で合体ユニットを出すとき（ゴーゴーチェンジ）も、対人戦の窓で素材を選べる", () => {
    const deps = makeDeps();
    const m = started(deps);
    useBoard(m, gogoChange());
    const view = matchView(m, "player1", deps).view!;
    expect(view.state.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    for (const id of ["XG5-007:j2", "XG5-008:t", "XG5-009:d"]) {
      const { action } = viewAction(m, "player1", deps, (a, real) => a.type === "resolve_effect_choice" && real(a.instanceId) === id);
      expect(send(m, "player1", deps, action)).toEqual({ ok: true });
    }
    // ジェットを1体選んだので、もう1体（j）は選べない。
    expect(viewAction(m, "player1", deps, (a, real) => a.type === "resolve_effect_choice" && real(a.instanceId) === "XG5-007:j").action).toBeUndefined();
    const { action: confirm } = viewAction(m, "player1", deps, (a) => a.type === "confirm_effect_choice");
    expect(send(m, "player1", deps, confirm)).toEqual({ ok: true });
    const done = G.resolveAll(m.game!);
    expect(zoneOf(done, "player1", "XG5-006:robo")).toBe("rush");
    for (const id of ["XG5-007:j2", "XG5-008:t", "XG5-009:d"]) expect(zoneOf(done, "player1", id)).toBe("discard");
    expect(zoneOf(done, "player1", "XG5-007:j")).not.toBe("discard");
  });

  it("効果の合体の窓で時間切れになっても、自動で進めて無効試合にならない", () => {
    const deps = makeDeps();
    const m = started(deps);
    useBoard(m, gogoChange());
    expect(m.game!.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
    deps.now = deadlineOf(m.clock!);
    matchTick(m, deps);
    expect(m.result?.reason).not.toBe("void");
    expect(m.timeouts.player1).toBe(1);
    expect(m.game!.pendingEffectChoice?.effectId).not.toBe("fusion_material_pick");
  });

  // 2026-12-26 の報告（?s=MrWobbMk、バイオロボの素材をアイシー2体で補う組み合わせを選べない）: 対人戦でも選べる。
  it("アイシー（RS-359）で補える山札のカードも窓に並び、選べる。相手の画面には、山札に何があるかを見せない", () => {
    const deps = makeDeps();
    const m = started(deps);
    const deck = [inst("RS-110", "x"), inst("RS-128", "d1"), inst("RS-129", "d2"), inst("RS-110", "y")];
    useBoard(m, {
      ...rushBoard({
        hand: [inst("RS-127", "bio")],
        rush: [inst("RS-128", "f1"), inst("RS-359", "i1"), inst("RS-359", "i2")],
        deck,
        command: releasedCat("OT", 1),
        power: powerCards(7),
      }),
      fusionPickPlayers: ["player1", "player2"],
    });
    const { action: open } = viewAction(m, "player1", deps, (a) => a.type === "pick_fusion_materials");
    expect(send(m, "player1", deps, open)).toEqual({ ok: true });
    expect([...m.game!.pendingEffectChoice!.validInstanceIds].sort()).toEqual(["RS-128:d1", "RS-128:f1", "RS-129:d2"]);
    const mine = matchView(m, "player1", deps).view!.state;
    expect(mine.players.player1.rush.map((c) => c.cardId)).toEqual(["RS-128", "RS-359", "RS-359", "RS-128", "RS-129"]);
    // 山札の何枚目だったかは、本人にも見せない。
    expect(mine.players.player1.rush.filter((c) => c.icyPhantomDeckIndex !== undefined).map((c) => c.icyPhantomDeckIndex)).toEqual([0, 0]);
    const theirs = matchView(m, "player2", deps).view!;
    expect(theirs.state.players.player1.rush.map((c) => c.cardId)).toEqual(["RS-128", "RS-359", "RS-359"]);
    expect(theirs.state.players.player1.deck).toHaveLength(deck.length);
    expect(JSON.stringify([theirs.state, theirs.revealedCards, Object.keys(theirs.state.definitions)])).not.toContain("RS-129");
    for (const id of ["RS-128:d1", "RS-129:d2"]) {
      const { action } = viewAction(m, "player1", deps, (a, real) => a.type === "resolve_effect_choice" && real(a.instanceId) === id);
      expect(send(m, "player1", deps, action)).toEqual({ ok: true });
    }
    const { action: confirm } = viewAction(m, "player1", deps, (a) => a.type === "confirm_effect_choice");
    expect(send(m, "player1", deps, confirm)).toEqual({ ok: true });
    const { action: pay } = viewAction(m, "player1", deps, (a) => a.type === "resolve_command_payment");
    expect(send(m, "player1", deps, pay)).toEqual({ ok: true });
    expect(zoneOf(m.game!, "player1", "RS-127:bio")).toBe("rush");
    expect(zoneOf(m.game!, "player1", "RS-128:f1")).toBe("rush");
    for (const id of ["RS-359:i1", "RS-359:i2", "RS-128:d1", "RS-129:d2"]) expect(zoneOf(m.game!, "player1", id)).toBe("discard");
  });

  it("操作番でない人の表示には「素材を選ぶ」は入らず、送っても通らない", () => {
    const deps = makeDeps();
    const m = started(deps);
    useBoard(m, twoRoutes(["player1", "player2"]));
    const view = matchView(m, "player2", deps).view!;
    expect(view.legalActions).toEqual([]);
    const forged = { type: "pick_fusion_materials", playerId: "player1", instanceId: "XG6-003:k" } as GameAction;
    expect(matchAct(m, "player2", { seq: 1, version: m.version, action: forged }, deps)).toMatchObject({ ok: false });
  });

  it("印のない（対人戦に窓を入れる前に作った）部屋は、これまでどおり素材を自動で決める（表示に入らず、送っても通らない）", () => {
    const deps = makeDeps();
    const m = started(deps);
    delete m.fusionPick;
    useBoard(m, twoRoutes(undefined));
    expect(matchLegalActions(m, m.game!).some((a) => a.type === "pick_fusion_materials")).toBe(false);
    const view = matchView(m, "player1", deps).view!;
    expect(view.legalActions.some((a) => a.type === "pick_fusion_materials")).toBe(false);
    // キラーアバレンオーを出す手（支払いの開始）はある。
    const alias = m.aliases.player1.toAlias["XG6-003:k"]!;
    expect(alias).toBeDefined();
    expect(view.legalActions.some((a) => JSON.stringify(a).includes(`"${alias}"`))).toBe(true);
    // 窓を開く手は別 ID を付けても通らない。
    expect(send(m, "player1", deps, { type: "pick_fusion_materials", playerId: "player1", instanceId: alias })).toMatchObject({
      ok: false,
      reason: "illegal",
    });
    expect(getLegalActions(m.game!).length).toBeGreaterThan(0);
  });

  it("対戦の記録に印が残り、再生でも fusionPickPlayers を両者にする（印のない部屋は付けない）", () => {
    const deps = makeDeps();
    const m = started(deps);
    expect(replayMatch({ ...m, actions: [] })!.fusionPickPlayers).toEqual(["player1", "player2"]);
    const { fusionPick: _drop, ...old } = m;
    expect(replayMatch({ ...old, actions: [] })!.fusionPickPlayers).toBeUndefined();
    const actor = getActionPlayerId(m.game!);
    const view = matchView(m, actor, deps);
    expect(matchAct(m, actor, { seq: 1, version: view.version, action: view.view!.legalActions[0]! }, deps)).toEqual({ ok: true });
    matchResign(m, actor, deps);
    expect(matchRecord(m, deps.now)?.fusionPick).toBe(true);
  });

  it("保存して読み込んでも（エンジンの版が変わって再生し直しても）両者が選べ、再戦の部屋も印付き", () => {
    const deps = makeDeps();
    const m = started(deps);
    const same = deserializeMatch(serializeMatch(m), m.engineVersion, deps);
    expect(same.fusionPick).toBe(true);
    expect(same.game!.fusionPickPlayers).toEqual(["player1", "player2"]);
    const replayed = deserializeMatch(serializeMatch(m), "next-version", deps);
    expect(replayed.status).toBe("playing");
    expect(replayed.game!.fusionPickPlayers).toEqual(["player1", "player2"]);
    matchResign(m, "player1", deps);
    expect(createRematch(m, "rematch-1", m.engineVersion, deps).fusionPick).toBe(true);
  });
});
