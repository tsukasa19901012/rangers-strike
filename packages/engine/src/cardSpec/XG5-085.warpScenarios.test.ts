/**
 * XG5-085 超時空戦闘母艦グランナスカ【ワープ】の横展開（2026-12-22）。
 * 「これが自軍山札にある間、このカードがオモテになったとき、これを効果の対象にする前に自軍ラッシュエリアに出してもよい。
 *  そうしたとき、自軍山札の上から1枚をオモテにして、かわりに効果の対象にする。」（atwiki/page-2220）
 *
 * sweep/grannaskaWarpAllCards.test.ts は共通の盤面で効果を使うため、条件（ターンを終えるとき・アタックされたとき・敵軍ターンの
 * ラッシュ・自軍ダメージの数・同名ユニットの数など）がそろわないカードではグランナスカがオモテにならず、確かめられなかった。
 * ここでは、そのカードごとに条件をそろえた盤面で効果を使い、オモテになるグランナスカで【ワープ】の確認が開き、
 * 出すと持ち主のラッシュエリアに出ることを確かめる。
 */
import { describe, expect, it } from "vitest";
import { getActionPlayerId } from "../core/legalActions";
import { revealNotices } from "../rules/revealNotice";
import { WarpReplacementTracker } from "../sweep/warpReplacement";
import { applyGrantKeyword, type GrantKeywordContext } from "../dsl/grantKeyword";
import { getCardDslDocument } from "../dsl/effectLookup";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { act, deckCards, fill, inst, legal, p1Battle, powerCards, released, releasedCat, st, sUnit } from "./XG7-001-023.helpers";

const WARP = /^xg5_085_warp/;
const DECLINE = /^skip_|^pass_|decline/;
const NEVER = /cancel|end_phase|end_turn/;

const pendingKeys = (s: GameState) =>
  Object.entries(s)
    .filter(([k, v]) => k.startsWith("pending") && k !== "pendingBattleToRushPhasePlayerId" && v != null && !(Array.isArray(v) && v.length === 0))
    .map(([k]) => k);

type Pick = (s: GameState, actions: GameAction[]) => GameAction | undefined;

/**
 * first を適用し、保留中の選択・支払い・反応が無くなるまで合法手で進める。【ワープ】の確認は出す（持ち主がどちらでも）。
 * それ以外は、自分（player1）は使う・最初の候補、相手（player2）はパス・見送り（pick で上書きできる）。
 */
function run(start: GameState, first?: GameAction, pick?: Pick): Ran {
  const tracker = new WarpReplacementTracker();
  tracker.observe(start);
  let s = first ? act(start, first) : start;
  tracker.observe(s);
  let warped = false;
  const rushed = new Set<string>();
  for (let i = 0; i < 120; i++) {
    const c = s.pendingEffectChoice;
    if (c && WARP.test(c.effectId)) {
      warped = true;
      const use = legal(s).find((a) => a.playerId === c.playerId && /^(confirm|resolve)_effect_choice$/.test(a.type));
      expect(use, `warp choice has no confirm: ${c.effectId}`).toBeDefined();
      s = act(s, use!);
      tracker.observe(s);
      for (const pid of ["player1", "player2"] as PlayerId[]) for (const x of s.players[pid].rush) if (x.cardId === "XG5-085") rushed.add(x.instanceId);
      continue;
    }
    if (pendingKeys(s).length === 0) break;
    const actor = getActionPlayerId(s);
    const actions = legal(s).filter((a) => a.playerId === actor && !NEVER.test(a.type));
    let next = pick?.(s, actions);
    if (!next) {
      if (actor === "player2") next = actions.find((a) => DECLINE.test(a.type)) ?? actions[0];
      else if (s.pendingBattleEntry) next = actions.find((a) => a.type === "pass_battle_entry") ?? actions[0];
      else next = actions.find((a) => !DECLINE.test(a.type)) ?? actions[0];
    }
    expect(next, `stuck at ${pendingKeys(s).join(",")}`).toBeDefined();
    s = act(s, next!);
    tracker.observe(s);
  }
  if (process.env.WARP_DEBUG) console.log("DBG", JSON.stringify(s.log.slice(-14)), JSON.stringify(revealNotices(s).map((n) => n.cards.map((c) => c.instanceId))));
  return { warped, state: s, rushed, replaced: tracker.problems(s), replacedChecked: tracker.replacementCount, chained: tracker.chainCount, notChained: tracker.chainProblems() };
}
type Ran = { warped: boolean; state: GameState; rushed: Set<string>; replaced: string[]; replacedChecked: number; chained: number; notChained: string[] };

