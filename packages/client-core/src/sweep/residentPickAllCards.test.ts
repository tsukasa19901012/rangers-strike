// 捨札にする常駐を選ぶ窓を、全部の常駐オペレーションで開いて閉じる（CPU 戦の画面と対人戦。shareRs521TagResident.test.ts の横展開）。
// 対象はエンジンが常駐として扱う全カードから取るので、カードが増えればそのまま対象に入る。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import { isPermanentOperation } from "../../../engine/src/core/catalog";
import { allCards } from "../../../engine/src/sweep/allTriggers";
import type { GameState, PlayerId } from "../engineApi";
import { input } from "../input/actions";
import { RemoteSession, type RemoteMatchView } from "../session/remoteSession";
import { swapPlayers } from "../session/remoteView";
import { testEngine, testPlatform } from "../testing/engine";
import { flush, localServer } from "../testing/matchTransport";
import { AppController } from "../app/controller";
import { parseSharePayload } from "../app/share";

const residents = allCards.filter((d) => isPermanentOperation(d));
const A = { instanceId: "keepA", cardId: "RS-521" };
const B = { instanceId: "keepB", cardId: "RS-525" };
const NEW = "incoming";
const ids = (list: { instanceId: string }[]) => list.map((c) => c.instanceId);

/** 報告の盤面を、タッグ2枚が並び、手札が d だけで、d の色のコマンドとパワーがそろった形にする。 */
function payloadFor(cardId: string) {
  const payload = parseSharePayload(JSON.parse(readFileSync(new URL("../app/fixtures/share-rs521-tag-resident.json", import.meta.url), "utf8")))!;
  const command = [getFullPlayableCardById(cardId)!.category].flat().map((cat) => allCards.find((d) => d.type === "unit" && d.size === "S" && d.category === cat)!.id);
  const me = (payload.state as GameState).players.player1;
  me.operation = [{ ...A }, { ...B }];
  me.hand = [{ instanceId: NEW, cardId }];
  me.command = Array.from({ length: 5 }, (_, i) => ({ instanceId: `cmd${i}`, cardId: command[i % command.length]!, commandHeld: false }));
  me.power = Array.from({ length: 9 }, (_, i) => ({ instanceId: `pow${i}`, cardId: "RS-191", faceDown: true }));
  // クロックアップのように、置いたときに山札を重ねるカードでも山札が切れない枚数。
  me.deck = Array.from({ length: 20 }, (_, i) => ({ instanceId: `deck${i}`, cardId: "RS-191" }));
  return payload;
}

describe("捨札にする常駐を選ぶ窓: 全部の常駐オペレーション", () => {
  it("対象のカードを読めている", () => expect(residents.length).toBeGreaterThanOrEqual(74));

  for (const [i, d] of residents.entries()) {
    const drop = i % 2 === 0 ? A : B;
    const kept = i % 2 === 0 ? B : A;

    it(`${d.id} ${d.name}: CPU 戦の画面で、2枚から選ぶと置き終わって窓が閉じる`, () => {
      const app = new AppController({ platform: testPlatform(), viewport: { width: 402, height: 874 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
      app.dispatch(input.select(3, true));
      app.startSharedMatch(payloadFor(d.id));
      const s = app.session!;
      const end = s.humanOptions().findIndex((o) => o.action.type === "end_phase");
      expect(s.chooseHuman(end).ok).toBe(true);
      app.dropCard(NEW, { zone: "player1:rush" });
      for (let n = 0; n < 4 && s.state.pendingCommandPayment; n++) app.dispatch(input.confirm);
      const dialog = app.view().gui!.dialog!;
      expect(dialog.titleLines.map((l) => l.text).join("")).toContain("を配置: 捨札にする常駐を選ぶ");
      expect(ids(dialog.cards as { instanceId: string }[])).toEqual([A.instanceId, B.instanceId]);
      app.dispatch(input.select(dialog.cards.findIndex((c) => c.instanceId === drop.instanceId), true));
      if (s.state.pendingEffectChoice?.effectId === "resident_discard_pick") app.dispatch(input.confirm);
      expect(ids(s.state.players.player1.operation)).toEqual([kept.instanceId, NEW]);
      expect(s.state.pendingEffectChoice?.effectId).not.toBe("resident_discard_pick");
    });

    it(`${d.id} ${d.name}: 対人戦で、選んだ1枚だけが捨札になる`, async () => {
      const owner: PlayerId = i % 4 < 2 ? "player1" : "player2";
      const server = localServer({ seed: 31, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
      const state = payloadFor(d.id).state as GameState;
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
      const rush = engine.applyAction({ ...state, definitions } as engine.GameState, { type: "end_phase", playerId: "player1" });
      if (!rush.ok) throw new Error(rush.error);
      server.match.game = (owner === "player2" ? swapPlayers(rush.state as GameState) : rush.state) as never;
      server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(server.match.game!) };
      const session = (player: PlayerId) =>
        new RemoteSession({ engine: testEngine, transport: server.transport(player), first: JSON.parse(JSON.stringify(engine.matchView(server.match, player, server.deps))) as RemoteMatchView, now: () => server.deps.now });
      const s = session(owner);
      const alias = (real: string) => server.match.aliases[owner].toAlias[real]!;
      const choose = async (want: (json: string) => boolean) => {
        const n = s.humanOptions().findIndex((o) => want(JSON.stringify(o.action)));
        expect(n, s.humanOptions().map((o) => o.label).join("\n")).toBeGreaterThanOrEqual(0);
        expect(s.chooseHuman(n).ok).toBe(true);
        for (let k = 0; k < 10 && s.busy; k++) {
          await flush();
          s.frame();
        }
      };
      await choose((a) => a.includes(alias(NEW)) && !a.includes("charge"));
      for (let n = 0; n < 3 && server.match.game!.pendingCommandPayment; n++) await choose((a) => a.includes("resolve_command_payment"));
      expect(s.state.pendingEffectChoice?.validInstanceIds).toEqual([alias(A.instanceId), alias(B.instanceId)]);
      const other = session(owner === "player1" ? "player2" : "player1");
      expect(other.humanOptions()).toEqual([]);
      // 相手の画面にも、何を使ったかは出る。
      expect(server.match.logs[owner === "player1" ? "player2" : "player1"].join("\n")).toContain(d.name);
      await choose((a) => a.includes("resolve_effect_choice") && a.includes(`"${alias(drop.instanceId)}"`));
      const me = server.match.game!.players[owner];
      expect(ids(me.operation)).toEqual([kept.instanceId, NEW]);
      expect(ids(me.discard)).toContain(drop.instanceId);
      expect(server.match.game!.pendingEffectChoice?.effectId).not.toBe("resident_discard_pick");
      expect(server.match.status).toBe("playing");
    });
  }
});
