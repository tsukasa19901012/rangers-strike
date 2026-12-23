import { describe, expect, it } from "vitest";
import { CPU, HUMAN, type CardInstance, type CpuLevel } from "../engineApi";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";
import { testEngine, testPlatform } from "../testing/engine";
import {
  addCard, boardWarnings, copyCard, DRAFT_ZONES, draftPayload, findCard, freeVehicles, isDraftState, loadBoard, mount, moveCard, newBoard, placeError,
  removeCard, setDeck, setTiming, shiftCard, shownCards, shuffleList, swapSides, updateCard, type DraftState, type DraftZone, type ListRef,
} from "./boardDraft";

const base = (seed = 1) => newBoard(testEngine, { player1: { starter: "abarenoh" }, player2: { starter: "dekaranger" } }, seed);
const mine = (zone: DraftZone): ListRef => ({ player: HUMAN, zone });
const ids = (state: DraftState, ref: ListRef) => shownCards(state, ref).map((c) => c.cardId);
const every = (state: DraftState): CardInstance[] =>
  [HUMAN, CPU].flatMap((p) => DRAFT_ZONES.flatMap((z) => (state.players[p][z] ?? []).flatMap((c) => [c, ...(c.stackedCards ?? [])])));

describe("board draft", () => {
  it("starts with both whole decks undealt", () => {
    const s = base();
    expect(shownCards(s, mine("deck"))).toHaveLength(40);
    expect(shownCards(s, { player: CPU, zone: "deck" })).toHaveLength(40);
    expect(shownCards(s, mine("hand"))).toHaveLength(0);
    expect([s.turn, s.activePlayer, s.phase]).toEqual([5, HUMAN, "rush"]);
  });

  it("puts any card at any place of the deck and changes the order", () => {
    let s = base();
    const top = ids(s, mine("deck"));
    s = addCard(s, "RK-001", mine("deck"), 0);
    s = addCard(s, "RK-007", mine("deck"), 3);
    expect(ids(s, mine("deck"))).toEqual(["RK-001", top[0], top[1], "RK-007", ...top.slice(2)]);
    // Moving down: before the card shown at that place.
    const first = shownCards(s, mine("deck"))[0]!.instanceId;
    s = moveCard(s, first, mine("deck"), 3);
    expect(ids(s, mine("deck")).slice(0, 4)).toEqual([top[0], top[1], "RK-001", "RK-007"]);
    s = moveCard(s, first, mine("deck"), 0);
    expect(ids(s, mine("deck"))[0]).toBe("RK-001");
    s = shiftCard(s, first, 1);
    expect(ids(s, mine("deck")).slice(0, 2)).toEqual([top[0], "RK-001"]);
    s = moveCard(s, first, mine("deck"), 999);
    expect(ids(s, mine("deck")).at(-1)).toBe("RK-001");
    const sorted = [...ids(s, mine("deck"))].sort();
    let n = 0;
    s = shuffleList(s, mine("deck"), () => ((n = (n * 7 + 3) % 11), n / 11));
    expect([...ids(s, mine("deck"))].sort()).toEqual(sorted);
    // The engine draws from the same end.
    s = setTiming(addCard(s, "RK-001", mine("deck"), 0), { phase: "start" });
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0 });
    app.startSharedMatch(draftPayload(s, 2));
    const draw = app.session!.humanOptions().findIndex((o) => o.action.type === "draw_card" || /ドロー/.test(o.label));
    app.session!.chooseHuman(draw);
    expect(app.session!.state.players.player1.hand.map((c) => c.cardId)).toEqual(["RK-001"]);
  });

  it("changes the sides of everything on the board, and back again (自分とCPUの盤面を入れ替え)", () => {
    let s = base();
    for (const zone of DRAFT_ZONES) s = addCard(s, "RK-001", mine(zone), 0);
    s = addCard(s, "RK-007", mine("power"), 0, { faceDown: true });
    s = addCard(s, "RK-007", { player: CPU, zone: "hand" }, 0);
    // What lasts is kept by player too.
    s = { ...s, extraTurns: { player1: 1 }, log: ["game_created", "player1|end_turn"] } as unknown as DraftState;
    const t = swapSides(s);
    for (const zone of DRAFT_ZONES) {
      expect(t.players[CPU][zone], zone).toEqual(s.players[HUMAN][zone]);
      expect(t.players[HUMAN][zone], zone).toEqual(s.players[CPU][zone]);
    }
    expect([t.players[CPU].id, t.players[CPU].damage, t.players[HUMAN].id, t.players[HUMAN].damage]).toEqual([CPU, 1, HUMAN, 0]);
    expect([t.turn, t.phase, t.activePlayer, t.firstPlayer]).toEqual([s.turn, s.phase, CPU, CPU]);
    expect((t as unknown as { extraTurns: unknown }).extraTurns).toEqual({ player2: 1 });
    expect(t.log).toEqual(["game_created", "player2|end_turn"]);
    expect(t.rngState).toEqual(s.rngState);
    expect(isDraftState(t)).toBe(true);
    expect(swapSides(t)).toEqual(s);
  });

  it("shows piles from the top: the newest discard first", () => {
    let s = addCard(base(), "RK-001", mine("discard"), 0);
    s = addCard(s, "RK-007", mine("discard"), 0);
    expect(ids(s, mine("discard"))).toEqual(["RK-007", "RK-001"]);
    expect(s.players.player1.discard.map((c) => c.cardId)).toEqual(["RK-001", "RK-007"]);
  });

  it("keeps the damage in step with the face-down power", () => {
    let s = addCard(base(), "RS-054", mine("power"), 0, { faceDown: true });
    s = addCard(s, "RS-057", mine("power"), 1);
    expect(s.players.player1.damage).toBe(1);
    const [down, up] = s.players.player1.power;
    s = updateCard(s, up!.instanceId, { faceDown: true });
    expect(s.players.player1.damage).toBe(2);
    s = updateCard(s, down!.instanceId, { faceDown: undefined });
    expect(s.players.player1.damage).toBe(1);
    s = moveCard(s, up!.instanceId, mine("hand"), 0);
    expect(s.players.player1.damage).toBe(0);
    expect(findCard(s, up!.instanceId)!.card).toEqual({ instanceId: up!.instanceId, cardId: "RS-057" });
  });

  it("stacks cards, keeps them between areas and drops them with the unit elsewhere", () => {
    let s = addCard(base(), "RK-073", mine("rush"), 0);
    const host = s.players.player1.rush[0]!.instanceId;
    s = addCard(s, "RS-054", { hostId: host }, 0, { faceDown: true });
    s = addCard(s, "RS-057", { hostId: host }, 0);
    expect(ids(s, { hostId: host })).toEqual(["RS-057", "RS-054"]);
    expect(s.players.player1.rush[0]!.stackedCards!.map((c) => c.cardId)).toEqual(["RS-054", "RS-057"]);
    s = moveCard(s, host, mine("battle"), 0);
    expect(ids(s, { hostId: host })).toHaveLength(2);
    const before = every(s).length;
    s = moveCard(s, host, mine("hand"), 0);
    expect(s.players.player1.hand[0]!.stackedCards).toBeUndefined();
    expect(ids(s, mine("discard"))).toHaveLength(2);
    expect(every(s)).toHaveLength(before);
    // Nothing goes under itself.
    s = moveCard(s, host, mine("rush"), 0);
    expect(moveCard(s, host, { hostId: host }, 0)).toBe(s);
  });

  it("mounts a unit on a vehicle, and moves the two together", () => {
    const defs = testEngine.createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 }).definitions;
    let s = addCard(base(), "RK-028", mine("battle"), 0);
    s = addCard(s, "RS-054", mine("battle"), 1);
    s = addCard(s, "RK-073", mine("battle"), 2);
    const [bike, red, rider] = s.players.player1.battle.map((c) => c.instanceId) as [string, string, string];
    expect(freeVehicles(s, rider, defs).map((c) => c.instanceId)).toEqual([bike]);
    s = mount(s, rider, bike);
    expect(s.players.player1.battle.map((c) => c.instanceId)).toEqual([bike, rider, red]);
    expect(freeVehicles(s, red, defs)).toEqual([]);
    s = shiftCard(s, rider, 1);
    expect(s.players.player1.battle.map((c) => c.instanceId)).toEqual([red, bike, rider]);
    s = moveCard(s, bike, mine("rush"), 0);
    expect(s.players.player1.rush.map((c) => [c.instanceId, c.mountedOnInstanceId])).toEqual([[bike, undefined], [rider, bike]]);
    s = removeCard(s, bike);
    expect(s.players.player1.rush[0]!.mountedOnInstanceId).toBeUndefined();
  });

  it("copies a card with a new id, swaps a deck and refuses an operation in an area", () => {
    let s = addCard(base(), "RS-054", mine("command"), 0, { held: true });
    s = copyCard(s, s.players.player1.command[0]!.instanceId);
    expect(s.players.player1.command.map((c) => c.commandHeld)).toEqual([true, true]);
    s = setDeck(s, HUMAN, ["RK-001", "RK-007"]);
    expect(ids(s, mine("deck"))).toEqual(["RK-001", "RK-007"]);
    expect(new Set(every(s).map((c) => c.instanceId)).size).toBe(every(s).length);
    const card = (id: string) => testEngine.deckApi.cards.find((c) => c.id === id);
    expect(placeError(card("RS-022"), mine("battle"))).toContain("ユニットとビークルしか置けません");
    expect(placeError(card("RS-022"), mine("command"))).toBeNull();
    expect(placeError(card("RS-054"), mine("battle"))).toBeNull();
  });

  it("warns of a lost or impossible board", () => {
    let s = base();
    expect(boardWarnings(s, 7)).toEqual([]);
    for (let i = 0; i < 7; i++) s = addCard(s, "RS-054", mine("power"), 0, { faceDown: true });
    for (let i = 0; i < 6; i++) s = addCard(s, "RS-054", mine("command"), 0);
    s = setDeck(s, CPU, []);
    expect(boardWarnings(s, 7)).toHaveLength(3);
  });

  it("counts the turns on from the board's turn, and 巻き戻し comes back to the board", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0 });
    let s = addCard(base(), "RS-054", mine("hand"), 0);
    s = setTiming(s, { turn: 8, activePlayer: HUMAN, phase: "battle" });
    expect(s.firstPlayer).toBe(CPU);
    app.startSharedMatch(parseSharePayload(JSON.parse(JSON.stringify(draftPayload(s, 2))))!);
    const session = app.session!;
    expect(session.log[0]).toBe("━━ ターン8：あなたのターン ━━");
    for (let i = 0; i < 200 && session.state.turn === 8; i++) if (!app.tick() && session.humanOptions().length) session.chooseHuman(session.humanOptions().length - 1);
    expect(session.log).toContain("━━ ターン9：CPUのターン ━━");
    for (let i = 0; i < 400 && session.state.turn === 9 && !session.over; i++) app.tick();
    app.startSharedMatch(draftPayload(s, 2));
    app.session!.chooseHuman(0);
    expect(app.rewindTurn()).toBe(true);
    expect(app.session!.state.players.player1.hand).toHaveLength(1);
    expect(app.session!.log.at(-1)).toContain("作った盤面");
  });

  it("loads a match part-way through a choice as a board with nothing pending", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5 });
    app.startMatch();
    let seen = 0;
    for (let i = 0; i < 4000 && app.currentScreen === "match" && seen < 12; i++) {
      const state = app.session!.state;
      if (state.pendingEffectChoice || state.pendingCommandPayment || state.pendingBattle || state.pendingRush) {
        seen++;
        const { definitions: _d, ...bare } = state;
        const s = loadBoard(bare);
        expect(Object.keys(s).filter((k) => /^pending|^deferred|Queue$/.test(k))).toEqual([]);
        expect(isDraftState(JSON.parse(JSON.stringify(s)))).toBe(true);
        const viewer = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0 });
        viewer.startSharedMatch(draftPayload(s, 2));
        expect(viewer.session!.turnOwner()).not.toBe("none");
      }
      if (!app.tick() && app.session?.humanOptions().length) app.session.chooseHuman(0);
    }
    expect(seen).toBeGreaterThan(3);
  });
});

