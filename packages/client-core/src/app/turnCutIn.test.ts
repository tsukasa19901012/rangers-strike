import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { CPU, HUMAN } from "../engineApi";
import { TURN_CUT_IN_FRAMES, TurnCutIn } from "./turnCutIn";
import { turnPlayer } from "../view/gui";
import type { GameState } from "../engineApi";

const WEB = { width: 1280, height: 720 };
const LABELS = { player1: "あなた", player2: "CPU" };

function start(seed: number, turnCutIn = true): AppController {
  const app = new AppController({ platform: testPlatform(), viewport: WEB, cpuDelayFrames: 0, seed: () => seed, gui: true, replay: true, turnCutIn });
  app.dispatch(input.select(3, true));
  return app;
}

describe("TurnCutIn", () => {
  const state = (turn: number, activePlayer: string, extra: Partial<GameState> = {}) => ({ turn, activePlayer, winner: null, ...extra }) as unknown as GameState;

  it("shows once per turn change, for TURN_CUT_IN_FRAMES frames", () => {
    const cut = new TurnCutIn();
    expect(cut.frame(state(1, HUMAN), LABELS, false)).toBe(true);
    expect(cut.view()).toMatchObject({ title: "あなたのターン", sub: "ターン1　対戦開始", mine: true, frame: 0 });
    for (let i = 1; i < TURN_CUT_IN_FRAMES; i++) expect(cut.frame(state(1, HUMAN), LABELS, false)).toBe(true);
    expect(cut.frame(state(1, HUMAN), LABELS, false)).toBe(false);
    expect(cut.view()).toBeNull();
    // The same turn again: nothing.
    expect(cut.frame(state(1, HUMAN), LABELS, false)).toBe(false);
    expect(cut.frame(state(2, CPU), LABELS, false)).toBe(true);
    expect(cut.view()).toMatchObject({ title: "CPUのターン", sub: "ターン2　あなたのターンは終わりました", mine: false });
  });

  it("waits while the moves before the change are played back", () => {
    const cut = new TurnCutIn();
    cut.frame(state(1, CPU), LABELS, false);
    for (let i = 0; i < TURN_CUT_IN_FRAMES; i++) cut.frame(state(1, CPU), LABELS, false);
    expect(cut.frame(state(2, HUMAN), LABELS, true)).toBe(false);
    expect(cut.view()).toBeNull();
    expect(cut.frame(state(2, HUMAN), LABELS, false)).toBe(true);
    expect(cut.view()?.sub).toBe("ターン2　CPUのターンは終わりました");
  });

  it("follows the turn's player, not who answers a window in it", () => {
    const cut = new TurnCutIn();
    cut.frame(state(3, CPU), LABELS, false);
    for (let i = 0; i < TURN_CUT_IN_FRAMES; i++) cut.frame(state(3, CPU), LABELS, false);
    // The person answers a counter window in the CPU's turn: still the CPU's turn.
    const counter = state(3, HUMAN, { pendingCounter: { phasePlayerId: CPU } } as unknown as Partial<GameState>);
    expect(turnPlayer(counter)).toBe(CPU);
    expect(cut.frame(counter, LABELS, false)).toBe(false);
  });

  it("a strike's window answered by the other side is still the striker's turn", () => {
    const cut = new TurnCutIn();
    cut.frame(state(5, HUMAN), LABELS, false);
    for (let i = 0; i < TURN_CUT_IN_FRAMES; i++) cut.frame(state(5, HUMAN), LABELS, false);
    // 「ストライクしたとき」の効果の後に開いたストライクの窓（バトルエリアへの進入の記録はもうない）で CPU が応答する。
    const strike = state(5, CPU, { pendingStrike: { strikerPlayerId: HUMAN, strikerInstanceId: "u", damage: 1, battlePhasePlayer: HUMAN } } as Partial<GameState>);
    expect(turnPlayer(strike)).toBe(HUMAN);
    expect(cut.frame(strike, LABELS, false)).toBe(false);
  });

  it("shows nothing once the game is decided", () => {
    const cut = new TurnCutIn();
    expect(cut.frame(state(4, CPU, { winner: HUMAN } as Partial<GameState>), LABELS, false)).toBe(false);
  });
});

describe("the turn-change band in a match", () => {
  it("shows on each turn change and holds the CPU's first move until it is gone", () => {
    const app = start(11);
    const session = app.session!;
    const seen: string[] = [];
    let held = 0;
    for (let frame = 0; frame < 40000 && app.currentScreen === "match" && seen.length < 6; frame++) {
      const cut = app.turnCutInView();
      if (cut && cut.frame === 0) {
        seen.push(cut.title);
        expect(cut.mine).toBe(turnPlayer(session.state) === HUMAN);
        if (!cut.mine) {
          // The CPU does not move while the band shows.
          const before = session.state;
          for (let i = 0; i < TURN_CUT_IN_FRAMES - 2; i++) app.tick();
          expect(session.state).toBe(before);
          held++;
        }
      }
      if (session.turnOwner() === "human") {
        const options = session.humanOptions();
        const end = options.findIndex((o) => o.action.type === "end_phase");
        if (options.length) session.chooseHuman(end >= 0 ? end : 0);
      }
      app.tick();
    }
    expect(seen.length).toBeGreaterThanOrEqual(4);
    expect(seen).toContain("CPUのターン");
    expect(seen).toContain("あなたのターン");
    expect(held).toBeGreaterThan(0);
  });

  it("is off without the option", () => {
    const app = start(11, false);
    for (let frame = 0; frame < 200; frame++) {
      app.tick();
      expect(app.turnCutInView()).toBeNull();
    }
  });
});
