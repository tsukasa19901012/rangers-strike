/**
 * 「これがバトルで敵軍ユニットを撃破したとき」は、相打ちでも発動する（#203。R-BTL-02: 互いに相手を撃破したことになる。12/13 の利用者の裁定）。
 *
 * 文面に「これが…ユニットを…撃破したとき」とある全カードでアタックし、勝ったとき（敵軍の BP が 1000 低い）に発動する相手には、相打ち（BP が同じ）でも
 * 発動することを見る。相手は、大きさ・特徴・カテゴリ・SP・BP の下三桁を変えて、どのカードの条件にも合うようにする。
 *
 * 相手がレジストを使えるときは、レジストを聞くより先に発動することも見る（R-TIME-01・R-KW-RESIST-05。2026-12-26 報告: XG5-052 電王CF の
 * 【俺達の必殺技】よりレジストが先になっていた）。
 */
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { effectiveBp } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { allFieldCards, allOperations, mk } from "./effectBoard";
import { plainUnits } from "./rushBoard";
import { placed } from "./triggerBoard";

const text = (d: { text?: string }) => (d.text ?? "").normalize("NFKC");
const targets = allFieldCards.filter((d) => /これが[^。]*(ユニット|敵軍ユニット)を(バトルで)?撃破した(とき|時|なら)/.test(text(d)));
const allFeatures = [...new Set(allFieldCards.flatMap((d) => d.features ?? []))];
const FOE = "TST-TIE-FOE";
const GENERIC = /^player\d\|(battle|rush|move_to_battle|pass_battle_entry|end_phase|number_combo|enter_battle|rule_destroy)\b/;

/** 撃破された側の守り。留まっても撃破した事実は残る（R-DESTROY-02・R-KW-RESIST-05）。 */
type Guard = "" | "レジストを使う" | "レジストを使わない" | "超シールド進化を使う" | "超シールド進化を使わない";
const GUARDS: Guard[] = ["レジストを使う", "レジストを使わない", "超シールド進化を使う", "超シールド進化を使わない"];
/** 撃破して捨札になるユニットを別の場所へ動かすので、「撃破されるとき」にかわりを出されると（超シールド進化）何も起きないもの。 */
const MOVES_DESTROYED = new Set(["RS-133", "SX-005", "XG4-010", "XG5-052"]);
/** 「撃破したユニットが捨札になるなら捨札にしたあとで選ぶ」ので、レジストのあとに発動するもの。 */
const AFTER_DISCARD = new Set(["RS-212"]);

/** 5カテゴリのコマンド（XG6-035・SX-005 のように、コマンドのカテゴリで力が変わるカードのため）。 */
const COMMANDS = ["WB", "MA", "OT", "ET", "DA"].map((cat) => allOperations.find((d) => d.category === cat)!.id);

