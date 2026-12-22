import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testEngine, testPlatform } from "../testing/engine";
import { parseSharePayload } from "./share";
import { cardTile } from "../view/gui";
import type { PlayerId } from "../engineApi";

// 2026-12-22: board units show the SP they have right now above their BP, only while it is 1 or more
// (user's choice: 「BPの上に表示する。表示するのはSPが1以上の場合だけ。色に関しては1色とする。」).
// Board: units with a printed SP, a fraction on and off its position, 「！」, a blank SP, and SPs an effect changed.

function open(): AppController {
  const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 720 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-sp-on-card.json", import.meta.url), "utf8")))!);
  for (let i = 0; i < 5; i++) app.tick();
  return app;
}

/** [cardId, SP shown] of each tile in a row. */
function sps(app: AppController, key: string): [string, number | undefined][] {
  return app.view().gui!.rows.find((r) => r.key === key)!.tiles.map((t) => [t.cardId, t.sp]);
}

describe("current SP on board units", () => {
  it("own battle area: printed SP3, a fraction on its position, the rider (not its vehicle), a blank SP that gained SP1", () => {
    expect(sps(open(), "player1:battle")).toEqual([
      ["RS-236", 3],
      ["XG1-031", 1],
      ["RK-274", undefined],
      ["SK-004", 1],
      ["PR-006", 1],
    ]);
  });

  it("own rush area: no SP for a fraction, 「！」 or a blank; a printed SP shows", () => {
    expect(sps(open(), "player1:rush")).toEqual([
      ["PK-007", undefined],
      ["PR-007", undefined],
      ["PR-006", undefined],
      ["SK-004", 1],
    ]);
  });

  it("the opponent's units: SP2, SP1 turned into 1/5 (none), SP1 raised to 2", () => {
    const app = open();
    expect(sps(app, "player2:battle")).toEqual([
      ["PR-005", 2],
      ["RK-066", undefined],
      ["XG6-043", 1],
      ["PR-009", 2],
    ]);
    expect(sps(app, "player2:rush")).toEqual([
      ["PR-002", 1],
      ["PK-008", undefined],
      ["PR-006", undefined],
    ]);
  });

  it("the hand and command area show none", () => {
    const app = open();
    for (const key of ["player1:hand", "player1:command"]) for (const [, sp] of sps(app, key)) expect(sp).toBeUndefined();
  });

  it("follows the board: a fraction off its position loses its SP, and the number is what a strike deals", () => {
    const state = structuredClone(open().session!.state);
    const me = "player1" as PlayerId;
    const fit = { fontPx: 14, maxWidthPx: 60 };
    const shown = (cardId: string) => {
      const card = state.players[me].battle.find((c) => c.cardId === cardId)!;
      const sp = cardTile(testEngine, state, me, "battle", card, fit).sp;
      expect(sp ?? 0).toBe(testEngine.effectiveSp(state, me, card));
      return sp;
    };
    expect(shown("XG1-031")).toBe(1);
    const [first, second, ...rest] = state.players[me].battle;
    state.players[me].battle = [second!, first!, ...rest];
    expect(shown("XG1-031")).toBeUndefined();
    expect(shown("RS-236")).toBe(3);
  });
});
