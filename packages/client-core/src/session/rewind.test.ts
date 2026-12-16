// 巻き戻し (2026-12-16, a debugging aid in CPU games): back to the start phase of the turn, with the same
// deck order and random state, the match not recorded, and shared boards able to go back to their turn's start.
import { describe, expect, it } from "vitest";
import { GameSession } from "./session";
import { CPU, HUMAN, type GameState } from "../engineApi";
import { testEngine, testPlatform } from "../testing/engine";
import { buildGameRecord } from "../app/gameRecord";
import { buildSharePayload, parseSharePayload, sharedTurnStart } from "../app/share";
import { AppController } from "../app/controller";
import { input } from "../input/actions";

function newSession(seed = 3) {
  return new GameSession({ engine: testEngine, humanDeck: "abarenoh", cpuDeck: "dekaranger", seed, cpuLevel: 1, clock: () => 0 });
}

/** One move: the person takes the first option that is not a cancel, the CPU moves on its own. */
function step(s: GameSession): boolean {
  const owner = s.turnOwner();
  if (owner === "human") {
    const options = s.humanOptions();
    const pick = Math.max(0, options.findIndex((o) => !o.action.type.startsWith("cancel_")));
    if (!s.chooseHuman(pick).ok) s.chooseHuman((pick + 1) % options.length);
    return true;
  }
  if (owner === "cpu") {
    s.cpuStep();
    return true;
  }
  return false;
}

/** Plays until `until` holds; the board each turn began with is kept by turn number. */
function playUntil(s: GameSession, until: (s: GameSession) => boolean, starts = new Map<number, GameState>()): Map<number, GameState> {
  if (!starts.has(s.state.turn)) starts.set(s.state.turn, s.state);
  for (let i = 0; i < 5000 && !s.winner && !until(s); i++) {
    const turn = s.state.turn;
    if (!step(s)) break;
    if (s.state.turn !== turn) starts.set(s.state.turn, s.state);
  }
  return starts;
}

/** The board as JSON with its keys sorted (a board rebuilt from a share lists them in another order), without the catalog. */
const json = (state: Omit<GameState, "definitions"> | GameState) => {
  const { definitions: _d, ...rest } = state as GameState;
  const sort = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sort)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sort((value as Record<string, unknown>)[k])]))
        : value;
  return JSON.stringify(sort(rest));
};

describe("巻き戻し", () => {
  it("goes back to the start phase of the person's turn: the same board, deck order and random state", () => {
    const s = newSession();
    const starts = playUntil(s, (x) => x.state.turn === 5 && x.state.activePlayer === HUMAN && x.state.phase === "rush");
    expect(s.state.turn).toBe(5);
    const start = starts.get(5)!;
    expect(start.phase).toBe("start");
    expect(s.rewindTarget()?.turn).toBe(5);
    const actionsAtStart = s.actions!.length - countSince(s, start);
    expect(s.rewindTurn()).toBe(5);
    expect(s.state).toBe(start);
    expect(s.state.phase).toBe("start");
    expect(s.actions).toHaveLength(actionsAtStart);
    expect(s.rewound).toBe(true);
    expect(s.log[s.log.length - 1]).toBe("↩ ターン5のスタートフェイズに戻しました");
  });

  it("plays the same moves out the same after going back (the deck is not shuffled again, the CPU answers the same)", () => {
    const s = newSession(7);
    playUntil(s, (x) => x.state.turn === 3 && x.state.activePlayer === HUMAN);
    const deckTop = s.state.players.player1.deck.slice(0, 5).map((c) => c.cardId);
    // Through the person's turn into the CPU's next one (from there 巻き戻し goes to the person's turn 3).
    let moves = 0;
    while (!s.winner && !(s.state.turn === 4 && s.state.phase === "rush") && moves < 3000 && step(s)) moves++;
    expect(s.state.activePlayer).toBe(CPU);
    const after = json(s.state);
    expect(s.rewindTurn()).toBe(3);
    expect(s.state.players.player1.deck.slice(0, 5).map((c) => c.cardId)).toEqual(deckTop);
    for (let i = 0; i < moves; i++) step(s);
    expect(json(s.state)).toBe(after);
  });

  it("in the CPU's turn goes back to the start of the person's turn before it", () => {
    const s = newSession();
    const starts = playUntil(s, (x) => x.state.turn === 6 && x.state.activePlayer === CPU && x.state.phase !== "start");
    expect(s.state.activePlayer).toBe(CPU);
    expect(s.rewindTarget()?.turn).toBe(5);
    expect(s.rewindTurn()).toBe(5);
    expect(s.state).toBe(starts.get(5));
    expect(s.state.activePlayer).toBe(HUMAN);
  });

  it("a match that went back is not recorded", () => {
    const s = newSession();
    playUntil(s, (x) => x.state.turn === 3 && x.state.activePlayer === HUMAN && x.state.phase === "rush");
    s.rewindTurn();
    playUntil(s, () => false);
    expect(s.winner).not.toBeNull();
    expect(buildGameRecord(s, 0)).toBeNull();
    const plain = newSession();
    playUntil(plain, () => false);
    expect(buildGameRecord(plain, 0)).not.toBeNull();
  });

  it("a shared board goes back to its turn's start phase, the URL carrying that board", () => {
    const s = newSession();
    const starts = playUntil(s, (x) => x.state.turn === 5 && x.state.activePlayer === HUMAN && x.state.phase === "rush");
    const payload = parseSharePayload(JSON.parse(JSON.stringify(buildSharePayload(s))))!;
    expect(payload.turnStart).toBeDefined();
    // The URL does not repeat the log: the start's log is the first entries of the shared board's.
    expect("log" in payload.turnStart!).toBe(false);
    const start = sharedTurnStart(payload)!;
    expect(json(start)).toBe(json(starts.get(5)!));

    const other = newSession(11);
    const definitions = other.state.definitions;
    other.loadState({ ...payload.state, definitions } as GameState, { ...start, definitions } as GameState);
    expect(other.rewindTarget()?.turn).toBe(5);
    expect(other.rewindTurn()).toBe(5);
    expect(json(other.state)).toBe(json(starts.get(5)!));
    expect(other.state.phase).toBe("start");
  });

  it("a shared board from the CPU's turn goes back to the start of that turn", () => {
    const s = newSession();
    const starts = playUntil(s, (x) => x.state.turn === 6 && x.state.activePlayer === CPU && x.state.phase === "rush");
    const payload = parseSharePayload(JSON.parse(JSON.stringify(buildSharePayload(s))))!;
    const other = newSession(11);
    const definitions = other.state.definitions;
    other.loadState({ ...payload.state, definitions } as GameState, { ...sharedTurnStart(payload)!, definitions } as GameState);
    expect(other.rewindTurn()).toBe(6);
    expect(json(other.state)).toBe(json(starts.get(6)!));
  });

  it("a share made before the turn start was carried (or a bad one) cannot go back in that turn, and nothing changes", () => {
    const s = newSession();
    playUntil(s, (x) => x.state.turn === 5 && x.state.activePlayer === HUMAN && x.state.phase === "rush");
    const { turnStart: _drop, ...old } = buildSharePayload(s);
    const payload = parseSharePayload(JSON.parse(JSON.stringify(old)))!;
    expect(sharedTurnStart(payload)).toBeNull();
    const bad = parseSharePayload({ ...JSON.parse(JSON.stringify(buildSharePayload(s))), turnStart: { turn: 4, logLength: 99999 } })!;
    expect(sharedTurnStart(bad)).toBeNull();
    const other = newSession(11);
    const definitions = other.state.definitions;
    other.loadState({ ...payload.state, definitions } as GameState);
    const loaded = json(other.state);
    expect(other.rewindTarget()).toBeNull();
    expect(other.rewindTurn()).toBeNull();
    expect(json(other.state)).toBe(loaded);
    expect(other.rewound).toBe(false);
    // In the CPU's turn after it there is still no turn of the person's to go back to.
    playUntil(other, (x) => x.state.activePlayer === CPU);
    expect(other.rewindTarget()?.turn).toBe(6);
    // From the next turn on, the session saw the turn start: the person's turn goes back to it.
    playUntil(other, (x) => x.state.turn === 7 && x.state.activePlayer === HUMAN && x.state.phase === "rush");
    expect(other.rewindTarget()?.turn).toBe(7);
  });
});

