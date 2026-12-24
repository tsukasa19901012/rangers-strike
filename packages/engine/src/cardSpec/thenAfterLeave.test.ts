/**
 * 「（場のユニットを）捨札にする・手札に戻す・ゾーンに置く。そうしたとき、…」で、ユニットがその場に留まったら続きは起きない。
 * 要望（2026-12-24 TSU YA）: 「そうしたときも直す」
 * 出典:
 *  - atwiki/page-1665 Q1（XG1-028 アバレンオージと RS-437 白熱する実況）「その場に留まることにより「捨札にする」という発動条件を満たせなくなるので、
 *    その後の処理は無効化され…」
 *  - atwiki/page-1825「そうしたとき」、atwiki/page-1819 コメント欄（XG2-071 ディエンド: 1体が留まれば続きの撃破は行われず、巻き戻しもしない）
 *  - 撃破は場に留まっても撃破した事実が残る（R-DESTROY-02）ので、「撃破する。そうしたとき」は続く。
 * 全カードの盤面で確かめるのは sweep/thenAfterLeaveAllCards.test.ts。ここでは、全カードの盤面で動かせない効果と、チェイス・見送れる留まる効果を見る。
 * 留まるユニットには XP-027 ダイノミッションを重ねる（ユニットでなくなるとき、これを捨札にしてその場に留める）。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState } from "../types/game";
import {
  accept, act, activateField, activateResident, attack, canEnter, choiceIds, confirm, damageOf, deckCards, enter, enterSeq, faceUp, inst, legal, ncEnter, nextPhase, p1Battle,
  pick, playOp, powerCards, rcRideOff, releasedCat, resolveAll, settle, skip, st, sUnit, zoneOf,
} from "./XG7-047-068.helpers";

type P = Partial<GameState["players"]["player1"]>;
/** ダイノミッションを重ねたユニット（必ず留まる）。 */
const stays = (cardId: string, tag: string): CardInstance => ({ ...inst(cardId, tag), stackedCards: [inst("XP-027", `under-${tag}`)] });
const rc = (id: string, p1: P = {}, p2: P = {}, extra: Parameters<typeof p1Battle>[2] = []): GameState =>
  rcRideOff(p1Battle({ ...p1, rush: [inst(...(id.split(":") as [string, string])), inst("RS-466", "veh"), ...(p1.rush ?? [])] }, p2, extra), id, "RS-466:veh");
const stopped = (s: GameState) => s.log.some((l) => l.includes("|leave_stayed|"));
const FEMALE = "RK-069";
const MALE = "PK-008";