/** NC の順番で出して、FOE にアタックできるところまで進める。plus500 は、BP の下三桁が 500 どうしのバトルにするため。 */
function ready(card: (typeof targets)[number], size: "S" | "L", plus500: boolean, wing: boolean, resist: Guard = ""): { s: GameState; attack: GameAction; id: string } | undefined {
  const { s: s0, card: me } = placed(card, "rush", "player1", "battle");
  const n = Math.max(0, ((card as { comboNumber?: number }).comboNumber ?? 1) - 1);
  const fillers = Array.from({ length: n }, (_, i) => mk(plainUnits[i % plainUnits.length]!.id));
  // 効果のない L ユニットはないので、S の1枚の大きさだけを変える。
  const base = { ...plainUnits.find((d) => d.size === "S")!, size };
  const foe = { ...base, id: FOE, name: "ためしの相手", sp: 1, bp: 1000, category: resist.startsWith("超シールド") ? "WB" : "DA", features: allFeatures, text: resist.startsWith("レジスト") ? "※レジスト" : "", powerCost: 3 } as typeof base;
  const p2 = s0.players.player2;
  let s: GameState = {
    ...s0,
    definitions: { ...s0.definitions, [FOE]: foe, ...(plus500 ? { [card.id]: { ...card, bp: Number(card.bp) + (Number(card.bp) % 1000 === 500 ? 0 : 500) } } : {}) },
    players: { ...s0.players, player1: { ...s0.players.player1, battle: fillers, command: COMMANDS.map((id, i) => mk(id, { instanceId: `C~${i}`, commandHeld: false })) }, player2: { ...p2, ...(resist.startsWith("超シールド") ? { rush: [mk("RS-052", { instanceId: "RS-052~g" }), ...p2.rush] } : {}), battle: [mk(FOE, { instanceId: `${FOE}~1` }), ...p2.battle.filter((c) => !c.commandHeld).slice(0, 2)] } },
  };
  const isAttack = (a: GameAction) => a.type === "battle" && a.attackerInstanceId === me.instanceId && a.defenderInstanceId === `${FOE}~1`;
  // ウイング: ラッシュエリアでホールドしてアタックする（「ウイングでアタックするときはナンバーに関係なく発動する」）。
  let next: GameAction | undefined = getLegalActions(s).find((a) => wing ? a.type === "hold_for_wing" && a.instanceId === me.instanceId : (a.type === "move_to_battle" && a.instanceId === me.instanceId) || (a.type === "initiate_command_payment" && a.sourceInstanceId === me.instanceId));
  for (let i = 0; i < 40 && next; i++) {
    const r = applyAction(s, next);
    if (!r.ok) return undefined;
    s = r.state;
    const legal = getLegalActions(s);
    const attack = legal.find(isAttack);
    if (attack) return { s, attack, id: me.instanceId };
    const actor = getActionPlayerId(s);
    const mine = legal.filter((a) => a.playerId === actor && a.type !== "end_phase");
    next = actor === "player2" ? mine.find((a) => /^(pass|skip|decline)/.test(a.type)) ?? mine[0] : mine.find((a) => /^(resolve|confirm)_/.test(a.type) && !JSON.stringify(a).includes(FOE)) ?? mine.find((a) => /^(skip|pass)_/.test(a.type) && a.type !== "pass_battle_entry");
  }
  return undefined;
}

/** アタックして、撃破したことで発動したか（このカードの選択が開いた・行が出た・ダメージを与えた）。 */
function attackWith(b: NonNullable<ReturnType<typeof ready>>, cardId: string, diff: number, resist: string): { fired: string; foeGone: boolean; meGone: boolean; beforeResist?: boolean } {
  const me = [...b.s.players.player1.battle, ...b.s.players.player1.rush].find((c) => c.instanceId === b.id)!;
  const bp = effectiveBp(b.s, "player1", me) - diff;
  let s: GameState = { ...b.s, definitions: { ...b.s.definitions, [FOE]: { ...b.s.definitions![FOE]!, bp } } };
  const from = s.log.length;
  const fired = new Set<string>();
  let foeGone = false;
  let meGone = false;
  // 相手にレジストを聞いた時点で、もう発動していたか（聞かれなかったら undefined）。
  let beforeResist: boolean | undefined;
  const lines = () => s.log.slice(from).filter((l) => l.includes(`|${cardId}|`) && !GENERIC.test(l) && !/chase|register|stay/.test(l));
  let next: GameAction | undefined = b.attack;
  for (let i = 0; i < 60 && next; i++) {
    const r = applyAction(s, next);
    if (!r.ok) break;
    s = r.state;
    // レジストで留まっても、撃破した事実は残る（R-KW-RESIST-05）。
    if ((next.type === "use_register" || next.type === "use_super_shield") && next.playerId === "player2") foeGone = true;
    foeGone ||= !s.players.player2.battle.some((c) => c.instanceId === `${FOE}~1`);
    meGone ||= ![...s.players.player1.battle, ...s.players.player1.rush].some((c) => c.instanceId === b.id);
    const battled = !s.pendingBattle;
    if (battled && s.pendingEffectChoice?.sourceCardId === cardId) fired.add(s.pendingEffectChoice.effectId);
    if (battled && (s.pendingDamagePayment || s.players.player2.damage > b.s.players.player2.damage)) fired.add("ダメージ");
    if (s.pendingRegister?.ownerPlayerId === "player2") beforeResist ??= fired.size > 0 || lines().length > 0;
    if (!Object.entries(s).some(([k, v]) => k.startsWith("pending") && k !== "pendingBattleEntry" && v != null)) break;
    const actor = getActionPlayerId(s);
    const mine = getLegalActions(s).filter((a) => a.playerId === actor);
    next = s.pendingRegister && (actor === "player1" || resist.endsWith("使わない")) ? mine.find((a) => a.type === "pass_register") : resist === "超シールド進化を使う" && mine.some((a) => a.type === "use_super_shield") ? mine.find((a) => a.type === "use_super_shield") : (mine.find((a) => /^(resolve|confirm)_/.test(a.type)) ?? mine.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? mine[0]);
  }
  for (const l of lines()) fired.add(l.split("|")[1]!);
  return { fired: [...fired].sort().join(" "), foeGone, meGone, beforeResist };
}

