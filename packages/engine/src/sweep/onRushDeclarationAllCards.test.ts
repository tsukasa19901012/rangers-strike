/**
 * 「ラッシュしたとき」を止めるカード（RK-208 クレインオルフェノク激情態【迎撃の毒矢】・XG7-059 トリガー・ドーパント【ゲームスタート……】）を
 * 聞く時点を、「ラッシュしたとき」を持つ全ユニットで見る。
 *
 * 公式 Q&A（grnrngr/faq-rider-3 RK-208 Q2）:「相手が効果の発動を宣言した後になります。なぜなら、「発動」の宣言がなければ、その効果は実行されません」。
 * 2026-12-30: 文面が「…してもよい」「発動できる」でもカードのデータで強制になっている47枚は、相手が使うか決める前に聞いていた。
 *
 * 見ること
 *  - 任意か強制か（rules/onRushDeclaration.ts）が、全ユニットの文面と合う（新しく足したカードも入る）
 *  - 任意の効果: 使うと決めた直後に1回だけ聞く。使わないなら聞かない
 *  - 強制の効果: 効果が動く前に1回だけ聞く
 *  - 止めなければ、聞かれなかったときと同じ盤面になる。止めたら、その効果の選択は続かない
 *  - 2枚とも出ていれば、止めるまで順に1回ずつ聞く
 *  - どの場合も処理が終わる（フリーズ・ループの回帰）
 *  - 効果で出したとき（ラッシュエリアにも、直接バトルエリアにも）は、「手札からラッシュされたとき」の RK-208 には聞かず、「手札から」と書かれて
 *    いない XG7-059 には同じ時点で聞く（2026-12-30 まで、XG7-059 も手札からのラッシュにだけ聞いていた）。モーフ・置き換えで出たときは
 *    sweep/gameStartEveryRouteAllCards.test.ts
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { updatePlayer } from "../core/helpers";
import { listDslEffectsForTrigger } from "../dsl/effectLookup";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import { onRushDeclaration, type OnRushDeclaration } from "../rules/onRushDeclaration";
import { CHOICE_RESOLVERS } from "../rules/xg7/xg7Registry";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { allFieldCards, checkOnRush, drive, type DriveResult, enrichBoard, guarded, mk, type Probe, type Tweak } from "./effectBoard";
import { allUnitCards, buildRushBoard } from "./rushBoard";

const CRANE = "rk208_crane_window";
const START = "xg7059_game_start";
const WINDOWS = { crane: [CRANE], start: [START], both: [CRANE, START] } as const;
type Stoppers = keyof typeof WINDOWS;
/** 出し方: 手札からラッシュ、効果でラッシュエリアに、効果で直接バトルエリアに。 */
type Way = "手札" | "効果" | "効果・バトルエリア";
/** 「これを手札からラッシュしたとき」は、効果で出したときは発動しないので聞かない。 */
const handOnly = (d: CardDefinition) => /これを手札からラッシュした(とき|時)/.test((d.text ?? "").normalize("NFKC"));
const windowsFor = (unit: CardDefinition, stoppers: Stoppers, way: Way): readonly string[] =>
  way === "手札" ? WINDOWS[stoppers] : handOnly(unit) ? [] : WINDOWS[stoppers].filter((w) => w === START);

/**
 * 直接バトルエリアに出たときは選択が無いもの。
 * RK-205「バトルエリアに出してもよい」。XG7-001〜005 の※「これと置き換えてもよい」は、ラッシュエリアにいるときだけ働く作り（rules/xg7/xg7aEffects.ts）。
 */
const NOTHING_IN_BATTLE = ["RK-205", "XG7-001", "XG7-002", "XG7-003", "XG7-004", "XG7-005"];
/** 「バトルエリアに出たとき」の自身の効果（止めるのは「ラッシュしたとき」だけなので、止めたあとも働く）。 */
const OWN_ENTER_BATTLE = new Set(["RK-185"]);

