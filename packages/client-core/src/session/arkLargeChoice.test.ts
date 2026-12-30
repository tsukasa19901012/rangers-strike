// アーク（XG6-053）2体が同時に L ユニットになれるとき、どちらにするかを CPU戦・対人戦でも選べる（公式Q&A atwiki/page-2308 Q1）。
import { describe, expect, it } from "vitest";
import * as engine from "@rangers-strike/engine";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import type { PlayerId } from "../engineApi";
import { testEngine } from "../testing/engine";
import { flush, localServer, type LocalServer } from "../testing/matchTransport";
import { buildPendingView } from "../view/board";
import { RemoteSession, type RemoteMatchView } from "./remoteSession";
import { swapPlayers } from "./remoteView";

type State = engine.GameState;
type Card = State["players"]["player1"]["rush"][number];
const mk = (cardId: string, instanceId: string, extra: Partial<Card> = {}): Card => ({ instanceId, cardId, ...extra });

/** 自軍バトルエリアにアーク2体、相手に M ユニット（RK-151 ゼロライナーナギナタ。BP3000）1体。 */
function board(): State {
  const base = testEngine.createStarterGame({ player1Starter: "abarenoh", player2Starter: "dekaranger", seed: 1 }) as unknown as State;
  const side = (id: PlayerId, battle: Card[], rush: Card[]) => ({ ...base.players[id], battle, rush, hand: base.players[id].hand.slice(0, 2), command: [], power: base.players[id].deck.slice(20, 24), deck: base.players[id].deck.slice(0, 20), hasChargedThisTurn: true });
  const definitions = { ...base.definitions };
  for (const id of ["XG6-053", "RK-151", "RS-364"]) definitions[id] = getFullPlayableCardById(id)! as never;
  return {
    ...base,
    definitions,
    turn: 5,
    phase: "battle",
    activePlayer: "player1",
    players: { player1: side("player1", [mk("XG6-053", "ark-a"), mk("XG6-053", "ark-b")], [mk("RS-364", "hs")]), player2: side("player2", [mk("RK-151", "enemy-m")], []) },
  } as State;
}
const kill = (s: State, by: PlayerId): State => {
  const r = engine.applyAction(s, { type: "battle", playerId: by, attackerInstanceId: "ark-a", defenderInstanceId: "enemy-m" });
  expect(r.ok, r.ok ? "" : r.error).toBe(true);
  return (r as { state: State }).state;
};
const sizeOf = (s: State, by: PlayerId, id: string) => engine.unitSizeOf(s.definitions, s.players[by].battle.find((c) => c.instanceId === id)!);

describe("アーク2体: L ユニットになるほうを選ぶ窓", () => {
  it("窓の文は、ループではなく「Lユニットになるアークを選ぶ」と出る", () => {
    const view = buildPendingView(testEngine, kill(board(), "player1") as never);
    expect(view?.title).toBe("Lユニットになる「仮面ライダーアーク」を1体選ぶ（ほかはSユニットのまま）");
    expect(view?.source).toBe("仮面ライダーアーク");
  });

  for (const level of [1, 3, 5, 6] as const) {
    it(`CPU戦: Lv${level} の CPU も選んで先に進む`, () => {
      const s = kill(swapPlayers(board()), "player2");
      const action = engine.pickCpuAction(s, "player2", level)!;
      expect(action.type).toBe("resolve_effect_choice");
      const r = engine.applyAction(s, action);
      expect(r.ok).toBe(true);
      const t = (r as { state: State }).state;
      expect(t.pendingEffectChoice).toBeUndefined();
      expect([sizeOf(t, "player2", "ark-a"), sizeOf(t, "player2", "ark-b")].sort()).toEqual(["L", "S"]);
    });
  }

  for (const owner of ["player1", "player2"] as const) {
    for (const picked of ["ark-a", "ark-b"]) {
      it(`対人戦（${owner === "player1" ? "部屋を作った側" : "参加した側"}）: ${picked} を選べる。相手の画面では選べない`, async () => {
        const server: LocalServer = localServer({ seed: 31, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
        server.match.game = kill(owner === "player2" ? swapPlayers(board()) : board(), owner) as never;
        server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(server.match.game as never) };
        const open = (player: PlayerId) =>
          new RemoteSession({
            engine: testEngine,
            transport: server.transport(player),
            first: JSON.parse(JSON.stringify(engine.matchView(server.match, player, server.deps))) as RemoteMatchView,
            now: () => server.deps.now,
          });
        expect(open(owner === "player1" ? "player2" : "player1").humanOptions()).toEqual([]);
        const s = open(owner);
        const alias = server.match.aliases[owner].toAlias[picked]!;
        const options = s.humanOptions();
        expect(options).toHaveLength(2);
        const index = options.findIndex((o) => (o.action as { instanceId?: string }).instanceId === alias);
        expect(s.chooseHuman(index).ok).toBe(true);
        for (let i = 0; i < 5 && s.busy; i++) {
          await flush();
          s.frame();
        }
        const game = server.match.game as unknown as State;
        expect(sizeOf(game, owner, picked)).toBe("L");
        expect(sizeOf(game, owner, picked === "ark-a" ? "ark-b" : "ark-a")).toBe("S");
      });
    }
  }
});
