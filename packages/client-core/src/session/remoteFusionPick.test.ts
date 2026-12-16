// 対人戦でも合体の素材を選ぶ窓を出す（2026-12-16 ユーザー「対人戦にも入れて」）。画面側（RemoteSession）を同じプロセスの
// サーバー（engine match.ts）とつなぎ、XG6-003 キラーアバレンオーの素材が2通りそろった盤面で、素材を選んでラッシュする。
// 部屋を作った側（player1）でも参加した側（player2。画面では自分が player1 になる）でも同じように選べること。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import type { GameState, PlayerId } from "../engineApi";
import { parseSharePayload } from "../app/share";
import { testEngine } from "../testing/engine";
import { flush, localServer, type LocalServer } from "../testing/matchTransport";
import { RemoteSession, type RemoteMatchView } from "./remoteSession";
import { swapPlayers } from "./remoteView";

/** 共有盤面（app/fixtures/share-xg6-003-fusion-pick.json）。player1 の手札に XG6-003-90、ラッシュエリアに素材5体。 */
function fusionBoard(): GameState {
  const json = JSON.parse(readFileSync(new URL("../app/fixtures/share-xg6-003-fusion-pick.json", import.meta.url), "utf8"));
  const state = parseSharePayload(json)!.state as GameState;
  // 共有盤面はカード定義を持たない（対人戦のサーバーと同じく getFullPlayableCardById で作る。engine match.ts resolveDeck）。
  const definitions: GameState["definitions"] = {};
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (typeof value !== "object" || value === null) return;
    const card = value as { cardId?: unknown };
    if (typeof card.cardId === "string" && !definitions[card.cardId]) {
      const def = getFullPlayableCardById(card.cardId);
      if (def) definitions[card.cardId] = def as never;
    }
    Object.values(value).forEach(walk);
  };
  walk(state.players);
  return { ...state, definitions };
}

function serverWith(owner: PlayerId, options: { oldRoom?: boolean } = {}): LocalServer {
  const server = localServer({ seed: 31, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
  if (options.oldRoom) delete server.match.fusionPick;
  const base = fusionBoard();
  const real = owner === "player2" ? swapPlayers(base) : base;
  const game = server.match.fusionPick ? { ...real, fusionPickPlayers: ["player1", "player2"] as PlayerId[] } : real;
  server.match.game = game as never;
  server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(game as never) };
  return server;
}

function session(server: LocalServer, player: PlayerId): RemoteSession {
  const first = JSON.parse(JSON.stringify(engine.matchView(server.match, player, server.deps))) as RemoteMatchView;
  return new RemoteSession({ engine: testEngine, transport: server.transport(player), first, now: () => server.deps.now });
}

/** 画面の選択肢のうち、条件に合う最初のものを選び、サーバーの返事を受け取る。 */
async function choose(s: RemoteSession, want: (o: { action: { type: string }; label: string }) => boolean): Promise<void> {
  const index = s.humanOptions().findIndex(want);
  expect(index, s.humanOptions().map((o) => `${o.action.type} ${o.label}`).join("\n")).toBeGreaterThanOrEqual(0);
  expect(s.chooseHuman(index).ok).toBe(true);
  for (let i = 0; i < 5 && s.busy; i++) {
    await flush();
    s.frame();
  }
}

/** 本物の ID のカードの、player の画面での別 ID。 */
const aliasOf = (server: LocalServer, player: PlayerId, real: string) => server.match.aliases[player].toAlias[real]!;

const owned = (server: LocalServer, owner: PlayerId) => server.match.game!.players[owner];

describe("対人戦でも合体の素材を選ぶ窓を出す（2026-12-16「対人戦にも入れて」）", () => {
  for (const owner of ["player1", "player2"] as const) {
    it(`${owner === "player1" ? "部屋を作った側" : "参加した側"}: 「合体の素材を選ぶ」で窓が開き、選んだ素材でラッシュする（アバレンオーは残る）`, async () => {
      const server = serverWith(owner);
      const s = session(server, owner);
      const unit = aliasOf(server, owner, "XG6-003-90");
      // 窓を開く手がある。同じカードの自動のラッシュ（支払いの開始）は出さない。
      expect(s.humanOptions().some((o) => o.action.type === "pick_fusion_materials")).toBe(true);
      expect(
        s.humanOptions().some((o) => o.action.type === "initiate_command_payment" && (o.action as { sourceInstanceId?: string }).sourceInstanceId === unit),
      ).toBe(false);

      await choose(s, (o) => o.action.type === "pick_fusion_materials");
      expect(server.match.game!.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
      expect(s.state.pendingEffectChoice?.effectId).toBe("fusion_material_pick");
      // 画面の窓の候補は、合体の素材になる5体（画面の別 ID）。
      const candidates = ["RS-050-91", "RS-051-92", "RS-052-93", "RS-053-94", "RS-226-95"].map((id) => aliasOf(server, owner, id));
      expect([...s.state.pendingEffectChoice!.validInstanceIds].sort()).toEqual([...candidates].sort());

      // チェック窓の「選んで確定」と同じく、選ぶ手と確定をまとめて送る（1つずつ順に送られる）。
      const picks = ["RS-051-92", "RS-052-93", "RS-053-94", "RS-226-95"].map((id) => ({
        type: "resolve_effect_choice" as const,
        playerId: "player1" as const,
        instanceId: aliasOf(server, owner, id),
      }));
      expect(s.chooseHumanActions([...picks, { type: "confirm_effect_choice", playerId: "player1" }])?.ok).toBe(true);
      for (let i = 0; i < 20 && s.busy; i++) {
        await flush();
        s.frame();
      }
      for (let i = 0; i < 6 && server.match.game!.pendingCommandPayment; i++) await choose(s, (o) => o.action.type === "resolve_command_payment");
      const me = owned(server, owner);
      const rush = me.rush.map((c) => c.instanceId);
      expect(rush).toContain("XG6-003-90");
      expect(rush).toContain("RS-050-91");
      for (const id of ["RS-051-92", "RS-052-93", "RS-053-94", "RS-226-95"]) expect(me.discard.map((c) => c.instanceId)).toContain(id);
      // 画面もサーバーと同じ盤面になる。
      expect(s.state.players.player1.rush.map((c) => c.instanceId)).toContain(unit);
    });
  }

  it("相手の画面には、窓を開く手は出ない（相手の番は何も選べない）", () => {
    const server = serverWith("player1");
    const other = session(server, "player2");
    expect(other.humanOptions()).toEqual([]);
    expect(other.turnOwner()).toBe("remote");
  });

  it("対人戦に窓を入れる前に作った部屋は、これまでどおり自動のラッシュだけ", () => {
    const server = serverWith("player1", { oldRoom: true });
    const s = session(server, "player1");
    const unit = aliasOf(server, "player1", "XG6-003-90");
    expect(s.humanOptions().some((o) => o.action.type === "pick_fusion_materials")).toBe(false);
    expect(
      s.humanOptions().some((o) => o.action.type === "initiate_command_payment" && (o.action as { sourceInstanceId?: string }).sourceInstanceId === unit),
    ).toBe(true);
  });
});
