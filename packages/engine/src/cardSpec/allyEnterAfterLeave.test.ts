/**
 * 「自軍ユニットがバトルエリアに出たとき」のほかのカードの効果は、出たユニットが自分の効果で場を離れても解決する
 * （R-RES-03「発動元が離れても解決は続く」・R-SIM-01）。RS-029【勇気の魔法】は sweep/courageMagicEveryEntryAllCards.test.ts で全カードを見る。
 * RK-306 仮面ライダー電王AF【ダイナミックチョップ】: 自軍と敵軍のユニットを1体ずつパワーゾーンに送る（自分自身も選べる）。
 */
import { describe, expect, it } from "vitest";
import { DEFS, inst, released, specState } from "./RS1-001-023.helpers";
import { applyAction, getLegalActions } from "../index";
import type { GameState, PlayerState } from "../types/game";

const AF = "RK-306:af";

function enterAndSendSelf(p1: Partial<PlayerState>, definitions?: GameState["definitions"]): GameState {
  let s = specState([], {
    phase: "battle",
    activePlayer: "player1",
    ...{
      player1: { deck: [inst("RS-001", "d1"), inst("RS-001", "d2")], ...p1, rush: [inst("RK-306", "af"), ...(p1.rush ?? [])] },
      player2: { battle: [inst("TST-UNIT-0", "e1")], deck: [inst("RS-001", "x1")] },
    },
  });
  if (definitions) s = { ...s, definitions: { ...s.definitions, ...definitions } };
  const act = (a: Parameters<typeof applyAction>[1]) => {
    const r = applyAction(s, a);
    if (!r.ok) throw new Error(`${r.error} ${JSON.stringify(a)}`);
    s = r.state;
  };
  act(getLegalActions(s).find((a) => a.type === "move_to_battle" && a.instanceId === AF)!);
  expect(s.pendingEffectChoice?.sourceCardId).toBe("RK-306");
  act({ type: "resolve_effect_choice", playerId: "player1", instanceId: AF });
  if (s.pendingEffectChoice?.sourceCardId === "RK-306") act({ type: "resolve_effect_choice", playerId: "player1", instanceId: s.pendingEffectChoice.validInstanceIds[0]! });
  expect(s.players.player1.power.some((c) => c.instanceId === AF)).toBe(true);
  return s;
}

describe("出たユニットが自分の効果で場を離れたあとの「自軍ユニットがバトルエリアに出たとき」", () => {
  it("RS-504 獣人メレ【臨獣カメレオン拳】を発動できる", () => {
    const s = enterAndSendSelf({ rush: [inst("RS-504", "mere")], command: [released("RS-001", "c1")] });
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-504");
  });

  it("RS-436 激気を発動できる（出たユニットが特徴「激気」を持つとき）", () => {
    const def = DEFS["RK-306"]!;
    const s = enterAndSendSelf(
      { operation: [inst("RS-436", "geki")], hand: [inst("WB-M", "m")] },
      {
        "RK-306": { ...def, features: [...(def.features ?? []), "激気"], powerCost: 5 },
        "WB-M": { ...DEFS["TST-UNIT-0"]!, id: "WB-M", name: "WB M", category: "WB", size: "M", powerCost: 1 },
      },
    );
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-436");
  });

  it("RS-504 と RS-029 の両方があれば、順に両方とも使える", () => {
    let s = enterAndSendSelf({
      operation: [inst("RS-029", "magic")],
      rush: [inst("RS-504", "mere")],
      command: [released("RS-001", "c1"), { ...inst("RS-001", "c2"), commandHeld: true }],
    });
    const seen: string[] = [];
    for (let i = 0; i < 5 && s.pendingEffectChoice; i++) {
      seen.push(s.pendingEffectChoice.sourceCardId);
      const r = applyAction(s, { type: "skip_effect_choice", playerId: "player1" });
      expect(r.ok).toBe(true);
      if (r.ok) s = r.state;
    }
    expect(seen).toEqual(["RS-504", "RS-029"]);
    expect(s.activePlayer).toBe("player1");
    expect(getLegalActions(s).some((a) => a.type === "end_phase")).toBe(true);
  });
});
