/**
 * 1つの処理の中で「離れて戻った」「置かれてすぐ離れた」カードも、離れた・置かれた・出たと数える（rules/zoneTransits.ts）。
 *
 * 2026-12-23 の RS-173 × RS-363 の報告（returnedCommandReplaced.test.ts）を、コマンドゾーン以外（捨札・パワーゾーン・バトルエリア）に広げて確かめたもの。
 * どれも前後の盤面だけを比べると、途中の動きが見えない。
 * 公式 Q&A（grnrngr/faq-rider-2 RK-169）「すべてのカード操作は、同時に複数枚に対して行う場合でも、1枚ごとに実行しているものとして扱います。」
 */
import { describe, expect, it } from "vitest";
import { act, canEnter, canSkip, choiceIds, deckCards, enter, inst, passEntry, powerCards, releasedCat, rushFromHand, rushVia, sUnit, settle, st, toPhase, useCard, zoneIds, zoneOf } from "./RK1-001-021.helpers";
import type { CardInstance, GameState } from "../types/game";

type P = Partial<GameState["players"]["player1"]>;
const source = (s: GameState) => s.pendingEffectChoice?.sourceCardId;
const riding = (vehicle: CardInstance, rider: CardInstance) => [vehicle, { ...rider, mountedOnInstanceId: vehicle.instanceId }];
const pick = (s: GameState, instanceId: string, playerId: "player1" | "player2" = "player1") => act(s, { type: "resolve_effect_choice", playerId, instanceId });
const skip = (s: GameState) => act(s, { type: "skip_effect_choice", playerId: s.pendingEffectChoice!.playerId });
/** 開く選択の出どころを、見送りながら（見送れなければ先頭を選びながら）最後まで並べる。 */
function sources(s: GameState): string[] {
  const out: string[] = [];
  for (let i = 0; i < 20 && s.pendingEffectChoice; i++) {
    out.push(s.pendingEffectChoice.sourceCardId);
    s = canSkip(s) ? skip(s) : pick(s, choiceIds(s)[0]!, s.pendingEffectChoice.playerId);
  }
  return out;
}

const WB_BAT = "RK-157";

describe("バトルエリアに出てすぐ離れたユニットも「バトルエリアに出た」と数える（RK-157 バットイマジンの※）", () => {
  const board = (p1: P = {}, p2: P = {}, bat: CardInstance = inst(WB_BAT, "bat"), extra = [] as ReturnType<typeof sUnit>[]) =>
    st({ player1: { rush: [bat, ...(p1.rush ?? [])], deck: deckCards(6), power: powerCards(4), ...p1, ...(p1.rush ? { rush: [bat, ...p1.rush] } : {}) }, player2: { deck: deckCards(4, "e"), power: powerCards(3, "ep"), ...p2 } }, extra);

  it("RM-017 オメデトロフィー: 出たとき撃破されるユニットでも、山札の上から1枚を見て、カテゴリが同じならコマンドゾーンに置ける（出典: atwiki RM-017 Q1「出る度に発動します」・R-TIME-03）", () => {
    let s = enter(board({ operation: [inst("RM-017", "tr")], deck: [inst("RK-157", "top"), ...deckCards(4)] }), "RK-157:bat");
    expect(zoneOf(s, "player1", "RK-157:bat")).toBe("discard");
    expect(source(s)).toBe("RM-017");
    s = pick(s, "to_command");
    expect(zoneIds(settle(s), "player1", "command")).toEqual(["RK-157:top"]);
  });

  it("RM-017: 出て残るユニット1体につき1回だけ（二重に数えない）", () => {
    const s = enter(st({ player1: { rush: [inst("TST-UNIT-0", "u")], operation: [inst("RM-017", "tr")], deck: deckCards(6), power: powerCards(4) }, player2: { deck: deckCards(4, "e") } }), "TST-UNIT-0:u");
    expect(sources(s).filter((c) => c === "RM-017")).toHaveLength(1);
  });

  it("RM-017: 出たとき撃破されるユニットも1体につき1回だけ", () => {
    expect(sources(enter(board({ operation: [inst("RM-017", "tr")] }), "RK-157:bat")).filter((c) => c === "RM-017")).toHaveLength(1);
  });

  it("XG5-005 ゴーグルピンク: 敵軍Sユニットが出たとき撃破されても、これをコマンドゾーンに置ける（出典: XG5-005 ※「敵軍Sユニットがバトルエリアに出たとき」・R-TIME-03）", () => {
    let s = enter(board({}, { battle: [inst("XG5-005", "pink")] }), "RK-157:bat");
    expect(zoneOf(s, "player1", "RK-157:bat")).toBe("discard");
    expect(source(s)).toBe("XG5-005");
    s = act(s, { type: "confirm_effect_choice", playerId: "player2" });
    expect(zoneOf(s, "player2", "XG5-005:pink")).toBe("command");
  });

  it("XG5-015 スティライザー: 重ねたユニットが出たとき撃破されても、手札の特徴「恐竜」のユニットを出せる（出典: XG5-015「重ねたユニットがバトルエリアに出たとき」・R-TIME-03）", () => {
    const DINO = sUnit("SPEC-DINO", { category: "DA", features: ["恐竜"] });
    const bat = { ...inst("RK-157", "bat"), stackedCards: [inst("XG5-015", "sty")] };
    const s = enter(board({ hand: [inst("SPEC-DINO", "d")] }, {}, bat, [DINO]), "RK-157:bat");
    expect(zoneOf(s, "player1", "RK-157:bat")).toBe("discard");
    expect(s.pendingEffectRush?.sourceCardId).toBe("XG5-015");
  });

  it("RM-059 異次元調達屋カブト: カテゴリに WB があるユニットだけを数える（DA のバットイマジンでは発動しない）", () => {
    const op = { ...inst("RM-017", "tr"), stackedCards: [inst("TST-OP", "under")] };
    expect(sources(enter(board({ operation: [op], rush: [inst("RM-059", "k")] }), "RK-157:bat"))).not.toContain("RM-059");
  });
});