describe("続きが止まる: 自軍ユニットを離す効果", () => {
  it("RK-174 プットオン: RF が場に残れば、MF は出ず、このカードもパワーゾーンに置かれない。離れれば出る", () => {
    const board = (rf: CardInstance) => {
      const r = playOp(st({ phase: "rush", player1: { hand: [inst("RK-174", "po")], rush: [rf], command: releasedCat("OT", 1), power: [faceUp("RK-056", "zmf"), ...powerCards(4)], deck: deckCards(5) }, player2: { deck: deckCards(5, "e") } }), "player1", "RK-174:po");
      expect(r.ok, r.error).toBe(true);
      return r.state;
    };
    const kept = pick(board(stays("RK-054", "rf")), "RK-054:rf");
    expect(kept.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(kept, "player1", "RK-054:rf")).toBe("rush");
    expect(zoneOf(kept, "player1", "RK-056:zmf")).toBe("power");
    expect(zoneOf(kept, "player1", "RK-174:po")).toBe("discard");
    const left = resolveAll(pick(board(inst("RK-054", "rf")), "RK-054:rf"));
    expect(zoneOf(left, "player1", "RK-056:zmf")).toBe("rush");
    expect(zoneOf(left, "player1", "RK-174:po")).toBe("power");
  });

  it("RK-273 クウガRP: 相手が撃破する数は、実際に手札に戻った数。全部残れば続きは起きない", () => {
    const enemy = { battle: [inst("TST-UNIT-0", "a"), inst("TST-UNIT-0", "b"), inst("TST-UNIT-0", "c")] };
    const send = (x: CardInstance, y: CardInstance) => confirm(pick(pick(rc("RK-273:rp", { rush: [x, y, inst("TST-UNIT-0", "z")] }, enemy), "TST-UNIT-0:x"), "TST-UNIT-0:y"));
    const one = send(inst("TST-UNIT-0", "x"), stays("TST-UNIT-0", "y"));
    expect(zoneOf(one, "player1", "TST-UNIT-0:x")).toBe("hand");
    expect(zoneOf(one, "player1", "TST-UNIT-0:y")).toBe("rush");
    expect(one.pendingEffectChoice?.playerId).toBe("player2");
    const after = resolveAll(pick(one, "destroy"));
    expect(after.players.player2.battle).toHaveLength(2);
    const none = send(stays("TST-UNIT-0", "x"), stays("TST-UNIT-0", "y"));
    expect(none.pendingEffectChoice).toBeUndefined();
    expect(none.players.player2.battle).toHaveLength(3);
    const two = resolveAll(pick(send(inst("TST-UNIT-0", "x"), inst("TST-UNIT-0", "y")), "destroy"));
    expect(two.players.player2.battle).toHaveLength(1);
  });

  it("RS-209 ホウオウレンジャー: 1体が残り1体が戻れば、相手が戻すのは1体", () => {
    let s = ncEnter("RS-209:ho", 2, { rush: [stays("TST-UNIT-0", "x"), inst("TST-UNIT-0", "y")] }, { battle: [inst("TST-UNIT-0", "a"), inst("TST-UNIT-0", "b")] });
    s = pick(s, "TST-UNIT-0:x");
    expect(zoneOf(s, "player1", "TST-UNIT-0:x")).toBe("rush");
    s = pick(s, "TST-UNIT-0:y");
    expect(zoneOf(s, "player1", "TST-UNIT-0:y")).toBe("hand");
    expect(s.pendingEffectChoice?.playerId).toBe("player2");
    s = pick(s, "TST-UNIT-0:a");
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(s, "player2", "TST-UNIT-0:b")).toBe("battle");
  });

  it("RS-441 バトルコサック: 戻すユニットが場に残れば、同じカード名のユニットは出せない", () => {
    const disco = (ma: CardInstance) => {
      let s = st({
        phase: "battle",
        player1: { rush: [inst("RS-441", "ck"), inst("TST-UNIT-0", "f0"), inst("TST-UNIT-0", "f1"), inst("TST-UNIT-0", "f2"), ma], hand: [inst("RS-445", "ma2")], command: releasedCat("ET", 2), deck: deckCards(5) },
        player2: { deck: deckCards(5, "e") },
      });
      s = enterSeq(s, ["RS-441:ck", "TST-UNIT-0:f0", "TST-UNIT-0:f1", "TST-UNIT-0:f2", "RS-445:ma"]);
      for (let i = 0; i < 4 && !s.pendingEffectChoice && s.activePlayer === "player1"; i++) s = nextPhase(s);
      s = pick(s, "return");
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-441");
      return pick(s, "RS-445:ma");
    };
    const kept = disco(stays("RS-445", "ma"));
    expect(kept.pendingEffectChoice?.sourceCardId).not.toBe("RS-441");
    expect(zoneOf(kept, "player1", "RS-445:ma")).toBe("rush");
    expect(choiceIds(disco(inst("RS-445", "ma")))).toEqual(["RS-445:ma", "RS-445:ma2"]);
  });

  it("RS-519 インフェルシアの花嫁: 2体のうち1体が残れば、もう1体は捨札になり、戦闘員は出ない", () => {
    const run = (female: CardInstance) => {
      const s = st({ phase: "rush", player1: { operation: [inst("RS-519", "hb")], rush: [inst(MALE, "m"), female], deck: [inst("PK-002", "g"), ...deckCards(3)] }, player2: { deck: deckCards(3, "e") } });
      return pick(pick(activateResident(s, "RS-519:hb"), `${MALE}:m`), `${FEMALE}:f`);
    };
    const kept = run(stays(FEMALE, "f"));
    expect(kept.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(kept, "player1", `${MALE}:m`)).toBe("discard");
    expect(zoneOf(kept, "player1", `${FEMALE}:f`)).toBe("rush");
    const left = run(inst(FEMALE, "f"));
    expect(left.pendingEffectChoice?.effectId).toBe("rs519_bride_grunts");
  });

  for (const soul of ["RS-609", "XP-002"]) {
    it(`${soul} 戦士の魂: 太字部分で送るユニットが残れば、NC を入れ替えるユニットは選べない（コマンドゾーン・捨札・コマンドゾーンが5枚）`, () => {
      const run = (cost: CardInstance, dest: "command" | "discard" | "full") => {
        const s = st({
          phase: "battle",
          player1: { operation: [inst(soul, "op")], battle: [inst("RS-059", "blue")], rush: [cost, inst("RS-614", "king")], command: dest === "full" ? releasedCat("WB", 5) : [], deck: deckCards(5) },
          player2: { deck: deckCards(3, "e") },
        });
        const picked = pick(activateResident(s, `${soul}:op`), "TST-UNIT-0:cost");
        return dest === "full" ? picked : pick(picked, dest);
      };
      for (const dest of ["command", "discard", "full"] as const) {
        const kept = run(stays("TST-UNIT-0", "cost"), dest);
        expect(kept.pendingEffectChoice, dest).toBeUndefined();
        expect(zoneOf(kept, "player1", "TST-UNIT-0:cost")).toBe("rush");
        const left = run(inst("TST-UNIT-0", "cost"), dest);
        expect(left.pendingEffectChoice?.effectId, dest).toBe("rs609_soul_battle");
        expect(zoneOf(left, "player1", "TST-UNIT-0:cost")).toBe(dest === "command" ? "command" : "discard");
      }
    });
  }

  for (const id of ["XG2-073", "XP-009"]) {
    it(`${id} 仮面ライダークウガ【笑顔の為に】: 戻すユニットが残れば、このターンの効果は付かない`, () => {
      const mark = (unit: CardInstance) => JSON.stringify(pick(rc(`${id}:ku`, { rush: [unit] }), "PR-006:pol").xg2 ?? null);
      expect(mark(stays("PR-006", "pol"))).not.toContain("smile");
      expect(mark(inst("PR-006", "pol"))).toContain("smile");
    });
  }

  it("XG1-028 アバレンオージ・XG5-042 ゴセイマシン: 自身が場に残れば、手札のユニットは出せない（白熱する実況のほか、どの留まり方でも。atwiki/page-1665 Q1）", () => {
    const oji = (unit: CardInstance) => activateField(st({ phase: "rush", player1: { rush: [unit], hand: [inst("RS-050", "oh")], deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } }), "XG1-028:o");
    const kept = oji(stays("XG1-028", "o"));
    expect(kept.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(kept, "player1", "XG1-028:o")).toBe("rush");
    expect(oji(inst("XG1-028", "o")).pendingEffectChoice?.effectId).toBe("abarenoh_from_hand");

    const machine = (unit: CardInstance) => activateField(st({ phase: "rush", player1: { rush: [unit], hand: [inst("XG5-043", "gg"), inst("RS-706", "x")], deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } }), "XG5-042:m");
    const stayed = machine(stays("XG5-042", "m"));
    expect(zoneOf(stayed, "player1", "XG5-042:m")).toBe("rush");
    expect(stopped(stayed)).toBe(true);
    expect(zoneOf(machine(inst("XG5-042", "m")), "player1", "XG5-042:m")).toBe("discard");
  });

  it("RS-271 マグ: 自身が場に残れば、ダメージはオモテにならない", () => {
    const mag = (unit: CardInstance) => activateField(st({ phase: "start", player1: { rush: [unit], power: [{ ...inst("TST-OP", "dmg"), faceDown: true }], damage: 1, deck: deckCards(3) }, player2: { deck: deckCards(3, "e") } }), "RS-271:mag");
    const kept = mag(stays("RS-271", "mag"));
    expect(kept.pendingEffectChoice).toBeUndefined();
    expect(kept.players.player1.power[0]?.faceDown).toBe(true);
    expect(mag(inst("RS-271", "mag")).pendingEffectChoice?.sourceCardId).toBe("RS-271");
  });

  it("RS-324 マジマザー: かわりに捨札にするマジマザーが場に残れば、敵軍ユニットはバトルエリアに出られる（撃破されるユニットは守られる）", () => {
    const mother = (unit: CardInstance) => {
      const s = attack(
        st({ activePlayer: "player2", player1: { rush: [unit], battle: [inst("TST-UNIT-0", "v")], deck: deckCards(3) }, player2: { battle: [inst("TST-UNIT-2", "eb")], rush: [inst("TST-UNIT-0", "r")], deck: deckCards(3, "e") } }),
        "TST-UNIT-2:eb",
        "TST-UNIT-0:v",
        "player2",
      );
      return settle(act(s, { type: "use_super_shield", playerId: "player1", substituteInstanceId: "RS-324:mm" }));
    };
    const kept = mother(stays("RS-324", "mm"));
    expect(zoneOf(kept, "player1", "RS-324:mm")).toBe("rush");
    expect(zoneOf(kept, "player1", "TST-UNIT-0:v")).toBe("battle");
    expect(canEnter(kept, "TST-UNIT-0:r", "player2")).toBe(true);
    expect(canEnter(mother(inst("RS-324", "mm")), "TST-UNIT-0:r", "player2")).toBe(false);
  });
});

