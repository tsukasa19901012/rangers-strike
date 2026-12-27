/**
 * 追加条件（コスト）で場のユニットを捨札にしたときも「ユニットでなくなるとき／なくなったとき」の効果が出る。
 *
 * 2026-12-17 X の報告（rensto-debug ?s=AVtGJxit）「ンマをラーデウスの追加条件にした時に山札が戻らない」:
 * RS-203 大帝ラー・デウスの追加条件で RS-580 絶対神ン・マを捨札にしても、ン・マの※「これがユニットでなくなるとき、
 * 自分も相手も自分自身の捨札をすべて山札に戻してシャッフルする。」が出なかった。
 * 原因: 追加条件の支払い（rules/zord.ts など）はカードを場から捨札へ直接移すだけで、「ユニットでなくなった」ことを伝えていなかった。
 * ユーザー裁定（2026-12-15）「ユニットで無くなるのはエリアを離れる時全てを指す。」のとおり、コストの支払いもエリアを離れる動きに含める。
 * 直した場所（rules/fieldLeaveQueue.ts emitMaterialsLeftField）: 手札からのラッシュ・効果のラッシュ（合体を含む）・キャストオフ・
 * 常駐の置き換え・アブダクション（素材の支払い）。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import { choiceIds, deckCards, inst, pick, playOp, powerCards, released, releasedCat, resolveAll, rushVia, st, zoneOf } from "./RS8-560-581.helpers";
import { held } from "./PROMO1-PK-SK.helpers";
import { operationPaid } from "../testing/fixtures";
import { formatGameLog } from "../log/formatLog";
import { collectZordMaterials } from "../rules/zord";

/** ン・マの※のログ（2026-12-17 ユーザー要望「互いの捨て札が山札に戻してシャッフルされるのをログに出して」）。 */
const hungerLines = (s: GameState) =>
  s.log.filter((l) => l.includes("hunger_cease_shuffle")).map((l) => formatGameLog(l, s.definitions));
const HUNGER_1_1 = "あなたの「絶対神ン・マ」の効果 → あなたの捨札1枚とCPUの捨札1枚を山札に戻してシャッフル";

type P1 = Partial<GameState["players"]["player1"]>;
const faceDown = (n: number, prefix: string): CardInstance[] =>
  Array.from({ length: n }, (_, i) => ({ instanceId: `TST-OP:${prefix}${i}`, cardId: "TST-OP", faceDown: true }));

/** RS-203 大帝ラー・デウス（5+・追加条件: 自軍ユニット1体を捨札にする）を手札から出し、material を素材にする。 */
const deusFromHand = (material: CardInstance, p1: P1 = {}, p2: P1 = {}) => {
  const s = st({
    phase: "rush",
    player1: { hand: [inst("RS-203", "d")], rush: [material], command: releasedCat("DA", 1), power: powerCards(5), deck: deckCards(3), ...p1 },
    player2: { deck: deckCards(3, "e"), ...p2 },
  });
  const r = rushVia(s, "player1", "RS-203:d");
  expect(r.ok, r.error).toBe(true);
  return resolveAll(r.state, [material.instanceId]);
};

