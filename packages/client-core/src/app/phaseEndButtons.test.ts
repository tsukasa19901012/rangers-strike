import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hitTestGui } from "../input/devices";
import { testPlatform } from "../testing/engine";
import { measureText } from "../text/wrap";
import type { Rect, Viewport } from "../view/layout";
import { computeGuiGeometry } from "../view/gui";
import { endButtonTapRect, PHASE_END_GUARD_MS, PHASE_END_TEXT, PHASE_ENDS, PhaseEndGuard, phaseEndSlots } from "../view/phaseEnd";
import { computeWebDeckGeometry, computeWebGuiGeometry } from "../view/webGui";
import { AppController } from "./controller";
import type { GuiView } from "./guiMatch";
import { parseSharePayload } from "./share";

// 2027-01-02: 「ラッシュ終了」 and 「バトル終了」 were one blue button whose words changed, so one was pressed for the other
// (user's choice: 案B, a place, colour and shape each; everything else one wide button).

const SCREENS: Record<string, Viewport> = {
  phone: { width: 390, height: 844 },
  "iPhone SE 2/3, Safari's bars": { width: 375, height: 553 },
  "iPhone SE 1, Safari's bars": { width: 360, height: 511 },
  "a wide portrait screen": { width: 768, height: 1024 },
  pc: { width: 1280, height: 800 },
  "a large pc": { width: 1920, height: 1080 },
};

type Board = { state: { phase: string; activePlayer: string } };
/** The board of smallBoard.test.ts (units in both areas, cards in hand) put in the person's own `phase`. */
function open(viewport: Viewport, phase: string): AppController {
  const raw = JSON.parse(readFileSync(new URL("./fixtures/share-se-board.json", import.meta.url), "utf8")) as Board;
  raw.state.phase = phase;
  raw.state.activePlayer = "player1";
  const app = new AppController({
    platform: testPlatform(),
    viewport,
    cpuDelayFrames: 0,
    seed: () => 5,
    gui: true,
    layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry },
  });
  app.startSharedMatch(parseSharePayload(raw)!);
  return app;
}
const gui = (app: AppController): GuiView => app.view().gui!;
const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const within = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const apart = (a: Rect, b: Rect) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

describe("the two phase-end buttons", () => {
  for (const [name, viewport] of Object.entries(SCREENS)) {
    it(`have a place each that holds its words: ${name}`, () => {
      const g = computeWebGuiGeometry(viewport);
      const { rush, battle } = g.endSlots!;
      for (const kind of PHASE_ENDS) {
        const slot = g.endSlots![kind];
        expect(within(slot, g.endButton)).toBe(true);
        expect(slot.w).toBeGreaterThanOrEqual(75);
        expect(slot.h).toBeGreaterThanOrEqual(40);
        // One line, or 「ラッシュ / 終了」 in two.
        expect(measureText(PHASE_END_TEXT[kind].slice(0, -2), 14)).toBeLessThanOrEqual(slot.w - 8);
      }
      expect(apart(rush, battle)).toBe(true);
    });

    it(`take a tap only on the one that can be pressed: ${name}`, () => {
      const app = open(viewport, "rush");
      const slots = gui(app).geometry.endSlots!;
      expect(phaseEndSlots(gui(app))).toEqual({ live: "rush" });
      expect(hitTestGui(gui(app), center(slots.battle))).toBeNull();
      expect(hitTestGui(gui(app), center(slots.rush))).toEqual({ type: "menu" });

      app.dispatch({ type: "menu" });
      expect(app.session!.state.phase).toBe("battle");
      expect(phaseEndSlots(gui(app))).toEqual({ live: "battle" });
      // A second tap on the same spot presses nothing.
      expect(hitTestGui(gui(app), center(slots.rush))).toBeNull();
      expect(hitTestGui(gui(app), center(slots.battle))).toEqual({ type: "menu" });
    });
  }

  it("stay, both dark, while a choice is open", () => {
    const app = open(SCREENS.phone!, "rush");
    const pay = app.session!.humanOptions().findIndex((o) => o.action.type === "initiate_command_payment");
    expect(pay).toBeGreaterThanOrEqual(0);
    app.session!.chooseHuman(pay);
    expect(gui(app).dialog).toBeDefined();
    expect(phaseEndSlots(gui(app))).toEqual({ live: null });
  });

  it("give way to the one wide button in the other phases and on the other side's turn", () => {
    const charge = open(SCREENS.phone!, "charge");
    expect(gui(charge).endButton.enabled).toBe(true);
    expect(phaseEndSlots(gui(charge))).toBeNull();
    expect(endButtonTapRect(gui(charge))).toEqual(gui(charge).endButton.rect);

    const over = open(SCREENS.phone!, "battle");
    over.dispatch({ type: "menu" });
    expect(gui(over).turnMine).toBe(false);
    expect(phaseEndSlots(gui(over))).toBeNull();
  });

  it("are not on the Vita's screen", () => {
    expect(computeGuiGeometry({ width: 480, height: 272 }).endSlots).toBeUndefined();
  });
});

describe("PhaseEndGuard", () => {
  it("holds a press back for half a second after the button turned into バトル終了", () => {
    const app = open(SCREENS.pc!, "rush");
    const guard = new PhaseEndGuard();
    guard.watch(gui(app), 0);
    // The first button a match shows is pressed at once.
    expect(guard.holds(gui(app), 10)).toBe(false);
    app.dispatch({ type: "menu" });
    expect(guard.holds(gui(app), 1000)).toBe(true);
    expect(guard.holds(gui(app), 1000 + PHASE_END_GUARD_MS - 1)).toBe(true);
    expect(guard.holds(gui(app), 1000 + PHASE_END_GUARD_MS)).toBe(false);
  });

  it("holds ラッシュ終了 back after チャージ終了, and never チャージ終了 itself", () => {
    const app = open(SCREENS.pc!, "charge");
    const guard = new PhaseEndGuard();
    guard.watch(gui(app), 0);
    expect(guard.holds(gui(app), 1)).toBe(false);
    app.dispatch({ type: "menu" });
    expect(phaseEndSlots(gui(app))).toEqual({ live: "rush" });
    expect(guard.holds(gui(app), 100)).toBe(true);
    expect(guard.holds(gui(app), 100 + PHASE_END_GUARD_MS)).toBe(false);
  });

  it("does not hold when a choice opened and closed in between", () => {
    const app = open(SCREENS.pc!, "rush");
    const guard = new PhaseEndGuard();
    guard.watch(gui(app), 0);
    const options = app.session!.humanOptions();
    app.session!.chooseHuman(options.findIndex((o) => o.action.type === "initiate_command_payment"));
    guard.watch(gui(app), 1000);
    const cancel = app.session!.humanOptions().findIndex((o) => o.action.type === "cancel_command_payment");
    app.session!.chooseHuman(cancel);
    expect(phaseEndSlots(gui(app))).toEqual({ live: "rush" });
    expect(guard.holds(gui(app), 1100)).toBe(false);
  });
});
