/**
 * ゴーカイジャー5人（XG7-001〜005）の※「これをラッシュしたとき…これと置き換えてもよい」を、出た場所（ラッシュエリア・直接バトルエリア）と
 * 置き換えられるカード全部で見る。
 *
 * 本文に場所の限定はなく、効果でバトルエリアに直接出るのもラッシュ（R-RUSH-02）なのに、2026-12-30 まではラッシュエリアにいるときしか働かなかった。
 *
 * 見ること
 *  - どちらに出ても選択が開き、選んだカードがこれのいた並び順・状態で出る。これは、そのカードのいた場所にオモテ向きで入る（R-REPL-04）
 *  - 出たカード1体につき「ラッシュしたとき」は1回だけ、バトルエリアなら「バトルエリアに出たとき」も1回だけ
 *  - バトルエリアに出られないカードは、バトルエリアでは選べない（atwiki/page-1370 Q2）。「ホールドしなければ出られない」カードはホールドして出る
 *  - 見送れば何も動かない。どの場合も処理が終わる（フリーズ・ループの回帰）
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction, getLegalActions } from "../index";
import { getActionPlayerId } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { DEFS, deckCards, inst, st } from "../cardSpec/RK2-022-042.helpers";
import { takeFallbackMoves } from "../log/effectResult";
import { DEFAULT_DRIVERS, freezeProblems, watchedOpened } from "../testing/noFreeze";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { DEPLOY, type DeployWay } from "./deployByEffect";
import { all, real } from "./rushBoard";

const SWAP = "xg7_gokai_swap";
const COLORS: Record<string, string[]> = {
  "XG7-001": ["ピンク", "ホワイト"],
  "XG7-002": ["グリーン", "ブラック"],
  "XG7-003": ["レッド"],
  "XG7-004": ["ブルー"],
  "XG7-005": ["イエロー"],
};
const GOKAI = Object.keys(COLORS);
const AREAS: DeployWay[] = ["効果", "効果・バトルエリア"];
const zoneOf = (way: DeployWay) => (way === "効果" ? "rush" : "battle");
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const nameOf = (id: string) => all.find((d) => d.id === id)!.name;
const eligible = (g: string) =>
  all.filter((d) => real(d) && d.type === "unit" && d.size === "S" && !d.rushAdditionalCondition && d.name !== nameOf(g) && (d.features ?? []).some((f) => COLORS[g]!.includes(f)));

const G = "g";
type Board = { owner?: PlayerId; phase?: GameState["phase"]; power?: string[]; commandHeld?: boolean; more?: (s: GameState) => GameState };
/** ゴーカイジャーを、いま効果で出すところ。パワーの候補は power、ほかは候補にならないカード。両軍の場に、置き換えの前後で並び順を見るユニット。 */
function board(g: string, way: DeployWay, { phase = "rush", power = [], commandHeld = false, more = (s) => s }: Board = {}): GameState {
  const s = st({
    phase,
    player1: {
      hand: [inst(g, G)],
      rush: [inst("TST-UNIT-0", "r1")],
      battle: [inst("TST-UNIT-0", "b1")],
      power: [...Array.from({ length: 4 }, (_, i) => inst("TST-OP-ET", `p${i}`)), ...power.map((id, i) => inst(id, i === 0 ? "in" : `in${i}`)), ...Array.from({ length: 5 }, (_, i) => inst("TST-OP-ET", `q${i}`))],
      command: Array.from({ length: 5 }, (_, i) => ({ ...inst("TST-OP-ET", `c${i}`), commandHeld })),
      deck: deckCards(10),
    },
    player2: { hand: [inst("TST-UNIT-0", "eh")], rush: [inst("TST-UNIT-0", "er")], battle: [inst("TST-UNIT-0", "eb")], power: Array.from({ length: 6 }, (_, i) => inst("TST-OP-ET", `ep${i}`)), command: [inst("TST-OP-ET", "ec")], deck: deckCards(10, "e") },
  });
  return more({
    ...s,
    pendingEffectChoice: { playerId: "player1", phasePlayerId: "player1", sourceCardId: "RS-006", effectId: DEPLOY[way], kind: "select_unit", validInstanceIds: [`${g}:${G}`], selectedInstanceIds: [], selectCount: 1, optional: false },
  });
}
const deploy = (g: string): GameAction => ({ type: "resolve_effect_choice", playerId: "player1", instanceId: `${g}:${G}` });
const step = (s: GameState, a: GameAction): GameState => {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state;
};