describe("board draft: boards that can be played", () => {
  // Every playable card of a few hundred, spread over every place at every phase, then played by both sides for a while.
  const pool = testEngine.deckApi.cards;
  const phases = ["start", "charge", "rush", "battle", "end"] as const;
  for (const phase of phases) {
    for (const activePlayer of [HUMAN, CPU]) {
      it(`${phase} phase, ${activePlayer}'s turn`, async () => {
        for (let round = 0; round < 6; round++) {
          // Lets the test worker report in between: a file that never pauses for a minute fails the whole run.
          await new Promise((resolve) => setTimeout(resolve, 0));
          let s = base(round + 1);
          let k = round * 97 + phases.indexOf(phase) * 31 + (activePlayer === CPU ? 13 : 0);
          for (const player of [HUMAN, CPU]) {
            for (const [zone, count] of [["battle", 3], ["rush", 3], ["command", 4], ["hand", 4], ["power", 6], ["discard", 3], ["exile", 1], ["deck", 2]] as const) {
              for (let i = 0; i < count; ) {
                const card = pool[(k = (k * 31 + 17) % pool.length)]!;
                k++;
                if (placeError(card, { player, zone })) continue;
                s = addCard(s, card.id, { player, zone }, i, { held: i === 1, faceDown: zone === "power" && i < 2 });
                i++;
              }
            }
          }
          s = setTiming(s, { turn: 6 + round, activePlayer, phase });
          const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0 });
          app.startSharedMatch(parseSharePayload(JSON.parse(JSON.stringify(draftPayload(s, 1 as CpuLevel))))!);
          const session = app.session!;
          const cards = every(s).length;
          expect(session.turnOwner()).not.toBe("none");
          for (let i = 0; i < 250 && app.currentScreen === "match"; i++) {
            if (!app.tick() && session.humanOptions().length) session.chooseHuman(i % session.humanOptions().length);
            expect(session.lastError ?? "").not.toContain("CPU が行動できません");
          }
          expect(session.state.turn > 6 + round || session.over || session.state.log.length > 5).toBe(true);
          expect(cards).toBeGreaterThan(100);
        }
      });
    }
  }
});