const BIG_L = sUnit("SPEC-L", { size: "L", bp: 3000 });
const grannaska = (suf = "g") => inst("XG5-085", suf);

/**
 * 続けて【ワープ】の確認（利用者の決定 2026-12-22「1でお願い。横展開確認のテストも追加して。」）: 山札の上にグランナスカを6枚積み、
 * かわりにオモテになったのもグランナスカにする。それも「オモテになった」カードなので、続けて【ワープ】の確認が開く。
 */
let chainMode = false;
const tops = () => (chainMode ? [grannaska(), ...Array.from({ length: 5 }, (_, i) => grannaska(`c${i}`))] : [grannaska()]);
/** 同じテストを、グランナスカ1枚の盤面と、続けて【ワープ】する盤面（6枚積み）の両方で行う。 */
function both(name: string, fn: () => void): void {
  it(name, () => {
    chainMode = false;
    fn();
  });
  it(`${name}（かわりにオモテになったグランナスカも続けて【ワープ】できる）`, () => {
    chainMode = true;
    try {
      fn();
    } finally {
      chainMode = false;
    }
  });
}
const zoneOfIn = (s: GameState, pid: PlayerId, id: string) =>
  (["hand", "deck", "rush", "battle", "discard", "power", "command", "operation"] as const).find((z) =>
    (s.players[pid][z] as CardInstance[]).some((c) => c.instanceId === id),
  );

/**
 * 【ワープ】が開き、出すとグランナスカが持ち主のラッシュエリアに出た（その後の効果で撃破されることはある）。そして、山札の上から次の1枚が
 * かわりにオモテになり、元の効果がそれを使い、グランナスカはオモテにしたカードとして使っていない（sweep/warpReplacement.ts）。
 */
function expectWarped(r: Ran, owner: PlayerId, id = "XG5-085:g"): void {
  expect(r.warped).toBe(true);
  expect(r.replacedChecked, "no replacement card was left to check").toBeGreaterThan(0);
  expect([...r.rushed]).toContain(id);
  expect(zoneOfIn(r.state, owner, id)).not.toBe("deck");
  expect(r.replaced).toEqual([]);
  expect(r.notChained).toEqual([]);
  if (chainMode && !noChainCheck) expect(r.chained, "the Grannaska turned face up in place did not warp").toBeGreaterThan(0);
}
/** シャッフルしてからオモテにするもの等、かわりのカードがグランナスカになるか決まらないテスト。 */
let noChainCheck = false;

/** DSL の grant_keyword を、場のカード src の効果として直接使う（発動の条件を盤面でそろえたもの）。 */
function useKeyword(s: GameState, cardId: string, srcId: string, keyword: string): GameState {
  const doc = getCardDslDocument(cardId) as { effects?: Array<{ id: string }> } | undefined;
  const effect = (doc?.effects ?? []).find((e) => JSON.stringify(e).includes(`"keyword":"${keyword}"`));
  expect(effect, `${cardId} has ${keyword}`).toBeDefined();
  const ctx: GrantKeywordContext = {
    playerId: "player1",
    phasePlayerId: s.activePlayer,
    sourceCardId: cardId,
    effectId: effect!.id,
    triggerSourceInstanceId: srcId,
    sourceInstanceId: srcId,
    operationInstanceId: srcId,
  };
  return applyGrantKeyword(s, ctx, keyword).state;
}

const pickType = (type: string, match: (a: GameAction) => boolean = () => true): Pick => (_s, actions) =>
  actions.find((a) => a.type === type && match(a));

