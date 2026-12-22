import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CardInstance, GameAction, GameState } from "@rangers-strike/engine";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testEngine as e, testPlatform } from "../testing/engine";
import { parseSharePayload } from "./share";

// 2026-12-22 ユーザー報告（?s=yMFPMJdU）「クウガUFがラッシュされない。アークル使って出してる。」
// 超変身（RK-080）の上のクウガUFをアークル（BK-011）で出し、追加条件で超変身と上のカード3枚を捨札にして【凄まじき戦士】で4枚重ねると、
// 超変身が常駐置き場を離れたときの「重ねたカードはすべて捨札になる」がまとめて動き、場に出た UF まで捨札にして、UF の下に重ねたカードも消えていた
// （rules/residentLeaveNet.ts。重なりから効果で場に出たカード・場のユニットの下に重ね直したカードは動かさない）。

function open(): GameState {
  const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 720 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  app.startSharedMatch(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-arkle-uf-from-chohenshin.json", import.meta.url), "utf8")))!);
  for (let i = 0; i < 5; i++) app.tick();
  return app.session!.state;
}

function act(s: GameState, a: GameAction | undefined): GameState {
  expect(a).toBeDefined();
  const r = e.applyAction(s, a!);
  expect(r.ok, r.error).toBe(true);
  return r.state!;
}

const allIds = (s: GameState) => {
  const out: string[] = [];
  const add = (c: CardInstance) => {
    out.push(c.instanceId);
    for (const x of c.stackedCards ?? []) add(x);
  };
  for (const p of [s.players.player1, s.players.player2]) for (const z of ["deck", "hand", "discard", "power", "command", "rush", "battle", "operation"] as const) p[z].forEach(add);
  return out.sort();
};

describe("アークルで超変身の上からクウガUFを出す", () => {
  it("UF はラッシュエリアに残り、追加条件で捨札にした4枚がウラ向きで下に重なる", () => {
    let s = open();
    const before = allIds(s);
    s = act(s, e.getLegalActions(s).find((a) => a.type === "initiate_command_payment" && a.sourceInstanceId === "BK-011-1"));
    s = act(s, e.getLegalActions(s).find((a) => a.type === "resolve_command_payment"));
    expect(s.pendingEffectChoice?.validInstanceIds).toContain("SK-004-30");
    s = act(s, e.getLegalActions(s).find((a) => a.type === "resolve_effect_choice" && a.instanceId === "SK-004-30"));
    expect(s.pendingEffectChoice?.effectId).toBe("sk004_majiki_stack");
    for (let i = 0; i < 4 && s.pendingEffectChoice; i++) s = act(s, e.getLegalActions(s).find((a) => a.type === "resolve_effect_choice"));
    const uf = s.players.player1.rush.find((c) => c.instanceId === "SK-004-30");
    expect(uf).toBeDefined();
    expect(uf!.stackedCards?.map((c) => [c.cardId, !!c.faceDown]).sort()).toEqual([["RK-080", true], ["RK-103", true], ["RK-273", true], ["XG2-073", true]]);
    // 他の自軍ユニットは捨札にならない（4枚重ねたので）。
    expect(s.players.player1.rush.some((c) => c.instanceId === "RS-488-26")).toBe(true);
    // カードは1枚も消えず、増えもしない（アークルは手札から捨札へ）。
    expect(allIds(s)).toEqual(before);
    expect(s.players.player1.discard.map((c) => c.cardId)).toEqual(["BK-011"]);
  });
});
