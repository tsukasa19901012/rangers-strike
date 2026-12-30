// 「自軍常駐置き場からカードを1枚選び…」の5枚で、常駐に重ねたカードも画面の窓に出て選べる（2026-12-29 報告「冥府神サイクロプスで
// 常駐オペレーションカードしか選べず、重ねたカードが使用できない」の横展開）。CPU 戦の窓と、対人戦（部屋を作った側・参加した側）の両方で確かめる。
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import { LAW, RESIDENT_PICK_BOARDS, stackedOn } from "../../../engine/src/testing/residentPickBoards";
import { GuiMatch } from "../app/guiMatch";
import type { GameState, PlayerId } from "../engineApi";
import { testEngine } from "../testing/engine";
import { flush, localServer, type LocalServer } from "../testing/matchTransport";
import { RemoteSession, type RemoteMatchView } from "./remoteSession";
import { swapPlayers } from "./remoteView";

/** テスト用のカードを本物のカードに替え、ID を対戦と同じ「カード番号-通し番号」にする。 */
function realBoard(id: string): GameState {
  const { definitions: _d, ...rest } = RESIDENT_PICK_BOARDS[id]!.open([stackedOn(LAW)]);
  const REAL: Record<string, string> = { "TST-UNIT-0": "RS-161", "TST-UNIT-2": "RS-035", "TST-UNIT-7": "RS-035" };
  const ids = new Map<string, string>();
  const text = (v: string): string => {
    if (REAL[v]) return REAL[v]!;
    return v.replace(/([A-Z]{2,3}\d?-[A-Z0-9]+(?:-[A-Z0-9]+)*):([A-Za-z0-9]+)/g, (m, cardId: string) => {
      if (!ids.has(m)) ids.set(m, `${/^[A-Z]{2}\d?-\d{3}$/.test(cardId) ? cardId : (REAL[cardId] ?? "RS-004")}-${ids.size + 1}`);
      return ids.get(m)!;
    });
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (!v || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(walk);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)]));
  };
  const state = walk(rest) as GameState;
  const definitions: GameState["definitions"] = {};
  const fix = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(fix);
    if (!v || typeof v !== "object") return;
    const card = v as { cardId?: unknown };
    if (typeof card.cardId === "string") {
      if (!getFullPlayableCardById(card.cardId)) card.cardId = "RS-004";
      definitions[card.cardId as string] ??= getFullPlayableCardById(card.cardId as string) as never;
    }
    Object.values(v).forEach(fix);
  };
  fix(state.players);
  return { ...state, log: [], definitions };
}

const stackOf = (s: GameState, owner: PlayerId) => s.players[owner].operation[0]?.stackedCards ?? [];

function serverWith(id: string, owner: PlayerId): LocalServer {
  const server = localServer({ seed: 47, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
  const base = realBoard(id);
  const game = owner === "player2" ? swapPlayers(base) : base;
  server.match.game = game as never;
  server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(game as never) };
  return server;
}

const session = (server: LocalServer, player: PlayerId) =>
  new RemoteSession({
    engine: testEngine,
    transport: server.transport(player),
    first: JSON.parse(JSON.stringify(engine.matchView(server.match, player, server.deps))) as RemoteMatchView,
    now: () => server.deps.now,
  });

describe("対人戦: 常駐に重ねたカードも窓に出て選べる", () => {
  for (const id of Object.keys(RESIDENT_PICK_BOARDS)) {
    for (const owner of ["player1", "player2"] as const) {
      it(`${id}（${owner === "player1" ? "部屋を作った側" : "参加した側"}）`, async () => {
        const server = serverWith(id, owner);
        const before = stackOf(server.match.game! as GameState, owner);
        expect(before).toHaveLength(3);
        const s = session(server, owner);
        const dialog = new GuiMatch(testEngine, s, { width: 1280, height: 720 }).view().dialog!;
        // 窓: 常駐オペレーションと、重ねた3枚。ウラ向きの2枚は中身を渡さない。
        expect(dialog.cards).toHaveLength(4);
        const target = before.find((c) => c.faceDown)!;
        const alias = server.match.aliases[owner].toAlias[target.instanceId]!;
        expect(dialog.cards.map((c) => c.instanceId)).toContain(alias);
        expect(s.humanOptions().map((o) => o.label).join("\n")).not.toContain(getFullPlayableCardById(target.cardId)!.name);
        // 相手の画面には、選ぶ手も窓も出ない。
        const other = session(server, owner === "player1" ? "player2" : "player1");
        expect(other.humanOptions()).toEqual([]);
        // ウラ向きの1枚を選ぶと、サーバーの盤面でその1枚だけが動く。
        const index = s.humanOptions().findIndex((o) => o.action.type === "resolve_effect_choice" && (o.action as { instanceId: string }).instanceId === alias);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(s.chooseHuman(index).ok).toBe(true);
        for (let i = 0; i < 5 && s.busy; i++) {
          await flush();
          s.frame();
        }
        const game = server.match.game! as GameState;
        const to = RESIDENT_PICK_BOARDS[id]!.to;
        expect(game.players[owner][to].map((c) => c.instanceId)).toContain(target.instanceId);
        expect(stackOf(game, owner).map((c) => c.instanceId)).toEqual(before.filter((c) => c !== target).map((c) => c.instanceId));
      });
    }
  }
});