/** 手札のユニットを効果で出す（同じ盤面・同じ操作で、出し方だけが違う）。 */
const DEPLOY = { 効果: "tst_deploy_rush", "効果・バトルエリア": "tst_deploy_battle" } as const;
for (const [way, effectId] of Object.entries(DEPLOY)) {
  CHOICE_RESOLVERS[effectId] = (state, _playerId, instanceId) => {
    const p1 = state.players.player1;
    const card = p1.hand.find((c) => c.instanceId === instanceId)!;
    const zone = way === "効果" ? "rush" : "battle";
    const placed: GameState = { ...state, pendingEffectChoice: undefined, ...updatePlayer(state, "player1", { ...p1, hand: p1.hand.filter((c) => c !== card), [zone]: [...p1[zone], card] }) };
    // バトルエリアに直接出たユニットは、アクションの後処理が拾う（core/applyAction.ts settleEffectRushes）。
    const out = zone === "rush" ? finalizeEffectRush(placed, "player1", [instanceId], "player1") : { state: placed, logs: [] };
    return { state: { ...out.state, log: [...out.state.log, ...out.logs] }, log: `player1|${effectId}` };
  };
}
function checkDeploy(unit: CardDefinition, way: Exclude<Way, "手札">, tweak: Tweak, probe: Probe): DriveResult {
  return guarded(() => {
    const board = tweak(enrichBoard(buildRushBoard(unit, { commands: "operation", extraPower: 2, minimalCommands: true }), "variety"));
    const card = board.players.player1.hand[0]!;
    const start: GameState = {
      ...board,
      pendingEffectChoice: {
        playerId: "player1", phasePlayerId: "player1", sourceCardId: "RS-006", effectId: DEPLOY[way], kind: "select_unit",
        validInstanceIds: [card.instanceId], selectedInstanceIds: [], selectCount: 1, optional: false,
      },
    };
    const out = drive(start, { type: "resolve_effect_choice", playerId: "player1", instanceId: card.instanceId }, card, "first", undefined, probe);
    return { ...out, start: board };
  });
}

/** 文面から読む任意・強制。「これを（手札から）ラッシュしたとき」「これはラッシュしたとき」「このユニットをラッシュしたとき」に続く1文で決める。 */
function readFromText(d: CardDefinition): OnRushDeclaration {
  const body = (d.text ?? "").normalize("NFKC").replace(/\s+/g, "");
  const sentences = [...body.matchAll(/(?:これ(?:を(?:手札から)?|は)|このユニットを)ラッシュしたとき([^。]*)/g)].map((m) => m[1]!)
    // RK-225「（これをラッシュしたときも含む）」・XG3-009「「これをラッシュしたとき」と書かれたユニット」は、これの「ラッシュしたとき」の効果ではない。
    .filter((s) => !/^(も含む|」と書かれた)/.test(s));
  if (sentences.length === 0) return "none";
  const ownersChoice = (s: string) => /[てで]もよい|発動できる/.test(s) && !/行う(⇒|→)/.test(s) && !/^、相手は[^、]*[てで]もよい/.test(s);
  return sentences.every(ownersChoice) ? "declared" : "mandatory";
}

const targets = allUnitCards.filter((d) => onRushDeclaration(d.id) !== "none" || listDslEffectsForTrigger(d.id, "on_rush").length > 0);
const kindIs = (kind: OnRushDeclaration) => targets.filter((d) => onRushDeclaration(d.id) === kind);

const find = (label: string, ok: (d: CardDefinition) => boolean): string => {
  const d = allFieldCards.find(ok);
  if (!d) throw new Error(`盤面に置くカードが無い: ${label}`);
  return d.id;
};
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const has = (d: CardDefinition, feature: string) => (d.features ?? []).includes(feature);
const cost = (d: CardDefinition) => Number(/^\d+$/.exec(String(d.powerCost ?? ""))?.[0] ?? 99);
const plain = (d: CardDefinition) => d.type === "unit" && d.size === "S" && !d.rushAdditionalCondition;
const VEHICLE = find("Sビークル", (d) => d.type === "vehicle" && d.size === "S" && cost(d) <= 4);

