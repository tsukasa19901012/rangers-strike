import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as engine from "@rangers-strike/engine";
import type { GameState } from "@rangers-strike/engine";
import { AppController } from "./controller";
import { SHARE_VERSION } from "./share";
import { measureText } from "../text/wrap";
import { testPlatform } from "../testing/engine";
import { rowGap } from "../view/gui";
import { smallTileBadges, type TileBadge } from "../view/tileBadges";
import type { Rect, Viewport } from "../view/layout";
import { computeWebDeckGeometry, computeWebGuiGeometry } from "../view/webGui";

// smallBoard.test.ts looks at one crowded board on small phones (#271), bpTile.test.ts at one narrow tile (#217). Here boards
// from real-card games are drawn on every size the web app is used at: badges must not run into each other, every text must
// fit its badge, and a BP must keep all its digits.
/** Logical sizes as the web host picks them (a phone on its side is drawn at 1024x640 and scaled down). */
const SIZES: Viewport[] = [
  { width: 360, height: 511 }, { width: 360, height: 640 }, { width: 375, height: 553 }, { width: 375, height: 667 }, { width: 390, height: 664 },
  { width: 390, height: 844 }, { width: 402, height: 690 }, { width: 430, height: 736 }, { width: 430, height: 931 }, { width: 600, height: 800 },
  { width: 1024, height: 640 }, { width: 1280, height: 720 }, { width: 1680, height: 1050 },
];

function mulberry(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Boards with many cards on both sides, and the same boards with every unit at a 5-digit BP. */
function boards(): GameState[] {
  const out: GameState[] = [];
  for (let game = 0; game < 12; game++) {
    const rng = mulberry(4200 + game);
    let state = engine.createFullPromotedGame({ rng });
    let best: GameState | undefined;
    const size = (s: GameState) => [s.players.player1, s.players.player2].reduce((n, p) => n + p.rush.length + p.battle.length + p.command.length + p.operation.length, 0);
    for (let step = 0; step < 400 && !state.winner; step++) {
      const actions = engine.getLegalActions(state);
      if (actions.length === 0) break;
      const r = engine.applyAction(state, engine.pickCpuAction(state, undefined, 1) ?? actions[0]!);
      if (!r.ok) break;
      state = r.state;
      if (!best || size(state) > size(best)) best = state;
    }
    if (best) out.push(best);
  }
  return out;
}

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("boards from real-card games on every screen size", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/share-se-board.json", import.meta.url), "utf8")).state as GameState;
  const states = [fixture, ...boards()];

  it("has crowded boards", () => {
    expect(states.length).toBeGreaterThan(8);
  });

  it.each(SIZES.map((v) => [`${v.width}x${v.height}`, v] as const))("%s: whole texts, no badge over another, everything on the screen", (_name, viewport) => {
    const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true, layouts: { match: computeWebGuiGeometry, deck: computeWebDeckGeometry } });
    const problems = new Set<string>();
    let fiveDigits = 0;
    let badgesSeen = 0;
    for (const big of [false, true])
      for (const [n, state] of states.entries()) {
        const { definitions, ...rest } = state;
        app.startSharedMatch({ v: SHARE_VERSION, cpuLevel: 1, state: rest as GameState });
        if (big) {
          const live = app.session!.state as GameState;
          for (const id of new Set([...live.players.player1.rush, ...live.players.player1.battle, ...live.players.player2.rush, ...live.players.player2.battle, ...live.players.player1.hand].map((c) => c.cardId))) {
            const def = live.definitions[id] ?? definitions?.[id];
            if (def?.type === "unit") live.definitions[id] = { ...def, bp: 23000 };
          }
          app.dispatch({ type: "next" });
        }
        const gui = app.view().gui!;
        const g = gui.geometry;
        const live = app.session!.state as GameState;
        const all: Array<{ id: string; rect: Rect }> = [];
        gui.rows.forEach((row, r) =>
          row.tiles.forEach((tile, i) => {
            const at = `盤面${n}${big ? "（5桁）" : ""} ${row.key} ${tile.cardId}`;
            if (tile.sub && /^\d+$/.test(tile.sub) && /:(rush|battle)$/.test(row.key)) {
              const pid = row.key.split(":")[0] as "player1" | "player2";
              const card = [...live.players[pid].rush, ...live.players[pid].battle].find((c) => c.instanceId === tile.instanceId)!;
              const bp = String(engine.effectiveBp(live, pid, card));
              if (tile.sub !== bp) problems.add(`${at}: BP ${bp} が ${tile.sub} と出る`);
              if (tile.sub.length >= 5) fiveDigits += 1;
            }
            if (!g.compact) return;
            const badges = smallTileBadges(tile, tile.rect, rowGap(g, r), row.tiles[i + 1]?.ridingOn === tile.instanceId);
            for (const badge of [badges.ride, badges.stack, badges.sp, badges.sub].filter((x): x is TileBadge => !!x)) {
              badgesSeen += 1;
              if (measureText(badge.text, badge.px) > badge.rect.w) problems.add(`${at}: 「${badge.text}」が札に入らない`);
              if (badge.px < 9) problems.add(`${at}: 「${badge.text}」が小さすぎる`);
              if (badge.rect.x < 0 || badge.rect.x + badge.rect.w > g.width) problems.add(`${at}: 「${badge.text}」が画面の外`);
              all.push({ id: `${at}「${badge.text}」`, rect: badge.rect });
            }
          }),
        );
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (overlap(all[i]!.rect, all[j]!.rect)) problems.add(`${all[i]!.id} × ${all[j]!.id}`);
        for (const strip of gui.strips) if (g.compact && strip.includes("…")) problems.add(`盤面${n}: 帯の文字が切れる「${strip}」`);
        const lowest = Math.max(g.endButton.y + g.endButton.h, g.footer.y + g.footer.h);
        if (lowest > viewport.height) problems.add(`下のボタンが画面の外（${lowest}）`);
      }
    expect([...problems]).toEqual([]);
    expect(fiveDigits).toBeGreaterThan(10);
    if (computeWebGuiGeometry(viewport).compact) expect(badgesSeen).toBeGreaterThan(100);
  }, 120_000);
});