describe("続きが止まる: 敵軍ユニットを離す効果", () => {
  it("XG4-052 クウガUF【空我】: 敵軍ユニットが場に残れば、これは捨札にならない", () => {
    const kuuga = (unit: CardInstance) => settle(ncEnter("XG4-052:ku", 0, {}, { battle: [unit] }));
    const kept = kuuga(stays("TST-UNIT-0", "e"));
    expect(zoneOf(kept, "player1", "XG4-052:ku")).toBe("battle");
    expect(zoneOf(kept, "player2", "TST-UNIT-0:e")).toBe("battle");
    const left = kuuga(inst("TST-UNIT-0", "e"));
    expect(zoneOf(left, "player1", "XG4-052:ku")).toBe("discard");
    expect(damageOf(left, "player2")).toBe(1);
  });

  it("XG2-056 ファイズBF: 置くユニットが場に残れば、BP の下三桁が500でもダメージは与えない", () => {
    const BEAST = sUnit("SPEC-THEN-S15", { bp: 1500 });
    const smash = (under: CardInstance[]) =>
      resolveAll(
        accept(
          attack(
            p1Battle({ battle: [inst("XG2-056", "bf")] }, { battle: [{ ...inst("SPEC-THEN-S15", "t"), bpModifier: 1000, stackedCards: under }] }, [BEAST]),
            "XG2-056:bf",
            "SPEC-THEN-S15:t",
          ),
        ),
      );
    const kept = smash([inst("XP-027", "u")]);
    expect(zoneOf(kept, "player2", "SPEC-THEN-S15:t")).toBe("battle");
    expect(damageOf(kept, "player2")).toBe(0);
    const left = smash([]);
    expect(zoneOf(left, "player2", "SPEC-THEN-S15:t")).toBe("command");
    expect(damageOf(left, "player2")).toBe(1);
  });

  it("RS-565 轟雷旋風神: 1体でも場に残れば、残りは手札に戻り、相手は手札を山札に戻さない", () => {
    const run = (b: CardInstance) => {
      const s = enter(p1Battle({ rush: [inst("RS-565", "r")] }, { rush: [inst("TST-UNIT-0", "a"), b], hand: [inst("TST-OP", "h")] }), "RS-565:r");
      return pick(s, "RS-565:r");
    };
    const kept = run(stays("TST-UNIT-0", "b"));
    expect(kept.pendingEffectChoice).toBeUndefined();
    expect(zoneOf(kept, "player2", "TST-UNIT-0:a")).toBe("hand");
    expect(zoneOf(kept, "player2", "TST-UNIT-0:b")).toBe("rush");
    expect(run(inst("TST-UNIT-0", "b")).pendingEffectChoice?.playerId).toBe("player2");
  });

  describe("相手が選ぶ割り込み", () => {
    /** 敵軍の XG3-046 仮面ライダーBLACK（※チェイス）がサイクロン号にライドし、もう1台ある。 */
    const riding: P = { battle: [inst("RK-024", "v1"), { ...inst("XG3-046", "bk"), mountedOnInstanceId: "RK-024:v1" }], rush: [inst("RK-024", "v2"), inst("TST-UNIT-0", "low")] };

    it("XG7-014 マジレッド【ジルマ・マジーロ】: チェイスするかを先に聞き、チェイスしたら撃破するユニットは選べない", () => {
      let s = pick(ncEnter("XG7-014:red", 2, {}, riding), "XG3-046:bk");
      expect(s.pendingChase).toBeDefined();
      expect(s.pendingEffectChoice).toBeUndefined();
      s = act(s, { type: "resolve_chase", playerId: "player2", newVehicleInstanceId: "RK-024:v2" });
      expect(s.pendingEffectChoice).toBeUndefined();
      expect(zoneOf(s, "player2", "XG3-046:bk")).toBe("rush");
      expect(zoneOf(s, "player2", "TST-UNIT-0:low")).toBe("rush");
      expect(stopped(s)).toBe(true);
    });

    it("XG7-014 マジレッド: チェイスしなければ手札に戻り、それ以下の BP のユニットを選んで撃破する", () => {
      let s = pick(ncEnter("XG7-014:red", 2, {}, riding), "XG3-046:bk");
      s = act(s, { type: "pass_chase", playerId: "player2" });
      expect(zoneOf(s, "player2", "XG3-046:bk")).toBe("hand");
      expect(s.pendingEffectChoice?.playerId).toBe("player1");
      expect(choiceIds(s)).toEqual(["TST-UNIT-0:low"]);
      s = pick(s, "TST-UNIT-0:low");
      expect(zoneOf(s, "player2", "TST-UNIT-0:low")).toBe("discard");
      expect(legal(s).length).toBeGreaterThan(0);
    });

    it("XG2-036 トラシンケンオー: ディケイドCF がパワーを捨てて留まれば2体目は選べない。留まらなければ選べ、もう一度は聞かれない", () => {
      const drill = () => pick(enter(p1Battle({ rush: [inst("XG2-036", "tora")] }, { battle: [inst("XG2-042", "cf")], rush: [inst("TST-UNIT-0", "low")], power: [inst("XG2-043", "p1")] }), "XG2-036:tora"), "XG2-042:cf");
      const asked = drill();
      expect(asked.pendingEffectChoice?.playerId).toBe("player2");
      const kept = pick(asked, "XG2-043:p1");
      expect(kept.pendingEffectChoice).toBeUndefined();
      expect(zoneOf(kept, "player2", "XG2-042:cf")).toBe("battle");
      expect(zoneOf(kept, "player2", "TST-UNIT-0:low")).toBe("rush");
      const left = skip(asked);
      expect(zoneOf(left, "player2", "XG2-042:cf")).toBe("power");
      expect(choiceIds(left)).toEqual(["TST-UNIT-0:low"]);
      expect(damageOf(resolveAll(pick(left, "TST-UNIT-0:low")), "player2")).toBe(2);
    });
  });
});

