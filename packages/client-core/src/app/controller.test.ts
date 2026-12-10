import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { measureText } from "../text/wrap";
import type { GameRecord } from "./gameRecord";

describe("AppController", () => {
  it("drives title -> match -> result with logical input only", () => {
    const logs: string[] = [];
    const sent: GameRecord[] = [];
    const app = new AppController({ platform: { ...testPlatform(logs), sendGameRecord: (r) => sent.push(r) }, viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5 });
    let view = app.view();
    expect(view.screen).toBe("title");
    expect(view.rows).toHaveLength(5);
    // Change the CPU deck with pageNext, then start.
    app.dispatch(input.next);
    const before = app.view().rows[1]!.text;
    app.dispatch(input.pageNext);
    expect(app.view().rows[1]!.text).not.toBe(before);
    app.dispatch(input.select(3, true));
    expect(app.view().screen).toBe("match");

    for (let frame = 0; frame < 20000 && app.currentScreen === "match"; frame++) {
      if (!app.tick()) {
        view = app.view();
        if (view.rows.length > 0) app.dispatch(input.confirm);
      }
    }
    view = app.view();
    expect(view.screen).toBe("result");
    expect(view.footer).toMatch(/CPU思考/);
    expect(logs.some((l) => l.startsWith("cpu move="))).toBe(true);
    // The finished match's record went to the platform once.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ seed: 5, winner: expect.stringMatching(/^player[12]$/) });
    expect(sent[0]!.actions.length).toBeGreaterThan(10);
  });

  it("lets the CPU take the first turn when 先攻 is set to CPU, and records who went first", () => {
    const sent: GameRecord[] = [];
    const app = new AppController({ platform: { ...testPlatform(), sendGameRecord: (r) => sent.push(r) }, viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5 });
    app.updateSettings({ firstPlayer: "cpu" });
    app.dispatch(input.select(3, true));
    expect(app.view().screen).toBe("match");
    const session = app.session!;
    expect(session.state.firstPlayer).toBe("player2");
    expect(session.state.activePlayer).toBe("player2");
    // The CPU starts on its own: no human input until it is the human's turn.
    for (let frame = 0; frame < 2000 && session.state.activePlayer === "player2"; frame++) app.tick();
    expect(session.state.activePlayer).toBe("player1");
    expect(session.state.log.find((l) => /^player[12]\|/.test(l))).toMatch(/^player2\|/);
    for (let frame = 0; frame < 20000 && app.currentScreen === "match"; frame++) {
      if (!app.tick() && app.view().rows.length > 0) app.dispatch(input.confirm);
    }
    expect(app.currentScreen).toBe("result");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.firstPlayer).toBe("player2");
  });

  it("picks 先攻 from the setting: 自分, CPU, or a coin toss", () => {
    const first = (firstPlayer: "human" | "cpu" | "random" | undefined, coin: number) => {
      const app = new AppController({ platform: { ...testPlatform(), random: () => coin }, viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5 });
      if (firstPlayer) app.updateSettings({ firstPlayer });
      app.dispatch(input.select(3, true));
      return app.session!.state.firstPlayer;
    };
    expect(first("human", 0.9)).toBe("player1");
    expect(first("cpu", 0.1)).toBe("player2");
    expect(first("random", 0.1)).toBe("player1");
    expect(first("random", 0.9)).toBe("player2");
    // Not set yet: ランダム.
    expect(first(undefined, 0.9)).toBe("player2");
    // The choice is saved with the settings.
    const platform = testPlatform();
    new AppController({ platform, viewport: { width: 480, height: 272 } }).updateSettings({ firstPlayer: "cpu" });
    expect(new AppController({ platform, viewport: { width: 480, height: 272 } }).matchSettings.firstPlayer).toBe("cpu");
  });

  it("plays CPU-vs-CPU matches on its own when an autoplay request is stored", () => {
    const sent: GameRecord[] = [];
    const platform = { ...testPlatform(), sendGameRecord: (r: GameRecord) => sent.push(r) };
    platform.storage.set("rs.autoplay.v1", JSON.stringify({ games: 2, humanLevel: 1, cpuLevel: 2 }));
    const app = new AppController({ platform, viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 7 });
    for (let frame = 0; frame < 60000; frame++) {
      app.tick();
      if (JSON.parse(platform.storage.get("rs.autoplay.v1")!).games === 0 && app.currentScreen === "result") break;
    }
    const records = JSON.parse(platform.storage.get("rs.records.v1")!);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ autoLevel: 1, cpuLevel: 2 });
    expect(records[0].maxThinkMs).toBeGreaterThan(0);
    expect(JSON.parse(platform.storage.get("rs.autoplay.v1")!).games).toBe(0);
    // Autoplay (measurement) matches are not sent.
    expect(sent).toHaveLength(0);
  });

  it("keeps every rendered line inside its pane width", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 9 });
    app.dispatch(input.select(3, true));
    for (let i = 0; i < 40; i++) {
      if (!app.tick()) app.dispatch(input.confirm);
      const view = app.view();
      const { layout } = view;
      for (const tab of [0, 1, 2, 3]) {
        app.dispatch(input.selectTab(tab));
        for (const line of app.view().infoLines) {
          expect(measureText(line, layout.fontPx)).toBeLessThanOrEqual(layout.infoTextWidth + 0.01);
        }
        expect(app.view().infoLines.length).toBeLessThanOrEqual(layout.infoLines - 1);
      }
      for (const row of view.rows) expect(measureText(row.text, layout.fontPx)).toBeLessThanOrEqual(layout.sideTextWidth + 0.01);
      expect(view.promptLines.length + 1 + view.rows.length).toBeLessThanOrEqual(layout.sideLines);
    }
  });

  it("re-lays out for a portrait phone viewport", () => {
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 } });
    app.setViewport({ width: 390, height: 844 });
    expect(app.view().layout.orientation).toBe("portrait");
  });
});
