/**
 * 「ユニットでなくなるとき／なくなったとき」の効果 × エリアを離れる全ての動き。
 * ユーザー裁定（2026-12-15）「ユニットで無くなるのはエリアを離れる時全てを指す。」
 * 要望（2026-12-16）「ユニットでなくなる時やなくなった時の他カードに対しても横展開してテストを追加して。」
 *
 * 敵軍（player2）が自分のターンにカードを使って重ねたユニットを作り、自軍（player1）のターンに、
 * バトルで撃破／効果で撃破／手札に戻す／コマンドゾーンに置く／パワーゾーンに送る／山札の上に戻す／ゲームから除外 の各手段で場から離す。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { attack, cardIn, choiceIds, deckCards, enter, fillers, inst, pick, playOp, powerCards, releasedCat, resolveAll, sUnit, st } from "./XG6-001-022.helpers";
import { toLeave } from "./RM1-001-021.helpers";
import { accept, settle as settleAll } from "./RK10-190-210.helpers";
import { drain } from "./RK1-001-021.helpers";
import { formatGameLog } from "../log/formatLog";
import { canUse, payAndUse } from "./RS1-024-046.helpers";
import { legal, tryAct } from "./RS8-560-581.helpers";
import type { GameAction } from "../types/actions";

type Cat = "WB" | "MA" | "OT" | "ET" | "DA";
const HOST_ID = "SPEC-HOST";
const HOST = sUnit(HOST_ID, { category: ["WB", "ET"], bp: 1000, powerCost: 3, comboNumber: 3, features: ["怪人", "男"] } as never);
const HOST_L = sUnit("SPEC-HOST-L", { category: "WB", bp: 4000, powerCost: 3, size: "L", sp: 1 } as never);
const EXTRA: CardDefinition[] = [HOST, HOST_L];
const OWNER: PlayerId = "player2";

type Zone = "hand" | "discard" | "power" | "command" | "rush" | "battle" | "operation" | "deck" | "exile";
function where(s: GameState, playerId: PlayerId, instanceId: string): Zone | "stacked" | null {
  const p = s.players[playerId];
  for (const zone of ["hand", "discard", "power", "command", "rush", "battle", "operation", "deck", "exile"] as const) {
    const list = (p as unknown as Record<string, CardInstance[] | undefined>)[zone] ?? [];
    if (list.some((c) => c.instanceId === instanceId)) return zone;
    if (list.some((c) => c.stackedCards?.some((x) => x.instanceId === instanceId))) return "stacked";
  }
  return null;
}

function patch(s: GameState, playerId: PlayerId, f: (p: GameState["players"]["player1"]) => GameState["players"]["player1"]): GameState {
  return { ...s, players: { ...s.players, [playerId]: f(s.players[playerId]) } };
}

/** 自軍（player1）のターンのラッシュフェイズにする。 */
function toPlayer1(s: GameState): GameState {
  return { ...s, activePlayer: "player1", phase: "rush", pendingEffectChoice: undefined };
}

/** 対象ユニットを敵軍バトルエリアに置き直す（重ねた組の記録は instanceId で結ばれているのでそのまま）。 */
function intoBattle(s: GameState, unitId: string): GameState {
  return patch(s, OWNER, (p) => {
    const c = p.rush.find((x) => x.instanceId === unitId);
    return c ? { ...p, rush: p.rush.filter((x) => x.instanceId !== unitId), battle: [c, ...p.battle] } : p;
  });
}

// ---------------------------------------------------------------------------
// エリアを離れる手段（player1 が player2 のユニットに対して行う）
// ---------------------------------------------------------------------------
type Finish = (s: GameState) => GameState;
type Route = { name: string; to: Zone; run: (s: GameState, unitId: string, finish?: Finish) => GameState };

function pickIf(s: GameState, id: string): GameState {
  return choiceIds(s).includes(id) ? pick(s, id) : s;
}

function useOp(s: GameState, opId: string, cat: Cat, cost: number, unitId: string, finish?: Finish, p1: Partial<GameState["players"]["player1"]> = {}): GameState {
  const ready = patch(s, "player1", (p) => ({ ...p, hand: [inst(opId, "op")], command: releasedCat(cat, 1, `r${cat}`), power: powerCards(cost, "rpw"), ...p1 }));
  const r = playOp(ready, "player1", `${opId}:op`, unitId);
  const t = pickIf(r.state, unitId);
  return finish ? finish(t) : resolveAll(t, [unitId]);
}