describe("巻き戻し in the app", () => {
  it("is offered in CPU games, and a match that went back is neither kept in the records nor sent", () => {
    const sent: unknown[] = [];
    const app = new AppController({ platform: { ...testPlatform(), sendGameRecord: (r) => sent.push(r) }, viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5 });
    expect(app.rewindTurnNumber()).toBeNull();
    app.updateSettings({ firstPlayer: "human" });
    app.dispatch(input.select(3, true));
    expect(app.currentScreen).toBe("match");
    const session = app.session!;
    for (let frame = 0; frame < 20000 && !(session.state.turn === 3 && session.state.phase === "rush"); frame++) {
      if (!app.tick() && app.view().rows.length > 0) app.dispatch(input.confirm);
    }
    expect(app.rewindTurnNumber()).toBe(3);
    expect(app.rewindTurn()).toBe(true);
    expect(session.state.turn).toBe(3);
    expect(session.state.phase).toBe("start");
    for (let frame = 0; frame < 40000 && app.currentScreen === "match"; frame++) {
      if (!app.tick() && app.view().rows.length > 0) app.dispatch(input.confirm);
    }
    expect(app.currentScreen).toBe("result");
    expect(sent).toHaveLength(0);
    expect(app.matchRecords()).toHaveLength(0);
    expect(app.rewindTurnNumber()).toBeNull();
  });

  it("a board from an older share is offered 巻き戻し but has no turn start to go back to (the app says so)", () => {
    const s = newSession();
    playUntil(s, (x) => x.state.turn === 5 && x.state.activePlayer === HUMAN && x.state.phase === "rush");
    const { turnStart: _drop, ...old } = buildSharePayload(s);
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5 });
    app.startSharedMatch(parseSharePayload(JSON.parse(JSON.stringify(old)))!);
    expect(app.canRewind()).toBe(true);
    expect(app.rewindTurnNumber()).toBeNull();
    const before = json(app.session!.state);
    expect(app.rewindTurn()).toBe(false);
    expect(json(app.session!.state)).toBe(before);
    expect(app.session!.rewound).toBe(false);
  });
});

/** Actions applied since `start` was the board (the actions list only grows within a turn). */
function countSince(s: GameSession, start: GameState): number {
  // Replaying would be slower; the session's own turn start knows its action count.
  const target = s.rewindTarget();
  expect(target?.state).toBe(start);
  return s.actions!.length - target!.actions!;
}
