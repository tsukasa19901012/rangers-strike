/**
 * 過去の修正の見直し（2026-12-24）で見つけて直したカードの確認。同じ原因を全カードで見張るのは sweep/allTriggersRest.*・
 * sweep/droppedUnitsTurnRest・sweep/rushMaterialPlaceAllCards。ここは、見つけた場面そのものを1つずつ確かめる。
 */
import { describe, expect, it } from "vitest";
import { act, legal } from "./RK1-001-021.helpers";
import type { GameState } from "../types/game";
import {
  PLAIN_VEHICLE,
  accept,
  attackedInEnemyTurn,
  bpOf,
  canStartRush,
  canSkip,
  cardIn,
  choiceIds,
  confirm,
  deckCards,
  enemyBoard,
  expectChoiceFrom,
  inst,
  ncEnter,
  nextPhase,
  p1Battle,
  pick,
  playOp,
  powerCards,
  rcRideOff,
  released,
  releasedCat,
  resolveAll,
  sUnit,
  settle,
  skip,
  st,
  strike,
  zoneOf,
} from "./RK16-316-335.helpers";

type P = Partial<GameState["players"]["player1"]>;
const EXTRA = [PLAIN_VEHICLE, sUnit("SPEC-C1", { bp: 1000, powerCost: 1 }), sUnit("SPEC-C3", { bp: 1000, powerCost: 3 }), sUnit("SPEC-DRAGON", { bp: 1000, powerCost: 1, features: ["ドラゴン"] })];
const board = (p1: P = {}, p2: P = {}) => p1Battle(p1, p2, EXTRA);
const rushPhase = (p1: P = {}, p2: P = {}) => st({ phase: "rush", player1: { deck: deckCards(5), ...p1 }, player2: { deck: deckCards(8, "e"), ...p2 } }, EXTRA);
/** 相手（player2）が RS-027 ダイノガッツを使える手札とコマンド。 */
const GUTS: P = { hand: [inst("RS-027", "guts")], command: releasedCat("WB", 2), deck: deckCards(8, "e") };
/** XG2-042 ディケイドCF の※「その場に留まる」に使う、オモテ向きの「仮面ライダー」のパワー。 */
const stayPower = ["a", "b"].map((k) => ({ ...inst("XG1-077", k), faceDown: false }));
const canUseGuts = (s: GameState) => legal(s).some((a) => a.playerId === "player2" && JSON.stringify(a).includes("RS-027:guts"));

describe("ゼクトマイザーで出した相手のユニットの「出たとき」のあとも、使った側のターンが続く", () => {
  const zecto = (id: string) => confirm(settle(playOp(rushPhase({ hand: [inst("RK-087", "zm")], command: releasedCat("OT", 1), power: powerCards(3) }, { rush: [inst(id, "x")] }), "player1", "RK-087:zm").state));

  for (const id of ["RS-115", "RK-142", "RK-143", "RK-157", "RK-099", "RK-278", "RM-034", "XG4-069", "XG5-060"]) {
    it(`${id} を出したあと、自分のラッシュフェイズのままで、次は自分のバトルフェイズになる`, () => {
      let s = resolveAll(zecto(id));
      if (s.pendingEffectChoice) s = resolveAll(skip(s));
      expect(s.phase).toBe("rush");
      expect(s.activePlayer).toBe("player1");
      const next = nextPhase(s);
      expect(next.phase).toBe("battle");
      expect(next.activePlayer).toBe("player1");
    });
  }
});

describe("プラズマエネルギーでストライクしたユニットを撃破したあとも、ストライクした側のターンが続く", () => {
  it("RS-303 タイムファイヤーの「かわりに捨札にしてもよい」を選んでも選ばなくても、ストライクした側のバトルフェイズのまま", () => {
    const s0 = board(
      { battle: [inst("RS-303", "me"), ...[0, 1, 2, 3].map((i) => inst("RK-090", `c${i}`))] },
      { operation: [inst("RS-067", "pl")], power: powerCards(3) },
    );
    const asked = settle(act(strike(s0, "RS-303:me"), { type: "use_plasma_energy", playerId: "player2" }));
    expectChoiceFrom(asked, "player1", "RS-303");
    for (const s of [resolveAll(skip(asked)), resolveAll(pick(asked, "RK-090:c0"))]) {
      expect(s.pendingEffectChoice).toBeUndefined();
      expect(s.phase).toBe("battle");
      expect(s.activePlayer).toBe("player1");
    }
  });
});