function useNc(s: GameState, unitCardId: string, position: number, unitId: string, finish?: Finish): GameState {
  const ready = patch({ ...s, phase: "battle" }, "player1", (p) => ({ ...p, battle: fillers(position - 1), rush: [inst(unitCardId, "nc")] }));
  const t = pickIf(enter(ready, `${unitCardId}:nc`), unitId);
  return finish ? finish(t) : resolveAll(t, [unitId]);
}

export const ROUTES: Route[] = [
  {
    name: "バトルで撃破されて捨札",
    to: "discard",
    run: (s, u, finish) => {
      const ready = patch({ ...s, phase: "battle" }, "player1", (p) => ({ ...p, battle: [inst("TST-UNIT-7", "atk")] }));
      const t = attack(ready, "TST-UNIT-7:atk", u, "player1");
      return finish ? finish(t) : resolveAll(toLeave(t));
    },
  },
  { name: "RS-245 ガオメインバスター（効果で撃破されて捨札）", to: "discard", run: (s, u, f) => useOp(s, "RS-245", "WB", 5, u, f) },
  {
    name: "RS-458 ニンジャホワイト（持ち主の手札に戻る）",
    to: "hand",
    run: (s, u, f) => useNc(patch(s, OWNER, (p) => ({ ...p, power: p.power.filter((c) => !c.faceDown && c.cardId !== "TST-P") })), "RS-458", 4, u, f),
  },
  { name: "RS-007 ダイナマイトパワー（持ち主のコマンドゾーンにホールド状態で置かれる）", to: "command", run: (s, u, f) => useOp(s, "RS-007", "ET", 6, u, f) },
  { name: "XG5-016 シグナルキャノン（持ち主のパワーゾーンに送られる）", to: "power", run: (s, u, f) => useOp(s, "XG5-016", "OT", 4, u, f) },
  { name: "XG7-011 ハリケンレッド（持ち主の山札の上に戻る）", to: "deck", run: (s, u, f) => useNc(s, "XG7-011", 5, u, f) },
  {
    name: "XG5-058 ロイヤルストレートフラッシュ（ゲームから除外）",
    to: "exile",
    run: (s, u, f) => useOp(s, "XG5-058", "WB", 6, u, f, { deck: [...fillers(5, "dk").map((c) => ({ ...c, cardId: "TST-UNIT-7" })), ...deckCards(3, "rest")] }),
  },
];

// ---------------------------------------------------------------------------
// 重ねる側のカード
// ---------------------------------------------------------------------------
/** オペレーションを使って自軍ユニットに重ねるカード。そのカードがユニットでなくなったとき行く先。 */
const OP_STACKS: { id: string; cat: Cat; cost: number; cardTo: Zone }[] = [
  { id: "RK-013", cat: "MA", cost: 4, cardTo: "discard" },
  { id: "RK-079", cat: "ET", cost: 5, cardTo: "discard" },
  { id: "RK-088", cat: "DA", cost: 0, cardTo: "discard" },
  { id: "RK-173", cat: "MA", cost: 1, cardTo: "discard" },
  { id: "RM-009", cat: "ET", cost: 4, cardTo: "discard" },
  { id: "RM-011", cat: "ET", cost: 3, cardTo: "discard" },
  { id: "XG3-004", cat: "DA", cost: 3, cardTo: "discard" },
  { id: "XG3-067", cat: "OT", cost: 2, cardTo: "discard" },
  { id: "XG5-015", cat: "WB", cost: 5, cardTo: "discard" },
  { id: "RS-350", cat: "DA", cost: 0, cardTo: "power" },
  { id: "XG4-006", cat: "WB", cost: 5, cardTo: "hand" },
];

function opStack(id: string, cat: Cat, cost: number): GameState {
  const s = st(
    {
      phase: "rush",
      activePlayer: OWNER,
      player1: { deck: deckCards(8) },
      player2: { deck: deckCards(8, "e"), hand: [inst(id, "op")], command: releasedCat(cat, 1, "e"), power: powerCards(cost + 1, "epw"), battle: [inst(HOST_ID, "h")] },
    },
    EXTRA,
  );
  const r = playOp(s, OWNER, `${id}:op`, `${HOST_ID}:h`);
  if (!r.ok) throw new Error(`${id}: ${r.error}`);
  return toPlayer1(intoBattle(resolveAll(pickIf(r.state, `${HOST_ID}:h`), [`${HOST_ID}:h`]), `${HOST_ID}:h`));
}