/** 各カードの効果の対象になるカード（sweep/effectBoard.ts の盤面に無いもの）。 */
const ENEMY_BATTLE = [
  find("レジスト", (d) => plain(d) && /※レジスト/.test(text(d))),
  find("スクラム", (d) => d.type === "unit" && /※スクラム/.test(text(d))),
  find("MA の M", (d) => d.type === "unit" && d.size === "M" && String(d.category) === "MA"),
  find("恐竜の M", (d) => d.type === "unit" && d.size === "M" && has(d, "恐竜")),
  find("カテゴリ2つ", (d) => plain(d) && Array.isArray(d.category) && d.category.length >= 2 && (d.bp ?? 0) <= 9000),
  find("MA の S", (d) => plain(d) && String(d.category) === "MA"),
  find("アタックされない", (d) => plain(d) && /アタックされない/.test(text(d))),
];
const OWN_POWER = [
  "RS-124",
  "XG6-045",
  "RM-043",
  find("M ユニット", (d) => d.type === "unit" && d.size === "M" && cost(d) <= 4),
  find("テディ", (d) => d.name === "テディ"),
  ...["ピンク", "グリーン", "レッド", "ブルー", "イエロー"].map((f) => find(f, (d) => plain(d) && has(d, f) && !d.name.startsWith("ゴーカイ"))),
];
const RIDER = find("ライドする S", (d) => plain(d) && !/選ばれない|レジスト/.test(text(d)));
const MORPH = find("モーフ", (d) => plain(d) && /※モーフ/.test(text(d)));

const withStoppers = (stoppers: Stoppers, unit: CardDefinition): Tweak => (s) => {
  const { player1: p1, player2: p2 } = s.players;
  const car = mk(VEHICLE);
  const down = (id: string) => mk(id, { faceDown: true });
  // RS-367「自軍Sユニットの数が5体以下なら」・RS-384「敵軍コマンドの数が自軍コマンドの数より多ければ」。
  const fewUnits = unit.id === "RS-367";
  const fewCommands = unit.id === "RS-384";
  return {
    ...s,
    players: {
      player1: {
        ...p1,
        rush: fewUnits ? [] : [...p1.rush, mk(VEHICLE)],
        battle: fewUnits ? [] : p1.battle,
        command: fewCommands ? p1.command.slice(0, 1) : p1.command,
        power: [...p1.power, ...OWN_POWER.map((id) => mk(id, { faceDown: false })), down("RS-006")],
      },
      player2: {
        ...p2,
        damage: 1,
        rush: [...p2.rush, ...(stoppers === "start" ? [] : [mk("RK-208")])],
        battle: [...p2.battle, ...ENEMY_BATTLE.map((id) => mk(id)), car, mk(RIDER, { mountedOnInstanceId: car.instanceId })],
        command: [...p2.command.slice(0, 3), mk(MORPH, { commandHeld: false })],
        power: [...p2.power, ...(stoppers === "crane" ? [] : [mk("XG7-059", { faceDown: false })]), down("RS-007")],
      },
    },
  };
};

type Seen = { windows: string[]; problems: string[]; asked: boolean; result: DriveResult };

/** 止めるカードを、中身が同じで効果の働かないカードに置き換えた盤面（聞かれなかったときの比較用）。 */
const inert = (s: GameState): GameState => {
  const ids: Record<string, string> = { "RK-208": "TST-INERT-CRANE", "XG7-059": "TST-INERT-START" };
  const swap = (cards: GameState["players"]["player2"]["rush"]) => cards.map((c) => (ids[c.cardId] ? { ...c, cardId: ids[c.cardId]! } : c));
  const p2 = s.players.player2;
  const definitions = { ...s.definitions, ...Object.fromEntries(Object.entries(ids).map(([id, to]) => [to, { ...s.definitions[id]!, id: to, text: "" }])) };
  return { ...s, definitions, players: { ...s.players, player2: { ...p2, rush: swap(p2.rush), power: swap(p2.power) } } };
};