describe("捨札に置かれてすぐ山札に戻ったカードも「捨札に置かれた」と数える", () => {
  it("XG4-007 ドラゴンレンジャー: ラッシュフェイズに、追加条件で捨札にしたアポロガイストが XG4-076【世界の融合】で山札に戻っても、このターンはバトルエリアに出られる（出典: atwiki/page-2132・page-2113）", () => {
    const r = rushVia(
      st({ phase: "rush", player1: { hand: [inst("XG4-076", "sa")], rush: [inst("XG4-075", "ap"), inst("XG4-007", "dr")], command: releasedCat("DA", 1), power: [], deck: deckCards(6) }, player2: { deck: deckCards(4, "e") } }),
      "player1",
      "XG4-076:sa",
      (a) => a.zordMaterialInstanceId === "XG4-075:ap",
    );
    expect(r.ok, r.error).toBe(true);
    const s = settle(r.state);
    expect(zoneOf(s, "player1", "XG4-075:ap")).toBe("deck");
    expect(s.players.player1.discard).toEqual([]);
    expect(canEnter(toPhase(s, "player1", "battle"), "XG4-007:dr")).toBe(true);
  });

  /** player2 がラッシュした RS-580 絶対神ン・マを、player1 が RS-247 疾風流超忍法（カウンター）で戻す。※で、使ったカウンターも山札に戻る。 */
  function counterNma(p1: P, p2: P = {}): GameState {
    const s = st({
      activePlayer: "player2",
      phase: "rush",
      pendingRush: { rusherPlayerId: "player2", rushedInstanceId: "RS-580:nma", phasePlayerId: "player2" },
      player1: { hand: [inst("RS-247", "ctr")], power: powerCards(5), command: releasedCat("MA", 2), deck: deckCards(4), ...p1 },
      player2: { rush: [inst("RS-580", "nma")], deck: deckCards(4, "e"), ...p2 },
    } as Parameters<typeof st>[0]);
    const t = useCard(s, "player1", "RS-247:ctr");
    expect(zoneOf(t, "player1", "RS-247:ctr")).toBe("deck");
    return t;
  }

  it("RS-580: 前提 — 使ったカウンターは捨札に置かれてから山札に戻る", () => {
    expect(zoneOf(counterNma({}), "player2", "RS-580:nma")).not.toBe("rush");
  });

  it("RK-129 ブルースペイダー: 手札から使ったカウンターが捨札を通って山札に戻っても発動できる（出典: atwiki/page-617「自分の手札からカードが1枚捨札に置かれるたび」）", () => {
    const s = counterNma({ rush: riding(inst("RK-129", "bs"), inst("TST-UNIT-0", "r")) }, { rush: [inst("RS-580", "nma"), { ...inst("TST-UNIT-0", "h"), commandHeld: true }] });
    expect(sources(s)).toContain("RK-129");
  });

  it("XG1-063 シャドーチェイサー: 同じく発動できる（出典: atwiki/page-1606）", () => {
    const s = counterNma({ rush: riding(inst("XG1-063", "sc"), inst("TST-UNIT-0", "r")) }, { command: releasedCat("WB", 1, "ec") });
    expect(sources(s)).toContain("XG1-063");
  });

  it("RS-582 魔導神官メーミィ: 同じく発動できる（出典: atwiki/page-1196「そのカードが捨札になったとき」）", () => {
    const s = counterNma({ rush: [inst("RS-582", "m")], deck: [inst("RS-247", "k"), ...deckCards(3)] });
    expect(sources(s)).toContain("RS-582");
  });

  it("XP-028 ワンダーゴセイグレート: 相手がカウンターを使い終えたときも、手札のこれを出せる（出典: atwiki/page-2369「常駐以外のオペレーションカードを使用して、その処理をすべて終えたとき」）", () => {
    const s = counterNma({}, { hand: [inst("XP-028", "wg")], command: [...releasedCat("MA", 1, "m"), ...releasedCat("WB", 1, "w")] });
    expect(sources(s)).toContain("XP-028");
  });
});

