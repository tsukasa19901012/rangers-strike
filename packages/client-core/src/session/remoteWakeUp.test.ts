// 対人戦でも、同じときにリリースした後で「これをホールドしてもよい」を使える（2026-12-29 報告 ?s=dZsuWX67、2026-12-30「全て横展開確認と網羅
// テストの追加を行って」）。画面には「自分に見える盤面」しかないので、選択肢が出て、選んだ手を同じプロセスのサーバー（engine match.ts）が
// 本物の盤面で受け取り、最後まで進むことを、部屋を作った側・参加した側の両方で確かめる。
import { describe, expect, it } from "vitest";
import * as engine from "@rangers-strike/engine";
import type { GameState } from "@rangers-strike/engine";
import { boardOf, card, held, plain, WAKE } from "../../../engine/src/sweep/heldEntryBoard";
import type { PlayerId } from "../engineApi";
import { testEngine } from "../testing/engine";
import { flush, localServer } from "../testing/matchTransport";
import { RemoteSession, type RemoteMatchView } from "./remoteSession";

function open(owner: PlayerId, game: GameState) {
  const server = localServer({ seed: 31, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host", roundTrip: true });
  server.match.game = game;
  server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(game) };
  const first = JSON.parse(JSON.stringify(engine.matchView(server.match, owner, server.deps))) as RemoteMatchView;
  const session = new RemoteSession({ engine: testEngine, transport: server.transport(owner), first, now: () => server.deps.now });
  /** 画面の選択肢から選んで送り、サーバーの答えを待つ。 */
  const choose = async (type: string, id?: string) => {
    const alias = id ? server.match.aliases[owner].toAlias[id] : undefined;
    const options = session.humanOptions();
    const at = options.findIndex((o) => o.action.type === type && (!id || (o.action as { instanceId?: string }).instanceId === alias));
    if (at < 0) throw new Error(`${type} ${id ?? ""} が無い: ${options.map((o) => `${o.action.type} ${o.label}`).join(" / ")}`);
    expect(session.chooseHuman(at).ok).toBe(true);
    for (let i = 0; i < 40 && session.busy; i++) {
      await flush();
      session.frame();
    }
    expect(session.busy).toBe(false);
  };
  return { server, session, choose, game: () => server.match.game! };
}

describe.each(["player1", "player2"] as const)("対人戦（%s）", (owner) => {
  it("キバをウエイクアップ！でリリースして【ダークネスムーンブレイク】を使える", async () => {
    const { choose, game } = open(
      owner,
      boardOf(owner, { rush: [card("RK-245", "me", held(true)), card(plain(2), "ally")], operation: [card(WAKE, "wake")] }, { battle: [card(plain(5), "foe")] }) as GameState,
    );
    await choose("move_to_battle", "me");
    expect(game().pendingEffectChoice?.sourceCardId).toBe(WAKE);
    await choose("resolve_effect_choice", "ally");
    expect(game().pendingEffectChoice?.sourceCardId).toBe("RK-245");
    await choose("confirm_effect_choice");
    const me = game().players[owner].battle.find((c) => c.instanceId === "me");
    expect(me?.commandHeld).toBe(true);
    expect(game().log.some((l) => l.includes("RK-245") && !l.includes("cannot_hold"))).toBe(true);
  });

  it("ゴセイヘッダーを勇気の魔法でリリースして、コマンドゾーンから使える", async () => {
    const { choose, game, session } = open(
      owner,
      boardOf(owner, { rush: [card("XG4-041", "me")], command: [card("RS-048", "c0"), card("XG7-030", "op", held(true))], operation: [card("RS-029", "courage")] }, { battle: [card(plain(5), "foe")] }) as GameState,
    );
    const getTypes = () => session.humanOptions().map((o) => o.action.type as string);
    await choose("move_to_battle", "me");
    for (let i = 0; i < 6 && game().pendingEffectChoice?.effectId !== "courage_magic"; i++) {
      // 自身の NC の選択が先に開く。何を選んでもよい。
      const types = getTypes();
      await choose(types.includes("skip_effect_choice") ? "skip_effect_choice" : types[0]!);
    }
    await choose("resolve_effect_choice", "op");
    expect(game().pendingEffectChoice?.sourceCardId).toBe("XG7-030");
    await choose("resolve_effect_choice", "op");
    expect(game().players[owner].command.find((c) => c.instanceId === "op")?.commandHeld).toBe(true);
    await choose("resolve_effect_choice", "me");
    expect(game().heldCommandOps).toBeUndefined();
    expect(game().pendingEffectChoice).toBeUndefined();
  });
});
