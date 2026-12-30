// 敵軍 S ユニットがほかのカードの効果で戻ったときも、冥府神サイクロプス（RS-417）の窓が開いて選べる（2026-12-30「7件の食い違い」の1）。
// 窓を出すのはサイクロプスの持ち主だけで、対人戦（部屋を作った側・参加した側）の両方で確かめる。
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import { LAW, stackedOn } from "../../../engine/src/testing/residentPickBoards";
import { RETURN_ROUTES } from "../../../engine/src/testing/returnRoutes";
import { setApplyAudit } from "../../../engine/src/core/applyAudit";
import { applyAction } from "../../../engine/src/core/applyAction";
import { GuiMatch } from "../app/guiMatch";
import type { GameState, PlayerId } from "../engineApi";
import { testEngine } from "../testing/engine";
import { flush, localServer, type LocalServer } from "../testing/matchTransport";
import { RemoteSession, type RemoteMatchView } from "./remoteSession";
import { swapPlayers } from "./remoteView";

/** 戻す直前の盤面にサイクロプスと常駐（重ねたカード3枚）を足して戻し、本物のカードと対戦の ID に替えたもの（持ち主は player2 → owner）。 */
function returned(id: string): { state: GameState; cyclopsOwner: PlayerId } {
  const route = RETURN_ROUTES[id]!;
  const unit = route.self ?? "RET-UNIT:u";
  const cyclopsOwner: PlayerId = route.owner === "player1" ? "player2" : "player1";
  let found: Parameters<Parameters<typeof setApplyAudit>[0] & object> | undefined;
  setApplyAudit((before, action, after) => {
    if (before.players[route.owner].battle.some((c) => c.instanceId === unit) && after.players[route.owner].rush.some((c) => c.instanceId === unit)) found = [before, action, after];
  });
  route.run(unit);
  setApplyAudit(null);
  const [before, action] = found!;
  const p = before.players[cyclopsOwner];
  const resident = stackedOn(LAW);
  const cards = ["RS-417", resident.cardId, ...(resident.stackedCards ?? []).map((c) => c.cardId)];
  const r = applyAction(
    {
      ...before,
      definitions: { ...before.definitions, ...Object.fromEntries(cards.map((c) => [c, getFullPlayableCardById(c)!])) },
      players: { ...before.players, [cyclopsOwner]: { ...p, rush: [...p.rush, { instanceId: "RS-417:cy", cardId: "RS-417" }], operation: [resident, ...p.operation] } },
    },
    action,
  );
  if (!r.ok) throw new Error(r.error);
  return { state: realCards(r.state as GameState), cyclopsOwner };
}

const REAL: Record<string, string> = { "RET-UNIT": "RS-161", "RET-OTHER": "RS-163", "TST-UNIT-0": "RS-161", "TST-UNIT-7": "RS-035" };
function realCards(source: GameState): GameState {
  const { definitions: _d, ...rest } = source;
  const ids = new Map<string, string>();
  const text = (v: string): string =>
    REAL[v] ??
    v.replace(/([A-Z]{2,3}\d?-[A-Z0-9]+(?:-[A-Z0-9]+)*):([A-Za-z0-9]+)/g, (m, cardId: string) => {
      if (!ids.has(m)) ids.set(m, `${/^[A-Z]{2}\d?-\d{3}$/.test(cardId) ? cardId : (REAL[cardId] ?? "RS-004")}-${ids.size + 1}`);
      return ids.get(m)!;
    });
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

function serverWith(state: GameState): LocalServer {
  const server = localServer({ seed: 47, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
  server.match.game = state as never;
  server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(state as never) };
  return server;
}
const session = (server: LocalServer, player: PlayerId) =>
  new RemoteSession({
    engine: testEngine,
    transport: server.transport(player),
    first: JSON.parse(JSON.stringify(engine.matchView(server.match, player, server.deps))) as RemoteMatchView,
    now: () => server.deps.now,
  });

describe("対人戦: ほかのカードの効果で戻ったときも、冥府神サイクロプスの窓が出て選べる", () => {
  // 敵軍のユニットを戻す・自分のユニットを戻す・ターンを終えるとき・自分自身が戻る・相手ターン中に戻る。
  for (const id of ["RS-221", "RK-234", "RS-003", "RK-170", "RS-138", "RM-062"]) {
    for (const owner of ["player1", "player2"] as const) {
      it(`${id} ${RETURN_ROUTES[id]!.name}（サイクロプスが${owner === "player1" ? "部屋を作った側" : "参加した側"}）`, async () => {
        const { state, cyclopsOwner } = returned(id);
        const game = cyclopsOwner === owner ? state : swapPlayers(state);
        const choice = game.pendingEffectChoice!;
        expect(choice.sourceCardId).toBe("RS-417");
        expect(choice.playerId).toBe(owner);
        const enemy: PlayerId = owner === "player1" ? "player2" : "player1";
        const unit = choice.sourceInstanceId!;
        expect(game.players[enemy].rush.map((c) => c.instanceId)).toContain(unit);
        const server = serverWith(game);
        const s = session(server, owner);
        const dialog = new GuiMatch(testEngine, s, { width: 1280, height: 720 }).view().dialog!;
        expect(dialog.cards).toHaveLength(4);
        // 戻した側の画面には、選ぶ手が出ない。
        expect(session(server, enemy).humanOptions()).toEqual([]);
        const target = game.players[owner].operation[0]!.stackedCards!.find((c) => c.faceDown)!;
        const alias = server.match.aliases[owner].toAlias[target.instanceId]!;
        const index = s.humanOptions().findIndex((o) => o.action.type === "resolve_effect_choice" && (o.action as { instanceId: string }).instanceId === alias);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(s.chooseHuman(index).ok).toBe(true);
        for (let i = 0; i < 5 && s.busy; i++) {
          await flush();
          s.frame();
        }
        const next = server.match.game! as GameState;
        expect(next.players[owner].discard.map((c) => c.instanceId)).toContain(target.instanceId);
        expect(next.players[enemy].rush.map((c) => c.instanceId)).not.toContain(unit);
      });
    }
  }
});
