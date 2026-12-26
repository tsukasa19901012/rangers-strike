/**
 * 「レジストを持つ（持たない）」を見る全カードの効果が、効果で得たレジストも見るかを確かめる（2026-12-27。sweep/wingGrantAllCards.test.ts と同じ形。
 * RK-197 アントロード【女王の僕】で得たレジストを、RK-096 ハサミジャガーや XG7-030 ゴセイヘッダーが見落としていた）。
 *
 * - 対象のカードは、本文の「※レジスト」（自分が持つキーワード）と効果名を除いて「レジスト」と書かれた全カード。表にないカードが増えると落ちる。
 * - レジストの得かた（本文・RK-197・RS-466・RS-547・RS-647・XG4-099・XP-018・RK-278・XG6-043・SR-008・SX-005・RM-051）ごとに、
 *   得る条件がそろったときと、そろわないときの両方で見る。大きさ（S・M・L）は、カードが選べる大きさに合わせる。
 * - 同じ表で、バトルで撃破されたときにレジストを使えるか（rules/resist.ts）も見る。どちらも rules/resistNow.ts で決める。
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  attackTargets, attackUntilRegister, bpOf, canEnter, choiceIds, confirm, deckCards, enter, enterWithHold, inst, legal, ncEnter, nextPhase, passEntry, pick, playOp,
  powerCards, registerOffered, releasedCat, resolveAll, rushFromHand, settle, st, strike, sUnit,
} from "../cardSpec/RK1-001-021.helpers";
import { rushOpen } from "../cardSpec/RK7-127-147.helpers";
import { rcRideOff } from "../cardSpec/RK4-064-084.helpers";
import { refsOf } from "../cardSpec/XG3-002-021.helpers";
import { rushKeepReaction } from "../cardSpec/XG3-022-041.helpers";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { all, real } from "./rushBoard";

type P = Partial<GameState["players"]["player1"]>;
type Size = "S" | "M" | "L";
const unit = (id: string, over: object = {}) => sUnit(id, { bp: 1000, sp: 1, powerCost: 1, category: "OT", ...over } as never);
const DEFS = [
  unit("SPEC-RG"),
  unit("SPEC-RG-PRINTED", { text: "※レジスト" }),
  unit("SPEC-RG-WOMAN", { features: ["女"] }),
  unit("SPEC-RG-MECHA", { features: ["メカ"] }),
  unit("SPEC-RG-SAMURAI", { features: ["侍"] }),
  unit("SPEC-RG-RED", { features: ["レッド"] }),
  unit("SPEC-RG-GYRO", { name: "レッドジャイロ" }),
  unit("SPEC-RG-M", { size: "M", category: "WB" }),
  unit("SPEC-RG-M-PRINTED", { size: "M", text: "※レジスト" }),
  unit("SPEC-RG-L", { size: "L" }),
  unit("SPEC-RG-KAMEN", { features: ["仮面ライダー"] }),
  unit("SPEC-RG-REIYOU", { features: ["レイヨウ型"] }),
  unit("SPEC-RG-ATK", { size: "L", bp: 20000 }),
];
const board = (phase: GameState["phase"], active: PlayerId, p1: P, p2: P): GameState =>
  st({ phase, activePlayer: active, player1: { deck: deckCards(5), power: powerCards(8), ...p1 }, player2: { deck: deckCards(5, "e"), power: powerCards(8, "ep"), ...p2 } }, DEFS);

/** 的のユニット u と、同じ軍に置くもの（battle は的より前に置く）。 */
type Source = { 名前: string; レジスト: boolean; size: Size; u: CardInstance; battle?: CardInstance[]; rush?: CardInstance[]; rest?: P; ridden?: boolean; stacked?: boolean };
const t = (id: string, extra: Partial<CardInstance> = {}): CardInstance => ({ ...inst(id, "t"), ...extra });
const riding = (veh: string) => ({ mountedOnInstanceId: `${veh}:veh` });
const SOURCES: Source[] = [
  { 名前: "レジストなし（S）", レジスト: false, size: "S", u: t("SPEC-RG") },
  { 名前: "本文の※レジスト（S）", レジスト: true, size: "S", u: t("SPEC-RG-PRINTED") },
  { 名前: "RK-197 女王の僕（「女」）", レジスト: true, size: "S", u: t("SPEC-RG-WOMAN"), battle: [inst("RK-197", "aura")] },
  { 名前: "RK-197 がいて「女」でない", レジスト: false, size: "S", u: t("SPEC-RG"), battle: [inst("RK-197", "aura")] },
  { 名前: "RK-197 がラッシュエリアにいる", レジスト: false, size: "S", u: t("SPEC-RG-WOMAN"), rush: [inst("RK-197", "aura")] },
  { 名前: "RS-466 にライドした", レジスト: true, size: "S", u: t("SPEC-RG", riding("RS-466")), battle: [inst("RS-466", "veh")], ridden: true },
  { 名前: "XG4-099 にライドした「メカ」", レジスト: true, size: "S", u: t("SPEC-RG-MECHA", riding("XG4-099")), battle: [inst("XG4-099", "veh")], ridden: true },
  { 名前: "XG4-099 にライドした「メカ」でないユニット", レジスト: false, size: "S", u: t("SPEC-RG", riding("XG4-099")), battle: [inst("XG4-099", "veh")], ridden: true },
  { 名前: "XP-018 と WB のコマンド（「侍」）", レジスト: true, size: "S", u: t("SPEC-RG-SAMURAI"), rest: { operation: [inst("XP-018", "op")], command: releasedCat("WB", 1, "g") } },
  { 名前: "XP-018 があって WB のコマンドがない", レジスト: false, size: "S", u: t("SPEC-RG-SAMURAI"), rest: { operation: [inst("XP-018", "op")], command: releasedCat("DA", 1, "g") } },
  { 名前: "RK-278 と捨札の「女」", レジスト: true, size: "S", u: t("RK-278"), rest: { discard: [inst("SPEC-RG-WOMAN", "d")] } },
  { 名前: "RK-278 で捨札に「女」がない", レジスト: false, size: "S", u: t("RK-278"), rest: { discard: [inst("SPEC-RG", "d")] } },
  { 名前: "XG6-043 と自軍の「女」", レジスト: true, size: "S", u: t("XG6-043"), rush: [inst("SPEC-RG-WOMAN", "w")] },
  { 名前: "XG6-043 で自軍に「女」がない", レジスト: false, size: "S", u: t("XG6-043"), rush: [inst("SPEC-RG", "w")] },
  { 名前: "SR-008 と「レッド」のコマンド", レジスト: true, size: "S", u: t("SR-008"), rest: { command: [{ ...inst("SPEC-RG-RED", "g"), commandHeld: false }] } },
  { 名前: "SR-008 で「レッド」のコマンドがない", レジスト: false, size: "S", u: t("SR-008"), rest: { command: releasedCat("DA", 1, "g") } },
  { 名前: "SX-005 と WB のコマンド", レジスト: true, size: "S", u: t("SX-005"), rest: { command: releasedCat("WB", 1, "g") } },
  { 名前: "SX-005 で WB のコマンドがない", レジスト: false, size: "S", u: t("SX-005"), rest: { command: releasedCat("OT", 1, "g") } },
  { 名前: "レジストなし（M）", レジスト: false, size: "M", u: t("SPEC-RG-M") },
  { 名前: "本文の※レジスト（M）", レジスト: true, size: "M", u: t("SPEC-RG-M-PRINTED") },
  { 名前: "RS-547 守護獣の使徒（WB の M）", レジスト: true, size: "M", u: t("SPEC-RG-M"), battle: [inst("RS-547", "aura")] },
  { 名前: "RM-051 と「レッドジャイロ」", レジスト: true, size: "L", u: t("RM-051"), rush: [inst("SPEC-RG-GYRO", "g")] },
  { 名前: "RM-051 で「レッドジャイロ」がいない", レジスト: false, size: "L", u: t("RM-051") },
  { 名前: "RS-647 に重ねた", レジスト: true, size: "L", u: t("SPEC-RG-L", { stackedCards: [inst("RS-647", "stack")] }), stacked: true },
];

