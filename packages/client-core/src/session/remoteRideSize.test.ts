// ライドで L ユニットになるユニットの「出られるか・ホールドが要るか」（2026-12-29 報告 ?s=KNFJqY3M と横展開）を、CPU戦と対人戦の経路でも確かめる。
// 判定はどの経路もエンジンの合法手（getLegalActions）と applyAction を通るが、対人戦の画面は相手のカードを伏せた盤面で、別 ID のカードを使って
// 合法手を出す（remoteView.ts）ので、同じ手が並び、サーバーでも通ることを見る。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import { parseSharePayload } from "../app/share";
import type { GameState, PlayerId } from "../engineApi";
import { testEngine } from "../testing/engine";
import { flush, localServer, type LocalServer } from "../testing/matchTransport";
import { RemoteSession, type RemoteMatchView } from "./remoteSession";
import { swapPlayers } from "./remoteView";

type State = engine.GameState;
type Card = State["players"]["player1"]["rush"][number];
const mk = (cardId: string, instanceId: string, extra: Partial<Card> = {}): Card => ({ instanceId, cardId, ...extra });

/** 報告の盤面に、サラマンデス・シルバ・相手のハリケンレオンを足せるようにしたもの。 */
function reported(own: Card[] = [], enemy: Card[] = []): State {
  const json = JSON.parse(readFileSync(new URL("../app/fixtures/share-hellsaturn-barjion-size.json", import.meta.url), "utf8"));
  const raw = parseSharePayload(json)!.state as unknown as State;
  const p1 = raw.players.player1;
  const p2 = raw.players.player2;
  const state = {
    ...raw,
    players: {
      player1: { ...p1, rush: [...p1.rush, ...own], command: p1.command.map((c) => ({ ...c, commandHeld: false })) },
      player2: { ...p2, battle: [...p2.battle, ...enemy] },
    },
  };
  const definitions: State["definitions"] = {};
  for (const p of [state.players.player1, state.players.player2]) {
    for (const zone of Object.values(p)) {
      if (!Array.isArray(zone)) continue;
      for (const c of zone as Card[]) {
        const def = c?.cardId ? getFullPlayableCardById(c.cardId) : undefined;
        if (def) definitions[c.cardId] = def as never;
      }
    }
  }
  return { ...state, definitions };
}

type Case = { name: string; state: () => State; rider: string; vehicle: string; pays: boolean };
const CASES: Case[] = [
  { name: "ヘルサターン総統 × バルジオン（報告の盤面）", state: () => reported(), rider: "RS-497-27", vehicle: "RS-527-28", pays: false },
  { name: "ヘルサターン総統 × 炎の騎馬（S ユニットのまま）", state: () => reported(), rider: "RS-497-27", vehicle: "RS-492-23", pays: true },
  { name: "ヘルサターン総統 × 炎の騎馬 × 幽魔王サラマンデス（BP8000 で L ユニット）", state: () => reported([mk("XG2-029", "saima")]), rider: "saima", vehicle: "RS-492-23", pays: false },
  { name: "ハリケンレオン【連獅子】 × バルジオン × バイオハンター・シルバ（SP1 になる）", state: () => reported([mk("RS-528", "silva")], [mk("RS-097", "leon")]), rider: "silva", vehicle: "RS-527-28", pays: true },
];

const mounts = (a: engine.GameAction, rider: string, vehicle: string) => a.type === "mount_ride" && a.riderInstanceId === rider && a.vehicleInstanceId === vehicle;
const pays = (a: engine.GameAction, rider: string, vehicle: string) =>
  a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === rider && a.vehicleInstanceId === vehicle;

describe("CPU戦: CPU の側（player2）でも、ライドしたあとの性質で出られる", () => {
  for (const c of CASES) {
    it(c.name, () => {
      const s = swapPlayers(c.state());
      const legal = engine.getLegalActions(s).filter((a) => a.playerId === "player2");
      expect(legal.some((a) => mounts(a, c.rider, c.vehicle))).toBe(!c.pays);
      expect(legal.some((a) => pays(a, c.rider, c.vehicle))).toBe(c.pays);
    });
  }

  for (const level of [1, 5, 6] as const) {
    it(`Lv${level} の CPU がバトルフェイズを最後まで進められる（断られる手・同じ局面のくり返しがない）`, () => {
      for (const c of CASES) {
        let s = swapPlayers(c.state());
        const turn = s.turn;
        let steps = 0;
        for (; steps < 200 && !s.winner && s.turn === turn && engine.getActionPlayerId(s) === "player2"; steps++) {
          const action = engine.pickCpuAction(s, "player2", level);
          expect(action, `${c.name} ${steps}手目`).toBeTruthy();
          const r = engine.applyAction(s, action!);
          expect(r.ok, r.ok ? "" : `${c.name}: ${r.error}`).toBe(true);
          s = (r as { state: State }).state;
        }
        expect(steps, c.name).toBeLessThan(200);
        expect(steps, c.name).toBeGreaterThan(0);
      }
    }, 120_000);
  }
});

describe("対人戦: 部屋を作った側・参加した側のどちらでも、同じ手が並び、サーバーでも通る", () => {
  const serverWith = (owner: PlayerId, state: State): LocalServer => {
    const server = localServer({ seed: 31, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
    server.match.game = (owner === "player2" ? swapPlayers(state) : state) as never;
    server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(server.match.game as never) };
    return server;
  };
  const session = (server: LocalServer, player: PlayerId) =>
    new RemoteSession({
      engine: testEngine,
      transport: server.transport(player),
      first: JSON.parse(JSON.stringify(engine.matchView(server.match, player, server.deps))) as RemoteMatchView,
      now: () => server.deps.now,
    });

  for (const owner of ["player1", "player2"] as const) {
    for (const c of CASES) {
      it(`${owner === "player1" ? "部屋を作った側" : "参加した側"}: ${c.name}`, async () => {
        const server = serverWith(owner, c.state());
        const s = session(server, owner);
        const alias = (id: string) => server.match.aliases[owner].toAlias[id]!;
        const [rider, vehicle] = [alias(c.rider), alias(c.vehicle)];
        const options = s.humanOptions().map((o) => o.action as unknown as engine.GameAction);
        expect(options.some((a) => mounts(a, rider, vehicle))).toBe(!c.pays);
        expect(options.some((a) => pays(a, rider, vehicle))).toBe(c.pays);
        const index = options.findIndex((a) => mounts(a, rider, vehicle) || pays(a, rider, vehicle));
        expect(s.chooseHuman(index).ok).toBe(true);
        for (let i = 0; i < 5 && s.busy; i++) {
          await flush();
          s.frame();
        }
        const game = server.match.game as unknown as GameState;
        const mine = game.players[owner];
        if (c.pays) expect(game.pendingCommandPayment).toBeTruthy();
        else expect(mine.battle.find((x) => x.instanceId === c.rider)?.mountedOnInstanceId).toBe(c.vehicle);
      });
    }
  }
});