describe("XG5-085 グランナスカ【ワープ】: 条件をそろえた盤面で、オモテになったら【ワープ】できる", () => {
  // ---- これをラッシュしたとき・出たとき・NC・RC（効果を直接使う） ----
  const direct: Array<{ id: string; keyword: string; owner: PlayerId; any?: boolean; zone?: "battle" | "rush"; board?: (s: GameState) => GameState; pick?: Pick }> = [
    { id: "RK-025", keyword: "rk2::RK-025::denpa_nage", owner: "player2" },
    // 敵軍Lユニットを選び、自軍山札の上から7枚までオモテにする
    { id: "RK-131", keyword: "rk7::RK-131::gouki", owner: "player1", board: (s) => addEnemyBattle(s, [inst("SPEC-L", "el")]) },
    { id: "RK-141", keyword: "rk7::RK-141::denebic_buster", owner: "player1" },
    // 山札をシャッフルした後に上から2枚をオモテにする（4枚のうち3枚をグランナスカにして、上の2枚に必ず入るようにする。かわりのカードも残る）
    { id: "RK-190", keyword: "rk10::RK-190::fog_mother", owner: "player1", any: true, board: (s) => withDeck(s, "player1", [grannaska(), grannaska("g2"), grannaska("g3"), inst("TST-UNIT-0", "d1")]) },
    { id: "RK-223", keyword: "rk11::RK-223::shippu_issen", owner: "player2" },
    // 自軍バトルエリアの「チャップ」が3体
    { id: "RK-270", keyword: "rk13::RK-270::scout", owner: "player2", board: (s) => addBattle(s, [inst("RK-270", "c2"), inst("RK-270", "c3")]) },
    { id: "RM-029", keyword: "rm2::RM-029::cosmic_harley", owner: "player2" },
    { id: "RS-257", keyword: "reveal_enemy_deck_1", owner: "player2" },
    { id: "RS-353", keyword: "effect_card::RS-353::fuaitachienji", owner: "player1", board: (s) => withPower(s, 3) },
    { id: "XG1-049", keyword: "xg1::XG1-049::sailing_jump", owner: "player2" },
    { id: "XG1-077", keyword: "xg1::XG1-077::ride_booker", owner: "player1" },
    { id: "XG1-094", keyword: "xg1::XG1-094::tentou_spear", owner: "player2" },
    { id: "XG2-011", keyword: "xg2::XG2-011::tora_no_ko", owner: "player2" },
    { id: "XG2-049", keyword: "xg2::XG2-049::demons_fang", owner: "player2" },
    { id: "XG2-069", keyword: "declare_number_deck_reveal_destroy", owner: "player1" },
    { id: "XP-007", keyword: "declare_number_deck_reveal_destroy", owner: "player1" },
    { id: "XG4-002", keyword: "xg4::XG4-002::tv", owner: "player1" },
    // 敵軍山札をシャッフルしてから上から3枚をオモテにする（5枚のうち3枚をグランナスカにして、上の3枚に必ず入るようにする）
    { id: "XG5-072", keyword: "xg5::XG5-072::ibuki", owner: "player2", any: true, board: (s) => withDeck(s, "player2", [grannaska(), grannaska("g2"), grannaska("g3"), inst("TST-UNIT-0", "e1"), inst("TST-UNIT-0", "e2")]) },
    { id: "XG6-044", keyword: "effect_card::XG6-044::kauntasutoraiku", owner: "player1" },
    { id: "XG7-001", keyword: "xg7::XG7-001::ranger_key", owner: "player1" },
  ];
  for (const c of direct) {
    both(`${c.id}: オモテにしたグランナスカを【ワープ】でラッシュエリアに出せる`, () => {
      const src = inst(c.id, "src");
      let s = p1Battle(
        { [c.zone ?? "battle"]: [src], deck: [...tops(), ...deckCards(6)] },
        { battle: [inst("TST-UNIT-0", "e5"), inst("TST-UNIT-0", "e6")], deck: [...tops(), ...deckCards(6, "e")] },
        [BIG_L],
      );
      // 両方の山札の上にグランナスカ（持ち主でない側は別の instanceId にする）
      const other: PlayerId = c.owner === "player1" ? "player2" : "player1";
      s = withDeck(s, other, [inst("XG5-085", "other"), ...deckCards(6, "o")]);
      if (c.board) s = c.board(s);
      s = useKeyword(s, c.id, src.instanceId, c.keyword);
      const r = run(s, undefined, c.pick);
      // シャッフルしてからオモテにするものは、どのグランナスカがオモテになるか決まらない
      const id = c.any ? [...r.rushed].find((x) => zoneOfIn(r.state, c.owner, x)) : undefined;
      expectWarped(r, c.owner, id);
    });
  }

  // ---- オペレーション ----
  both("RM-004 巨獣特捜: 自軍ダメージの数だけ敵軍山札をオモテにするとき【ワープ】できる（敵軍のグランナスカ）", () => {
    let s = p1Battle({ operation: [inst("RM-004", "op")], power: damage(2) }, { deck: [...tops(), ...deckCards(6, "e")] });
    s = useKeyword(s, "RM-004", "RM-004:op", "rm1::RM-004::kyoju_tokuso");
    expectWarped(run(s), "player2");
  });

  both("RS-607 ファルコンサモナー: 1回ごとにオモテにするとき【ワープ】できる", () => {
    let s = p1Battle({ operation: [inst("RS-607", "op")], deck: [...tops(), ...deckCards(6)] }, { damage: 2 } as Partial<GameState["players"]["player2"]>);
    s = useKeyword(s, "RS-607", "RS-607:op", "set9a::RS-607::falcon_summoner");
    expectWarped(run(s), "player1");
  });

  for (const id of ["RK-252", "PK-013"]) {
    both(`${id} 変身音叉 音角: 敵軍山札の上をオモテにするほうを選ぶと【ワープ】できる（敵軍のグランナスカ）`, () => {
      let s = p1Battle({ operation: [inst(id, "op")] }, { deck: [...tops(), ...deckCards(6, "e")] });
      s = useKeyword(s, id, `${id}:op`, "rk12::RK-252::onkaku");
      // 2つ目の効果（敵軍山札の上から1枚をオモテにする）を選ぶ
      const modes = s.pendingEffectChoice;
      expect(modes).toBeDefined();
      const r = run(s, undefined, (st0, actions) => {
        const c = st0.pendingEffectChoice;
        if (c?.sourceCardId === id && c.playerId === "player1") {
          const reveal = actions.find((a) => JSON.stringify(a).includes("reveal"));
          if (reveal) return reveal;
        }
        return undefined;
      });
      expectWarped(r, "player2");
    });
  }

  // ---- 場にある間・アタック・バトル・ターンを終えるとき（ゲームの手順で起こす） ----
  both("RS-131 メッツラー【ミラージュビーム】: アタックしてバトルするとき【ワープ】できる", () => {
    const s = p1Battle({ battle: [inst("RS-131", "me")], deck: [...tops(), ...deckCards(6)] }, { battle: [inst("TST-UNIT-0", "e")] });
    expectWarped(run(s, { type: "battle", playerId: "player1", attackerInstanceId: "RS-131:me", defenderInstanceId: "TST-UNIT-0:e" } as GameAction), "player1");
  });

  both("XG1-045 イカファイア【墨攻撃】: 敵軍ユニットがアタックするとき、その持ち主の山札のグランナスカは【ワープ】できる", () => {
    const s = st({
      activePlayer: "player2",
      player1: { battle: [inst("XG1-045", "ika")], deck: deckCards(6) },
      player2: { battle: [inst("TST-UNIT-0", "a")], deck: [...tops(), ...deckCards(6, "e")] },
    });
    expectWarped(run(s, { type: "battle", playerId: "player2", attackerInstanceId: "TST-UNIT-0:a", defenderInstanceId: "XG1-045:ika" } as GameAction), "player2");
  });

  both("XG3-097 キャプテントンボーグ【キャプテンルーレット】: 同じサイズのユニットにアタックするとき【ワープ】できる", () => {
    const s = p1Battle(
      { battle: [inst("TST-UNIT-0", "a")], rush: [inst("XG3-097", "tb")], deck: [...tops(), ...deckCards(6)] },
      { battle: [inst("TST-UNIT-0", "e")] },
    );
    expectWarped(run(s, { type: "battle", playerId: "player1", attackerInstanceId: "TST-UNIT-0:a", defenderInstanceId: "TST-UNIT-0:e" } as GameAction), "player1");
  });

  both("RK-172 ルリオオカミ（カウンター）: 自軍ユニットがアタックされたとき、3枚をオモテにする中のグランナスカは【ワープ】できる", () => {
    const s = st({
      activePlayer: "player2",
      player1: { battle: [inst("TST-UNIT-0", "d")], hand: [inst("RK-172", "ruri")], command: releasedCat("MA", 1), power: powerCards(5), deck: [...tops(), ...deckCards(6)] },
      player2: { battle: [inst("TST-UNIT-0", "a")], deck: deckCards(6, "e") },
    });
    const r = run(
      s,
      { type: "battle", playerId: "player2", attackerInstanceId: "TST-UNIT-0:a", defenderInstanceId: "TST-UNIT-0:d" } as GameAction,
      (_s, actions) =>
        actions.find(
          (a) =>
            a.playerId === "player1" &&
            ((a.type === "play_counter" && a.instanceId === "RK-172:ruri") || (a.type === "initiate_command_payment" && "sourceInstanceId" in a && a.sourceInstanceId === "RK-172:ruri")),
        ),
    );
    expectWarped(r, "player1");
  });

  both("RS-299 VRVマスター【乗ってみないか？】: ラッシュエリアにある間、Sユニットをラッシュしたとき【ワープ】できる", () => {
    const s = st({
      phase: "rush",
      player1: { rush: [inst("RS-299", "vrv")], hand: [inst("TST-UNIT-0", "s")], power: powerCards(4), command: releasedCmds(3), deck: [...tops(), ...deckCards(6)] },
      player2: { deck: deckCards(6, "e") },
    });
    const first = legal(s).find((a) => a.playerId === "player1" && JSON.stringify(a).includes("TST-UNIT-0:s"));
    expect(first).toBeDefined();
    expectWarped(run(s, first), "player1");
  });

  both("RS-318 ドギー・クルーガー【出動指令】: 敵軍の DA ユニットがラッシュされたとき【ワープ】できる", () => {
    const DA = sUnit("SPEC-DA-S", { category: "DA" });
    const s = st(
      {
        phase: "rush",
        activePlayer: "player2",
        player1: { rush: [inst("RS-318", "dk")], deck: [...tops(), ...deckCards(6)] },
        player2: { hand: [inst("SPEC-DA-S", "da")], power: powerCards(4), command: releasedCat("DA", 2), deck: deckCards(6, "e") },
      },
      [DA],
    );
    const first = legal(s).find((a) => a.playerId === "player2" && JSON.stringify(a).includes("SPEC-DA-S:da"));
    expect(first).toBeDefined();
    expectWarped(run(s, first), "player1");
  });

  both("RS-490 三の槍マンマルバ幼体【予言】: 敵軍ターン中、敵軍ユニットがラッシュされたとき【ワープ】できる", () => {
    const s = st({
      phase: "rush",
      activePlayer: "player2",
      player1: { rush: [inst("RS-490", "mm")], deck: [...tops(), ...deckCards(6)] },
      player2: { battle: fill(2, "eb"), hand: [inst("TST-UNIT-0", "r")], power: powerCards(4), command: releasedCmds(3), deck: deckCards(6, "e") },
    });
    const first = legal(s).find((a) => a.playerId === "player2" && JSON.stringify(a).includes("TST-UNIT-0:r"));
    expect(first).toBeDefined();
    expectWarped(run(s, first), "player1");
  });

  both("RS-367 ゾロー兵【軍隊アリの遺伝子】: ラッシュしたとき【ワープ】できる", () => {
    const s = st({
      phase: "rush",
      player1: { hand: [inst("RS-367", "z")], power: powerCards(4), command: releasedCat("DA", 2), deck: [...tops(), ...deckCards(6)] },
      player2: { deck: deckCards(6, "e") },
    });
    const first = legal(s).find((a) => a.playerId === "player1" && JSON.stringify(a).includes("RS-367:z"));
    expect(first).toBeDefined();
    expectWarped(run(s, first), "player1");
  });

  both("XG2-100 善と悪（常駐）: 特徴「メカ」のユニットが自分のターンにバトルエリアに出たとき【ワープ】できる", () => {
    const MECHA = sUnit("SPEC-MECHA", { features: ["メカ"] });
    const s = st(
      {
        player1: { operation: [inst("XG2-100", "zen")], rush: [inst("SPEC-MECHA", "m")], deck: [...tops(), ...deckCards(6)] },
        player2: { deck: deckCards(6, "e") },
      },
      [MECHA],
    );
    expectWarped(run(s, { type: "move_to_battle", playerId: "player1", instanceId: "SPEC-MECHA:m" } as GameAction), "player1");
  });

  both("XG2-048 仮面ライダースーパー1・RH【レーダーアイ】: バトルエリアからラッシュエリアに戻るとき【ワープ】できる（お互いの山札）", () => {
    const s = st({
      phase: "start",
      player1: { battle: [inst("XG2-048", "rh")], deck: [...tops(), ...deckCards(6)] },
      player2: { deck: [inst("XG5-085", "eg"), ...deckCards(6, "e")] },
    });
    const r = run(s, { type: "return_all_battle_to_rush", playerId: "player1" } as GameAction);
    expectWarped(r, "player1");
    expectWarped(r, "player2", "XG5-085:eg");
  });

  both("XG7-042 クウガ×ディケイド【ライダー大戦の世界】: ターンを終えるとき、5枚をオモテにする中のグランナスカは【ワープ】できる", () => {
    const s = p1Battle({ rush: [inst("XG7-042", "kd")], deck: [...tops(), ...deckCards(6)] });
    expectWarped(run(s, { type: "end_phase", playerId: "player1" } as GameAction), "player1");
  });

  both("RK-010 ハイブリッドエネルギー（常駐）: ターンを終えるときオモテにするグランナスカは【ワープ】できる", () => {
    const s = p1Battle({ operation: [inst("RK-010", "he")], deck: [...tops(), ...deckCards(6)] });
    expectWarped(run(s, { type: "end_phase", playerId: "player1" } as GameAction), "player1");
  });

  both("RS-071 ヒドラー兵の卵（常駐）: ラッシュフェイズに使うとき【ワープ】できる", () => {
    const s = { ...p1Battle({ operation: [inst("RS-071", "egg")], deck: [...tops(), ...deckCards(6)] }), phase: "rush" as const };
    expectWarped(run(s, { type: "hidora_egg", playerId: "player1" } as GameAction), "player1");
  });

  it("報告の盤面（?s=uGt4hc3C）の続き: 乗車拒否で山札の上に4枚積んだグランナスカは、かわりにオモテになったものも続けて【ワープ】でき、4枚とも出せる", () => {
    const stack = [grannaska("s1"), grannaska("s2"), grannaska("s3"), grannaska("s4")];
    const s = st({
      phase: "rush",
      player1: { hand: [inst("RK-089", "op")], power: powerCards(2), command: releasedCat("OT", 1), deck: [...stack, ...deckCards(6)] },
      player2: { deck: deckCards(6, "e") },
    });
    const first = legal(s).find((a) => a.playerId === "player1" && JSON.stringify(a).includes("RK-089:op"));
    expect(first).toBeDefined();
    const r = run(s, first);
    expect(r.state.players.player1.rush.map((c) => c.instanceId).sort()).toEqual(stack.map((c) => c.instanceId).sort());
    expect(r.notChained).toEqual([]);
    expect(r.chained).toBeGreaterThan(0);
    expect(r.replaced).toEqual([]);
  });
});

function withDeck(s: GameState, pid: PlayerId, deck: CardInstance[]): GameState {
  return { ...s, players: { ...s.players, [pid]: { ...s.players[pid], deck } } };
}
function addEnemyBattle(s: GameState, cards: CardInstance[]): GameState {
  const p = s.players.player2;
  return { ...s, players: { ...s.players, player2: { ...p, battle: [...p.battle, ...cards] } } };
}
function addBattle(s: GameState, cards: CardInstance[]): GameState {
  const p = s.players.player1;
  return { ...s, players: { ...s.players, player1: { ...p, battle: [...p.battle, ...cards] } } };
}
function withPower(s: GameState, n: number): GameState {
  const p = s.players.player1;
  return { ...s, players: { ...s.players, player1: { ...p, power: powerCards(n) } } };
}
function damage(n: number): CardInstance[] {
  return Array.from({ length: n }, (_, i) => ({ ...inst("TST-UNIT-0", `dmg${i}`), faceDown: true }));
}
function releasedCmds(n: number): CardInstance[] {
  return Array.from({ length: n }, (_, i) => released("TST-OP", `cmd${i}`));
}
