/**
 * コマンドゾーンから山札に戻したカードが、同じ効果でまたコマンドゾーンに置かれたとき（RS-173 ゴーゴーミキサー【ウォールシュート】）。
 *
 * 2026-12-23 報告（?s=RQFnd6Ad）: 戻したオーズ（XG6-055）がまた置かれ、RS-363 バルパンサー【パンサークロー】でプテラノドンしか選べなかった。
 * 「コマンドゾーンに置かれた・離れた・ホールドされた」をアクションの前後の instanceId だけで比べると、戻って置き直されたカードは
 * ずっとそこにあったように見える。どの効果も rules/commandZoneChanges.ts の keptCommandIds で比べる。
 *
 * 相手の山札を0枚にしておくと、戻したカードがそのまま全部置き直される（シャッフルの結果によらない）。
 */
import { describe, expect, it } from "vitest";
import { act, choiceIds, deckCards, enter, held, inst, legal, passEntry, powerCards, released, sUnit, st, zoneIds, zoneOf } from "./RS3-151-178.helpers";
import { registerKibaShot } from "../rules/legend1/set6AuditFixes";
import type { CardInstance, GameState } from "../types/game";

const ET_L = sUnit("SPEC-ET-L", { size: "L", category: "ET", bp: 13000, powerCost: "7+" });
const FIRST = sUnit("SPEC-FIRST", { bp: 1000 });

const pick = (s: GameState, instanceId: string, playerId: "player1" | "player2" = "player1") => act(s, { type: "resolve_effect_choice", playerId, instanceId });
const accept = (s: GameState) => act(s, { type: "confirm_effect_choice", playerId: "player1" });
const skip = (s: GameState, playerId: "player1" | "player2" = "player1") => act(s, { type: "skip_effect_choice", playerId });

/** L ユニットの右にゴーゴーミキサーを出し、【ウォールシュート】を発動する。panther なら先にバルパンサーの NC を成立させる。 */
function shoot(command: CardInstance[], opts: { panther?: boolean; enemy?: Partial<GameState["players"]["player2"]>; before?: (s: GameState) => GameState } = {}): GameState {
  let s = st(
    {
      player1: {
        battle: opts.panther ? [] : [inst("SPEC-ET-L", "L")],
        rush: [...(opts.panther ? [inst("RS-363", "pan"), inst("SPEC-ET-L", "L")] : []), inst("RS-173", "mix")],
        deck: deckCards(5),
      },
      player2: { command, power: powerCards(3, "e"), deck: [], ...opts.enemy },
    },
    [ET_L, FIRST],
  );
  if (opts.panther) {
    s = passEntry(enter(s, "RS-363:pan"));
    s = passEntry(enter(s, "SPEC-ET-L:L"));
  }
  if (opts.before) s = opts.before(s);
  s = enter(s, "RS-173:mix");
  expect(s.pendingEffectChoice?.effectId).toBe("wall_shoot");
  return accept(s);
}

