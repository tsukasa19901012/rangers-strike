import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import type { GameState } from "../engineApi";
import { parseSharePayload } from "./share";

function withDefs(state: Omit<GameState, "definitions">): engine.GameState {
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
  return { ...(state as GameState), definitions } as unknown as engine.GameState;
}

const SKIP = /^(skip|pass|decline)/;
const board = () => withDefs(parseSharePayload(JSON.parse(readFileSync(new URL("./fixtures/share-rs284-swan-kiba.json", import.meta.url), "utf8")))!.state);

/** ホワイトスワンを出し、選択が無くなるまで合法手だけで進める。答えた選択を順に返す。 */
function play(pick: (effectId: string, legal: engine.GameAction[], state: engine.GameState) => engine.GameAction | undefined): { asked: string[]; end: engine.GameState } {
  let st = board();
  const asked: string[] = [];
  const act = (a: engine.GameAction | undefined) => {
    expect(a, asked.join(" → ")).toBeDefined();
    const r = engine.applyAction(st, a!);
    expect(r.ok, asked.join(" → ")).toBe(true);
    st = (r as { state: engine.GameState }).state;
  };
  act(engine.getLegalActions(st).find((a) => a.type === "move_to_battle" && a.instanceId === "RS-284-20"));
  while (st.pendingEffectChoice) {
    expect(asked.length).toBeLessThan(80);
    const { effectId } = st.pendingEffectChoice;
    const legal = engine.getLegalActions(st);
    act(pick(effectId, legal, st) ?? legal.find((a) => !SKIP.test(a.type)));
    asked.push(effectId);
  }
  return { asked, end: st };
}
const skip = (legal: engine.GameAction[]) => legal.find((a) => SKIP.test(a.type));

// 2027-01-02 報告（共有盤面 ?s=9LdbWAQ4、34ターン目のバトルフェイズ）
describe("共有盤面: ホワイトスワン【スワンウィング】の間に、キバが敵軍ユニット1体ごとにモーフする", () => {
  const WING = ["swan_wing_deploy_enemy_command_s", "swan_wing_order", "swan_wing_order", "swan_wing_order"];
  const MORPH = "morph_replacement";
  const HOVER = "rs385_special_extinguisher";
  const four = (...each: string[]) => Array.from({ length: 4 }, () => each).flat();
  const WAKE_UP = ["tag_bold_pick", "rk239_wake_up_hold"];
  const BREAK = ["rk245_darkness_moon_break", "rk245_darkness_moon_break_target"];

  it("4回のモーフのたびに、グリーンホバー → ウエイクアップ！ → 【ダークネスムーンブレイク】の順に選べる", () => {
    const { asked, end } = play((effectId, legal) => (effectId === HOVER ? skip(legal) : undefined));
    expect(asked).toEqual([...WING, ...four(MORPH, HOVER, ...WAKE_UP, ...BREAK)]);
    // 4体ラッシュされ、【ダークネスムーンブレイク】で4体撃破した。
    const before = board().players.player2;
    const after = end.players.player2;
    expect(after.battle.length + after.rush.length).toBe(before.battle.length + before.rush.length);
    expect(end.players.player1.battle.at(-1)?.instanceId).toBe("RS-284-20");
  });

  it("1体ずつ出る: 次の敵軍ユニットは、前の1体への反応がすべて終わるまで敵軍コマンドゾーンに残る。出たキバはいつもホールド状態", () => {
    const waiting: number[] = [];
    const held: boolean[] = [];
    const targets: string[] = board().players.player2.command.map((c) => c.instanceId);
    play((effectId, _, st) => {
      if (effectId === MORPH) waiting.push(st.players.player2.command.filter((c) => targets.includes(c.instanceId) && st.definitions[c.cardId]?.type === "unit" && st.definitions[c.cardId]?.size === "S").length);
      if (effectId === "tag_bold_pick") held.push(st.players.player1.battle.concat(st.players.player1.rush).some((c) => c.cardId === "RK-245" && !!c.commandHeld));
      return undefined;
    });
    expect(waiting).toEqual([3, 2, 1, 0]);
    expect(held).toEqual([true, true, true, true]);
  });

  it("効果を使わなくても、次のモーフでまた選べる", () => {
    const { asked } = play((effectId, legal) => (/^(swan|morph)/.test(effectId) ? undefined : skip(legal)));
    expect(asked).toEqual([...WING, ...four(MORPH, HOVER, "tag_bold_pick")]);
  });

  it("グリーンホバーでリリース状態で置いたキバに置き換えるときは、ホールド状態で置くカードが無いので、グリーンホバーは出ない", () => {
    const { asked } = play(() => undefined);
    expect(asked).toEqual([...WING, MORPH, HOVER, ...WAKE_UP, ...BREAK, ...Array.from({ length: 3 }, () => [MORPH, ...WAKE_UP, ...BREAK]).flat()]);
  });

  it.each([1, 2, 7] as const)("CPU（レベル%i）が選んでも止まらず、モーフのたびに効果の選択を通る", (level) => {
    const { asked } = play((effectId, _, st) => {
      if (/^(swan_wing|morph)/.test(effectId)) return undefined;
      return engine.pickCpuAction(st, "player1", level) ?? engine.pickCpuFallbackAction(st, "player1") ?? undefined;
    });
    expect(asked.filter((x) => x === MORPH)).toHaveLength(4);
    asked.forEach((x, i) => x === MORPH && expect(asked.slice(i + 1, i + 3).some((next) => next === HOVER || next === "tag_bold_pick"), asked.join(" → ")).toBe(true));
  });

  it("モーフしなければ、キバに対する効果は出ない", () => {
    const { asked } = play((effectId, legal) => (effectId === MORPH ? skip(legal) : undefined));
    expect(asked).toEqual([...WING, ...four(MORPH)]);
  });
});