describe("続く: 「撃破する。そうしたとき」は、場に残っても撃破した事実が残る（R-DESTROY-02）", () => {
  const e = (id = "TST-UNIT-0"): P => ({ battle: [stays(id, "e")] });

  it("XG3-080 W・HJ: 撃破したユニットが残っても、SP が1以上だったなら1点ダメージ", () => {
    const s = resolveAll(pick(rc("XG3-080:hj", {}, e()), "TST-UNIT-0:e"));
    expect(zoneOf(s, "player2", "TST-UNIT-0:e")).toBe("battle");
    expect(damageOf(s, "player2")).toBe(1);
  });

  it("XG6-040 ジョーカー: 相手のユニットが残っても SP1 になる", () => {
    const s = resolveAll(pick(rc("XG6-040:j", {}, e()), "TST-UNIT-0:e"));
    expect(zoneOf(s, "player2", "TST-UNIT-0:e")).toBe("battle");
    expect(legal(s).some((a) => a.type === "strike")).toBe(true);
  });

  it("XG6-056 ガタキリバコンボ: 撃破したユニットが残っても、このターンはアタックできない", () => {
    const s = resolveAll(pick(rc("XG6-056:ga", {}, e()), "TST-UNIT-0:e"));
    expect(zoneOf(s, "player2", "TST-UNIT-0:e")).toBe("battle");
    expect(legal(s).some((a) => a.type === "battle" && a.attackerInstanceId === "XG6-056:ga")).toBe(false);
  });

  it("XG5-091 キカイダー01: 撃破したユニットが残っても、このターンはストライクできない", () => {
    const s = resolveAll(pick(rc("XG5-091:01", { power: [faceUp("TST-UNIT-0", "up")] }, { battle: [stays("SPEC-THEN-DA", "e")] }, [sUnit("SPEC-THEN-DA", { category: "DA", bp: 1000 })]), "SPEC-THEN-DA:e"));
    expect(zoneOf(s, "player2", "SPEC-THEN-DA:e")).toBe("battle");
    expect(legal(s).some((a) => a.type === "strike")).toBe(false);
  });

  it("XG1-029 アバレブラックAM: 撃破した DA の L ユニットが残っても SP1 になる", () => {
    const LDA = sUnit("SPEC-THEN-LDA", { size: "L", category: "DA", bp: 8000 });
    const s = resolveAll(pick(ncEnter("XG1-029:ab", 0, {}, { battle: [stays("SPEC-THEN-LDA", "e")] }, [LDA]), "SPEC-THEN-LDA:e"));
    expect(zoneOf(s, "player2", "SPEC-THEN-LDA:e")).toBe("battle");
    expect(legal(s).some((a) => a.type === "strike")).toBe(true);
  });

  it("RK-284 ベルデ: 撃破したユニットが残っても、相手はコマンドを1枚選んで捨札にする", () => {
    const s = enter(p1Battle({ battle: [inst("RK-285", "bg")], rush: [inst("RK-284", "vd")] }, { ...e(), command: releasedCat("WB", 2, "ec") }), "RK-284:vd");
    const picked = pick(s, "TST-UNIT-0:e");
    expect(zoneOf(picked, "player2", "TST-UNIT-0:e")).toBe("battle");
    expect(picked.pendingEffectChoice?.effectId).toBe("rk284_death_vanish_command");
    expect(picked.pendingEffectChoice?.playerId).toBe("player2");
  });

  it("XG3-072 キバーラ: 撃破したユニットが残っても、特徴が完全一致する敵軍パワーがダメージになる", () => {
    const man = { ...inst(MALE, "man"), stackedCards: [inst("XP-027", "u")] };
    const s = resolveAll(enter(p1Battle({ rush: [inst("XG3-072", "ki")] }, { battle: [man], power: [faceUp(MALE, "pw")] }), "XG3-072:ki"), [`${MALE}:man`]);
    expect(zoneOf(s, "player2", `${MALE}:man`)).toBe("battle");
    expect(damageOf(s, "player2")).toBe(1);
  });

  it("XG5-056 ギャレンJF: 自身を撃破して残っても、アタックしてきたユニットは撃破される", () => {
    const s = attack(st({ activePlayer: "player2", player1: { battle: [stays("XG5-056", "jf")], deck: deckCards(5) }, player2: { battle: [inst("SPEC-THEN-ATK", "atk")], deck: deckCards(5, "e") } }, [sUnit("SPEC-THEN-ATK", { bp: 9000 })]), "SPEC-THEN-ATK:atk", "XG5-056:jf", "player2");
    const t = resolveAll(pick(s, "destroy"));
    expect(zoneOf(t, "player1", "XG5-056:jf")).toBe("battle");
    expect(zoneOf(t, "player2", "SPEC-THEN-ATK:atk")).toBe("discard");
  });

  it("RS-106 デカレッド【ジュウクンドー】: 撃破したユニットが残っても、このターンはアタックできない", () => {
    let s = enter(p1Battle({ rush: [inst("RS-106", "dr")] }, { battle: [inst("TST-UNIT-0", "wall")], rush: [stays("TST-UNIT-0", "r")] }), "RS-106:dr");
    s = act(s, { type: "use_juu_kun_do", playerId: "player1", attackerInstanceId: "RS-106:dr" });
    s = resolveAll(pick(s, "TST-UNIT-0:r"));
    expect(zoneOf(s, "player2", "TST-UNIT-0:r")).toBe("rush");
    expect(legal(s).some((a) => a.type === "battle" && a.attackerInstanceId === "RS-106:dr")).toBe(false);
  });

  it("RS-067 プラズマエネルギー: ストライクしてきたユニットが残っても、これは捨札になる", () => {
    let s = st({ phase: "battle", activePlayer: "player2", player1: { operation: [inst("RS-067", "pl")], power: powerCards(3), deck: deckCards(3) }, player2: { battle: [stays("TST-UNIT-0", "st")], deck: deckCards(3, "e") } });
    s = act(s, legal(s).find((a) => a.type === "strike")!);
    s = settle(act(s, { type: "use_plasma_energy", playerId: "player1" }));
    expect(zoneOf(s, "player2", "TST-UNIT-0:st")).toBe("battle");
    expect(zoneOf(s, "player1", "RS-067:pl")).toBe("discard");
  });
});
