/**
 * 「これがバトルで敵軍ユニットを撃破したとき」は、「自軍ターン中」「アタックして」と書かれていなければ、敵軍ターンにアタックされて撃破したときも発動する。
 *
 * 2026-12-27 に見つけた不具合: SX-005 仮面ライダーW・CJX【ビッカーファイナリュージョン】の MA の能力は、自分がアタックしたときだけ働き、
 * アタックされて返り討ちにしたとき・そのときの相打ちでは何も起きなかった（rules/operationCounters.ts の守り側で、promo の処理だけ呼んでいなかった）。
 *
 * 文面に「撃破した／撃破して捨札にした」とある全カードを、撃破する本人（self）と、場にいるだけのカード・ライドされたビークル（watch）で置き、
 * 自軍ターンにアタックして撃破したときに発動する相手には、敵軍ターンにアタックされて撃破したとき・相打ちでも同じ効果が発動することを見る。
 * 「自軍ターン中」「アタックして」と書かれたカードは、敵軍ターンには発動しないことを見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { effectiveBp } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { createTestState } from "../testing/fixtures";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState } from "../types/game";
import { allFieldCards, allOperations, mk } from "./effectBoard";
import { plainUnits } from "./rushBoard";

const clauses = (d: CardDefinition) => (d.text ?? "").normalize("NFKC").split(/(?<=。)|(?=※)|(?=【)/);
/** 「バトルで」撃破したことで働く文（「そうして撃破した」「この効果で撃破した」は、効果での撃破の続き）。 */
const DESTROY = /(これ|ユニット)が[^。]*ユニットを(バトルで)?撃破(した(とき|時|なら)|して捨札にしたとき)|「仮面ライダー」を持つユニットがユニットを撃破して/;
const ONLY_OWN = /自軍ターン中|アタックして/;
const targets = allFieldCards.filter((d) => clauses(d).some((c) => DESTROY.test(c)));
const ownTurnOnly = (d: CardDefinition) => clauses(d).filter((c) => DESTROY.test(c)).every((c) => ONLY_OWN.test(c));
const byId = new Map([...allFieldCards, ...allOperations].map((d) => [d.id, d] as const));
const allFeatures = [...new Set(allFieldCards.flatMap((d) => d.features ?? []))];
/** 5カテゴリのコマンド（SX-005・XG6-035 のように、コマンドのカテゴリで力が変わるカードのため）。 */
const COMMANDS = ["WB", "MA", "OT", "ET", "DA"].map((cat) => allOperations.find((d) => d.category === cat)!.id);
const FOE = "TST-FOE";
const ALLY = "TST-ALLY";

type Shape = { where: "self" | "watch"; size: "S" | "L"; plus500: boolean };
/** turn: どちらのターン（＝どちらがアタックするか）。diff: 相手の BP がどれだけ低いか（0 なら相打ち）。 */
type Battle = { turn: "player1" | "player2"; diff: number };

function setUp(card: CardDefinition, { where, size, plus500 }: Shape, { turn, diff }: Battle): GameState {
  const plain = plainUnits.find((d) => d.size === "S")!;
  const foe = { ...plain, id: FOE, name: "ためしの相手", size, sp: 1, bp: 1000, category: "DA", features: allFeatures, text: "", powerCost: 3 } as CardDefinition;
  const ally = { ...plain, id: ALLY, name: "ためしの味方", size: "S", sp: 1, bp: 5000, category: "DA", features: allFeatures, text: "", powerCost: 3 } as CardDefinition;
  const me = mk(where === "self" ? card.id : ALLY, { instanceId: "ME" });
  const watcher = mk(card.id, { instanceId: "WATCH" });
  const ridden = where === "watch" && card.type === "vehicle";
  const fill = (from: number, n: number) => plainUnits.slice(from, from + n).map((d) => mk(d.id));
  const s = createTestState({
    turn: 5,
    phase: "battle",
    activePlayer: turn,
    player1: {
      deck: fill(0, 8),
      battle: ridden ? [{ ...me, mountedOnInstanceId: "WATCH" }, watcher] : [me],
      rush: where === "watch" && !ridden ? [watcher] : [],
      command: COMMANDS.map((id, i) => mk(id, { instanceId: `C${i}`, commandHeld: false })),
      power: fill(0, 6),
      discard: fill(8, 4),
    },
    player2: {
      deck: fill(0, 8),
      battle: [mk(FOE, { instanceId: "FOE" }), mk(FOE, { instanceId: "FOE2" })],
      rush: [mk(FOE, { instanceId: "FOE3" })],
      power: [...fill(0, 5), mk(FOE)],
      command: [mk(FOE, { instanceId: "FC" })],
    },
  });
  const own: Record<string, CardDefinition> = { [FOE]: foe, [ALLY]: ally, [card.id]: plus500 && card.bp !== undefined ? { ...card, bp: Number(card.bp) + (Number(card.bp) % 1000 === 500 ? 0 : 500) } : card };
  const definitions: GameState["definitions"] = { ...s.definitions };
  for (const p of Object.values(s.players)) for (const zone of Object.values(p)) if (Array.isArray(zone)) for (const c of zone as CardInstance[]) if (c?.cardId) definitions[c.cardId] = own[c.cardId] ?? byId.get(c.cardId)!;
  const board: GameState = { ...s, definitions };
  // アタックするとき・されるときの BP の増減は、差の 1000 より小さいか、撃破できなければ対象から外れる（gone）。
  const bp = effectiveBp(board, "player1", board.players.player1.battle[0]!);
  return { ...board, definitions: { ...definitions, [FOE]: { ...foe, bp: Math.max(0, bp - diff) } } };
}