describe("オペレーションで重ねたユニットがエリアを離れると、そのカードも離れる", () => {
  for (const c of OP_STACKS) {
    it(`${c.id}: 使うと重ねた組になる`, () => {
      const s = opStack(c.id, c.cat, c.cost);
      expect(["rush", "stacked"]).toContain(where(s, OWNER, `${c.id}:op`));
      expect(where(s, OWNER, `${HOST_ID}:h`)).toBe("battle");
    });
    for (const route of ROUTES) {
      it(`${c.id} × ${route.name}`, () => {
        const before = opStack(c.id, c.cat, c.cost);
        const s = route.run(before, `${HOST_ID}:h`);
        const unitZone = where(s, OWNER, `${HOST_ID}:h`);
        if (unitZone === "battle") {
          // 重ねたことで対象にならない（L ユニットになった等）。カードもそのまま残る。
          expect(["rush", "stacked"]).toContain(where(s, OWNER, `${c.id}:op`));
          return;
        }
        // XG3-067 は敵軍ターン中に撃破されて捨札になるとき、かわりにパワーゾーンへ。
        const expected = c.id === "XG3-067" && route.to === "discard" ? "power" : route.to;
        expect(unitZone).toBe(expected);
        expect(where(s, OWNER, `${c.id}:op`)).toBe(c.cardTo);
      });
    }
  }
});

/** ユニットを自軍 L ユニットに重ねるカード（重ねている間カードとして扱う）。 */
const UNIT_STACKS = ["RS-623", "RS-647", "RS-650", "XG1-035", "XG1-036", "XG1-040", "XG2-068", "XG3-010"];

function unitStack(id: string, hostId = "SPEC-HOST-L"): GameState {
  return st(
    { phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8) }, player2: { deck: deckCards(8, "e"), battle: [{ ...inst(hostId, "h"), stackedCards: [{ instanceId: `${id}:s`, cardId: id }] }] } },
    EXTRA,
  );
}

describe("ユニットに重ねたユニットカードは、重ねられたユニットがエリアを離れると捨札になる", () => {
  for (const id of UNIT_STACKS) {
    for (const route of ROUTES) {
      it(`${id} × ${route.name}`, () => {
        const hostId = id === "XG2-068" ? HOST_ID : "SPEC-HOST-L";
        const s = route.run(unitStack(id, hostId), `${hostId}:h`);
        const unitZone = where(s, OWNER, `${hostId}:h`);
        if (unitZone === "battle") {
          expect(where(s, OWNER, `${id}:s`)).toBe("stacked");
          return;
        }
        expect(unitZone).toBe(route.to);
        expect(where(s, OWNER, `${id}:s`)).toBe("discard");
      });
    }
  }
});

it("手段の確認: 重ねていない S ユニットはどの手段でもその行き先へ離れる", () => {
  for (const route of ROUTES) {
    const s0 = st({ phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8) }, player2: { deck: deckCards(8, "e"), battle: [inst(HOST_ID, "h")] } }, EXTRA);
    expect([route.name, where(route.run(s0, `${HOST_ID}:h`), OWNER, `${HOST_ID}:h`)]).toEqual([route.name, route.to]);
  }
});

// ---------------------------------------------------------------------------
// 「ユニットでなくなるとき、…その場に留まる（留める）」— どの離れ方でも留まるかを選べ、選ぶと場に残る
// ---------------------------------------------------------------------------
/** 留まる効果の選択が出たら受ける（コストのカード選び・確定も続けて行う）。ほかの選択は既定どおり解決する。 */
function stayFinish(stayCardId: string, unitId: string): Finish {
  return (s0) => {
    let n = settleAll(s0);
    for (let i = 0; i < 16; i++) {
      const p = n.pendingEffectChoice;
      if (!p) break;
      const before = n;
      n = settleAll(p.sourceCardId === stayCardId ? accept(n, p.validInstanceIds.includes(unitId) ? unitId : undefined) : drain(n, p.playerId, [unitId]));
      if (n === before) break;
    }
    return n;
  };
}

const fieldOf = (s: GameState, id: string) => where(s, OWNER, id);
const moved = (s: GameState, id: string) => fieldOf(s, id) !== "battle";