describe("コマンドゾーンに置く効果でも、相手は「場を離れるとき」の効果を使える", () => {
  it("RK-319【イクサ・ジャッジメント】: 相手はダイノガッツで留まれる", () => {
    const s0 = board({ rush: [inst("RK-319", "bm"), inst("SPEC-VEHICLE", "v")] }, { battle: [inst("RK-332", "r1"), inst("SPEC-DRAGON", "d")], ...GUTS });
    const s = rcRideOff(s0, "RK-319:bm", "SPEC-VEHICLE:v");
    expect(bpOf(s, "player2", "RK-332:r1")).not.toBe(1000);
    const picked = s.pendingEffectChoice?.sourceCardId === "RK-319" ? pick(s, "RK-332:r1") : s;
    expect(canUseGuts(picked)).toBe(true);
  });

  it("RK-320【ファイナルライジングブラスト】: 選ばれたディケイドCF は、パワーのカードを捨札にして留まれる", () => {
    let s = enemyBoard({ battle: [inst("RK-320", "ri")], power: powerCards(4) }, { battle: [inst("TST-UNIT-0", "s1"), inst("TST-UNIT-0", "s2")], rush: [inst("XG2-042", "t")], power: stayPower }, EXTRA);
    s = settle(strike(settle(strike(s, "TST-UNIT-0:s1", "player2")), "TST-UNIT-0:s2", "player2"));
    s = pick(accept(s), "XG2-042:t");
    expectChoiceFrom(s, "player2", "XG2-042");
  });

  /** RS-690【スペードアーツ】: 相手のバトルエリアとラッシュエリアから、同じ BP の S ユニットを1体ずつ。 */
  const spade = (p2: P) => ncEnter("RS-690:me", 1, {}, { deck: deckCards(8, "e"), ...p2 }, EXTRA);
  it("RS-690【スペードアーツ】: 選ばれたディケイドCF は、パワーのカードを捨札にして留まれる", () => {
    let s = spade({ battle: [inst("XG2-042", "b")], rush: [inst("XG2-042", "r")], power: stayPower });
    expectChoiceFrom(s, "player1", "RS-690");
    s = pick(pick(s, "XG2-042:b"), "XG2-042:r");
    expectChoiceFrom(s, "player2", "XG2-042");
  });

  it("RS-690【スペードアーツ】: 留まる効果がなければ、2体とも持ち主のコマンドゾーンにホールド状態で置かれる", () => {
    const s = resolveAll(pick(pick(spade({ battle: [inst("SPEC-C1", "b")], rush: [inst("SPEC-C3", "r")] }), "SPEC-C1:b"), "SPEC-C3:r"));
    for (const id of ["SPEC-C1:b", "SPEC-C3:r"]) {
      expect(zoneOf(s, "player2", id)).toBe("command");
      expect(cardIn(s, "player2", id)?.commandHeld).toBe(true);
    }
  });
});

describe("追加条件の「自軍「X」」は、場にいるカードだけ数える", () => {
  const CASES: Array<[string, string, string]> = [["RM-023", "スクーパー", "RM-024"], ["XG6-011", "タイタンボーイ", "XG6-012"]];
  for (const [id, name, partner] of CASES) {
    const s = (p1: P) => rushPhase({ hand: [inst(id, "me")], command: [...releasedCat("OT", 1), ...releasedCat("ET", 1), ...releasedCat("MA", 1)], power: powerCards(8), ...p1 });
    it(`${id} ${name}: 場にいればラッシュできる`, () => {
      expect(canStartRush(s({ rush: [inst(partner, "x")] }), "player1", `${id}:me`)).toBe(true);
      expect(canStartRush(s({ battle: [inst(partner, "x")] }), "player1", `${id}:me`)).toBe(true);
    });
    it(`${id} ${name}: コマンドゾーン・パワーゾーンにあるだけではラッシュできない`, () => {
      expect(canStartRush(s({ command: [...releasedCat("OT", 1), ...releasedCat("ET", 1), released(partner, "x")] }), "player1", `${id}:me`)).toBe(false);
      expect(canStartRush(s({ power: [...powerCards(8), { ...inst(partner, "x"), faceDown: false }] }), "player1", `${id}:me`)).toBe(false);
    });
  }
});