describe("RS-580 絶対神ン・マを追加条件で捨札にしたとき、※で両者の捨札が山札に戻る（2026-12-17 報告 ?s=AVtGJxit）", () => {
  it("手札からのラッシュ: ラー・デウスの追加条件でン・マを捨札にすると、自分も相手も捨札を山札に戻す（ン・マ自身はその後で捨札）", () => {
    const s = deusFromHand(inst("RS-580", "nm"), { discard: [inst("TST-UNIT-0", "a")] }, { discard: [inst("TST-UNIT-0", "c")] });
    expect(zoneOf(s, "player1", "RS-203:d")).toBe("rush");
    expect(zoneOf(s, "player1", "RS-580:nm")).toBe("discard");
    expect(zoneOf(s, "player1", "TST-UNIT-0:a")).toBe("deck");
    expect(zoneOf(s, "player2", "TST-UNIT-0:c")).toBe("deck");
    expect(s.players.player1.discard.map((c) => c.instanceId)).toEqual(["RS-580:nm"]);    expect(hungerLines(s)).toEqual([HUNGER_1_1]);
  });

  it("効果のラッシュ: ランドバルカン（RS-005）でコマンドゾーンのラー・デウスを出し、追加条件でン・マを捨札にしても戻る", () => {
    const s0 = st({
      phase: "rush",
      player1: {
        hand: [inst("RS-005", "op")],
        power: powerCards(5),
        command: [held("TST-OP-ET", "pay"), released("RS-203", "d")],
        rush: [inst("RS-580", "nm")],
        discard: [inst("TST-UNIT-0", "a")],
        deck: deckCards(3),
      },
      player2: { deck: deckCards(3, "e"), discard: [inst("TST-UNIT-0", "c")] },
    });
    const r = playOp(operationPaid(s0), "player1", "RS-005:op");
    expect(r.ok, r.error).toBe(true);
    let s = r.state;
    if (choiceIds(s).includes("RS-203:d")) s = pick(s, "RS-203:d");
    s = resolveAll(s, ["RS-580:nm"]);
    expect(zoneOf(s, "player1", "RS-203:d")).toBe("rush");
    expect(zoneOf(s, "player1", "RS-580:nm")).toBe("discard");
    expect(zoneOf(s, "player1", "TST-UNIT-0:a")).toBe("deck");
    expect(zoneOf(s, "player2", "TST-UNIT-0:c")).toBe("deck");
    // 使ったランドバルカンも捨札にあるので、自分の捨札は2枚戻る。
    expect(zoneOf(s, "player1", "RS-005:op")).toBe("deck");
    expect(hungerLines(s)).toEqual(["あなたの「絶対神ン・マ」の効果 → あなたの捨札2枚とCPUの捨札1枚を山札に戻してシャッフル"]);
  });

  it("ン・マ以外を素材にしたときは捨札は戻らない（素材にしたユニットの※だけが出る）", () => {
    const s = deusFromHand(inst("TST-UNIT-0", "m"), { rush: [inst("TST-UNIT-0", "m"), inst("RS-580", "nm")], discard: [inst("TST-UNIT-0", "a")] }, { discard: [inst("TST-UNIT-0", "c")] });
    expect(zoneOf(s, "player1", "TST-UNIT-0:m")).toBe("discard");
    expect(zoneOf(s, "player1", "RS-580:nm")).toBe("rush");
    expect(zoneOf(s, "player1", "TST-UNIT-0:a")).toBe("discard");
    expect(zoneOf(s, "player2", "TST-UNIT-0:c")).toBe("discard");    expect(hungerLines(s)).toEqual([]);
  });
});

describe("横展開: ほかの「ユニットでなくなるとき」のカードを追加条件で捨札にしたとき", () => {
  for (const id of ["RK-260", "XG2-028", "XG6-032"]) {
    it(`${id}: 下にウラ向きで重ねたカードも捨札になる`, () => {
      const s = deusFromHand({ ...inst(id, "u"), stackedCards: faceDown(2, "fd") });
      expect(zoneOf(s, "player1", `${id}:u`)).toBe("discard");
      expect([zoneOf(s, "player1", "TST-OP:fd0"), zoneOf(s, "player1", "TST-OP:fd1")]).toEqual(["discard", "discard"]);
    });
  }

  it("XG2-029: 下にウラ向きで重ねたカードのうち1枚を手札に加え、残りは捨札", () => {
    const s = deusFromHand({ ...inst("XG2-029", "u"), stackedCards: faceDown(2, "fd") });
    expect(zoneOf(s, "player1", "XG2-029:u")).toBe("discard");
    expect([zoneOf(s, "player1", "TST-OP:fd0"), zoneOf(s, "player1", "TST-OP:fd1")].sort()).toEqual(["discard", "hand"]);
  });

  it("ユニットに重ねたユニットカード（RS-623）: 重ねられたユニットを素材にすると、重ねたカードも捨札になる", () => {
    const s = deusFromHand({ ...inst("TST-UNIT-7", "h"), stackedCards: [inst("RS-623", "s")] });
    expect(zoneOf(s, "player1", "TST-UNIT-7:h")).toBe("discard");
    expect(zoneOf(s, "player1", "RS-623:s")).toBe("discard");
  });
});

describe("RS-580 絶対神ン・マを素材にできるカードの洗い出し（2026-12-17 網羅テスト）", () => {
  it("追加条件でン・マを捨札・送る素材にできるのは大帝ラー・デウス（RS-203）だけ — 置き換え・キャストオフ・人身略取・効果の合体では素材にならない", () => {
    const s = st({ phase: "rush", player1: { rush: [inst("RS-580", "nm")], deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } });
    const takers = Object.values(s.definitions)
      .filter((d) => d.type === "unit" && d.id !== "RS-580")
      .filter((d) => collectZordMaterials(s.players.player1, s.definitions, d.id, `${d.id}:x`).some((c) => c.instanceId === "RS-580:nm"))
      .map((d) => d.id);
    expect(takers).toEqual(["RS-203"]);
    // RS-322 ベン・G【人身略取】は手札の「追加条件を持つMユニット」が要る。ラー・デウスは S なので使えない。
    expect(s.definitions["RS-203"]!.size).toBe("S");
    // 置き換えの常駐（ライダーパス・超変身・オルタフォース）は特徴「電王」「クウガ」「アギト」等のカードが要る。ラー・デウスは持たない。
    expect(s.definitions["RS-203"]!.features).toEqual(["皇帝"]);
  });
});