type Stay = { id: string; unit: () => CardInstance; p2?: () => Partial<GameState["players"]["player1"]>; check: (s: GameState) => void };
const KR_POWER = () => ({ ...inst("XG1-077", "kr"), faceDown: false });
const faceDown = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ instanceId: `TST-OP:${prefix}${i}`, cardId: "TST-OP", faceDown: true }));

const STAYS: Stay[] = [
  {
    id: "XG2-042",
    unit: () => inst("XG2-042", "u"),
    p2: () => ({ power: [KR_POWER()] }),
    check: (s) => expect(fieldOf(s, "XG1-077:kr")).toBe("discard"),
  },
  {
    id: "XP-005",
    unit: () => inst("XP-005", "u"),
    p2: () => ({ power: [KR_POWER()] }),
    check: (s) => expect(fieldOf(s, "XG1-077:kr")).toBe("discard"),
  },
  {
    id: "XG6-031",
    unit: () => inst("XG6-031", "u"),
    p2: () => ({ discard: deckCards(3, "xd") }),
    check: (s) => expect(["xd0", "xd1", "xd2"].map((x) => fieldOf(s, `TST-OP:${x}`))).toEqual(["exile", "exile", "exile"]),
  },
  {
    id: "XG7-058",
    unit: () => inst("XG7-058", "u"),
    check: (s) => expect(cardIn(s, OWNER, "XG7-058:u")?.commandHeld).toBe(true),
  },
  {
    id: "RK-277",
    unit: () => ({ ...inst("RK-277", "u"), stackedCards: faceDown(4, "fd") }),
    check: (s) => expect(cardIn(s, OWNER, "RK-277:u")?.stackedCards?.length).toBe(3),
  },
  {
    id: "SK-004",
    unit: () => ({ ...inst("SK-004", "u"), stackedCards: faceDown(4, "fd") }),
    check: (s) => expect(cardIn(s, OWNER, "SK-004:u")?.stackedCards?.length).toBe(3),
  },
];

function stayBoard(c: Stay): GameState {
  return st({ phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8) }, player2: { deck: deckCards(8, "e"), ...(c.p2?.() ?? {}), battle: [c.unit()] } }, EXTRA);
}

describe("「ユニットでなくなるとき…その場に留まる」は、どの離れ方でも留まれる", () => {
  for (const c of STAYS) {
    const unitId = c.unit().instanceId;
    let reached = 0;
    for (const route of ROUTES) {
      it(`${c.id} × ${route.name}`, () => {
        // 見送ると、その離れ方の行き先へ離れる（対象にならない離れ方は場に残る）。
        const gone = route.run(stayBoard(c), unitId);
        const stayed = route.run(stayBoard(c), unitId, stayFinish(c.id, unitId));
        if (!moved(gone, unitId) && fieldOf(stayed, unitId) === "battle" && !stayed.log.some((l) => l.includes(c.id))) return; // 対象にならない
        reached++;
        expect(fieldOf(stayed, unitId)).toBe("battle");
        c.check(stayed);
      });
    }
    it(`${c.id}: 少なくとも4通りの離れ方で確かめている`, () => expect(reached).toBeGreaterThanOrEqual(4));
  }
});

it("RK-250 サバイブ: 重ねたユニットはどの離れ方でもサバイブを捨札にしてその場に留まる", () => {
  let reached = 0;
  for (const route of ROUTES) {
    const s = route.run(opStack("RK-250", "WB", 5), `${HOST_ID}:h`, stayFinish("RK-250", `${HOST_ID}:h`));
    if (!s.log.some((l) => l.includes("RK-250") && !l.includes("play_operation")) && fieldOf(s, `${HOST_ID}:h`) === "battle") continue;
    reached++;
    expect([route.name, fieldOf(s, `${HOST_ID}:h`), fieldOf(s, "RK-250:op")]).toEqual([route.name, "battle", "discard"]);
  }
  expect(reached).toBeGreaterThanOrEqual(4);
});

// ---------------------------------------------------------------------------
// 「これがユニットでなくなるとき、この下に重ねたウラ向きのカードをすべて捨札にする」等
// ---------------------------------------------------------------------------
const FACE_DOWN_DISCARD = ["RK-260", "XG2-028", "XG6-032"];

