// 対人戦でも、複数枚を選ぶカードをチェック式の窓で選べる（2026-12-24 ユーザー指示「…1枚ずつではなく、チェック式で選べた方が楽。」）。
// 画面（GuiMatch）には「自分に見える盤面」しかなく、チェックの途中はその盤面の写しで試す。確定で送った手を、同じプロセスのサーバー
// （engine match.ts）が本物の盤面で受け取り、1枚ずつ選んだときと同じ結果になることを、部屋を作った側・参加した側の両方で確かめる。
import { describe, expect, it } from "vitest";
import * as engine from "@rangers-strike/engine";
import type { GameAction, GameState } from "@rangers-strike/engine";
import { MULTI_PICK_BOARDS, openMultiPick } from "../../../engine/src/testing/multiPickBoards";
import { GuiMatch } from "../app/guiMatch";
import type { PlayerId } from "../engineApi";
import { input } from "../input/actions";
import { testEngine } from "../testing/engine";
import { flush, localServer } from "../testing/matchTransport";
import { RemoteSession, type RemoteMatchView } from "./remoteSession";
import { swapPlayers } from "./remoteView";

const bare = (s: GameState) => JSON.stringify({ ...s, log: undefined, definitions: undefined });
const CONFIRM = /^選択を確定（\d+枚）$/;

for (const owner of ["player1", "player2"] as const) {
  describe(`対人戦のチェック式の窓（${owner === "player1" ? "部屋を作った側" : "参加した側"}）`, () => {
    it.each(MULTI_PICK_BOARDS.map((b) => [`${b.id} ${b.name} ${b.effectId}`, b] as const))("%s", async (_name, b) => {
      const server = localServer({ seed: 31, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
      const board = openMultiPick(b)!;
      const game = (owner === "player2" ? { ...swapPlayers({ ...board, definitions: {} }), definitions: board.definitions } : board) as GameState;
      server.match.game = game;
      server.match.clock = { ...server.match.clock!, actor: engine.getActionPlayerId(game) };
      const first = JSON.parse(JSON.stringify(engine.matchView(server.match, owner as PlayerId, server.deps))) as RemoteMatchView;
      const session = new RemoteSession({ engine: testEngine, transport: server.transport(owner), first, now: () => server.deps.now });
      const gui = new GuiMatch(testEngine, session, { width: 1280, height: 720 });
      const dialog = () => gui.view().dialog!;

      const alias = server.match.aliases[owner].toAlias;
      const real = Object.fromEntries(Object.entries(alias).map(([r, a]) => [a, r]));
      const picked: string[] = [];
      for (let i = 0; i < 12; i++) {
        const d = dialog();
        const at = d.cards.findIndex((x) => x.actionable && !x.checked);
        if (at < 0) break;
        picked.push(d.cards[at]!.instanceId);
        gui.dispatch(input.select(d.moreLeft + at, true));
        // チェックの途中は、サーバーに何も送らない。
        expect(server.requests).toBe(0);
        expect(dialog().cards.filter((x) => x.checked).map((x) => x.instanceId).sort()).toEqual([...picked].sort());
      }
      expect(picked.length).toBeGreaterThanOrEqual(2);
      if (b.limit !== undefined) expect(picked.length).toBe(b.limit);

      const d = dialog();
      const button = d.buttons.findIndex((x) => CONFIRM.test(x.text));
      expect(d.buttons[button]!.text).toBe(`選択を確定（${picked.length}枚）`);
      gui.dispatch(input.select(d.moreLeft + d.cards.length + d.moreRight + d.buttonOffset + button, true));
      for (let i = 0; i < 40 && session.busy; i++) {
        await flush();
        session.frame();
      }

      const act = (s: GameState, a: GameAction): GameState => {
        const r = engine.applyAction(s, a);
        if (!r.ok) throw new Error(r.error);
        return r.state!;
      };
      let expected = picked.reduce((s, id) => act(s, { type: "resolve_effect_choice", playerId: owner, instanceId: real[id]! }), game);
      if (expected.pendingEffectChoice?.effectId === b.effectId && expected.pendingEffectChoice.playerId === owner) {
        const legal = engine.getLegalActions(expected).filter((a) => a.playerId === owner);
        expected = act(expected, legal.find((a) => a.type === "confirm_effect_choice") ?? legal.find((a) => a.type === "skip_effect_choice")!);
      }
      expect(bare(server.match.game!)).toBe(bare(expected));
    });
  });
}