describe("RS-173【ウォールシュート】で戻したカードがまた置かれたとき", () => {
  it("RS-363【パンサークロー】: 前からホールド状態だったカードも、置き直されたら捨札にできる（2026-12-23 報告。出典: atwiki/page-527・page-355）", () => {
    const s = shoot([held("RS-354", "a"), released("XG6-055", "b"), held("TST-OP", "op")], { panther: true });
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-363");
    // オペレーションカードは「ユニットカード」ではないので選べない。
    expect([...choiceIds(s)].sort()).toEqual(["RS-354:a", "XG6-055:b"]);
  });

  it("RS-363【パンサークロー】: 置かれたユニットカードは何枚でも、1枚ずつ捨札にできる（出典: atwiki/page-527）", () => {
    let s = shoot([held("RS-354", "a"), held("XG6-055", "b"), released("RS-039", "c")], { panther: true });
    for (const id of ["XG6-055:b", "RS-354:a", "RS-039:c"]) {
      expect(choiceIds(s)).toContain(id);
      s = pick(s, id);
      expect(zoneOf(s, "player2", id)).toBe("discard");
    }
    expect(s.pendingEffectChoice).toBeUndefined();
    expect(zoneIds(s, "player2", "command")).toEqual([]);
  });

  it("RS-363【パンサークロー】: 1枚だけ捨札にして残りを見送れる（出典: atwiki/page-527「捨札にしてもよい」）", () => {
    let s = shoot([held("RS-354", "a"), held("XG6-055", "b")], { panther: true });
    s = skip(pick(s, "XG6-055:b"));
    expect(zoneOf(s, "player2", "XG6-055:b")).toBe("discard");
    expect(zoneOf(s, "player2", "RS-354:a")).toBe("command");
    expect(s.pendingEffectChoice).toBeUndefined();
  });

  it("RS-238【プロジェットカノン】: 戻したカードがまた置かれても、離れた枚数だけ捨札から置ける（出典: faq-card-4 RS-238・page-355）", () => {
    let s = shoot([held("TST-OP", "a"), held("TST-OP", "b")], { enemy: { rush: [inst("RS-238", "fire")], discard: [inst("RS-354", "x"), inst("RS-039", "y"), inst("RS-053", "z")] } });
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-238");
    s = pick(s, "RS-354:x", "player2");
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-238");
    s = pick(s, "RS-039:y", "player2");
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("RS-238");
    expect(zoneIds(s, "player2", "command").sort()).toEqual(["RS-039:y", "RS-354:x", "TST-OP:a", "TST-OP:b"]);
  });

  it("RS-385【特殊消化弾】: 置き直されたカードも、かわりにリリース状態で置ける（出典: atwiki/page-530）", () => {
    let s = shoot([held("TST-OP", "a"), released("TST-OP", "b")], { enemy: { rush: [inst("RS-385", "gh")] } });
    for (let i = 0; i < 2; i++) {
      expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-385");
      s = act(s, { type: "confirm_effect_choice", playerId: "player2" });
    }
    expect(s.players.player2.command).toHaveLength(2);
    expect(s.players.player2.command.every((c) => !c.commandHeld)).toBe(true);
  });

  it("XG6-060 タカカン ※: 置き直されたら手札に加えられる（出典: atwiki/page-2301「自軍コマンドゾーンに置かれたとき」）", () => {
    let s = shoot([held("XG6-060", "can"), held("TST-OP", "a")]);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("XG6-060");
    s = act(s, { type: "confirm_effect_choice", playerId: "player2" });
    expect(zoneOf(s, "player2", "XG6-060:can")).toBe("hand");
  });

  it("RS-377【キバショット】: リリース状態のカードを戻して、またホールド状態で置いても「ホールドされた」ではない（出典: atwiki/page-502）", () => {
    const s = shoot([released("RS-354", "a")], {
      enemy: { battle: [inst("RS-354", "target")] },
      before: (b) => registerKibaShot(b, "player1", "RS-377:x"),
    });
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("RS-377");
    expect(zoneOf(s, "player2", "RS-354:target")).toBe("battle");
  });

  it("置き直されたカードに支払い済みの印は残らず、アクション中だけの印も盤面に残らない（出典: R-ZONE-04）", () => {
    const s = shoot([{ ...held("TST-OP", "a"), paymentHeld: true, mothershipHold: true }]);
    expect(s.players.player2.command).toEqual([{ instanceId: "TST-OP:a", cardId: "TST-OP", commandHeld: true }]);
    expect("returnedCommandIds" in s && s.returnedCommandIds !== undefined).toBe(false);
  });

  it("動いていないコマンドは、ほかの行動をしても「置かれた」ことにならない（出典: faq-card-6 RS-363 Q1）", () => {
    let s = shoot([held("RS-354", "a")], { panther: true });
    s = skip(s);
    expect(s.pendingEffectChoice).toBeUndefined();
    s = act(s, legal(s).find((a) => a.playerId === "player1" && /^(pass_battle_entry|end_phase|end_turn)$/.test(a.type))!);
    expect(s.pendingEffectChoice?.sourceCardId).not.toBe("RS-363");
    expect(zoneOf(s, "player2", "RS-354:a")).toBe("command");
  });
});