const id = (s: Source) => s.u.instanceId;
/** 的のユニットのいる軍の盤面。at はそのユニットを置く場所。 */
const side = (s: Source, at: "battle" | "rush" | "hand", more: P = {}, u: CardInstance = s.u): P => ({
  ...more,
  ...s.rest,
  command: [...(s.rest?.command ?? []), ...(more.command ?? [])],
  battle: [...(more.battle ?? []), ...(s.battle ?? []), ...(at === "battle" ? [u] : [])],
  rush: [...(more.rush ?? []), ...(s.rush ?? []), ...(at === "rush" ? [u] : [])],
  hand: [...(more.hand ?? []), ...(at === "hand" ? [u] : [])],
});
const picks = (state: GameState, source: string, s: Source) => state.pendingEffectChoice?.sourceCardId === source && choiceIds(state).includes(id(s));

type Reader = {
  sizes: Size[];
  /** 的をレジスト持ちとして扱ったか。 */
  see: (s: Source) => boolean;
  /** この得かたでは試せない（理由）。 */
  skip?: (s: Source) => string | false;
};
const ridden = (s: Source) => (s.ridden ? "ライドはバトルエリアだけ" : false);
const READERS: Record<string, Reader> = {
  "RK-096": { sizes: ["S"], see: (s) => picks(ncEnter("RK-096:x", 1, {}, side(s, "battle"), DEFS), "RK-096", s) },
  "RK-118": {
    sizes: ["S"],
    see: (s) => !picks(enterWithHold(board("battle", "player1", { rush: [inst("RK-118", "x")], command: releasedCat("WB", 1) }, side(s, "battle", { rush: [inst("SPEC-RG", "other")] })), "RK-118:x", ["TST-OP:cWB0"]), "RK-118", s),
  },
  "RK-130": {
    sizes: ["S"],
    see: (s) => {
      let g = rushOpen(board("rush", "player1", { hand: [inst("RK-130", "x")], command: releasedCat("DA", 1), rush: [inst("SPEC-RG-KAMEN", "k")] }, side(s, "battle")), "player1", "RK-130:x");
      g = settle(pick(g, "SPEC-RG-KAMEN:k"));
      g = enter(nextPhase(g), "SPEC-RG-KAMEN:k");
      if (!legal(g).some((a) => a.type === "strike")) throw new Error("ストライクできない "+g.phase+JSON.stringify(legal(g).map((a)=>a.type)));
      return picks(settle(strike(g, "SPEC-RG-KAMEN:k")), "RK-130", s);
    },
  },
  "RK-192": { sizes: ["S"], see: (s) => picks(settle(rushFromHand(board("rush", "player1", { hand: [inst("RK-192", "x")], command: releasedCat("DA", 1) }, side(s, "battle")), "player1", "RK-192:x").state), "RK-192", s) },
  "RK-196": {
    sizes: ["S", "M", "L"],
    see: (s) => {
      const g = board("battle", "player1", { rush: [inst("RK-196", "x")] }, side(s, "battle"));
      const can = canEnter(g, "RK-196:x");
      if (can) expect(picks(enter(g, "RK-196:x"), "RK-196", s)).toBe(true);
      return can;
    },
  },
  "RK-198": {
    sizes: ["S"],
    see: (s) => {
      let g = board("battle", "player1", { rush: [inst("SPEC-RG-REIYOU", "p"), inst("RK-198", "x")] }, side(s, "battle", { rush: [inst("SPEC-RG", "other")] }));
      g = enter(passEntry(enter(g, "SPEC-RG-REIYOU:p")), "RK-198:x");
      if (g.pendingEffectChoice?.sourceCardId !== "RK-198") throw new Error("選択が開かない");
      if (g.pendingEffectChoice.kind === "confirm") g = confirm(g);
      expect(choiceIds(g)).toContain("SPEC-RG:other");
      return !choiceIds(g).includes(id(s));
    },
  },
  "RK-217": { sizes: ["S", "M", "L"], skip: ridden, see: (s) => attackTargets(board("battle", "player1", { battle: [inst("RK-217", "x")] }, side(s, "rush")), "RK-217:x").includes(id(s)) },
  "RS-682": { sizes: ["M"], see: (s) => picks(ncEnter("RS-682:x", s.battle ? 2 : 3, side(s, "rush", {}, { ...s.u, commandHeld: true }), {}, DEFS), "RS-682", s) },
  "RS-688": {
    sizes: ["S", "M", "L"],
    see: (s) => {
      const r = rushFromHand(board("rush", "player1", { hand: [inst("RS-688", "x")], rush: [inst("RS-644", "gw")], command: releasedCat("WB", 1) }, side(s, "battle")), "player1", "RS-688:x");
      return resolveAll(r.state).players.player2.battle.some((c) => c.instanceId === id(s) && c.commandHeld);
    },
  },
  "RM-057": { sizes: ["S"], see: (s) => !picks(ncEnter("RM-057:x", 0, {}, side(s, "battle", { rush: [inst("SPEC-RG", "other")] }), DEFS), "RM-057", s) },
  "XG1-001": { sizes: ["S"], see: (s) => picks(ncEnter("XG1-001:x", 4, {}, side(s, "battle"), DEFS), "XG1-001", s) },
  "XG3-088": {
    sizes: ["S"],
    skip: (s) => (s.ridden ? "ラッシュされたユニットはライドしていない" : s.名前.startsWith("XP-018 があって") ? "支払いのコマンドに WB がある" : s.u.cardId === "SX-005" || s.u.cardId === "XG6-043" ? "追加条件のあるラッシュ（ほかの得かたで見る）" : false),
    see: (s) =>
      refsOf(
        rushKeepReaction(board("rush", "player2", { hand: [inst("XG3-088", "x")], command: releasedCat("DA", 1) }, side(s, "hand", { command: ["WB", "ET", "OT"].flatMap((c) => releasedCat(c as never, 1, "pay")) })), "player2", id(s)),
        "XG3-088:x",
      ).length > 0,
  },
  "XG3-089": { sizes: ["S"], see: (s) => picks(settle(rcRideOff(board("battle", "player1", { rush: [inst("XG3-089", "x"), inst("RK-058", "bk")] }, side(s, "battle")), "XG3-089:x", "RK-058:bk")), "XG3-089", s) },
  "XG4-046": {
    sizes: ["S", "M", "L"],
    see: (s) => {
      const low = { ...s.u, bpModifier: 0 };
      const at = (u: CardInstance) => board("battle", "player1", { battle: [inst("XG4-046", "x")] }, side(s, "battle", {}, u));
      // BP3000 以下にそろえる（3000 より大きければレジストと関係なくアタックできる）。
      const over = bpOf(at(low), "player2", id(s)) - 3000;
      const g = at(over > 0 ? { ...low, bpModifier: -over } : low);
      expect(bpOf(g, "player2", id(s))).toBeLessThanOrEqual(3000);
      return attackTargets(g, "XG4-046:x").includes(id(s));
    },
  },
  "XG7-026": { sizes: ["S"], see: (s) => picks(ncEnter("XG7-026:x", 2, {}, side(s, "battle"), DEFS), "XG7-026", s) },
  "XG7-030": {
    sizes: ["S", "M", "L"],
    skip: (s) => (s.名前.includes("WB のコマンドがない") ? "支払いのコマンドに WB がある" : false),
    see: (s) => picks(playOp(board("rush", "player1", side(s, "battle", { hand: [inst("XG7-030", "x")], command: [...releasedCat("WB", 1, "pay"), ...releasedCat("MA", 1, "pay")] }), {}), "player1", "XG7-030:x").state, "XG7-030", s),
  },
  "バトルで撃破されたとき（rules/resist.ts）": {
    sizes: ["S", "M", "L"],
    see: (s) => registerOffered(attackUntilRegister(side(s, "battle"), id(s), { battle: [inst("SPEC-RG-ATK", "atk")] }, "SPEC-RG-ATK:atk", DEFS)),
  },
};