describe("「これがバトルで敵軍ユニットを撃破したとき」は、相打ちでも発動する", () => {
  it(`対象 ${targets.length} 枚`, async () => {
    const problems: string[] = [];
    const works = new Set<string>();
    const ordered = new Set<string>();
    for (const card of targets) {
      await yieldToEventLoop();
      for (const size of ["S", "L"] as const)
        for (const [plus500, wing, resist] of [[false, false, ""], [true, false, ""], [false, true, ""], ...GUARDS.flatMap((g) => [[false, false, g], [true, false, g]] as const)] as const) {
          const b = ready(card, size, plus500, wing, resist);
          if (!b) continue;
          const win = attackWith(b, card.id, 1000, resist);
          const tie = attackWith(b, card.id, 0, resist);
          if (process.env.SWEEP_SHOW) console.log(card.id, card.name, size, plus500, wing, resist, JSON.stringify(win), JSON.stringify(tie));
          // 守りがなければ勝って発動する相手だけを見る。
          const plain = ready(card, size, plus500, wing);
          if (!plain || !attackWith(plain, card.id, 1000, "").fired) continue;
          works.add(card.id);
          if (resist === "超シールド進化を使う" && MOVES_DESTROYED.has(card.id)) continue;
          if (!win.fired) problems.push(`${card.id} ${card.name}（${size}${plus500 ? "・下三桁500" : ""}・相手が${resist}）: 勝っても発動しない`);
          if (!tie.fired) problems.push(`${card.id} ${card.name}（${size}${plus500 ? "・下三桁500" : ""}${wing ? "・ウイング" : ""}${resist ? `・相手が${resist}` : ""}）: 相打ちでは発動しない`);
          if (resist.startsWith("レジスト") && !AFTER_DISCARD.has(card.id)) {
            for (const [how, r] of [["勝ったとき", win], ["相打ち", tie]] as const) {
              if (r.beforeResist === false) problems.push(`${card.id} ${card.name}（${size}${plus500 ? "・下三桁500" : ""}・${how}）: 相手のレジストが先に開く`);
              if (r.beforeResist) ordered.add(card.id);
            }
          }
        }
    }
    expect(problems).toEqual([]);
    expect(works.size).toBeGreaterThan(15);
    // 行き先を変えるカードは、変えたらレジストを聞かないので、ここには入らない（cardSpec/destroyerBeforeResist.test.ts）。
    expect(ordered.size).toBeGreaterThan(12);
    if (process.env.SWEEP_SHOW) console.log("ordered", [...ordered].join(" "), "works", [...works].join(" "));
  }, 120_000);
});
