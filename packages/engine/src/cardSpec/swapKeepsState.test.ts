/**
 * 置き換えで引き継ぐホールド／リリースの状態（R-REPL-04。公式用語集ver1.0「2枚のカードの配置を、ホールドやリリースの状態はそのままに置き換えること」
 * atwiki/page-1413）。2027-01-02 ユーザー「#358と一緒に1,2は修正して」。全カードは sweep/battleEntryInPlaceAllCards・heldOnRushAllCards。
 */
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions } from "../index";
import { getActionPlayerId } from "../core/legalActions";
import type { CardInstance, GameState } from "../types/game";
import { MORPH_RUSHER, mount, p1Battle, rideOff } from "./XG2-042-061.helpers";
import { deckCards, enemyRushes, inst, powerCards, sUnit } from "./XG6-045-065.helpers";

const field = (s: GameState) => [...s.players.player1.battle, ...s.players.player1.rush];
const find = (cards: CardInstance[], id: string) => cards.find((c) => c.instanceId === id);
const answer = (s: GameState, pick: "use" | "skip" | string): GameState => {
  const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s));
  const a = pick === "skip" ? legal.find((x) => x.type === "skip_effect_choice") : pick === "use" ? legal.find((x) => x.type !== "skip_effect_choice") : legal.find((x) => "instanceId" in x && x.instanceId === pick);
  const r = applyAction(s, a!);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

describe("カメンライド・メモリチェンジ: 置き換えられたユニットは、コマンドのホールド状態を引き継ぐ", () => {
  // RC の効果を持つユニットに置き換える: XG1-064 仮面ライダーディケイド アギトGF・XG3-080 仮面ライダーW・HJ。
  const open = (self: string, into: string, held: boolean, hover: boolean) =>
    rideOff(
      mount(
        p1Battle({
          rush: [{ ...inst(self, "self"), stackedCards: [inst("RS-001", "under")] }, inst("RS-466", "v"), ...(hover ? [inst("RS-385", "hover")] : [])],
          command: [inst("TST-OP-ET", "c0"), { ...inst(into, "in"), commandHeld: held }, inst("TST-OP-ET", "c1")],
          power: powerCards(8),
          deck: deckCards(8),
        }, { battle: [inst("SPEC-DA-S", "foe")], command: [inst("TST-OP-ET", "ec")], deck: deckCards(8, "e") }, [sUnit("SPEC-DA-S", { category: "DA", bp: 1000 })]),
        `${self}:self`,
        "RS-466:v",
      ),
      true,
    );

  it.each([
    ["XG2-077", "XG1-064"],
    ["XP-004", "XG1-064"],
    ["XG6-036", "XG3-080"],
  ])("%s → %s", (self, into) => {
    for (const held of [true, false]) {
      const s = answer(open(self, into, held, false), `${into}:in`);
      expect(s.players.player1.command.map((c) => c.instanceId)).toEqual(["TST-OP-ET:c0", `${self}:self`, "TST-OP-ET:c1"]);
      expect(!!find(s.players.player1.command, `${self}:self`)?.commandHeld).toBe(held);
      expect(find(field(s), `${into}:in`)).toBeDefined();
      expect(s.players.player1.discard.map((c) => c.instanceId), "重ねていたカードは捨札").toContain("RS-001:under");
    }
  });

  it.each([
    ["XG2-077", "XG1-064"],
    ["XG6-036", "XG3-080"],
  ])("%s: グリーンホバー【特殊消化弾】を置いた直後に尋ね、答えたあとで、出したユニットの RC の効果を発動する", (self, into) => {
    const plain = answer(open(self, into, true, false), `${into}:in`);
    for (const how of ["use", "skip"] as const) {
      const asked = answer(open(self, into, true, true), `${into}:in`);
      expect(asked.pendingEffectChoice?.sourceCardId).toBe("RS-385");
      const s = answer(asked, how);
      expect(!!find(s.players.player1.command, `${self}:self`)?.commandHeld).toBe(how === "skip");
      expect(s.deferredSwapRideOff).toBeUndefined();
      expect(s.pendingEffectChoice?.effectId).toBe(plain.pendingEffectChoice?.effectId);
      expect(s.pendingEffectChoice?.sourceCardId).toBe(into);
      expect(s.log.filter((l) => l.includes("riding_combo")).length).toBe(plain.log.filter((l) => l.includes("riding_combo")).length);
    }
  });
});

it("モーフでも、置き換えられたユニットに重ねていたカードは捨札になる（消えない）", () => {
  let s = enemyRushes({ battle: [{ ...inst("XG5-074", "host"), stackedCards: [inst("RS-001", "under")] }], command: [inst("RK-245", "kiba")], power: powerCards(5) }, "SPEC-MORPH-RUSHER:e", [MORPH_RUSHER]);
  s = answer(s, "RK-245:kiba");
  expect(s.players.player1.discard.map((c) => c.instanceId)).toContain("RS-001:under");
});

describe("「※これはラッシュするとき、可能ならホールド状態で置く。」のカードは、リリース状態のユニットと置き換えてもホールド状態で出る", () => {
  it("RK-245 仮面ライダーキバ: リリース状態の XG5-074 とモーフ（atwiki/page-1413・page-876 カード評価）", () => {
    for (const hostHeld of [true, false]) {
      let s = enemyRushes({ battle: [{ ...inst("XG5-074", "host"), commandHeld: hostHeld }], command: [inst("RK-245", "kiba")], power: powerCards(5) }, "SPEC-MORPH-RUSHER:e", [MORPH_RUSHER]);
      s = answer(s, "RK-245:kiba");
      expect(find(s.players.player1.battle, "RK-245:kiba")?.commandHeld).toBe(true);
      expect(!!find(s.players.player1.command, "XG5-074:host")?.commandHeld, "キバのいたコマンドはリリース状態").toBe(false);
    }
  });
});