describe("手札から使ったオペレーションが捨札になったときも「手札から捨札に置かれた」と数える（同じ文面の RK-129 の公式 Q: grnrngr/faq-rider-2）", () => {
  /** BK-002 ダブルタイフーン（必要パワー2。選択がある）を使い終える。 */
  function useTyphoon(vehicle: string, p2: P): string[] {
    const s = useCard(
      st({ phase: "rush", player1: { hand: [inst("BK-002", "op")], rush: riding(inst(vehicle, "v"), inst("TST-UNIT-0", "r")), command: releasedCat("ET", 1), power: powerCards(4), deck: deckCards(6) }, player2: { deck: deckCards(4, "e"), ...p2 } }),
      "player1",
      "BK-002:op",
    );
    expect(source(s)).toBe("BK-002");
    return sources(s);
  }

  it("XG5-057 レッドランバス: 選択のあるオペレーションを使い終えたとき、同じ必要パワーの敵軍捨札を選べる（出典: atwiki/page-2208）", () => {
    expect(useTyphoon("XG5-057", { discard: [inst("BK-002", "same")] })).toContain("XG5-057");
  });

  it("XG1-063 シャドーチェイサー: オペレーションを使い終えたとき、敵軍コマンドを選べる（出典: atwiki/page-1606）", () => {
    expect(useTyphoon("XG1-063", { command: releasedCat("WB", 1, "ec") })).toContain("XG1-063");
  });
});

describe("パワーゾーンを離れて戻ったカードも「離れた」と数える（RS-092【天の災】× RS-124 超電子レーダー）", () => {
  /** player1 が RS-092 冥王ジルフィーザをラッシュする。 */
  function disaster(p1: P, p2: P = {}, radar = true): GameState {
    const r = rushFromHand(
      st({
        phase: "rush",
        player1: { hand: [inst("RS-092", "z"), ...(p1.hand ?? [])], rush: [inst("TST-UNIT-0", "m1"), inst("TST-UNIT-0", "m2"), inst("TST-UNIT-0", "m3"), ...(p1.rush ?? [])], command: releasedCat("DA", 3), deck: deckCards(6), operation: radar ? [inst("RS-124", "ra")] : [], power: p1.power ?? powerCards(9) },
        player2: { deck: deckCards(4, "e"), ...p2 },
      }),
      "player1",
      "RS-092:z",
      { materials: ["TST-UNIT-0:m1", "TST-UNIT-0:m2", "TST-UNIT-0:m3"] },
    );
    expect(r.ok, r.error).toBe(true);
    return r.state;
  }

  it("RS-352 ダイデンジン: 【天の災】で置いた手札が、続けて超電子レーダーで手札に戻ったときも、離れた1枚として数える（出典: RS-352「自軍パワーゾーンのカードがパワーゾーンを離れるとき」）", () => {
    let s = disaster({ hand: [inst("TST-OP", "h")], rush: [inst("RS-352", "dd")] }, { rush: Array.from({ length: 14 }, (_, i) => inst("TST-UNIT-0", `v${i}`)) });
    for (let i = 0; i < 60 && s.pendingEffectChoice; i++) s = canSkip(s) ? skip(s) : pick(s, choiceIds(s)[0]!, s.pendingEffectChoice.playerId);
    expect(zoneOf(s, "player1", "TST-OP:h")).toBe("hand");
    // 捨札になった9枚と、手札に戻った1枚で、相手は10体撃破する。
    expect(s.players.player2.discard).toHaveLength(10);
  });

  it("RK-169 仮面ライダーゼロノスVF: 9枚を捨札にし、手札9枚を置くと、8枚を2回経過するので2回発動する（出典: atwiki/page-683 カード評価・公式 Q「1枚ごとに実行しているものとして扱います」）", () => {
    const hand = Array.from({ length: 9 }, (_, i) => inst("TST-OP", `h${i}`));
    const s = disaster({ hand, rush: [inst("RK-169", "vf")] }, {}, false);
    expect(s.players.player1.power).toHaveLength(9);
    expect(sources(s).filter((c) => c === "RK-169")).toHaveLength(2);
  });
});

it("途中で通ったゾーンの印は、アクションが終わったら残らない", () => {
  const s = passEntry(enter(st({ player1: { rush: [inst("RK-157", "bat")], deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } }), "RK-157:bat"));
  expect(s.zoneTransits).toBeUndefined();
});