/** バトルして、撃破したことで発動した効果（このカードの選択・名前のある効果・相手へのダメージ）。撃破しなければ undefined。 */
function fired(card: CardDefinition, shape: Shape, battle: Battle): string | undefined {
  let s = setUp(card, shape, battle);
  const from = s.log.length;
  const damage = s.players.player2.damage;
  const out = new Set<string>();
  let gone = false;
  const [attackerInstanceId, defenderInstanceId] = battle.turn === "player1" ? ["ME", "FOE"] : ["FOE", "ME"];
  let next: GameAction | undefined = { type: "battle", playerId: battle.turn, attackerInstanceId, defenderInstanceId };
  for (let i = 0; i < 60 && next; i++) {
    const r = applyAction(s, next);
    if (!r.ok) break;
    s = r.state!;
    gone ||= !s.players.player2.battle.some((c) => c.instanceId === "FOE");
    if (!s.pendingBattle && s.pendingEffectChoice?.sourceCardId === card.id) out.add(s.pendingEffectChoice.effectId);
    if (!s.pendingBattle && (s.pendingDamagePayment || s.players.player2.damage > damage)) out.add("ダメージ");
    if (!Object.entries(s).some(([k, v]) => k.startsWith("pending") && k !== "pendingBattleEntry" && v != null)) break;
    const actor = getActionPlayerId(s);
    const mine = getLegalActions(s).filter((a) => a.playerId === actor);
    next = mine.find((a) => a.type === "pass_register") ?? mine.find((a) => /^(resolve|confirm)_/.test(a.type)) ?? mine.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? mine[0];
  }
  for (const l of s.log.slice(from)) if (l.includes(`|${card.id}|`) && /\|(named_effect|destroy_effect)\|/.test(l) && !/recruit_from_discard/.test(l)) out.add(l.split("|")[1]!);
  return gone ? [...out].sort().join(" ") : undefined;
}

describe("「これがバトルで敵軍ユニットを撃破したとき」は、アタックされて撃破したときも発動する", () => {
  it(`対象 ${targets.length} 枚`, async () => {
    const problems: string[] = [];
    const both = new Set<string>();
    const own = new Set<string>();
    for (const card of targets) {
      await yieldToEventLoop();
      for (const where of card.type === "unit" ? (["self", "watch"] as const) : (["watch"] as const))
        for (const size of ["S", "L"] as const)
          for (const plus500 of [false, true]) {
            const shape = { where, size, plus500 };
            const label = `${card.id} ${card.name}（${where === "self" ? "本人" : "場にいる"}・相手は${size}${plus500 ? "・下三桁500" : ""}）`;
            const attacking = fired(card, shape, { turn: "player1", diff: 1000 });
            const attacked = fired(card, shape, { turn: "player2", diff: 1000 });
            if (ownTurnOnly(card)) {
              if (attacking) own.add(card.id);
              if (attacked) problems.push(`${label}: 敵軍ターンなのに発動した（${attacked}）`);
              continue;
            }
            if (!attacking) continue;
            both.add(card.id);
            const tie = fired(card, shape, { turn: "player2", diff: 0 });
            if (attacked !== attacking) problems.push(`${label}: アタックすると「${attacking}」、アタックされて撃破すると「${attacked}」`);
            if (tie !== undefined && !tie) problems.push(`${label}: アタックされて相打ちになると発動しない`);
          }
    }
    if (process.env.SWEEP_SHOW) console.log("両方のターン", [...both].join(" "), "自軍ターンだけ", [...own].join(" "));
    expect(problems).toEqual([]);
    expect([...both].sort()).toEqual(expect.arrayContaining(["RK-238", "RK-324", "RS-346", "SX-005", "XG4-046", "XG4-092"]));
    expect([...own].sort()).toEqual(expect.arrayContaining(["RS-133", "RS-178", "XG5-052", "XG6-035"]));
  }, 120_000);
});
