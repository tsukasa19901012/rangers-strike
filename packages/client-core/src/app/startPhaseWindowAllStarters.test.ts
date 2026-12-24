import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testEngine, testPlatform } from "../testing/engine";

// #106 (「スタートフェイズで選択肢がある時にウインドウが開かないことがある」): after a turn ended with the ターン終了 button, the next start phase
// did not open its popup. guiMatch.test.ts plays 3 turns of one deck; here every starter plays its turns with that button only.
describe("the start phase opens its popup on every turn, after the ターン終了 button", () => {
  it.each(Object.values(testEngine.starterDecks).map((d) => [d.name, d.id] as const))("%s", async (_name, deck) => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 7, gui: true, defaults: { humanDeck: deck } });
    app.dispatch(input.select(3, true));
    app.updateSettings({ autoStart: false });
    let turns = 0;
    let checked = 0;
    const problems: string[] = [];
    const human = () => app.currentScreen === "match" && app.session!.turnOwner() === "human";
    for (let i = 0; i < 4000 && app.currentScreen === "match" && turns < 6; i++) {
      if (i % 200 === 0) await new Promise((r) => setTimeout(r, 0));
      if (!human()) {
        app.tick();
        continue;
      }
      const state = app.session!.state;
      const gui = app.view().gui!;
      const mine = state.activePlayer === "player1";
      if (mine && state.phase === "start" && !gui.dialog && app.session!.humanOptions().length > 0) {
        checked += 1;
        if (gui.popup?.title !== "スタートフェイズ") problems.push(`ターン${state.turn}: スタートフェイズの窓が出ない`);
      }
      if (mine && state.phase === "rush" && !gui.dialog && !gui.popup) {
        turns += 1;
        app.endTurn();
        for (let n = 0; n < 200 && human() && app.endingTurn; n++) app.tick();
        if (!human()) continue;
      }
      // Anything else (a window, the start popup, a stop on the way): the first answer.
      if (!human()) continue;
      const before = app.session!.state;
      if (app.view().gui!.dialog || app.view().gui!.popup) app.dispatch(input.confirm);
      if (app.session!.state === before && human()) app.session!.chooseHuman(0);
      app.tick();
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(2);
  }, 60_000);
});
