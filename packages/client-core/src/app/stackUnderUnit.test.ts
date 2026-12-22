import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { parseSharePayload } from "./share";
import { unitStack } from "../view/gui";

// 2026-12-22: cards stacked under a board unit (凄まじき戦士, クウガ's フォームチェンジ...) showed nowhere on the board,
// only for 常駐. Board tiles now carry them so the client can draw the nearest one peeking out and a 「重N」/「裏N」 count.
// Board: SK-004 UF riding ビートチェイサー with 4 face-down cards, クウガ with 2 face-up, CPU's ゼロノスZF with 1 up + 2 down.

function open(): AppController {
  const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 720 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-stack-under-unit.json", import.meta.url), "utf8")))!);
  for (let i = 0; i < 5; i++) app.tick();
  return app;
}

function tile(app: AppController, instanceId: string) {
  for (const row of app.view().gui!.rows) {
    const found = row.tiles.find((t) => t.instanceId === instanceId);
    if (found) return { row: row.key, tile: found };
  }
  throw new Error(`no tile ${instanceId}`);
}

describe("cards stacked under a board unit", () => {
  it("board tiles say how many cards are under a unit and which one is nearest it", () => {
    const app = open();
    // All face down: the nearest shows its back.
    expect(tile(app, "SK-004-35").tile.stack).toEqual({ count: 4, hidden: 4, topId: "back" });
    expect(tile(app, "SK-004-36").tile.stack).toEqual({ count: 4, hidden: 4, topId: "back" });
    // Face up: the last stacked card is the one nearest the unit.
    expect(tile(app, "XG2-073-41").tile.stack).toEqual({ count: 2, hidden: 0, topId: "RK-103" });
    // The opponent's units too (their face-up cards are seen by both players).
    const zeronos = tile(app, "XG6-043-78");
    expect(zeronos.row.startsWith("player2:")).toBe(true);
    expect(zeronos.tile.stack).toEqual({ count: 3, hidden: 2, topId: "XG3-064" });
    expect(tile(app, "RK-066-50").tile.stack).toEqual({ count: 1, hidden: 0, topId: "RK-152" });
  });

  it("units with nothing under them, and the vehicle a unit rides, carry no stack", () => {
    const app = open();
    for (const id of ["RK-274-32", "XG1-068-37", "XG1-068-39", "RK-241-57", "RK-241-58"]) expect(tile(app, id).tile.stack).toBeUndefined();
    // The rider keeps its own stack and still rides the vehicle.
    expect(tile(app, "SK-004-35").tile.ridingOn).toBe("RK-274-32");
  });

  it("other zones keep their own displays (the hand shows no stack)", () => {
    const app = open();
    const hand = app.view().gui!.rows.find((r) => r.key === "player1:hand")!;
    expect(hand.tiles.every((t) => t.stack === undefined)).toBe(true);
  });

  it("unitStack: empty and face-up / face-down tops", () => {
    expect(unitStack({})).toBeUndefined();
    expect(unitStack({ stackedCards: [] })).toBeUndefined();
    expect(unitStack({ stackedCards: [{ instanceId: "a", cardId: "A", faceDown: true }, { instanceId: "b", cardId: "B" }] as never })).toEqual({ count: 2, hidden: 1, topId: "B" });
    expect(unitStack({ stackedCards: [{ instanceId: "b", cardId: "B" }, { instanceId: "a", cardId: "A", faceDown: true }] as never })).toEqual({ count: 2, hidden: 1, topId: "back" });
  });
});
