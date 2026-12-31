/**
 * 「このとき出したユニットの効果は発動しない」— 出したユニットの「ラッシュしたとき」は発動しない（#200: RS-371・XG5-082・
 * XG5-078 では、行動の後処理が普通のラッシュとして拾って発動していた）。「バトルエリアに出たとき」は止まらない
 * （R-RUSH-24。sweep/silentBattleEntryAllCards.test.ts）。
 *
 * 文面にこう書いてあるカードを全部集め（新しく足したカードも入る）、出せるカードを「ラッシュしたとき」に必ず動くユニットにして動かす。
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState, PlayerId } from "../types/game";
import { allCards, runAllWays } from "./allTriggers";
import { allFieldCards, mk, type Tweak } from "./effectBoard";

const SILENT = /(出した|戻した)ユニットの効果は発動しない/;
const targets = allCards.filter((d) => SILENT.test((d.text ?? "").normalize("NFKC")));
/** RC のナンバーコンボ・アタックされたときで働くカード（sweep/allTriggers.ts のきっかけでは動かない）。 */
const CARD_SPEC_ONLY: Record<string, string> = { "RK-061": "RC", "XG2-049": "RC", "RK-188": "アタックされたとき" };
const SIDES = ["player1", "player2"] as const;
/** 出されるカード。XG3-096 ミミーナ・RS-120 ゴーゴージャイロ・XG3-063 ドレイクMF・XG3-050 ゾルダは「ラッシュしたとき」。 */
const ENTERING = ["XG3-096", "RS-120", "XG3-063", "XG3-050"];
const allFeatures = [...new Set(allFieldCards.flatMap((d) => d.features ?? []))];

const withEntering: Tweak = (s) => {
  const definitions = { ...s.definitions };
  // どの効果の条件にも合うように、特徴・カテゴリをそろえ、追加条件を外す（効果はカード番号で動くので変わらない）。
  for (const id of ENTERING) {
    const d = allFieldCards.find((c) => c.id === id)!;
    definitions[id] = { ...d, features: allFeatures, category: ["DA", "WB", "OT", "ET", "MA"], powerCost: 1, bp: 9000, rushAdditionalCondition: undefined } as unknown as CardDefinition;
  }
  const put = (p: PlayerId) => {
    const own = s.players[p];
    const cards = (zone: string, o: object = {}) => ENTERING.map((id) => mk(id, { instanceId: `${id}~E${zone}${p}`, ...o }));
    return {
      ...own,
      hand: [...own.hand, ...cards("h")],
      command: cards("c", { commandHeld: false }),
      power: [...cards("p", { faceDown: false }), ...own.power],
      discard: [...cards("d"), ...own.discard],
      deck: [...cards("k"), ...own.deck],
    };
  };
  return { ...s, definitions, players: { player1: put("player1"), player2: put("player2") } };
};

const fieldIds = (s: GameState) => new Set(SIDES.flatMap((p) => [...s.players[p].rush, ...s.players[p].battle].map((c) => c.instanceId)));
const GENERIC = /^player\d\|(rush|move_to_battle|pass_battle_entry|battle|number_combo|rule_destroy|deck_search_reveal)\b/;

describe("「出したユニットの効果は発動しない」", () => {
  it("対象のカードを読めている", () => {
    expect(targets.map((d) => d.id)).toEqual(expect.arrayContaining(["RK-061", "RK-188", "RS-009", "RS-121", "RS-194", "RS-351", "RS-371", "RS-386", "XG2-049", "XG2-055", "XG4-002", "XG5-012", "XG5-023", "XG5-078", "XG5-082"]));
  });

  it("全カードの動かし方で届かないカードは、カード別のテストで見る", () => {
    const dir = fileURLToPath(new URL("../cardSpec", import.meta.url));
    const text = readdirSync(dir).filter((f) => f.endsWith(".test.ts")).map((f) => readFileSync(`${dir}/${f}`, "utf8")).join("\n");
    for (const id of Object.keys(CARD_SPEC_ONLY)) expect(text, id).toMatch(new RegExp(`it\\("${id}: [^\n]*出したユニットの[^\n]*発動しない`));
  });

  it("出したユニットの「ラッシュしたとき」は動かない", async () => {
    const problems = new Set<string>();
    const entered = new Map<string, Set<string>>();
    for (const card of targets) {
      await yieldToEventLoop();
      for (const policy of ["first", "last"] as const)
        runAllWays(card, policy, withEntering, (way) => {
          const mine = new Set<string>();
          return {
            // 相手が選んで出すカード（RS-121・RS-371・XG5-023）は、相手も出す方を選ぶ。
            react: (s, actions) => (s.pendingEffectChoice?.sourceCardId === card.id ? actions.find((a) => !/^(skip|pass|decline)/.test(a.type) && /~E/.test(JSON.stringify(a))) : undefined),
            afterAction: (before, after) => {
              const was = fieldIds(before);
              const now = fieldIds(after);
              for (const id of now) if (!was.has(id) && /~E/.test(id)) mine.add(id), (entered.get(card.id) ?? entered.set(card.id, new Set()).get(card.id)!).add(id.split("~")[0]!);
              const c = after.pendingEffectChoice;
              if (c?.sourceInstanceId && mine.has(c.sourceInstanceId)) problems.add(`${card.id} ${card.name}［${way}］: 出した ${c.sourceCardId} の ${c.effectId} が開いた`);
              for (const l of after.log.slice(before.log.length)) for (const id of mine) if (l.includes(`|${id.split("~")[0]}|`) && !GENERIC.test(l) && !l.includes(`|${card.id}|`)) problems.add(`${card.id} ${card.name}［${way}］: ${l.slice(0, 120)}`);
            },
          };
        });
    }
    if (process.env.SWEEP_SHOW) console.log([...entered].map(([k, v]) => `${k}:${[...v].join(",")}`).join(" / "), "出ない:", targets.filter((d) => !entered.has(d.id)).map((d) => d.id).join(" "));
    expect([...problems]).toEqual([]);
    // どのカードも実際に出せている（出せていなければ何も確かめていない）。
    expect(targets.map((d) => d.id).filter((id) => !entered.has(id) && !(id in CARD_SPEC_ONLY))).toEqual([]);
  }, 300_000);
});
