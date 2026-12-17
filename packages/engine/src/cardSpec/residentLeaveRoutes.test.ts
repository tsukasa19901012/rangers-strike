/**
 * 常駐オペレーションが常駐置き場を離れる全ての動き × 「これが常駐置き場を離れるとき」の全パターン。
 *
 * 常駐オペレーションはユニットではないので、ユニットの「ユニットでなくなるとき」（cardSpec/leaveUnitRoutes.test.ts・
 * cardSpec/leaveWordingRoutes.test.ts）とは別に、常駐置き場を離れたときの書き方（12枚）を確かめる。
 * - 重ねたカードはすべて手札に加える: RK-016 / RK-075 ミラーワールド
 * - 重ねたカードはすべて捨札になる: RK-021・RK-022・RK-078・RK-080・RK-081・RK-082・RS-256・XG2-070
 * - 重ねたカードはすべて捨札になり、重ねた枚数と同じ数だけ自軍ユニットを選び撃破する: RS-435 アレ
 * - 自軍Lユニットの下にウラ向きに重ねたカードがあれば、すべて捨札にする: RS-437 白熱する実況
 *
 * 以前は新しい常駐を置いて押し出したとき（rules/permanentOperation.ts）だけ発動し、効果で常駐置き場から移したときは発動しなかった
 * （2026-12-17「常駐置き場のカードはユニットではないけど、処理大丈夫？」）。rules/residentLeaveNet.ts で、操作の前後を比べて後始末をする。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { settleResidentLeaves } from "../rules/residentLeaveNet";
import { placePermanentOperation } from "../rules/permanentOperation";
import { act, choiceIds, inst, legal, ncEnter, p1Battle, pick, releasedCat, resolveAll } from "./RK1-001-021.helpers";
import { rushBoard } from "./RM1-001-021.helpers";
import { EXTRA } from "./leaveRoutes.helpers";

type Zone = "hand" | "discard" | "power" | "command" | "deck" | "exile" | "operation" | "battle" | "rush";
function zoneIn(s: GameState, pid: PlayerId, id: string): Zone | "stacked" | null {
  const p = s.players[pid] as unknown as Record<string, CardInstance[] | undefined>;
  for (const z of ["hand", "discard", "power", "command", "deck", "exile", "operation", "battle", "rush"] as const) {
    const list = p[z] ?? [];
    if (list.some((c) => c.instanceId === id)) return z;
    if (list.some((c) => c.stackedCards?.some((x) => x.instanceId === id))) return "stacked";
  }
  return null;
}

const up = (id: string) => inst("TST-UNIT-0", id);
const down = (id: string) => ({ ...inst("TST-UNIT-0", id), faceDown: true });

/** 常駐オペレーション1枚と、離れたときに確かめること。 */
type Case = {
  id: string;
  /** 常駐（重ねたカード込み）と、持ち主の盤面に足すもの。 */
  mk: (suffix: string) => { op: CardInstance; owner: Partial<GameState["players"]["player1"]> };
  /** 離れたあと（持ち主から見て）。 */
  check: (s: GameState, pid: PlayerId, route: string) => void;
};

const STACK_HAND = ["RK-016", "RK-075"];
const STACK_DISCARD = ["RK-021", "RK-022", "RK-078", "RK-080", "RK-081", "RK-082", "RS-256", "XG2-070"];

const CASES: Case[] = [
  ...STACK_HAND.map(
    (id): Case => ({
      id,
      mk: (sfx) => ({ op: { ...inst(id, sfx), stackedCards: [up(`m1${sfx}`), up(`m2${sfx}`)] }, owner: {} }),
      check: (s, pid, route) => {
        expect(zoneIn(s, pid, `TST-UNIT-0:m1${route}`), `${id} ${route}`).toBe("hand");
        expect(zoneIn(s, pid, `TST-UNIT-0:m2${route}`), `${id} ${route}`).toBe("hand");
      },
    }),
  ),
  ...STACK_DISCARD.map(
    (id): Case => ({
      id,
      mk: (sfx) => ({ op: { ...inst(id, sfx), stackedCards: [down(`d1${sfx}`), up(`d2${sfx}`)] }, owner: {} }),
      check: (s, pid, route) => {
        expect(zoneIn(s, pid, `TST-UNIT-0:d1${route}`), `${id} ${route}`).toBe("discard");
        expect(zoneIn(s, pid, `TST-UNIT-0:d2${route}`), `${id} ${route}`).toBe("discard");
        expect(s.players[pid].discard.find((c) => c.instanceId === `TST-UNIT-0:d1${route}`)?.faceDown, `${id} ${route}`).toBeFalsy();
      },
    }),
  ),
  {
    id: "RS-435",
    mk: (sfx) => ({ op: { ...inst("RS-435", sfx), stackedCards: [down(`a1${sfx}`)] }, owner: { rush: [inst("TST-UNIT-0", `v${sfx}`)] } }),
    check: (s, pid, route) => {
      expect(zoneIn(s, pid, `TST-UNIT-0:a1${route}`), `RS-435 ${route}`).toBe("discard");
      // 重ねた枚数（1）と同じ数だけ自軍ユニットを撃破する。
      expect(zoneIn(s, pid, `TST-UNIT-0:v${route}`), `RS-435 ${route}`).toBe("discard");
    },
  },
  {
    id: "RS-437",
    mk: (sfx) => ({ op: inst("RS-437", sfx), owner: { rush: [{ ...inst("SPEC-HOST-L", `l${sfx}`), stackedCards: [down(`u1${sfx}`), down(`u2${sfx}`)] }] } }),
    check: (s, pid, route) => {
      expect(zoneIn(s, pid, `TST-UNIT-0:u1${route}`), `RS-437 ${route}`).toBe("discard");
      expect(zoneIn(s, pid, `TST-UNIT-0:u2${route}`), `RS-437 ${route}`).toBe("discard");
      expect(zoneIn(s, pid, `SPEC-HOST-L:l${route}`), `RS-437 ${route}`).toBe("rush");
    },
  },
];

