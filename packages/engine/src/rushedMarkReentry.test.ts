/**
 * 場を離れたカードの「このターン」の印（ラッシュ済み等）は消える（R-ZONE-04: 場を離れて再び出たカードは別のユニット）。
 *
 * 2026-12-09 報告（share zw6HQXoX）: XG4-077 仮面ライダーZX をコマンドゾーンから出す→RS-433 ネコマルで手札交換→ZX を
 * ゾードアップの追加条件に使う→…→同じ ZX をまたコマンドゾーンから出す、を繰り返すループで、同じ ZX の2回目以降は
 * ネコマル（「忍者」をラッシュしたとき）が発動しなかった。1回目のラッシュで付いた「ラッシュ済み」の印が場を離れても
 * 残り、出し直したユニットを core/applyAction.ts settleEffectRushes が「もうラッシュとして扱った」と見なしていた。
 * ループ・停止に関わる変更なので回帰テストを置く（ユーザー指示 2026-11-12）。
 */
import { describe, expect, it } from "vitest";
import type { CardInstance, GameState, PlayerState } from "./types/game";
import { RESTRICTION_IDS } from "./types/scopedModifiers";
import { dropUnitTurnMarksOffField, wasRushedThisTurn } from "./rules/turnModifiers";
import { addTurnRestrictionModifier, addTurnRuleModifier } from "./core/scopedModifiers";
import { TURN_RULE_IDS } from "./types/scopedModifiers";
import { DIRECT_BATTLE_RUSH_RESTRICTION, zenibombBlocksBattleEntry } from "./rules/restrictions";
import { trackZenibombEntries } from "./rules/rushAreaEntries";
import { XG5_CONFINE_RESTRICTION } from "./rules/xg5/xg5Core";
import { namedTextNegated } from "./rules/legend1/set6NamedEffects348";
import { attack, deckCards, inst, selfRush, skip, st, sUnit, zoneOf } from "./cardSpec/XG4-064-083.helpers";

const WEAK = sUnit("SPEC-WEAK", { bp: 1000, sp: undefined });
const STRONG = sUnit("SPEC-STRONG", { bp: 9000, sp: undefined });
const EXTRA = [WEAK, STRONG];

const ZX = "XG4-077:zx";

function loopBoard(): GameState {
  return st(
    {
      phase: "rush",
      player1: {
        operation: [inst("RS-433", "nk")],
        command: [{ ...inst("XG4-077", "zx"), commandHeld: false }],
        discard: Array.from({ length: 3 }, (_, i) => inst("TST-UNIT-0", `d${i}`)),
        hand: [inst("TST-OP", "h1"), inst("TST-OP", "h2")],
        power: [],
        deck: deckCards(6),
      },
      player2: { deck: deckCards(3, "e") },
    },
    EXTRA,
  );
}

/** ZX を場からコマンドゾーンへ戻す（報告のループではゾードアップの素材→山札→スカイコンテナでコマンドゾーンに戻っていた）。 */
function returnZxToCommand(s: GameState): GameState {
  const p = s.players.player1;
  const card = p.rush.find((c) => c.instanceId === ZX)!;
  const { rushedThisTurn: _r, ...clean } = card as CardInstance & { rushedThisTurn?: boolean };
  return {
    ...s,
    players: { ...s.players, player1: { ...p, rush: p.rush.filter((c) => c.instanceId !== ZX), command: [...p.command, { ...clean, commandHeld: false }] } },
  };
}

function rushedMark(instanceId: string, restriction: string = RESTRICTION_IDS.RUSHED_THIS_TURN) {
  return { kind: "restriction" as const, instanceId, restriction, scope: "turn" as const };
}