/** use: 任意の効果を使うか。answers: 窓ごとに止めるか（順に。足りなければ見送る）。 */
function run(unit: CardDefinition, tweak: Tweak, use: boolean, answers: boolean[], way: Way = "手札"): Seen {
  const seen: Seen = { windows: [], problems: [], asked: false, result: undefined as never };
  let stopped = false;
  let used = false;
  let moved = false;
  const isWindow = (s: GameState) => s.pendingEffectChoice?.effectId === CRANE || s.pendingEffectChoice?.effectId === START;
  /** 答えると発動を宣言したことになる選択。 */
  const declares = (s: GameState) => !!s.pendingEffectChoice?.rk10CraneWatch;
  const own = (l: string) => l.includes(`|${unit.id}|`) && !/^player\d\|(rush|zord_setup_pending|command_payment_pending)\b/.test(l);
  const probe: Probe = {
    pick: (s, actions) => {
      const find = (skip: boolean) => actions.find((a) => (a.type === "skip_effect_choice") === skip);
      if (isWindow(s)) return find(!(answers[seen.windows.length - 1] ?? false));
      if (s.pendingEffectChoice?.rk10CraneWatch && !s.pendingCommandPayment) {
        seen.asked = true;
        return find(!use);
      }
      return undefined;
    },
    afterAction: (before: GameState, after: GameState, action: GameAction) => {
      if (declares(before) && /^(resolve|confirm)_/.test(action.type)) used = true;
      // 使うと決める前に、持ち主に山札の中身を見せない（見てから使わないことを選べてしまう）。
      const choice = after.pendingEffectChoice;
      if (declares(after) && !choice!.revealGate && after.players.player1.deck.some((c) => [...choice!.validInstanceIds, ...(choice!.viewedInstanceIds ?? []), ...(choice!.deckLookInstanceIds ?? [])].includes(c.instanceId)))
        seen.problems.push("使うと決める前に山札を見せた");
      if (isWindow(after) && after.pendingEffectChoice?.effectId !== before.pendingEffectChoice?.effectId) {
        seen.windows.push(after.pendingEffectChoice!.effectId);
        if (after.pendingEffectChoice!.playerId !== "player2") seen.problems.push("止める側が選んでいない");
        const kind = onRushDeclaration(unit.id);
        if (kind === "declared" && !used) seen.problems.push("使うと決める前に聞いた");
        if (kind === "mandatory" && moved) seen.problems.push("効果が動いた後に聞いた");
        if (kind === "none") seen.problems.push("「ラッシュしたとき」の効果ではないのに聞いた");
      }
      if (isWindow(before) && action.type !== "skip_effect_choice") stopped = true;
      const c = after.pendingEffectChoice;
      const mine = !!c && c.sourceCardId === unit.id && c.playerId === "player1";
      if (way === "効果・バトルエリア" && OWN_ENTER_BATTLE.has(unit.id)) return;
      if (stopped && mine) seen.problems.push(`止めたのに自身の選択が出た: ${c.effectId}`);
      if (stopped && !isWindow(before) && after.log.slice(before.log.length).some((l) => own(l) && !/\|(super_radar|loop)/.test(l))) seen.problems.push("止めたのに自身の効果が動いた");
      if (mine || after.log.slice(before.log.length).some(own)) moved = true;
    },
  };
  seen.result = way === "手札" ? checkOnRush(unit, "first", undefined, tweak, probe) : checkDeploy(unit, way, tweak, probe);
  if (seen.result.kind === "error") seen.problems.push(`止まる: ${seen.result.why}`);
  return seen;
}

/** 盤面だけを比べる（記録の行は、聞いた分だけ増える）。 */
const boardOf = (r: DriveResult) => {
  if (!("state" in r)) return r.kind;
  const { log: _log, definitions: _definitions, ...rest } = r.state;
  return JSON.stringify(rest).replaceAll("TST-INERT-CRANE", "RK-208").replaceAll("TST-INERT-START", "XG7-059");
};