describe("ミラーワールドで選べない相手は、候補に出ない", () => {
  it("XG4-045 ゴセイピンク【スカイックショット】: 払うコマンドがなければ選べない", () => {
    const mirror = { ...inst("RK-016", "mw"), stackedCards: [inst("SPEC-C1", "under")] };
    const s = ncEnter("XG4-045:me", 4, {}, { battle: [inst("SPEC-C1", "a"), inst("SPEC-C3", "b")], operation: [mirror] }, EXTRA);
    expectChoiceFrom(s, "player1", "XG4-045");
    const offered = legal(s).flatMap((a) => (a.type === "resolve_effect_choice" ? [a.instanceId] : []));
    expect(offered).toContain("SPEC-C3:b");
    expect(offered).not.toContain("SPEC-C1:a");
  });
});

describe("ブレイカーを持つ敵軍ユニットは、場を離れたユニットの効果の候補にも出ない", () => {
  it("RS-626 ギャラクシーメガ【メガシールド】: XG6-035 は選べない", () => {
    const s = attackedInEnemyTurn({ battle: [inst("RS-626", "me")] }, "RS-626:me", {
      battle: [inst("TST-UNIT-7", "atk"), inst("XG6-035", "br"), inst("SPEC-C3", "n")],
    }, "TST-UNIT-7:atk", EXTRA);
    expectChoiceFrom(s, "player1", "RS-626");
    expect(choiceIds(s)).toContain("SPEC-C3:n");
    expect(choiceIds(s)).not.toContain("XG6-035:br");
  });
});

describe("公式Q&Aどおりなので直していないもの", () => {
  it("RK-050 裁鬼: 数字は、相手の「アタックされたとき」（XG5-056【捨て身の一撃】）のあとに選ぶ（出典: grnrngr/faq-card-1 RS-018「相手が…発動するかしないかを選んだ後で、バトルを行うときに…宣言する」）", () => {
    let s = ncEnter("RK-050:me", 2, {}, { battle: [inst("XG5-056", "d")] }, EXTRA);
    const a = legal(s).find((x) => x.type === "battle" && JSON.stringify(x).includes("XG5-056:d"))!;
    expect(a).toBeDefined();
    s = settle(act(s, a));
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG5-056");
    s = settle(skip(s));
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RK-050");
    expect(choiceIds(s)).toContain("bp");
    expect(canSkip(s)).toBe(false);
  });
});

describe("チェイスを持つユニットが2体まとめて離れるとき、1体ずつ聞いてから両方が離れる（2026-12-24: 1体目に答えると2体目が場に残った）", () => {
  const black = (k: string) => [inst("RS-488", `v${k}`), { ...inst("XG3-046", k), mountedOnInstanceId: `RS-488:v${k}` }];
  const spare = [inst("RS-488", "s1"), inst("RS-488", "s2")];
  const passAll = (s0: GameState) => {
    let s = settle(s0);
    const asked: string[] = [];
    for (let i = 0; i < 6; i++) {
      if (s.pendingChase) {
        asked.push(s.pendingChase.chaserInstanceId);
        s = settle(act(s, { type: "pass_chase", playerId: "player2" }));
      } else if (s.pendingEffectChoice && canSkip(s)) s = settle(skip(s));
    }
    return { s, asked: asked.sort() };
  };

  it("XG5-065 タイムベント（すべて撃破）・RS-302 Vレックス（すべてパワーゾーンに送る）", () => {
    const enemy: P = { battle: black("a"), rush: [...black("b"), ...spare] };
    const time = passAll(playOp(rushPhase({ hand: [inst("XG5-065", "t")], command: releasedCat("WB", 1), power: powerCards(8) }, enemy), "player1", "XG5-065:t").state);
    expect(time.asked).toEqual(["XG3-046:a", "XG3-046:b"]);
    expect(["a", "b"].map((k) => zoneOf(time.s, "player2", `XG3-046:${k}`))).toEqual(["discard", "discard"]);
    const start = rushPhase({ hand: [inst("RS-302", "r")], command: releasedCat("OT", 1), power: powerCards(6) }, enemy);
    const rush = legal(start).find((a) => JSON.stringify(a).includes("RS-302:r"))!;
    let rushed = act(start, rush);
    const pay = legal(rushed).find((a) => a.type === "resolve_command_payment");
    if (pay) rushed = act(rushed, pay);
    const rex = passAll(rushed);
    expect(rex.asked).toEqual(["XG3-046:a", "XG3-046:b"]);
    expect(["a", "b"].map((k) => zoneOf(rex.s, "player2", `XG3-046:${k}`))).toEqual(["power", "power"]);
  });
});
