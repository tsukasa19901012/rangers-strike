/**
 * XG1-081 磁雷神【パコの守護神】「これが自軍エリアにある間、自軍常駐置き場にあるカードは相手に選ばれない。」
 * 全カードの効果を進め、相手の常駐置き場のカード（重ねたカードも含む）が候補に入る選択を集めて、磁雷神がいれば候補に入らないことを確かめる。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { openEffectChoice } from "../rules/pendingChoices";
import { all, real } from "./rushBoard";
import { checkActivations, checkEnterBattle, checkOnRush, checkOperation, mk, ownTurnBoard, type Probe, type Tweak } from "./effectBoard";

const residentIds = (s: GameState) => new Set(s.players.player2.operation.flatMap((c) => [c.instanceId, ...(c.stackedCards ?? []).map((x) => x.instanceId)]));

/** 相手の常駐置き場に2枚（重ねたカードつき）。guard なら相手のラッシュエリアに磁雷神。 */
const board =
  (guard: boolean): Tweak =>
  (s) => ({
    ...s,
    players: {
      ...s.players,
      player2: {
        ...s.players.player2,
        operation: [
          mk("RS-244", { stackedCards: [mk("RS-002"), mk("XG3-062")] }),
          mk("RK-011", { stackedCards: [mk("RS-003")] }),
        ],
        rush: guard ? [...s.players.player2.rush, mk("XG1-081")] : s.players.player2.rush,
      },
    },
  });

/** そのカードの効果で、player1 が相手の常駐置き場のカードを選べた選択の数。 */
function picks(d: (typeof all)[number], guard: boolean): number {
  let n = 0;
  const probe: Probe = {
    see: (s) => {
      const c = s.pendingEffectChoice;
      if (c?.playerId !== "player1") return;
      const ids = residentIds(s);
      if (c.validInstanceIds?.some((id) => ids.has(id))) n++;
    },
  };
  const tweak = board(guard);
  for (const policy of ["first", "last"] as const) {
    if (d.type === "operation") checkOperation(d, policy, undefined, tweak, probe);
    else {
      checkOnRush(d, policy, undefined, tweak, probe);
      checkEnterBattle(d, policy, undefined, tweak, probe);
    }
  }
  if (d.type !== "operation") checkActivations(d, "first", tweak, () => probe);
  return n;
}

describe("磁雷神がいれば、相手の常駐置き場のカードはどの効果でも選べない", () => {
  const cards = all.filter((c) => real(c) && /常駐/.test(c.text ?? "") && /選/.test(c.text ?? ""));
  const reachable = cards.filter((d) => picks(d, false) > 0);

  it("対照: 磁雷神がいなければ、相手の常駐置き場のカードを選べる効果がある", () => {
    expect(reachable.map((d) => d.id)).toEqual(["RK-237", "RS-449", "XG4-068"]);
  });

  it.each(cards.map((d) => [d.id, d.name, d] as const))("%s %s", (_id, _name, d) => {
    expect(picks(d, true)).toBe(0);
  });

  // ナンバーコンボ・コンビネーション・ライド中の効果（上の進め方では発動しないもの）は、選択を開く共通の入口で確かめる。
  it.each(["XG1-002", "XG1-051", "XG5-068", "RS-130", "RK-265"])("%s の選択を開いても、相手の常駐置き場のカードは候補から外れる", (sourceCardId) => {
    const open = (guard: boolean) => {
      const own = mk("RS-244");
      const start = board(guard)(ownTurnBoard("battle", { battle: [mk(sourceCardId)], operation: [own] }, 8));
      const next = openEffectChoice(start, {
        playerId: "player1",
        phasePlayerId: "player1",
        effectId: "fire_sword",
        sourceCardId,
        kind: "select_unit",
        validInstanceIds: [own.instanceId, ...residentIds(start)],
        selectCount: 1,
        optional: true,
      });
      return { ids: next.pendingEffectChoice?.validInstanceIds, own: own.instanceId };
    };
    expect(open(false).ids).toHaveLength(6);
    const guarded = open(true);
    expect(guarded.ids).toEqual([guarded.own]);
  });
});