type Seen = { s: GameState; offered: string[] | null; entries: string[]; swapped?: GameState; error?: string };
const isPrompt = ([k, v]: [string, unknown]) => k.startsWith("pending") && k !== "pendingBattleEntry" && v != null && !(Array.isArray(v) && v.length === 0);
/** 出して最後まで進める。pick が候補にあればそれと置き換える。ほかの選択は見送る（見送れなければ先頭）。 */
function run(start: GameState, g: string, pick: string | undefined): Seen {
  const seen: Seen = { s: start, offered: null, entries: [] };
  let s = step(start, deploy(g));
  for (let i = 0; Object.entries(s).some(isPrompt); i += 1) {
    if (i >= 60) return { ...seen, s, error: "終わらない" };
    const choice = s.pendingEffectChoice;
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s));
    let action: GameAction | undefined;
    if (choice?.effectId === SWAP) {
      if (seen.offered) return { ...seen, s, error: "選択が2回開いた" };
      seen.offered = choice.validInstanceIds;
      action = legal.find((a) => a.type === "resolve_effect_choice" && a.instanceId === pick);
    }
    const swapping = !!action;
    // 超電子レーダーと同時なら、ゴーカイジャーの効果を先に使う（レーダーで候補が手札に戻るのを避ける）。
    if (choice?.effectId === "rush_trigger_order") action = legal.find((a) => a.type === "resolve_effect_choice" && a.instanceId === `${g}:${G}`);
    action ??= legal.find((a) => /^(skip|pass|decline)/.test(a.type)) ?? legal[0];
    if (!action) return { ...seen, s, error: `止まる ${choice?.effectId}` };
    s = step(s, action);
    if (swapping) seen.swapped = s;
  }
  return { ...seen, s, entries: s.log.map(String) };
}

/** 本文から、効果で出た（＝いまラッシュされた）ターンにはバトルエリアに出られないカード。 */
const NEVER = /※これは、?(ラッシュしたターンに)?バトルエリアに出られない/;
/** 本文に「…バトルエリアに出られない」があり、盤面の条件で決まるカード。 */
const CONDITIONAL = /バトルエリアに出られない/;