describe("「ラッシュしたとき」を止めるカードを聞く時点（全ユニット）", () => {
  it("任意・強制の区別が、全ユニットの文面と合う", () => {
    const wrong = allUnitCards.filter((d) => readFromText(d) !== onRushDeclaration(d.id)).map((d) => `${d.id}: 文面 ${readFromText(d)}・処理 ${onRushDeclaration(d.id)}`);
    expect(wrong).toEqual([]);
    expect(kindIs("declared").length).toBeGreaterThan(90);
    expect(kindIs("mandatory").length).toBeGreaterThan(50);
  });

  const CASES: [Way, Stoppers][] = [
    ["手札", "crane"],
    ["手札", "start"],
    ["手札", "both"],
    ["効果", "both"],
    ["効果・バトルエリア", "both"],
  ];
  for (const [way, stoppers] of CASES) {
    it(`${way} × 任意の効果 × ${stoppers}: 使うと決めた後に聞く。使わないなら聞かない`, async () => {
      const bad: string[] = [];
      const none: string[] = [];
      for (const unit of kindIs("declared")) {
        await yieldToEventLoop();
        const expected = windowsFor(unit, stoppers, way);
        const fail = (problems: string[], at: string) => problems.length > 0 && bad.push(`${unit.id} ${unit.name}（${at}）: ${[...new Set(problems)].join("、")}`);
        const pass = run(unit, withStoppers(stoppers, unit), true, [], way);
        if (pass.result.kind === "not-offered") {
          bad.push(`${unit.id}: ラッシュできない`);
          continue;
        }
        if (!pass.asked) {
          none.push(unit.id);
          fail(pass.windows.length > 0 ? ["選択が無いのに聞いた"] : pass.problems, "選択なし");
          continue;
        }
        const start = "start" in pass.result ? pass.result.start : undefined;
        const same: Tweak = (s) => start ?? s;
        fail([...pass.problems, ...(pass.windows.join() === expected.join() ? [] : [`聞いた窓: ${pass.windows.join() || "なし"}`])], "見送る");
        const unheard = run(unit, (s) => inert(same(s)), true, [], way);
        fail(boardOf(pass.result) === boardOf(unheard.result) ? [] : ["見送ったのに、聞かれなかったときと盤面が違う"], "見送る");
        const unused = run(unit, same, false, [], way);
        fail([...unused.problems, ...(unused.windows.length > 0 ? ["使わないのに聞いた"] : [])], "使わない");
        for (let at = 0; at < expected.length; at += 1) {
          const stop = run(unit, same, true, expected.map((_, i) => i === at), way);
          fail([...stop.problems, ...(stop.windows.join() === expected.slice(0, at + 1).join() ? [] : [`聞いた窓: ${stop.windows.join() || "なし"}`])], `${at + 1}枚目で止める`);
        }
      }
      expect(bad).toEqual([]);
      // 盤面に対象が無く、選択が出なかったユニット（見たつもりで見ていない、を防ぐ）。
      expect(none).toEqual(way === "効果・バトルエリア" ? NOTHING_IN_BATTLE : []);
    }, 120_000);

    it(`${way} × 強制の効果 × ${stoppers}: 効果が動く前に1回ずつ聞く`, async () => {
      const bad: string[] = [];
      for (const unit of kindIs("mandatory")) {
        await yieldToEventLoop();
        const expected = windowsFor(unit, stoppers, way);
        for (let at = 0; at <= expected.length; at += 1) {
          const r = run(unit, withStoppers(stoppers, unit), true, expected.map((_, i) => i === at), way);
          const problems = [...r.problems, ...(r.windows.join() === expected.slice(0, at + 1).join() ? [] : [`聞いた窓: ${r.windows.join() || "なし"}`])];
          if (problems.length > 0) bad.push(`${unit.id} ${unit.name}（${at < expected.length ? `${at + 1}枚目で止める` : "見送る"}）: ${[...new Set(problems)].join("、")}`);
        }
      }
      expect(bad).toEqual([]);
    }, 120_000);
  }

  it("「ラッシュしたとき」と書かれていないユニットでは聞かない（RK-121「ラッシュしたターン」・XG2-060 等「ラッシュするとき…かわりに」）", () => {
    for (const unit of kindIs("none")) {
      const r = run(unit, withStoppers("both", unit), true, []);
      expect([unit.id, r.windows, r.problems]).toEqual([unit.id, [], []]);
    }
  });
});
