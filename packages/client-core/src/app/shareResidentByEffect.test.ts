// 効果で常駐を置く2枚（engine rules/residentByEffect.ts）を、PR の確認用の盤面で最後まで進める。CPU 戦の画面と対人戦。
//  - clock: 【天の道】で「クロックアップ」を置く → パワーゾーンの枚数だけ重なる（以前は1枚も重ならない）
//  - dagon1: 常駐とタッグがあるところに、ダゴンでタッグでない常駐を置く → タッグは残る（以前は2枚とも捨札）
//  - dagon2: タッグ2枚があるところに置く → どちらを捨札にするかを選ぶ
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

const payload = (name: string) => parseSharePayload(JSON.parse(readFileSync(new URL(`./fixtures/share-resident-by-effect-${name}.json`, import.meta.url), "utf8")))!;
const ids = (cards: { instanceId: string }[]) => cards.map((c) => c.instanceId);
const KABUTO = "XG5-051-91";
const CLOCK = "RK-021-90";
const DAGON = "RS-411-91";
const GOMA = "RS-187-94";
const TAG_A = "RS-521-98";
const TAG_B = "RS-525-99";

/** 合法手を選んで進める。want に合う手を、選べなければ支払いの手を選ぶ。 */
function cpuMatch(name: string) {
  const app = new AppController({ platform: testPlatform(), viewport: { width: 402, height: 874 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch(payload(name));
  const s = app.session!;
  const pickCard = (id: string) => {
    const dialog = app.view().gui!.dialog!;
    const i = dialog.cards.findIndex((c) => c.instanceId === id);
    expect(i, dialog.titleLines.map((l) => l.text).join("")).toBeGreaterThanOrEqual(0);
    const before = s.state.pendingEffectChoice;
    app.dispatch(input.select(i, true));
    if (s.state.pendingEffectChoice === before) app.dispatch(input.confirm);
  };
  const rush = (id: string) => {
    app.dropCard(id, { zone: "player1:rush" });
    for (let n = 0; n < 8 && !ids(s.state.players.player1.rush).includes(id); n++) {
      const i = s.humanOptions().findIndex((o) => /payment|rush/.test(o.action.type) && !/cancel/.test(o.action.type));
      expect(i, s.humanOptions().map((o) => o.label).join("\n")).toBeGreaterThanOrEqual(0);
      expect(s.chooseHuman(i).ok).toBe(true);
    }
    expect(ids(s.state.players.player1.rush)).toContain(id);
  };
  const title = () => app.view().gui!.dialog!.titleLines.map((l) => l.text).join("");
  return { app, s, me: () => s.state.players.player1, pickCard, rush, title };
}

describe("効果で常駐を置く盤面（CPU 戦の画面）", () => {
  it("【天の道】でクロックアップを置くと、残ったパワーゾーンの枚数だけ重なる", () => {
    const m = cpuMatch("clock");
    m.rush(KABUTO);
    const deck = m.me().deck.length;
    m.pickCard(CLOCK);
    const power = m.me().power.length;
    expect(power).toBeGreaterThan(0);
    expect(ids(m.me().operation)).toEqual([CLOCK]);
    expect(m.me().operation[0]!.stackedCards).toHaveLength(power);
    expect(m.me().deck).toHaveLength(deck - power);
    expect(m.s.state.pendingEffectChoice).toBeUndefined();
  });

  it("ダゴンでゴーマ宮を置くと、常駐だけが捨札になり、タッグは残る", () => {
    const m = cpuMatch("dagon1");
    m.rush(DAGON);
    m.pickCard(GOMA);
    expect(ids(m.me().operation)).toEqual([TAG_A, GOMA]);
    expect(ids(m.me().discard)).toContain("RS-434-97");
    expect(m.s.state.pendingEffectChoice).toBeUndefined();
  });

  for (const drop of [TAG_A, TAG_B]) {
    it(`タッグ2枚のところにダゴンでゴーマ宮を置くと、捨札にする1枚（${drop}）を選べる`, () => {
      const m = cpuMatch("dagon2");
      m.rush(DAGON);
      m.pickCard(GOMA);
      expect(m.title()).toContain("「ゴーマ宮」を配置: 捨札にする常駐を選ぶ");
      m.pickCard(drop);
      expect(ids(m.me().operation)).toEqual([drop === TAG_A ? TAG_B : TAG_A, GOMA]);
      expect(ids(m.me().discard)).toContain(drop);
      expect(m.s.state.pendingEffectChoice).toBeUndefined();
    });
  }
});

describe("効果で常駐を置く盤面（対人戦）", () => {
  for (const owner of ["player1", "player2"] as const satisfies readonly PlayerId[]) {
    it(`${owner === "player1" ? "部屋を作った側" : "参加した側"}: ダゴンで置く常駐の名前が窓に出て、選んだ1枚だけが捨札になる`, async () => {
      const server = localServer({ seed: 31, host: { starter: "abarenoh" }, guest: { starter: "dekaranger" }, firstPlayer: "host" });
      const state = payload("dagon2").state as GameState;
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
      const board = { ...state, definitions } as GameState;
      server.match.game = (owner === "player2" ? swapPlayers(board) : board) as never;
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
      const mine = () => server.match.game!.players[owner];
      await choose((a) => a.includes(alias(DAGON)));
      for (let n = 0; n < 6 && !ids(mine().rush).includes(DAGON); n++) await choose((a) => /payment|rush/.test(a) && !a.includes("cancel"));
      await choose((a) => a.includes("resolve_effect_choice") && a.includes(`"${alias(GOMA)}"`));
      expect(ids(mine().operation)).toEqual([TAG_A, TAG_B]);
      expect(s.state.pendingEffectChoice?.validInstanceIds).toEqual([alias(TAG_A), alias(TAG_B)]);
      const rival = owner === "player1" ? "player2" : "player1";
      expect(session(rival).humanOptions()).toEqual([]);
      expect(server.match.logs[rival].join("\n")).toContain("ゴーマ宮");
      await choose((a) => a.includes("resolve_effect_choice") && a.includes(`"${alias(TAG_A)}"`));
      expect(ids(mine().operation)).toEqual([TAG_B, GOMA]);
      expect(ids(mine().discard)).toContain(TAG_A);
      expect(server.match.game!.pendingEffectChoice).toBeUndefined();
    });
  }
});