describe("ゴーカイジャー5人の置き換え × 出た場所 × 置き換えられる全カード", () => {
  for (const g of GOKAI)
    for (const way of AREAS)
      it(`${g} ${nameOf(g)}・${way === "効果" ? "ラッシュエリア" : "直接バトルエリア"}: 並び順・状態を引き継いで出て、これはパワーゾーンの同じ場所に入る`, async () => {
        const bad: string[] = [];
        const refused: string[] = [];
        const moved: string[] = [];
        const gone: string[] = [];
        const zone = zoneOf(way);
        const cards = eligible(g);
        expect(cards.length).toBeGreaterThan(20);
        for (const d of cards) {
          await yieldToEventLoop();
          const start = board(g, way, { power: [d.id] });
          const target = `${d.id}:in`;
          const r = run(start, g, target);
          const fail = (why: string) => bad.push(`${d.id} ${d.name}: ${why}`);
          if (r.error) fail(r.error);
          // RS-090 等「ラッシュするとき可能ならバトルエリアに置く」は、同じ操作の中でもう一度動く。結果の行は正しく、記録が予備の経路になるだけ。
          if (/ラッシュするとき可能ならバトルエリアに置く/.test(text(d))) takeFallbackMoves();
          if (!r.offered?.includes(target)) {
            refused.push(d.id);
            if (!(zone === "battle" && CONDITIONAL.test(text(d))) && !/手札からしかラッシュできない/.test(text(d))) fail("選べない");
            if (!r.s.players.player1[zone].some((c) => c.instanceId === `${g}:${G}`)) fail("置き換えられないのに場を離れた");
            continue;
          }
          if (zone === "battle" && NEVER.test(text(d))) fail("バトルエリアに出られないのに選べた");
          const at = r.swapped!.players.player1;
          const left = `${g}:${G}`;
          // 場には先に1体いるので、これのいた並び順は2番目。出たあと自分の文面で場を離れたもの（BP0 で撃破される RS-267〜270・XG7-018【影武者】）は数えない。
          const placed = [...at.rush, ...at.battle].some((c) => c.instanceId === target);
          if (!placed) gone.push(d.id);
          else if (at[zone].findIndex((c) => c.instanceId === target) !== 1) moved.push(d.id);
          const inArea = [...at.rush, ...at.battle].some((c) => c.instanceId === left);
          if (inArea) fail("置き換えたのに場に残った");
          const own = at.power.find((c) => c.instanceId === left);
          if (!own || own.faceDown) fail("パワーゾーンにオモテ向きで入っていない");
          if (at.power.findIndex((c) => c.instanceId === left) !== 4) fail(`パワーゾーンの場所が違う`);
          if (at.power.length !== start.players.player1.power.length) fail("パワーの枚数が変わった");
        }
        expect(bad).toEqual([]);
        expect(moved).toEqual(zone === "rush" ? cards.filter((d) => /ラッシュするとき可能ならバトルエリアに置く/.test(text(d))).map((d) => d.id) : []);
        expect(gone.length).toBeLessThan(3);
        // 見たつもりで見ていない、を防ぐ。
        expect(refused.length).toBeLessThan(cards.length / 4);
      }, 120_000);

  it.each(GOKAI)("%s: 見送れば何も動かない（どちらのエリアでも）", (g) => {
    for (const way of AREAS) {
      const power = eligible(g).find((d) => !CONDITIONAL.test(text(d)))!.id;
      const start = board(g, way, { power: [power] });
      const r = run(start, g, undefined);
      expect(r.error).toBeUndefined();
      expect(r.offered).toEqual([`${power}:in`]);
      const p = r.s.players.player1;
      expect(p[zoneOf(way)].at(-1)?.instanceId).toBe(`${g}:${G}`);
      expect(p.power).toEqual(start.players.player1.power);
    }
  });
});

/** 置き換えられるカードの代わりに使う、効果の無い S ユニット。 */
const PLAIN = (g: string, over: Partial<CardDefinition> = {}): CardDefinition => ({ ...DEFS["TST-UNIT-0"]!, id: `SPEC-GK-${g}`, name: "置き換えるユニット", size: "S", bp: 1000, features: [COLORS[g]![0]!], ...over }) as CardDefinition;
const withDef = (d: CardDefinition) => (s: GameState): GameState => ({ ...s, definitions: { ...s.definitions, [d.id]: d } });