describe("下にウラ向きで重ねたカードは、これがどの離れ方でユニットでなくなっても捨札になる", () => {
  for (const id of FACE_DOWN_DISCARD) {
    let reached = 0;
    for (const route of ROUTES) {
      it(`${id} × ${route.name}`, () => {
        const s0 = st({ phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8) }, player2: { deck: deckCards(8, "e"), battle: [{ ...inst(id, "u"), stackedCards: faceDown(2, "fd") }] } }, EXTRA);
        const s = route.run(s0, `${id}:u`);
        if (!moved(s, `${id}:u`)) return;
        reached++;
        expect(fieldOf(s, `${id}:u`)).toBe(route.to);
        expect([fieldOf(s, "TST-OP:fd0"), fieldOf(s, "TST-OP:fd1")]).toEqual(["discard", "discard"]);
      });
    }
    it(`${id}: 少なくとも3通りの離れ方で確かめている`, () => expect(reached).toBeGreaterThanOrEqual(3));
  }

  let reached029 = 0;
  for (const route of ROUTES) {
    it(`XG2-029 × ${route.name}（1枚を手札に加えて、残りは捨札）`, () => {
      const s0 = st({ phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8) }, player2: { deck: deckCards(8, "e"), battle: [{ ...inst("XG2-029", "u"), stackedCards: faceDown(2, "fd") }] } }, EXTRA);
      const s = route.run(s0, "XG2-029:u");
      if (!moved(s, "XG2-029:u")) return;
      reached029++;
      expect(fieldOf(s, "XG2-029:u")).toBe(route.to);
      expect([fieldOf(s, "TST-OP:fd0"), fieldOf(s, "TST-OP:fd1")].sort()).toEqual(["discard", "hand"]);
    });
  }
  it("XG2-029: 少なくとも3通りの離れ方で確かめている", () => expect(reached029).toBeGreaterThanOrEqual(3));
});

/**
 * RS-580 絶対神ン・マ（XL・BP8000・必要パワー9+）を離す手段。ROUTES のうち3枚はン・マを選べない
 * （ガオメインバスター: Sユニットだけ／シグナルキャノン: BP6000以下／ハリケンレッド: 並び順4以下の必要パワー）ので、
 * ン・マを選べるカードに置き換えて7通りとも確かめる（2026-12-17 ユーザー指定:
 * 「効果で撃破はファイナルカメンアタックフォームライド、パワーは圧縮冷凍、山札の上は疾風流超忍法」）。
 * 山札の上は、ラッシュされたン・マに疾風流超忍法（RS-026・RS-247）を使って確かめる。
 */
const NMA_ROUTES: Route[] = ROUTES.map((r) =>
  r.name.startsWith("RS-245")
    ? { name: "XP-021 ファイナルカメンアタックフォームライド（効果で撃破されて捨札）", to: "discard", run: (s, u, f) => useOp(s, "XP-021", "OT", 25, u, f) }
    : r.name.startsWith("XG5-016")
      ? { name: "RS-024 圧縮冷凍（持ち主のパワーゾーンに送られる）", to: "power", run: (s, u, f) => useOp(s, "RS-024", "OT", 6, u, f) }
      : r,
).filter((r) => r.to !== "deck"); // 山札の上はラッシュしたときの疾風流超忍法で確かめる（下）

