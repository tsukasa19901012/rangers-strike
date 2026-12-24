// Test-only: every card × every trigger (engine sweep/allTriggers) seen through the screen, at the points where the person has
// to answer something:
//  - a window opens (2025-10 report #1 / 2025-11-08 #52: a choice with no window looks like a frozen game)
//  - its title, cards and buttons are words, not raw ids
//  - on a small phone every card that can be picked and every button is reached with the ▲▼ marks (#12: only the first
//    page could be reached without a wheel)
import { describe, expect, it } from "vitest";
import { getActionPlayerId, getLegalActions, type GameAction, type GameState } from "@rangers-strike/engine";
import { cardsOfPart, runAllWays } from "../../../engine/src/sweep/allTriggers";
import type { Probe } from "../../../engine/src/sweep/effectBoard";
import { AppController } from "../app/controller";
import { parseSharePayload } from "../app/share";
import { input } from "../input/actions";
import { hitTestGui } from "../input/devices";
import { actionInstanceIds } from "../view/gui";
import { computeWebDeckGeometry, computeWebGuiGeometry } from "../view/webGui";
import { testPlatform } from "./engine";

const PHONE = { width: 375, height: 553 };
/** Moves made on the board (tapping a card or the phase buttons), not an answer in a window. */
const BOARD = new Set(["battle", "strike", "move_to_battle", "end_phase", "charge_power", "charge_command", "rush", "bonus_draw", "draw", "initiate_command_payment", "begin_zord_setup"]);
const RAW = /undefined|\bnull\b|\bNaN\b|\[object|[a-z]+_[a-z]+|~|#\d/;

const pendingKeys = (s: GameState) => Object.entries(s).flatMap(([k, v]) => (k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0) ? [k] : []));

function gui(): AppController {
  const app = new AppController({ platform: testPlatform(), viewport: PHONE, cpuDelayFrames: 0, seed: () => 5, gui: true, layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry } });
  app.dispatch(input.select(3, true));
  return app;
}

type Dialog = NonNullable<NonNullable<ReturnType<AppController["view"]>["gui"]>["dialog"]>;

/** Pages through the whole window by tapping its marks: every card and button shown, and what is off the screen. */
function pageThrough(app: AppController, problems: string[]): { cards: Set<string>; texts: Set<string> } {
  const cards = new Set<string>();
  const texts = new Set<string>();
  const dialog = () => app.view().gui!.dialog as Dialog | undefined;
  const inside = (r: { x: number; y: number; w: number; h: number }) => r.x >= 0 && r.y >= 0 && r.x + r.w <= PHONE.width && r.y + r.h <= PHONE.height;
  const look = (d: Dialog) => {
    for (const c of d.cards) {
      cards.add(c.instanceId);
      texts.add(c.caption);
      if (!inside(c.rect)) problems.push("カードが画面の外");
    }
    for (const b of d.buttons) {
      texts.add(b.text);
      if (!inside(b.rect)) problems.push(`ボタンが画面の外（${b.text} 下端${Math.round(b.rect.y + b.rect.h)}）`);
    }
    texts.add(d.titleLines.map((l) => l.text).join(""));
  };
  for (const area of ["cards", "rows"] as const) {
    for (let i = 0; i < 60; i++) {
      const d = dialog();
      if (!d) return { cards, texts };
      look(d);
      const next = d.marks.find((m) => m.area === area && m.direction > 0);
      if (!next) break;
      const event = hitTestGui(app.view().gui!, { x: next.rect.x + next.rect.w / 2, y: next.rect.y + next.rect.h / 2 });
      if (!event) {
        problems.push("▼ を押しても送れない");
        break;
      }
      app.dispatch(event);
    }
  }
  return { cards, texts };
}

export function decisionWindowsSuite(part: number, parts: number): void {
  describe(`every card's choices open a window that can be read and reached (${part + 1}/${parts})`, () => {
    it("opens a window, in words, with every card and button reachable on a small phone", async () => {
      const app = gui();
      const problems = new Map<string, string>();
      const seen = new Set<string>();
      let windows = 0;
      let paged = 0;
      for (const card of cardsOfPart(part, parts)) {
        await new Promise((r) => setTimeout(r, 0));
        const states: Array<{ way: string; state: GameState }> = [];
        runAllWays(card, "first", undefined, (way): Probe => ({
          afterAction: (_before, after) => {
            if (after.winner || getActionPlayerId(after) !== "player1") return;
            const keys = pendingKeys(after);
            if (keys.length === 0) return;
            const mine = getLegalActions(after).filter((a) => a.playerId === "player1");
            if (mine.some((a) => BOARD.has(a.type)) || mine.length === 0) return;
            const key = `${after.pendingEffectChoice ? `${card.id}|${after.pendingEffectChoice.effectId}|${after.pendingEffectChoice.kind}` : keys.join()}|${[...new Set(mine.map((a) => a.type))].sort().join()}`;
            if (seen.has(key)) return;
            seen.add(key);
            states.push({ way, state: after });
          },
        }));
        for (const { way, state } of states) {
          const c = state.pendingEffectChoice;
          const at = `${card.id} ${card.name}［${way}］${pendingKeys(state).join("・")} ${c?.effectId ?? ""}`;
          app.startSharedMatch(parseSharePayload({ v: 1, cpuLevel: 1, state })!);
          // A lone 「何もしない」 is sent by itself after a moment (nothing for the person to answer).
          if (getLegalActions(state).every((a) => a.playerId !== "player1" || a.type === "pass_battle_entry")) {
            for (let i = 0; i < 200 && app.session!.state.pendingBattleEntry; i++) app.tick();
            if (app.session!.state.pendingBattleEntry) problems.set(at, "何もしないを自分で押せない");
            continue;
          }
          const view = app.view().gui;
          if (!view?.dialog && !view?.popup && !view?.list) {
            problems.set(at, "窓が出ない");
            continue;
          }
          windows += 1;
          if (!view.dialog) continue;
          if (view.dialog.marks.length > 0) paged += 1;
          const wrong: string[] = [];
          const { cards, texts } = pageThrough(app, wrong);
          const raw = [...texts].find((t) => RAW.test(t));
          if (raw) wrong.push(`言葉になっていない「${raw}」`);
          const legal = getLegalActions(app.session!.state).filter((a: GameAction) => a.playerId === "player1" && a.type === "resolve_effect_choice");
          const board = new Set((["player1", "player2"] as const).flatMap((p) => (["rush", "battle", "command", "hand", "power", "discard", "deck", "operation"] as const).flatMap((z) => state.players[p][z].map((x) => x.instanceId))));
          const missing = [...new Set(legal.flatMap((a) => actionInstanceIds(a)))].filter((id) => board.has(id) && !cards.has(id));
          // A choice between words (a branch, an order) can name a card without showing it.
          if (missing.length > 0 && cards.size > 0) wrong.push(`選べるカードが窓に出ない: ${missing.slice(0, 3).join(" ")}`);
          if (wrong.length > 0) problems.set(at, [...new Set(wrong)].join(" / "));
        }
      }
      if (process.env.SWEEP_SHOW) console.log("windows", windows, "paged", paged);
      expect(Object.fromEntries(problems)).toEqual({});
      expect(windows).toBeGreaterThan(300 / parts);
      expect(paged).toBeGreaterThan(0);
    }, 900_000);
  });
}