describe("ゴーカイジャー5人の置き換え（バトルエリア）の細かい決まり", () => {
  it.each(GOKAI)("%s: 出たカード1体につき「ラッシュしたとき」は1回だけ。バトルエリアなら「バトルエリアに出たとき」も出た2体に1回ずつ", (g) => {
    const plain = PLAIN(g);
    for (const way of AREAS) {
      const more = (s: GameState): GameState => {
        const p = s.players.player1;
        return withDef(plain)({ ...s, players: { ...s.players, player1: { ...p, operation: [inst("RS-124", "radar"), inst("RM-017", "trophy")] } } });
      };
      const r = run(board(g, way, { power: [plain.id], more }), g, `${plain.id}:in`);
      expect(r.error).toBeUndefined();
      const count = (re: RegExp) => r.entries.filter((l) => re.test(l)).length;
      // 超電子レーダーは、ゴーカイジャーの分と置き換えて出たカードの分。
      expect([way, count(/\|rush_effect\|RS-124\|/)]).toEqual([way, 2]);
      // RM-017 オメデトロフィー「自軍ユニットがバトルエリアに出たとき」も同じ2体の分。
      expect([way, count(/\|resolve_effect_choice\|RM-017\|/)]).toEqual([way, way === "効果" ? 0 : 2]);
    }
  });

  it("ホールド状態のゴーカイジャーと置き換えたカードは、ホールド状態で同じ並び順に出る", () => {
    const plain = PLAIN("XG7-003");
    let s = step(board("XG7-003", "効果・バトルエリア", { power: [plain.id], more: withDef(plain) }), deploy("XG7-003"));
    const p = s.players.player1;
    const [first, self] = p.battle;
    s = { ...s, players: { ...s.players, player1: { ...p, battle: [{ ...self!, commandHeld: true }, first!] } } };
    s = step(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: `${plain.id}:in` });
    expect(s.players.player1.battle.map((c) => [c.instanceId, !!c.commandHeld])).toEqual([[`${plain.id}:in`, true], ["TST-UNIT-0:b1", false]]);
  });

  it("出た直後のアタック・ストライクは、置き換えたカードが引き継ぐ（atwiki/page-1365 Q1）", () => {
    const plain = PLAIN("XG7-003");
    let s = step(board("XG7-003", "効果・バトルエリア", { phase: "battle", power: [plain.id], more: withDef(plain) }), deploy("XG7-003"));
    s = { ...s, deferredBattleEntry: { playerId: "player1", phasePlayerId: "player1", instanceId: `XG7-003:${G}` } as GameState["deferredBattleEntry"] };
    s = step(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: `${plain.id}:in` });
    expect((s.pendingBattleEntry ?? s.deferredBattleEntry)?.instanceId).toBe(`${plain.id}:in`);
  });

  it("バトルエリアに出られないカードは、バトルエリアでは選べず、ラッシュエリアでは選べる", () => {
    // RS-106 デカレッド「※これはラッシュしたターンにバトルエリアに出られない」。
    expect(run(board("XG7-003", "効果", { power: ["RS-106"] }), "XG7-003", undefined).offered).toEqual(["RS-106:in"]);
    expect(run(board("XG7-003", "効果・バトルエリア", { power: ["RS-106"] }), "XG7-003", undefined).offered).toBeNull();
  });

  it("ホールドしなければ出られないとき（敵軍 XG4-062【アクセルメモリ】）は、ホールドしてバトルエリアに出る。足りなければ選べない", () => {
    const plain = PLAIN("XG7-003");
    const more = (s: GameState): GameState => {
      const p = s.players.player2;
      const bike = inst("XG4-062", "bike");
      return withDef(plain)({ ...s, players: { ...s.players, player2: { ...p, battle: [...p.battle, bike, { ...inst("TST-UNIT-0", "rider"), mountedOnInstanceId: bike.instanceId }] } } });
    };
    const held = (s: GameState) => s.players.player1.command.filter((c) => c.commandHeld).length;
    const swap = (way: DeployWay, commandHeld = false) => run(board("XG7-003", way, { power: [plain.id], commandHeld, more }), "XG7-003", `${plain.id}:in`);
    const ok = swap("効果・バトルエリア");
    expect(ok.offered).toEqual([`${plain.id}:in`]);
    expect(held(ok.swapped!)).toBe(1);
    expect(ok.swapped!.players.player1.battle.some((c) => c.instanceId === `${plain.id}:in`)).toBe(true);
    expect(swap("効果・バトルエリア", true).offered).toBeNull();
    // ラッシュエリアで置き換えるときは、ホールドしない。
    expect(held(swap("効果").swapped!)).toBe(0);
  });

  it.each(GOKAI)("%s: 「ラッシュしたとき」「バトルエリアに出たとき」を持つカードが並んでいても、CPU・人のどの進め方でも止まらない", (g) => {
    const busy = eligible(g).filter((d) => /ラッシュしたとき|バトルエリアに出たとき|可能ならバトルエリアに置く/.test(text(d))).map((d) => d.id);
    const power = [...busy, ...eligible(g).map((d) => d.id)].slice(0, 6);
    for (const phase of ["rush", "battle"] as const) {
      const start = () => board(g, "効果・バトルエリア", { phase, power });
      expect(watchedOpened(start, [SWAP], DEFAULT_DRIVERS)).toBe(true);
      expect(freezeProblems(start, { watch: [SWAP], steps: 80 })).toEqual([]);
    }
  }, 120_000);
});