/** player1 が instanceId をラッシュし、相手の反応（カウンター）を待つところで止める。 */
function rushUntilReaction(s: GameState, instanceId: string): GameState {
  const a = (legal(s) as unknown as Record<string, unknown>[]).find(
    (x) => x.type === "initiate_command_payment" && x.kind === "category_use" && x.playerId === "player1" && x.sourceInstanceId === instanceId,
  );
  if (!a) throw new Error("no_rush_action");
  let r = tryAct(s, a as unknown as GameAction);
  for (let i = 0; i < 6 && r.ok && r.state.pendingCommandPayment?.playerId === "player1"; i += 1) {
    const p = r.state.pendingCommandPayment;
    r = tryAct(r.state, { type: "resolve_command_payment", playerId: "player1", commandInstanceIds: p.validInstanceIds.slice(0, p.totalNeeded) });
  }
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** ン・マの※のログ行。 */
const hungerLog = (s: GameState) => s.log.filter((l) => l.includes("hunger_cease_shuffle")).map((l) => formatGameLog(l, s.definitions));

describe("RS-580 絶対神ン・マ: どの離れ方でユニットでなくなっても、両者の捨札を山札に戻す", () => {
  for (const route of NMA_ROUTES) {
    it(`RS-580 × ${route.name}`, () => {
      const s0 = st(
        { phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8), discard: deckCards(2, "d1") }, player2: { deck: deckCards(8, "e"), discard: deckCards(2, "d2"), battle: [inst("RS-580", "u")] } },
        EXTRA,
      );
      const s = route.run(s0, "RS-580:u");
      // 7通りとも、ン・マは行き先のゾーンへ移る（黙って飛ばさない）。
      expect(where(s, OWNER, "RS-580:u")).toBe(route.to);
      expect(["TST-OP:d10", "TST-OP:d11"].map((x) => where(s, "player1", x))).toEqual(["deck", "deck"]);
      expect(["TST-OP:d20", "TST-OP:d21"].map((x) => where(s, "player2", x))).toEqual(["deck", "deck"]);
      // 戻してシャッフルしたことと枚数をログに出す（2026-12-17 ユーザー要望）。使ったオペレーションは後で捨札に行くので数えない。
      expect(hungerLog(s)).toEqual(["CPUの「絶対神ン・マ」の効果 → CPUの捨札2枚とあなたの捨札2枚を山札に戻してシャッフル"]);
    });
  }

  // ラッシュエリアにいるン・マも、効果で離れる5通りすべてで戻す（バトルで撃破されるのはバトルエリアだけ）。
  for (const route of NMA_ROUTES.filter((r) => !r.name.startsWith("バトルで"))) {
    it(`RS-580（ラッシュエリア） × ${route.name}`, () => {
      const s0 = st(
        { phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8), discard: deckCards(2, "d1") }, player2: { deck: deckCards(8, "e"), discard: deckCards(2, "d2"), rush: [inst("RS-580", "u")] } },
        EXTRA,
      );
      const s = route.run(s0, "RS-580:u");
      expect(where(s, OWNER, "RS-580:u")).toBe(route.to);
      expect(["TST-OP:d10", "TST-OP:d11"].map((x) => where(s, "player1", x))).toEqual(["deck", "deck"]);
      expect(["TST-OP:d20", "TST-OP:d21"].map((x) => where(s, "player2", x))).toEqual(["deck", "deck"]);
      expect(hungerLog(s)).toEqual(["CPUの「絶対神ン・マ」の効果 → CPUの捨札2枚とあなたの捨札2枚を山札に戻してシャッフル"]);
    });
  }

  for (const ninpo of ["RS-026", "RS-247"]) {
    it(`RS-580 × ${ninpo} 疾風流超忍法（ラッシュされたン・マが持ち主の山札の上に戻る）`, () => {
      const s0 = st(
        {
          phase: "rush",
          activePlayer: "player1",
          player1: { hand: [inst("RS-580", "nm")], rush: [inst("RS-216", "exos")], command: releasedCat("DA", 1), power: powerCards(9), deck: deckCards(1), discard: deckCards(2, "d1") },
          player2: { hand: [inst(ninpo, "ctr")], command: releasedCat("MA", 1, "m"), power: powerCards(3, "p2pw"), deck: deckCards(1, "e"), discard: deckCards(2, "d2") },
        },
        EXTRA,
      );
      // 追加条件でエグゾスを捨札にしてン・マをラッシュする（山札1枚なので束分けは起きない）。
      let s = rushUntilReaction(s0, "RS-580:nm");
      expect(where(s, "player1", "RS-580:nm")).toBe("rush");
      expect(canUse(s, "player2", `${ninpo}:ctr`)).toBe(true);
      s = resolveAll(payAndUse(s, "player2", `${ninpo}:ctr`), ["RS-580:nm"]);
      expect(where(s, "player1", "RS-580:nm")).toBe("deck");
      // 自分の捨札（2枚＋追加条件のエグゾス）と相手の捨札が山札に戻る。カウンターは使うときに捨札に置く（rules/operationCounters.ts
      // discardHandCounter）ので、使った疾風流超忍法も相手の捨札として山札に戻る。
      expect(["TST-OP:d10", "TST-OP:d11", "RS-216:exos"].map((x) => where(s, "player1", x))).toEqual(["deck", "deck", "deck"]);
      expect(["TST-OP:d20", "TST-OP:d21", `${ninpo}:ctr`].map((x) => where(s, "player2", x))).toEqual(["deck", "deck", "deck"]);
      expect(hungerLog(s)).toEqual(["あなたの「絶対神ン・マ」の効果 → あなたの捨札3枚とCPUの捨札3枚を山札に戻してシャッフル"]);
    });
  }
});