/** 常駐置き場を離れる動き。owner はその常駐の持ち主、to は常駐オペレーション自身の行き先。 */
type Route = { name: string; key: string; owner: PlayerId; to: Zone; run: (c: Case) => GameState };

function ownBoard(c: Case, key: string, p1: Partial<GameState["players"]["player1"]> = {}): GameState {
  const { op, owner } = c.mk(key);
  return rushBoard({ ...owner, ...p1, operation: [op], rush: [...(owner.rush ?? []), ...(p1.rush ?? [])] }, {}, EXTRA);
}
function enemyOps(c: Case, key: string): { op: CardInstance; owner: Partial<GameState["players"]["player2"]> } {
  return c.mk(key);
}

const ROUTES: Route[] = [
  {
    name: "新しい常駐を置いて押し出す",
    key: "po",
    owner: "player1",
    to: "discard",
    run: (c) => {
      const s = ownBoard(c, "po");
      const before = s;
      const placed = placePermanentOperation(s, "player1", inst("TST-OP", "new"));
      // 押し出しは置く処理の中で後始末を済ませる。安全網を重ねて通しても二重には行わない。
      return resolveAll(settleResidentLeaves(before, placed), ["TST-UNIT-0:vpo"]);
    },
  },
  {
    name: "XG6-048 リュウガで自軍の常駐を捨札",
    key: "ry",
    owner: "player1",
    to: "discard",
    run: (c) => {
      const s = ownBoard(c, "ry", { hand: [inst("XG6-048", "ry")] });
      const a = legal(s).find((x) => x.playerId === "player1" && JSON.stringify(x).includes("XG6-048:ry"));
      expect(a, `${c.id} XG6-048`).toBeDefined();
      const t = act(s, a!);
      expect(choiceIds(t), c.id).toContain(`${c.id}:ry`);
      return resolveAll(pick(t, `${c.id}:ry`), ["TST-UNIT-0:vry"]);
    },
  },
  {
    name: "XG1-002 デンジレッドで敵軍の常駐をパワーゾーン",
    key: "dr",
    owner: "player2",
    to: "power",
    run: (c) => {
      const { op, owner } = enemyOps(c, "dr");
      const s = ncEnter("XG1-002:dr", 1, {}, { ...owner, operation: [op, inst("XG1-015", "o9")] }, EXTRA);
      expect(choiceIds(s), c.id).toContain(`${c.id}:dr`);
      return resolveAll(pick(s, `${c.id}:dr`), ["TST-UNIT-0:vdr"]);
    },
  },
  {
    name: "RS-645 ビクトリーマーズで敵軍の常駐をコマンドゾーンにホールド",
    key: "vm",
    owner: "player2",
    to: "command",
    run: (c) => {
      const { op, owner } = enemyOps(c, "vm");
      const s0 = p1Battle({ rush: [inst("RS-645", "vm")] }, { ...owner, operation: [op], command: releasedCat("WB", 1, "ec") }, EXTRA);
      const s = act(s0, { type: "move_to_battle", playerId: "player1", instanceId: "RS-645:vm" });
      return resolveAll(s, [`${c.id}:vm`, "TST-UNIT-0:vvm"]);
    },
  },
  {
    name: "RS-645 ビクトリーマーズで、コマンドゾーンに置けず捨札",
    key: "vf",
    owner: "player2",
    to: "discard",
    run: (c) => {
      const { op, owner } = enemyOps(c, "vf");
      const s0 = p1Battle({ rush: [inst("RS-645", "vm")] }, { ...owner, operation: [op], command: releasedCat("WB", 5, "ec") }, EXTRA);
      const s = act(s0, { type: "move_to_battle", playerId: "player1", instanceId: "RS-645:vm" });
      return resolveAll(s, [`${c.id}:vf`, "TST-UNIT-0:vvf"]);
    },
  },
];