/** 「レジスト」と書かれているが、場のユニットがレジストを持つかは見ないカード。 */
const NOT_ABOUT_UNITS: Record<string, string> = {
  "RK-175": "レジストを無効にする", "RK-267": "レジストを使えなくする",
  "XG5-044": "捨札のカードを数える（本文の※レジスト。捨札のカードがレジストを得る効果はない）",
  "RK-197": "得かた（SOURCES）", "RK-278": "得かた（SOURCES）", "RS-466": "得かた（SOURCES）", "RS-547": "得かた（SOURCES）", "RS-647": "得かた（SOURCES）", "SR-008": "得かた（SOURCES）",
  "RM-051": "得かた（SOURCES）", "SX-005": "得かた（SOURCES）", "XG4-099": "得かた（SOURCES）", "XG6-043": "得かた（SOURCES）", "XP-018": "得かた（SOURCES）",
};

describe("「レジストを持つ」を見る全カード", () => {
  it("本文に「レジスト」と書かれた全カードが、このテストの表にある", () => {
    const mentions = all
      .filter((d) => {
        const text = (d.text ?? "").normalize("NFKC").replace(/【[^】]*】/g, " ").replace(/(^|\s)※レジスト(?=$|[\s※(])/g, " ");
        return real(d) && text.includes("レジスト");
      })
      .map((d) => d.id);
    const listed = [...Object.keys(READERS).filter((k) => /^[A-Z]/.test(k)), ...Object.keys(NOT_ABOUT_UNITS)];
    expect(mentions.sort()).toEqual(listed.sort());
  });

  for (const [cardId, r] of Object.entries(READERS)) {
    for (const s of SOURCES) {
      if (!r.sizes.includes(s.size) || r.skip?.(s)) continue;
      it(`${cardId}: ${s.名前} → レジストを${s.レジスト ? "持つ" : "持たない"}`, () => expect(r.see(s)).toBe(s.レジスト));
    }
  }

  it("場のユニットがレジストを持つかは rules/resistNow.ts で決める（カードの効果のファイルで cardHasRegisterKeyword や cardHasKeyword(…, \"register\") を使わない）", () => {
    const src = join(__dirname, "..");
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !/\.test\.ts$|elpers\.ts$/.test(f)).map((f) => f.replace(/\\/g, "/"));
    const users = files.filter((f) => /cardHasKeyword\([^;]*?"register"|cardHasRegisterKeyword\(/.test(readFileSync(join(src, f), "utf8")));
    // xg7b は敵軍コマンド（場のユニットではない）を見る XG7-026 だけ。
    expect(users.sort()).toEqual(["keywords/registerReaction.ts", "rules/resist.ts", "rules/resistNow.ts", "rules/xg7/xg7bEffects.ts"]);
  });
});
