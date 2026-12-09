/**
 * RK-016 ミラーワールド（「相手は自分自身のコマンドを1つホールドしなければ、このユニットを選べない」）を、選択の窓を開かずに対象を
 * 決める効果にも効かせる（ユーザー指示 2026-12-09）。カード別の確認。全カードの確認は sweep/mirrorWorldProtectsAllCards.test.ts。
 *
 * - 使うときに対象を決めるオペレーション（effects/resolveOperation.ts・DSL の choose）: 払えない相手のユニットは対象の候補に出ない
 *   （候補が無ければ空撃ち）。払えるなら選んだときにホールドする（core/applyAction.ts play_operation）。
 * - RS-658 デカグリーンSWAT【突入】「2体まで選び」: 「すべて出す」（RS-049 ピットインダイブ）と分け、選ぶ効果として扱う。
 * - SX-006 仮面ライダーG電王「可能な限りすべて選び」: 選ぶので払う（ユーザー決定 2026-12-09。払えるうちは払って選ぶ）。
 * 盤面: mirror＝能力 6 つ（必ず払えない）、affordable＝能力 1 つ（リリース状態のコマンド 1 つで払える）。sweep/laterRestrictionBoards.ts。
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../types/game";
import { getLegalActions } from "../core/legalActions";
import { allFieldCards, allOperations, checkEnterBattle, checkOnRush, checkOperation, type DriveResult, type Tweak } from "../sweep/effectBoard";
import { mirrorWorldAffordableBoard, mirrorWorldBoard } from "../sweep/laterRestrictionBoards";

const defs = [...allFieldCards, ...allOperations];
const def = (id: string) => defs.find((d) => d.id === id)!;
const held = (s: GameState) => s.players.player1.command.filter((c) => c.commandHeld).length;
const enemyField = (s: GameState) => new Set([...s.players.player2.rush, ...s.players.player2.battle].map((c) => c.instanceId));
const cardIds = (ids: string[]) => ids.map((id) => id.split("~")[0]).sort();
const movedEnemies = (r: DriveResult) => {
  const after = enemyField(r.state!);
  return [...enemyField(r.start!)].filter((id) => !after.has(id));
};
/** 開始の盤面で、相手のユニットを対象にしたオペレーションの手（支払いの開始・使用）。 */
const enemyTargetActions = (s: GameState) => {
  const enemy = enemyField(s);
  return getLegalActions(s).filter((a) => "targetInstanceId" in a && typeof a.targetInstanceId === "string" && enemy.has(a.targetInstanceId));
};

const OPERATIONS: Array<[string, string]> = [
  ["RS-007", "ダイナマイトパワー"],
  ["RS-009", "パワーバズーカ"],
  ["RS-024", "コンプレッションフリーズ"],
  ["RS-028", "ジャッジメント"],
  ["RS-125", "アニマルハート"],
  ["RS-245", "ガオメインバスター"],
  ["RS-250", "ジャッジメント"],
  ["RS-252", "バイモーションバスター"],
];

describe("使うときに対象を決めるオペレーション", () => {
  for (const [id, name] of OPERATIONS) {
    describe(`${id} ${name}`, () => {
      const run = (tweak?: Tweak) => checkOperation(def(id), "first", undefined, tweak);
      it("払えない相手のユニットは対象に出ず、使っても動かない（空撃ちか、ほかの対象）", () => {
        const r = run(mirrorWorldBoard);
        expect(r.kind).not.toBe("error");
        expect(r.kind).not.toBe("not-offered");
        expect(enemyTargetActions(r.start!)).toEqual([]);
        expect(movedEnemies(r)).toEqual([]);
      });
      it("払えるなら対象に出て、選ぶとコマンドを1つホールドする", () => {
        const base = run();
        const r = run(mirrorWorldAffordableBoard);
        expect(enemyTargetActions(r.start!).length).toBeGreaterThan(0);
        // 同じ対象を動かす（インスタンスIDの通し番号は盤面ごとに違うのでカードIDで比べる）。動かしたならホールドが1つ増える。
        expect(cardIds(movedEnemies(r))).toEqual(cardIds(movedEnemies(base)));
        if (movedEnemies(base).length > 0) expect(held(r.state!)).toBe(held(base.state!) + 1);
      });
    });
  }
});

describe("RS-658 デカグリーンSWAT【突入】（2体まで選びバトルエリアに出してもよい）", () => {
  const run = (tweak?: Tweak) => checkEnterBattle(def("RS-658"), "first", undefined, tweak);
  const enemyBattleCards = (s: GameState) => s.players.player2.battle.map((c) => c.cardId).sort();
  it("払えないラッシュエリアのユニットは選べず、出さない", () => {
    const r = run(mirrorWorldBoard);
    expect(r.kind).not.toBe("error");
    expect(r.state!.players.player2.rush.map((c) => c.cardId)).toEqual(r.start!.players.player2.rush.map((c) => c.cardId));
  });
  it("払えるなら2体まで選んで出し、1体ごとにホールドする", () => {
    const base = run();
    const r = run(mirrorWorldAffordableBoard);
    expect(enemyBattleCards(r.state!)).toEqual(enemyBattleCards(base.state!));
    const sent = base.state!.players.player2.battle.length - base.start!.players.player2.battle.length;
    expect(sent).toBe(2);
    expect(held(r.state!)).toBe(held(base.state!) + sent);
  });
});

describe("SX-006 仮面ライダーG電王【時間警察の使者】（可能な限りすべて選び、捨札にする）", () => {
  const run = (tweak?: Tweak) => checkOnRush(def("SX-006"), "first", undefined, tweak);
  it("払えない敵軍ユニットは選べず、残る", () => {
    const r = run(mirrorWorldBoard);
    expect(r.kind).not.toBe("error");
    expect(movedEnemies(r)).toEqual([]);
  });
  it("払えるなら1体ごとにホールドして選び、捨札にする", () => {
    const base = run();
    const r = run(mirrorWorldAffordableBoard);
    const discarded = movedEnemies(base);
    expect(discarded.length).toBeGreaterThan(1);
    expect(cardIds(movedEnemies(r))).toEqual(cardIds(discarded));
    expect(held(r.state!)).toBe(held(base.state!) + discarded.length);
  });
});