describe("常駐置き場を離れる全ての動き × 「これが常駐置き場を離れるとき」", () => {
  for (const route of ROUTES) {
    for (const c of CASES) {
      it(`${c.id}: ${route.name} — 常駐は${route.to}へ、離れるときの効果が働く`, () => {
        const s = route.run(c);
        expect(zoneIn(s, route.owner, `${c.id}:${route.key}`), `${c.id} ${route.name}`).toBe(route.to);
        const op = (s.players[route.owner] as unknown as Record<string, CardInstance[]>)[route.to]!.find((x) => x.instanceId === `${c.id}:${route.key}`);
        expect(op?.stackedCards ?? [], "離れた常駐の下に重ねたカードは残らない").toEqual([]);
        c.check(s, route.owner, route.key);
        expect(s.pendingEffectChoice, "選択が残らない").toBeUndefined();
        const ZONES = ["hand", "discard", "power", "command", "deck", "exile", "operation", "battle", "rush"] as const;
        const ids = (["player1", "player2"] as const).flatMap((pid) =>
          ZONES.flatMap((z) => ((s.players[pid] as unknown as Record<string, CardInstance[] | undefined>)[z] ?? []).flatMap((x) => [x.instanceId, ...(x.stackedCards ?? []).map((y) => y.instanceId)])),
        );
        expect(ids.filter((x, i) => ids.indexOf(x) !== i), "同じカードが2か所にない").toEqual([]);
      });
    }
  }
});

/**
 * 効果で常駐置き場から移す処理は、ほかにも手札（RK-157）・山札（RK-237）・除外・コマンド（ZX のキック）などがあり、
 * 重ねたカードの扱いもまちまち（一緒に落とす／常駐の下に残したまま移す／別の場所へ移す）。どの形でも安全網が後始末をする。
 */
describe("常駐置き場から効果で移したあとの安全網（rules/residentLeaveNet.ts）", () => {
  type Shape = "落とした" | "常駐の下に残った" | "パワーにウラ向きで移した";
  const DESTS = ["hand", "deck", "exile", "command", "power", "discard"] as const;
  const SHAPES: Shape[] = ["落とした", "常駐の下に残った", "パワーにウラ向きで移した"];

  function moved(c: Case, dest: (typeof DESTS)[number], shape: Shape): { before: GameState; after: GameState } {
    const key = "net";
    const { op, owner } = c.mk(key);
    const before = rushBoard({ ...owner, operation: [op] }, {}, EXTRA);
    const stacked = op.stackedCards ?? [];
    const { stackedCards: _s, ...bare } = op;
    const carried = shape === "常駐の下に残った" ? { ...bare, stackedCards: stacked } : bare;
    const p = before.players.player1;
    const toPower = shape === "パワーにウラ向きで移した" ? stacked.map((x) => ({ ...x, faceDown: true })) : [];
    const after: GameState = {
      ...before,
      players: {
        ...before.players,
        player1: {
          ...p,
          operation: [],
          [dest]: [...((p as unknown as Record<string, CardInstance[] | undefined>)[dest] ?? []), carried],
          power: [...(dest === "power" ? [...p.power, carried] : p.power), ...toPower],
          damage: p.damage + toPower.length,
        },
      },
    };
    return { before, after };
  }

  for (const dest of DESTS) {
    for (const shape of SHAPES) {
      for (const c of CASES) {
        it(`${c.id}: ${dest} へ移し、重ねたカードを${shape}`, () => {
          const { before, after } = moved(c, dest, shape);
          const s = resolveAll(settleResidentLeaves(before, after), ["TST-UNIT-0:vnet"]);
          expect(zoneIn(s, "player1", `${c.id}:net`)).toBe(dest);
          c.check(s, "player1", "net");
          expect(s.players.player1.damage, "移した重ねのダメージは残らない").toBe(s.players.player1.power.filter((x) => x.faceDown).length);
          expect(s.residentLeaveDone).toBeUndefined();
        });
      }
    }
  }

  it("押し出しで後始末を済ませた常駐には、安全網は二重に働かない（RS-435 で自軍ユニットを2体撃破しない）", () => {
    const { op, owner } = CASES.find((c) => c.id === "RS-435")!.mk("x2");
    const s = rushBoard({ ...owner, rush: [...(owner.rush ?? []), inst("TST-UNIT-0", "v2x2")], operation: [op] }, {}, EXTRA);
    const placed = placePermanentOperation(s, "player1", inst("TST-OP", "new"));
    const t = resolveAll(settleResidentLeaves(s, placed), ["TST-UNIT-0:vx2"]);
    const destroyed = ["TST-UNIT-0:vx2", "TST-UNIT-0:v2x2"].filter((id) => zoneIn(t, "player1", id) === "discard");
    expect(destroyed).toHaveLength(1);
  });

  it("常駐置き場に残っている常駐には何もしない", () => {
    const { op, owner } = CASES[0]!.mk("st");
    const s = rushBoard({ ...owner, operation: [op] }, {}, EXTRA);
    expect(settleResidentLeaves(s, s)).toBe(s);
  });
});
