// 2026-12-29 報告（共有盤面 ?s=ULqUrE3i、48ターン目のチャージフェイズ）: 自軍常駐置き場に「ライフバード」と「スーパー戦隊魂」（タッグ）が
// あるとき、手札の「スーパー戦隊魂」を使うと、選ばせずに「ライフバード」が捨札になり、タッグ2枚になっていた。
// 直したあとは、捨札にする常駐を選ぶ窓が開く（engine rules/residentDiscardPick.ts）。CPU 戦・対人戦とも。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import type { GameState, PlayerId } from "../engineApi";
import { input } from "../input/actions";
import { RemoteSession, type RemoteMatchView } from "../session/remoteSession";
import { swapPlayers } from "../session/remoteView";
import { testEngine, testPlatform } from "../testing/engine";
import { flush, localServer } from "../testing/matchTransport";
import { AppController } from "./controller";
import { parseSharePayload } from "./share";

const payload = () => parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rs521-tag-resident.json", import.meta.url), "utf8")))!;
const NORMAL = "RS-434-26";
const TAG = "RS-521-33";
const NEW_TAG = "RS-521-34";
const ids = (cards: { instanceId: string }[]) => cards.map((c) => c.instanceId);

describe("共有盤面: 常駐とタッグ常駐があるときにタッグ常駐を張り替える（CPU 戦の画面）", () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 402, height: 874 }]) {
    for (const drop of [NORMAL, TAG]) {
      it(`${viewport.width}x${viewport.height}: 窓で選んだ ${drop} が捨札になり、もう1枚は残る`, () => {
        const app = new AppController({ platform: testPlatform(), viewport, cpuDelayFrames: 0, seed: () => 5, gui: true });
        app.dispatch(input.select(3, true));
        app.startSharedMatch(payload());
        const s = app.session!;
        const choose = (want: (a: engine.GameAction) => boolean) => {
          const i = s.humanOptions().findIndex((o) => want(o.action as engine.GameAction));
          expect(i, s.humanOptions().map((o) => o.label).join("\n")).toBeGreaterThanOrEqual(0);
          expect(s.chooseHuman(i).ok).toBe(true);
        };
        choose((a) => a.type === "end_phase");
        expect(s.state.phase).toBe("rush");
        app.dropCard(NEW_TAG, { zone: "player1:rush" });
        for (let i = 0; i < 4 && s.state.pendingCommandPayment; i++) app.dispatch(input.confirm);

        const dialog = app.view().gui!.dialog!;
        expect(dialog.titleLines.map((l) => l.text).join("")).toContain("「スーパー戦隊魂」を配置: 捨札にする常駐を選ぶ");
        expect(ids(dialog.cards as { instanceId: string }[])).toEqual([NORMAL, TAG]);
        app.dispatch(input.select(dialog.cards.findIndex((c) => c.instanceId === drop), true));
        if (s.state.pendingEffectChoice) app.dispatch(input.confirm);

        const me = s.state.players.player1;
        expect(ids(me.operation)).toEqual([drop === NORMAL ? TAG : NORMAL, NEW_TAG]);
        expect(ids(me.discard)).toContain(drop);
        expect(s.state.pendingEffectChoice).toBeUndefined();
      });
    }
  }
});

/** 共有盤面はカード定義を持たない（対人戦のサーバーと同じく getFullPlayableCardById で作る）。 */
function rushPhaseBoard(): engine.GameState {
  const state = payload().state as GameState;
  const definitions: GameState["definitions"] = {};
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (typeof value !== "object" || value === null) return;
    const cardId = (value as { cardId?: unknown }).cardId;
    const def = typeof cardId === "string" ? getFullPlayableCardById(cardId) : undefined;
    if (def) definitions[cardId as string] = def as never;
    Object.values(value).forEach(walk);
  };
  walk(state.players);
  const r = engine.applyAction({ ...state, definitions } as engine.GameState, { type: "end_phase", playerId: "player1" });
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

describe("共有盤面: タッグ常駐の張り替え（対人戦）", () => {
  for (const owner of ["player1", "player2"] as const satisfies readonly PlayerId[]) {
    it(`${owner === "player1" ? "部屋を作った側" : "参加した側"}: 捨札にする常駐を自分だけが選べて、選んだ方が捨札になる`, async () => {
      const server = localServer({ seed: 31, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
      const base = rushPhaseBoard();
      server.match.game = (owner === "player2" ? swapPlayers(base as GameState) : base) as never;
      server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(server.match.game!) };
      const session = (player: PlayerId) =>
        new RemoteSession({ engine: testEngine, transport: server.transport(player), first: JSON.parse(JSON.stringify(engine.matchView(server.match, player, server.deps))) as RemoteMatchView, now: () => server.deps.now });
      const s = session(owner);
      const alias = (real: string) => server.match.aliases[owner].toAlias[real]!;
      const choose = async (want: (json: string) => boolean) => {
        const i = s.humanOptions().findIndex((o) => want(JSON.stringify(o.action)));
        expect(i, s.humanOptions().map((o) => o.label).join("\n")).toBeGreaterThanOrEqual(0);
        expect(s.chooseHuman(i).ok).toBe(true);
        for (let n = 0; n < 10 && s.busy; n++) {
          await flush();
          s.frame();
        }
      };
      await choose((a) => a.includes(alias(NEW_TAG)) && !a.includes("charge"));
      for (let i = 0; i < 3 && server.match.game!.pendingCommandPayment; i++) await choose((a) => a.includes("resolve_command_payment"));

      expect(s.state.pendingEffectChoice?.effectId).toBe("resident_discard_pick");
      expect(s.state.pendingEffectChoice?.validInstanceIds).toEqual([alias(NORMAL), alias(TAG)]);
      // 選んでいる間、相手は何も選べない。
      expect(session(owner === "player1" ? "player2" : "player1").humanOptions()).toEqual([]);

      await choose((a) => a.includes("resolve_effect_choice") && a.includes(`"${alias(TAG)}"`));
      const me = server.match.game!.players[owner];
      expect(ids(me.operation)).toEqual([NORMAL, NEW_TAG]);
      expect(ids(me.discard)).toContain(TAG);
      expect(server.match.game!.pendingEffectChoice).toBeUndefined();
      expect(s.state.players.player1.operation).toHaveLength(2);
    });
  }
});