describe("場を離れたカードの「このターン」の印（R-ZONE-04）", () => {
  it("XG4-077 を同じターンに何度コマンドゾーンから出し直しても、そのたびに RS-433 ネコマルが発動する（報告 zw6HQXoX）", () => {
    let s = loopBoard();
    for (let round = 1; round <= 5; round += 1) {
      s = selfRush(s, "command", ZX);
      expect(zoneOf(s, "player1", ZX), `round ${round}`).toBe("rush");
      expect(s.pendingEffectChoice?.sourceCardId, `round ${round}`).toBe("RS-433");
      s = skip(s);
      expect(s.pendingEffectChoice, `round ${round}`).toBeUndefined();
      expect(wasRushedThisTurn(s.players.player1, ZX)).toBe(true);
      s = returnZxToCommand(s);
    }
  });

  it("印が残ったまま保存・共有された盤面（修正前の盤面）でも、出し直した ZX でネコマルが発動する", () => {
    const base = loopBoard();
    const stale: GameState = {
      ...base,
      players: { ...base.players, player1: { ...base.players.player1, modifiers: [rushedMark(ZX)] } },
    };
    const s = selfRush(stale, "command", ZX);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-433");
  });

  it("場のユニットが撃破されたら、そのユニットのラッシュ済みの印はその操作のうちに消える", () => {
    const s0 = st(
      {
        phase: "battle",
        player1: { battle: [inst("SPEC-WEAK", "w")], modifiers: [rushedMark("SPEC-WEAK:w")], deck: deckCards(3) },
        player2: { battle: [inst("SPEC-STRONG", "s")], deck: deckCards(3, "e") },
      },
      EXTRA,
    );
    expect(wasRushedThisTurn(s0.players.player1, "SPEC-WEAK:w")).toBe(true);
    const s = attack(s0, "SPEC-WEAK:w", "SPEC-STRONG:s");
    expect(zoneOf(s, "player1", "SPEC-WEAK:w")).toBe("discard");
    expect(wasRushedThisTurn(s.players.player1, "SPEC-WEAK:w")).toBe(false);
  });

  it("dropUnitTurnMarksOffField: 場のユニットの印・ほかの修飾子は残し、場にいないカードのユニット用の印だけ消す", () => {
    const marks = [
      RESTRICTION_IDS.RUSHED_THIS_TURN,
      RESTRICTION_IDS.CANNOT_ENTER_BATTLE,
      RESTRICTION_IDS.BAKI_BAKI_EXTRA_ATTACK,
      RESTRICTION_IDS.WING_TURN_NO_STRIKE,
      RESTRICTION_IDS.NO_STRIKE_AFTER_RIDEOFF,
      // そのユニット自身の「このターン、…できない」（2026-12-12 X 報告: RS-326 猫だましで出したユニットを出し直してもアタック・ストライクできなかった）。
      "neko_damashi_no_attack_strike",
      "no_attack_this_turn",
      "xg5_no_strike_this_turn",
      "xg2_no_strike_this_turn",
      "xg5_attack_and_strike_once",
      // 2026-12-13 横展開: コンファインベントの無効・ゼニボムの目印・直接バトルエリアにラッシュした目印・ライドなしでバトルできるビークル。
      "xg5_064_named_text_negated",
      "zenibomb_new_rush_entry",
      "direct_battle_rush",
      "vehicle_battle_without_ride",
    ];
    const otherRule = { kind: "rule" as const, ruleId: "some_turn_rule", scope: "turn" as const, sourceCardId: "TST-OP" };
    const s0 = st(
      {
        phase: "rush",
        player1: {
          rush: [inst("SPEC-WEAK", "on")],
          hand: [inst("SPEC-WEAK", "off")],
          modifiers: [...marks.map((m) => rushedMark("SPEC-WEAK:on", m)), ...marks.map((m) => rushedMark("SPEC-WEAK:off", m)), otherRule] as PlayerState["modifiers"],
        },
      },
      EXTRA,
    );
    const s = dropUnitTurnMarksOffField(s0);
    const left = s.players.player1.modifiers ?? [];
    expect(left.filter((m) => m.kind === "restriction" && m.instanceId === "SPEC-WEAK:on")).toHaveLength(marks.length);
    expect(left.filter((m) => m.kind === "restriction" && m.instanceId === "SPEC-WEAK:off")).toHaveLength(0);
    expect(left).toContainEqual(otherRule);
    // 「ラッシュフェイズに1度」の使用記録（XG3-069 カメンライド等）も、場を離れたユニットの分は消す。
    const used = dropUnitTurnMarksOffField({
      ...s0,
      players: { ...s0.players, player1: { ...s0.players.player1, fieldAbilityUsedThisRush: ["SPEC-WEAK:on", "SPEC-WEAK:off"] } },
    });
    expect(used.players.player1.fieldAbilityUsedThisRush).toEqual(["SPEC-WEAK:on"]);
    // 消すものが無ければ同じ state を返す（CPU の探索で毎回作り直さない）。
    expect(dropUnitTurnMarksOffField(s)).toBe(s);
  });
  it("直接バトルエリアにラッシュしたユニットが場を離れてゼニボムのターンにラッシュエリアへ出し直されたら、バトルエリアに出られない（古い目印で抜けない）", () => {
    // 1回目: 直接バトルエリアにラッシュした（目印が付く）→ 手札に戻った。
    let s = st({ phase: "rush", player1: { battle: [inst("SPEC-WEAK", "u")] } }, EXTRA);
    s = { ...s, players: { ...s.players, player1: addTurnRuleModifier(addTurnRestrictionModifier(s.players.player1, "SPEC-WEAK:u", DIRECT_BATTLE_RUSH_RESTRICTION), TURN_RULE_IDS.ZENIBOMB) } };
    const left = { ...s, players: { ...s.players, player1: { ...s.players.player1, battle: [], hand: [inst("SPEC-WEAK", "u")] } } };
    const dropped = dropUnitTurnMarksOffField(left);
    // 2回目: 同じカードをラッシュエリアに出した（ゼニボムの目印が付く）。
    const before = dropped;
    const after = { ...dropped, players: { ...dropped.players, player1: { ...dropped.players.player1, hand: [], rush: [inst("SPEC-WEAK", "u")] } } };
    const tracked = trackZenibombEntries(before, after);
    expect(zenibombBlocksBattleEntry(tracked.players.player1, "SPEC-WEAK:u")).toBe(true);
  });

  it("XG5-064 コンファインベントで無効にされたユニットが場を離れて出し直されたら、効果名を持つテキストは無効でない", () => {
    let s = st({ phase: "battle", player1: { rush: [inst("SPEC-WEAK", "u")] } }, EXTRA);
    s = { ...s, players: { ...s.players, player1: addTurnRestrictionModifier(s.players.player1, "SPEC-WEAK:u", XG5_CONFINE_RESTRICTION) } };
    expect(namedTextNegated(s, "player1", { cardId: "SPEC-WEAK", instanceId: "SPEC-WEAK:u" })).toBe(true);
    const left = dropUnitTurnMarksOffField({ ...s, players: { ...s.players, player1: { ...s.players.player1, rush: [], hand: [inst("SPEC-WEAK", "u")] } } });
    const back = { ...left, players: { ...left.players, player1: { ...left.players.player1, hand: [], rush: [inst("SPEC-WEAK", "u")] } } };
    expect(namedTextNegated(back, "player1", { cardId: "SPEC-WEAK", instanceId: "SPEC-WEAK:u" })).toBe(false);
  });
});
