import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import type { GameAction, GameState } from "../engineApi";
import { parseSharePayload } from "./share";

function withDefs(state: Omit<GameState, "definitions">): GameState {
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
  return { ...(state as GameState), definitions };
}

function load(name: string, which: "state" | "turnStart" = "state"): GameState {
  const json = JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
  const payload = parseSharePayload(json)!;
  const raw = (which === "turnStart" ? payload.turnStart : payload.state) as GameState;
  return withDefs({ ...raw, log: raw.log ?? [] } as never) as GameState;
}

function apply(s: GameState, a: GameAction | undefined): GameState {
  expect(a, "action").toBeTruthy();
  const r = engine.applyAction(s, a!);
  expect(r.ok, JSON.stringify(a)).toBe(true);
  return (r as { state: GameState }).state;
}

const legal = (s: GameState) => engine.getLegalActions(s) as GameAction[];

// 2026-12-22 報告（?s=uGt4hc3C、9ターン目の自軍ラッシュフェイズ）: プロバイダーベースで山札の上に積んだ超時空戦闘母艦グランナスカを乗車拒否で
// オモテにしても、【ワープ】せずに山札の下に戻った。直したあとは【ワープ】でラッシュエリアに出せ、かわりに次の1枚（パトストライカー）がオモテになる。
describe("共有盤面: 乗車拒否でオモテにしたグランナスカが【ワープ】する", () => {
  it("グランナスカをラッシュエリアに出し、かわりにオモテにしたパトストライカーを乗車拒否の対象にする", () => {
    let s = load("share-grannaska-warp.json", "turnStart");
    for (let i = 0; i < 6 && s.phase !== "rush"; i++) {
      const a = legal(s).find((x) => x.type === "draw" || x.type === "release_start_commands") ?? legal(s).find((x) => x.type === "end_phase") ;
      s = apply(s, a);
    }
    expect(s.phase).toBe("rush");
    const boarding = s.players.player1.hand.find((c) => c.cardId === "RK-089")!;
    expect(boarding).toBeTruthy();
    s = apply(s, legal(s).find((a) => JSON.stringify(a).includes(`"${boarding.instanceId}"`)));
    // 支払いと、相手の分（相手が山札の下に戻す順番）を済ませる。
    let warpSeen = false;
    for (let i = 0; i < 30; i++) {
      const c = s.pendingEffectChoice;
      if (c?.effectId === "xg5_085_warp_each") {
        warpSeen = true;
        s = apply(s, legal(s).find((a) => a.type === "confirm_effect_choice"));
        continue;
      }
      const acts = legal(s);
      if (acts.length === 0 || (!s.pendingEffectChoice && !s.pendingCommandPayment)) break;
      s = apply(s, acts.find((a) => a.type === "resolve_command_payment") ?? acts.find((a) => a.type === "confirm_effect_choice") ?? acts.find((a) => a.type === "resolve_effect_choice") ?? acts[0]);
    }
    expect(warpSeen).toBe(true);
    const p1 = s.players.player1;
    expect(p1.rush.some((c) => c.cardId === "XG5-085")).toBe(true);
    // 乗車拒否はパトアーマー2枚と、かわりにオモテにしたパトストライカー（特徴「車両」の M ユニット）をパワーゾーンに置く。
    expect(p1.power.filter((c) => c.cardId === "RS-046")).toHaveLength(2);
    expect(p1.power.some((c) => c.cardId === "RS-043")).toBe(true);
  });
});

// 2026-12-22 報告（?s=CQECeDDd、18ターン目の自軍バトルフェイズ）: 敵軍バトルエリアのダークレイダーがホールド状態（Sビークルとして扱う）でも、
// 電王SF（RK-066）の「※敵軍バトルエリアにユニットがあるとき、これはストライクできない。」でストライクできなかった。
describe("共有盤面: ダークレイダーがビークルのとき、電王SFはストライクできる", () => {
  it("敵軍バトルエリアがホールド状態のダークレイダーだけなら、進入した電王SFはストライクできる", () => {
    const shared = load("share-darkraider-denosf.json");
    expect(shared.players.player2.battle.map((c) => [c.cardId, c.commandHeld])).toEqual([["RK-280", true]]);
    const sf = shared.players.player1.battle.find((c) => c.cardId === "RK-066")!;
    const s: GameState = {
      ...shared,
      players: { ...shared.players, player1: { ...shared.players.player1, battle: shared.players.player1.battle.map((c) => (c.instanceId === sf.instanceId ? { ...c, battleActed: undefined } : c)) } },
      pendingBattleEntry: { playerId: "player1", instanceId: sf.instanceId, phasePlayerId: "player1" },
    };
    expect(legal(s).some((a) => a.type === "strike" && a.instanceId === sf.instanceId)).toBe(true);
  });
});
