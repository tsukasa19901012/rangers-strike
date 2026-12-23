/**
 * 「効果名を持たないテキストは無効」（XG6-052 コーカサス【ハイパークロックアップ】・SX-003 W・FJ の※）の下で、※を持つすべての
 * S ユニットが、文面のない同じカードと同じようにアタックされ、バトルし、場を離れることを確かめる。
 *
 * 違ってよいのは、【…】の側の効果（無効にならない）と、「撃破されて捨札になったとき」（捨札で働くので、バトルエリアの無効は及ばない）だけ。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../core/legalActions";
import { applyAction } from "../core/applyAction";
import { effectiveBp } from "../core/catalog";
import { strikeDamageFor } from "../rules/combo";
import type { CardInstance, GameState } from "../types/game";
import { isSelectableByOpponentEffect } from "../keywords/effectTargetability";
import { settle } from "./effectDuration";
import { all, real } from "./rushBoard";
import { S, k, many, op, u } from "./xgBoard";

/** 違いが【…】の側の効果によるカード（文面で確かめたもの）。 */
const NAMED = new Set(
  ("PR-027 RK-040 RK-046 RK-138 RK-292 RS-054 RS-093 RS-116 RS-215 RS-289 RS-431 RS-584 RS-661 " +
    "XG1-026 XG2-029 XG2-058 XG2-088 XG3-054 XG4-046 XG4-073 XG4-087 XG5-056 XG5-069 XG6-035 XG6-041 XG7-058 XP-023").split(" "),
);
/** ※「撃破されて捨札になったとき」（捨札で働く）。 */
const FROM_DISCARD = new Set(["RK-268", "XG3-046"]);

const F = ["メカ", "人型", "男", "女", "仮面ライダー", "獣", "恐竜"];
const ZONES = ["battle", "rush", "command", "power", "discard", "deck", "hand", "exile"] as const;
const zoneOf = (g: GameState | null, id: string) =>
  g && ZONES.find((z) => [...(g.players.player1[z] ?? []), ...(g.players.player2[z] ?? [])].some((c) => c.instanceId === id));

function view(negator: string, definition: CardDefinition): string[] {
  const x: CardInstance = { instanceId: "X", cardId: definition.id };
  const attackers = [
    u({ bp: 9000, features: F }, { instanceId: "a1" }),
    u({ size: "M", bp: 9000 }, { instanceId: "a2" }),
    u({ size: "L", bp: 9000, category: "DA" }, { instanceId: "a3" }),
    u({ bp: 1000, sp: 1 }, { instanceId: "a4" }),
    u({ bp: 4000, category: "OT", features: F }, { instanceId: "a5" }),
    u({ bp: 9000, features: F, sp: 1 }, { instanceId: "a6", commandHeld: true }),
  ];
  const cmd = (p: string) => many(5, () => op({ category: ["OT", "ET", "MA", "WB", "DA"] })).map((c, i) => ({ ...c, instanceId: `${p}${i}` }));
  const power = (p: string) => [...cmd(`${p}o`), ...[0, 1].map((i) => u({ features: F }, { instanceId: `${p}u${i}` }))];
  let s = S(
    { battle: [k(negator, { instanceId: "neg" }), ...attackers], command: cmd("mc"), power: power("mp") },
    {
      battle: [x, u({ bp: 2000, features: F }, { instanceId: "mate" })],
      rush: [u({ features: F }, { instanceId: "back" })],
      command: cmd("c"),
      power: power("p"),
      hand: cmd("h"),
      discard: power("d"),
      operation: [],
    },
  );
  s = { ...s, definitions: { ...s.definitions, [definition.id]: definition } };
  const out: string[] = [];
  const battles = getLegalActions(s).filter((a) => a.type === "battle") as { type: "battle"; attackerInstanceId: string; defenderInstanceId: string }[];
  out.push(`アタックできる: ${battles.map((a) => `${a.attackerInstanceId}>${a.defenderInstanceId}`).sort().join(" ")}`);
  const units = [...s.players.player2.battle.map((c) => ["player2", c] as const), ...s.players.player2.rush.map((c) => ["player2", c] as const), ...s.players.player1.battle.map((c) => ["player1", c] as const)];
  out.push(`BP/SP: ${units.map(([p, c]) => `${c.instanceId}=${effectiveBp(s, p, c)}/${strikeDamageFor(s.definitions, c, s, p)}`).join(" ")}`);
  for (const who of ["a1", "a4"]) {
    const action = battles.find((a) => a.attackerInstanceId === who && a.defenderInstanceId === "X");
    const r = action && applyAction(s, action as Parameters<typeof applyAction>[1]);
    if (!r || !r.ok) continue;
    const asked = Object.entries(r.state).filter(([key, val]) => key.startsWith("pending") && val).map(([key, val]) => `${key}:${(val as { effectId?: string }).effectId ?? ""}`);
    const end = settle(r.state, true);
    out.push(`${who} がアタック: ${asked.join(",")} X は ${zoneOf(end, "X")}、${who} は ${zoneOf(end, who)}`);
  }
  return out;
}

const targets = all.filter((c) => real(c) && c.type === "unit" && c.size === "S" && /※/.test(c.text ?? "") && !NAMED.has(c.id) && !FROM_DISCARD.has(c.id));

// 「相手に選ばれない」・※ブレイカー（効果の対象に選ばれない）も※なので、バトルエリアの S ユニットなら無効になる。
describe.each(["XG6-052", "SX-003"])("%s: ※「相手に選ばれない」・※ブレイカーのユニットも効果で選べる", (negator) => {
  const selectable = (negated: boolean, zone: "battle" | "rush", id: string, by: string) => {
    const s = S({ battle: [k(by, { instanceId: "by" }), ...(negated ? [k(negator, { instanceId: "neg" })] : [])] }, { [zone]: [{ instanceId: "X", cardId: id }] });
    return isSelectableByOpponentEffect(s, "player1", "X", by);
  };
  it.each([
    ["XG1-074", "※アタックされる以外では相手に選ばれない"],
    ["XG5-051", "※相手に選ばれない"],
    ["XG6-041", "※ブレイカー"],
  ])("%s %s", (id) => {
    const by = "XG1-002";
    expect(selectable(false, "battle", id, by)).toBe(false);
    expect(selectable(true, "battle", id, by)).toBe(true);
    // ラッシュエリアの※は無効にならない
    expect(selectable(true, "rush", id, by)).toBe(false);
  });
});

describe.each([
  ["XG6-052", "仮面ライダーコーカサス【ハイパークロックアップ】"],
  ["SX-003", "仮面ライダーW・FJ の※"],
])("%s %s: 敵軍バトルエリアの S ユニットの※は無効", (negator) => {
  it("検査するカードがある", () => {
    expect(targets.length).toBeGreaterThan(400);
  });
  it.each(targets.map((d) => [d.id, d.name, d] as const))("%s %s", (_id, _name, d) => {
    const plain = { ...d, id: `PLAIN-${d.id}`, name: `文面なし${d.id}`, text: "", keywords: [] } as unknown as CardDefinition;
    expect(view(negator, d)).toEqual(view(negator, plain));
  });
});
