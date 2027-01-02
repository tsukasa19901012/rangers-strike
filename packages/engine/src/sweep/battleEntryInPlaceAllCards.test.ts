/**
 * バトルエリアのユニットと置き換えて出るカードは、バトルエリアに出られるときだけ選べ、「ホールドしなければ出られない」分をホールドして出る
 * （rules/battleEntryInPlace.ts）。置き換え（R-REPL-04）の出し方 × 置き換えられる全カード × 制限のある盤面 × リリース状態のコマンドの数で見る。
 *
 * 2026-12-31 報告（?s=cYk8XAjf）: リリース状態の自軍コマンドが足りなくても、RK-080 超変身でバトルエリアのクウガを RK-104 クウガTF・RK-330 クウガRT と
 * 置き換えられた。公式Q&A: モーフで置き換わる RK-312 もコマンドをホールドする（atwiki/page-1365 Q2）、バトルエリアに出られないカードとは
 * 置き換えられない（atwiki/page-1370 Q2）。RK-330 だけ「（モーフで出るときは除く）」。
 *
 * 見ること（要る数・出られないは、カードの本文から数える）
 *  - バトルエリア: 要る数だけリリース状態のコマンドがあれば選べ、ちょうどその数がホールドされる。1枚でも足りなければ選べない
 *  - ラッシュエリア: 同じカードをいつでも選べ、1枚もホールドされない（バトルエリアに出ていない）
 * XG7-001〜005 ゴーカイジャーは sweep/gokaiSwapEveryAreaAllCards.test.ts。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction, getLegalActions } from "../index";
import { getActionPlayerId } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerState } from "../types/game";
import { mount, MORPH_RUSHER, p1Battle, rideOff } from "../cardSpec/XG2-042-061.helpers";
import { refsOf } from "../cardSpec/XG3-002-021.helpers";
import { beltUsed, deckCards, DEFS, enemyAttacks, enemyRushes, enemyTurn, inst, powerCards, released, st, sUnit } from "../cardSpec/XG6-045-065.helpers";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import { all, real } from "./rushBoard";

type Area = "battle" | "rush";
type Side = Partial<PlayerState>;
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const features = (d: CardDefinition) => d.features ?? [];
const units = all.filter((d) => real(d) && d.type === "unit");
const costOf = (d: CardDefinition) => Number(String(d.powerCost ?? 0).replace(/[^0-9]/g, "") || 0);
const IN = "in";
const HOST = "host";

/** 制限のある盤面（敵軍に置く）と、そこで S・M のユニットが余分にホールドする数・出られないカード。 */
const WALLS: { name: string; foe: Side; holds: (d: CardDefinition) => number; blocks: (d: CardDefinition) => boolean }[] = [
  { name: "制限なし", foe: {}, holds: () => 0, blocks: () => false },
  {
    // XG4-062【アクセルメモリ】: 特徴「加速」を持たない敵軍Sユニットは、コマンドを1つホールドしなければ出られない。
    name: "アクセルメモリ",
    foe: { battle: [inst("XG4-062", "bike"), { ...inst("TST-UNIT-0", "biker"), mountedOnInstanceId: "XG4-062:bike" }] },
    // XG6-053 アークは「これ以外のユニットがSユニットだけなら、これはLユニットになり」— この盤面ではSユニットではない。
    holds: (d) => (d.size === "S" && d.id !== "XG6-053" && !features(d).includes("加速") ? 1 : 0),
    blocks: () => false,
  },
  // RK-140 電王LF ※: 必要パワーの数字が2以下のユニットは出られない。
  { name: "電王LF", foe: { rush: [inst("RK-140", "lf")] }, holds: () => 0, blocks: (d) => costOf(d) <= 2 },
];

/** 本文の「※これは自軍コマンドをNつホールドしなければバトルエリアに出られない」の N。 */
const ownHolds = (d: CardDefinition, route: string) => {
  const m = text(d).match(/※これは自軍コマンドを(\d)つホールドしなければバトルエリアに出られない(\(モーフで出るときは除く\))?/);
  return !m || (m[2] && route === "モーフ") ? 0 : Number(m[1]);
};
const NEVER = /※これは、?(ラッシュしたターンに)?バトルエリアに出られない/;
/** ほかの「…バトルエリアに出られない」（盤面の条件で決まる）。どちらになってもよいが、選べたなら出る。 */
const isConditional = (d: CardDefinition) => /これは[^。]*出られない/.test(text(d).replace(/※これは自軍コマンドを\dつホールドしなければバトルエリアに出られない(\([^)]*\))?。?/g, "").replace(NEVER, ""));

type Board = { card: CardDefinition; area: Area; command: CardInstance[]; foe: Side };
type Route = {
  name: string;
  cards: CardDefinition[];
  areas: Area[];
  /** 置き換えの選択（または確認）が開いた盤面。開けなければ null。 */
  open: (b: Board) => GameState | null;
  /** 選択の effectId。候補から、置き換えて出すカード（IN）を選ぶ。 */
  effect: string;
  confirm?: boolean;
  /** 置き換えられる側（場のカード）を選ぶ出し方。 */
  pickHost?: boolean;
};

const inId = (d: CardDefinition) => `${d.id}:${IN}`;
const step = (s: GameState, a: GameAction): GameState => {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state;
};
const filler = (n: number) => Array.from({ length: n }, (_, i) => inst("TST-UNIT-0", `f${i}`));
const place = (area: Area, host: string): Side => (area === "battle" ? { battle: [...filler(1), inst(host, HOST)] } : { rush: [inst(host, HOST)] });

/** RK-022・RK-080・RK-082。追加条件の素材になるユニットも場に置く。 */
const resident = (op: string, feature: string, host: string, allies: string[]): Route => ({
  name: `${op} ${DEFS[op]!.name}`,
  cards: units.filter((d) => features(d).includes(feature)),
  areas: ["battle", "rush"],
  effect: "rider_pass_card",
  open: ({ card, area, command, foe }) => {
    const spot = place(area, host);
    const s = st({
      phase: "rush",
      player1: {
        ...spot,
        rush: [...(spot.rush ?? []), ...allies.map((id) => inst(id, "ally"))],
        operation: [{ ...inst(op, "op"), stackedCards: [inst(card.id, IN)] }, ...Array.from({ length: 4 }, (_, i) => inst("RS-124", `res${i}`))],
        power: powerCards(12),
        command,
        discard: Array.from({ length: 8 }, (_, i) => inst("RK-061", `gone${i}`)),
        deck: deckCards(8),
      },
      player2: { ...foe, deck: deckCards(8, "e") },
    });
    const a = getLegalActions(s).find((x) => x.type === "activate_resident_operation" && x.targetInstanceId === `${host}:${HOST}`);
    return a ? step(s, a) : null;
  },
});

const MORPH = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選びこれと置き換えてもよい）";
const morphHosts = new Set(units.filter((d) => /※モーフ/.test(text(d))).map((d) => d.id));
const morph = (zone: "power" | "command"): Route => ({
  name: `モーフ（${zone === "power" ? "パワー" : "コマンド"}ゾーン）`,
  // 同じ特徴のモーフ持ちを仮に作るので、特徴のあるユニットは全部置き換え先になる。
  // コマンドゾーンから出すときは、自分自身をホールドするコマンドに数えないかを見る（要るカードだけでよい。ほかはパワーゾーンと同じ判定）。
  cards: units.filter((d) => features(d).length > 0 && (zone === "power" || /出られない/.test(text(d)) || morphHosts.has(d.id))),
  areas: ["battle", "rush"],
  effect: "morph_replacement",
  open: ({ card, area, command, foe }) => {
    const host = sUnit("SPEC-MORPH-HOST", { features: features(card), text: MORPH } as Partial<CardDefinition>);
    const own = { ...inst(card.id, IN), ...(zone === "command" ? { commandHeld: false } : { faceDown: false }) };
    return enemyRushes(
      { ...place(area, host.id), power: [...powerCards(8), ...(zone === "power" ? [own] : [])], command: [...command, ...(zone === "command" ? [own] : [])] },
      "SPEC-MORPH-RUSHER:e",
      [MORPH_RUSHER, host],
      foe,
    );
  },
});

const copyVent: Route = {
  name: "XG5-066【コピーベント】",
  cards: units.filter((d) => features(d).includes("ミラーライダー")),
  areas: ["battle", "rush"],
  effect: "xg5_066_copy_vent",
  open: ({ card, area, command, foe }) => {
    const s = st({ phase: "rush", player1: { ...place(area, "XG5-066"), power: [...powerCards(12), inst(card.id, IN)], command, deck: deckCards(8) }, player2: { ...foe, deck: deckCards(8, "e") } });
    const a = getLegalActions(s).find((x) => x.type === "activate_field_unit_ability" && x.unitInstanceId === `XG5-066:${HOST}`);
    return a ? step(s, a) : null;
  },
};

const finalFormRide: Route = {
  name: "XG5-078 ファイナルフォームライド",
  cards: units.filter((d) => d.size === "S"),
  areas: ["battle", "rush"],
  effect: "xg5_078_ffr_card",
  open: ({ card, area, command, foe }) => {
    const s = beltUsed("XG5-078", "OT", 7, { ...place(area, "TST-UNIT-0"), power: [...powerCards(12), inst(card.id, IN)], command, hand: [inst("RS-001", "h1"), inst("RS-001", "h2")] }, foe);
    if (s.pendingEffectChoice?.effectId !== "xg5_078_ffr_unit" || !s.pendingEffectChoice.validInstanceIds.includes(`TST-UNIT-0:${HOST}`)) return null;
    return step(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: `TST-UNIT-0:${HOST}` });
  },
};

/** RC でこれと置き換える3種（自軍バトルフェイズ、バトルエリアだけ）。 */
const rideOffSwap = (id: string, effect: string, cards: CardDefinition[], zone: "power" | "command" | "hand"): Route => ({
  name: `${id} ${DEFS[id]!.name}`,
  cards,
  areas: ["battle"],
  effect,
  open: ({ card, command, foe }) => {
    // 制限は、これがライドして出たあとに置く（これ自身が出られなくならないように）。
    const s = mount(
      p1Battle({
        rush: [inst(id, HOST), inst("RS-466", "rcv")],
        power: [...powerCards(10), ...(zone === "power" ? [inst(card.id, IN)] : [])],
        command: [...command, ...(zone === "command" ? [released(card.id, IN)] : [])],
        hand: zone === "hand" ? [inst(card.id, IN)] : [],
      }),
      `${id}:${HOST}`,
      "RS-466:rcv",
    );
    return rideOff({ ...s, players: { ...s.players, player2: { ...s.players.player2, ...foe } } }, true);
  },
});
const hasMorph = (d: CardDefinition) => morphHosts.has(d.id);

const kibara: Route = {
  name: "XG3-072 仮面ライダーキバーラ",
  cards: units.filter((d) => d.id === "XG3-072"),
  areas: ["battle", "rush"],
  effect: "xg3072_kibara_swap",
  pickHost: true,
  open: ({ card, area, command, foe }) => {
    const host = units.find((d) => d.name === "キバーラ")!.id;
    const s = st({ phase: "rush", player1: { ...place(area, host), hand: [inst(card.id, IN)], power: powerCards(5), command, deck: deckCards(8) }, player2: { ...foe, deck: deckCards(8, "e") } });
    const a = refsOf(s, inId(card))[0];
    return a ? step(s, a) : null;
  },
};

const attacked = (own: Side, foe: Side) =>
  enemyAttacks(
    enemyTurn({ power: powerCards(5), ...own }, { ...foe, battle: [inst("TST-UNIT-0", "atk"), ...(foe.battle ?? [])] }, [sUnit(HOST_MAGIC, { features: ["魔法"] } as Partial<CardDefinition>)]),
    "TST-UNIT-0:atk",
    `${HOST_MAGIC}:${HOST}`,
  );
const HOST_MAGIC = "SPEC-MAGIC-HOST";
const showTime: Route = {
  name: "XG6-005【マジカルショータイム】",
  cards: units.filter((d) => d.id === "XG6-005"),
  areas: ["battle"],
  effect: "xg6005_magical_showtime",
  confirm: true,
  open: ({ card, command, foe }) => attacked({ ...place("battle", HOST_MAGIC), hand: [inst(card.id, IN)], command }, foe),
};
const cyclone: Route = {
  name: "XG7-055【神出鬼没の疾風】",
  cards: units.filter((d) => d.id === "XG7-055"),
  areas: ["battle"],
  effect: "xg7055_cyclone_gale",
  open: ({ card, command, foe }) => attacked({ ...place("battle", HOST_MAGIC), command: [...command, released(card.id, IN)] }, foe),
};

const ROUTES: Route[] = [
  resident("RK-080", "アマダム", "RK-103", ["RK-029", "RK-271"]),
  resident("RK-022", "DEN-O", "RK-061", ["RK-152", "RK-066"]),
  resident("RK-082", "賢者の石", "RK-105", ["XG1-053"]),
  morph("power"),
  morph("command"),
  copyVent,
  finalFormRide,
  rideOffSwap("XP-004", "kamen_ride_morph", units.filter((d) => text(d).includes("【アタックライド】")), "power"),
  rideOffSwap("XG6-036", "xg6036_memory_change", units.filter((d) => hasMorph(d) && features(d).includes("ダブルドライバー") && !d.name.includes("CJ")), "command"),
  rideOffSwap("XG6-055", "xg6055_combo_change", units.filter((d) => hasMorph(d) && features(d).includes("オーズドライバー") && !d.name.includes("タトバ")), "hand"),
  kibara,
  showTime,
  cyclone,
];

const isPrompt = ([k, v]: [string, unknown]) => k.startsWith("pending") && k !== "pendingBattleEntry" && v != null && !(Array.isArray(v) && v.length === 0);
const heldIds = (s: GameState) => s.players.player1.command.filter((c) => c.commandHeld).map((c) => c.instanceId);

type Seen = { offered: boolean; held: number; zone?: Area; choseHolds: boolean; why?: string };
/** 選択が開いた盤面から、そのカードと置き換えて出たところまで進める。 */
function swap(route: Route, b: Board): Seen {
  const s0 = route.open(b);
  const target = inId(b.card);
  const c0 = s0?.pendingEffectChoice;
  const picked = route.pickHost ? c0?.validInstanceIds.find((id) => id.endsWith(`:${HOST}`)) : target;
  if (!s0 || c0?.effectId !== route.effect || !(route.confirm || c0.validInstanceIds.includes(picked ?? ""))) return { offered: false, held: 0, choseHolds: false };
  const before = new Set(heldIds(s0));
  let choseHolds = false;
  let s = step(s0, route.confirm ? getLegalActions(s0).find((a) => a.type === "confirm_effect_choice" || a.type === "resolve_effect_choice")! : { type: "resolve_effect_choice", playerId: "player1", instanceId: picked! });
  for (let i = 0; i < 20; i += 1) {
    for (const zone of ["battle", "rush"] as const)
      if (s.players.player1[zone].some((c) => c.instanceId === target) || (i > 0 && !Object.entries(s).some(isPrompt)))
        return { offered: true, held: heldIds(s).filter((id) => !before.has(id) && id.startsWith("TST-OP-ET:c")).length, zone: s.players.player1[zone].some((c) => c.instanceId === target) ? zone : undefined, choseHolds };
    const choice = s.pendingEffectChoice;
    if (!choice) {
      // 出たあと自分の本文でエリアを離れたカード（RS-319 デカマスターは手札に戻り、XG6-013 英雄タイタンは BP0 で捨札になる）は、出ている。
      const p = s.players.player1;
      const left = [...p.hand, ...p.discard].some((c) => c.instanceId === target);
      return { offered: true, held: heldIds(s).filter((id) => !before.has(id) && id.startsWith("TST-OP-ET:c")).length, choseHolds, why: left ? undefined : "場に出ていない" };
    }
    if (choice.effectId === "rider_pass_entry_hold") choseHolds = true;
    const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && a.type === "resolve_effect_choice");
    const next = legal.find((a) => a.type === "resolve_effect_choice" && a.instanceId === "pay_power") ?? legal[0];
    if (!next) return { offered: true, held: 0, choseHolds, why: `止まる ${choice.effectId}` };
    s = step(s, next);
  }
  return { offered: true, held: 0, choseHolds, why: "終わらない" };
}

const commands = (free: number) => Array.from({ length: 5 }, (_, i) => ({ ...inst("TST-OP-ET", `c${i}`), commandHeld: i >= free }));

describe("置き換えの出し方 × 全カード × 制限のある盤面 × リリース状態のコマンドの数", () => {
  for (const route of ROUTES)
    for (const wall of WALLS)
      it(`${route.name}・${wall.name}`, async () => {
        const bad: string[] = [];
        let blocked = 0;
        let paid = 0;
        let free = 0;
        const via = route.name.startsWith("モーフ") ? "モーフ" : "";
        for (const [n, card] of route.cards.entries()) {
          if (n % 20 === 0) await yieldToEventLoop();
          const fail = (why: string) => bad.push(`${card.id} ${card.name}: ${why}`);
          // XG7-040 の追加条件「追加で自軍コマンドを1つホールドする」等。
          const extra = route.effect === "rider_pass_card" && card.rushAdditionalCondition?.conditionId === "hold_extra_command" ? 1 : 0;
          const need = ownHolds(card, via) + wall.holds(card);
          const never = NEVER.test(text(card)) || wall.blocks(card);
          const go = (area: Area, k: number) => swap(route, { card, area, command: commands(k), foe: wall.foe });
          // どの出し方でも置き換えられないカード（手札からしかラッシュできない等）は、ラッシュエリアと、制限のない広い盤面で見分ける。
          const inRush = route.areas.includes("rush") ? go("rush", extra) : null;
          if (inRush && !inRush.offered) continue;
          if (inRush && inRush.held !== extra) fail(`ラッシュエリアなのに ${inRush.held} ホールドした`);
          if (inRush?.why) fail(`ラッシュエリア: ${inRush.why}`);
          const full = go("battle", 5);
          if (never) {
            blocked += 1;
            if (full.offered) fail("バトルエリアに出られないのに選べた");
            continue;
          }
          if (isConditional(card)) {
            if (full.offered && full.why) fail(full.why);
            continue;
          }
          if (!full.offered) {
            fail("リリース状態のコマンドが5つあるのに選べない");
            continue;
          }
          if (full.why) fail(full.why);
          if (full.held !== need + extra) fail(`${need + extra} ホールドするはずが ${full.held}`);
          if (route.effect === "rider_pass_card" && full.choseHolds !== need > 0) fail("ホールドするコマンドを選べない");
          const exact = go("battle", need + extra);
          if (!exact.offered || exact.held !== need + extra || exact.why) fail(`ちょうど ${need + extra} で出られない（${JSON.stringify(exact)}）`);
          if (need + extra > 0) {
            paid += 1;
            if (go("battle", need + extra - 1).offered) fail(`リリース状態のコマンドが ${need + extra - 1} でも選べた`);
          } else free += 1;
        }
        expect(bad).toEqual([]);
        // 見たつもりで見ていない、を防ぐ。
        expect(free + paid + blocked).toBeGreaterThan(0);
      }, 240_000);
});

/**
 * 置き換えは「2枚のカードの配置を、ホールドやリリースの状態はそのままに置き換えること」（公式用語集ver1.0・atwiki/page-1413。R-REPL-04）。
 * 「※これはラッシュするとき、可能ならホールド状態で置く。」（RK-245 仮面ライダーキバ・RK-321 仮面ライダーサガ）のカードは、リリース状態の相手と
 * 置き換えてもホールド状態で出る（同ページ・atwiki/page-876 カード評価）。この文を全カードに足しても見る。
 */
describe("置き換えの出し方 × 全カード × ホールド／リリースの状態", () => {
  const HELD_TEXT = "※これはラッシュするとき、可能ならホールド状態で置く。";
  const HOVER = "RS-385";
  const fieldOf = (s: GameState) => [...s.players.player1.battle, ...s.players.player1.rush];

  type Case = { hostHeld: boolean; inHeld: boolean; withText: boolean; hover: boolean };
  /** 置き換えた直後の盤面。置き換えられないカードは null。 */
  const swapNow = (route: Route, card: CardDefinition, area: Area, c: Case): { s: GameState; hostId: string } | null => {
    const opened = route.open({ card, area, command: commands(5), foe: {} });
    if (!opened) return null;
    const { player1 } = opened.players;
    const host = fieldOf(opened).find((x) => x.instanceId.endsWith(`:${HOST}`))!;
    const mark = (cards: CardInstance[]) => cards.map((x) => (x === host ? { ...x, commandHeld: c.hostHeld } : x));
    const s0: GameState = {
      ...opened,
      players: {
        ...opened.players,
        player1: {
          ...player1,
          battle: mark(player1.battle),
          rush: [...mark(player1.rush), ...(c.hover ? [inst(HOVER, "hover")] : [])],
          command: player1.command.map((x) => (x.instanceId === inId(card) ? { ...x, commandHeld: c.inHeld } : x)),
        },
      },
      definitions: { ...opened.definitions, [HOVER]: DEFS[HOVER]!, [card.id]: { ...card, text: c.withText ? `${card.text ?? ""}\n${HELD_TEXT}` : card.text } },
    };
    const choice = s0.pendingEffectChoice;
    const picked = route.pickHost ? choice?.validInstanceIds.find((id) => id.endsWith(`:${HOST}`)) : inId(card);
    if (choice?.effectId !== route.effect || !(route.confirm || choice.validInstanceIds.includes(picked ?? ""))) return null;
    // ホールド状態ではビークルになるので、ホールド状態のユニットとは置き換えられない（選択を開いてからホールドにしたので、候補に残っている）。
    if (/ビークルとして扱う/.test(text(card)) && (c.hostHeld || c.withText)) return null;
    let s = step(s0, route.confirm ? getLegalActions(s0).find((a) => a.type === "confirm_effect_choice" || a.type === "resolve_effect_choice")! : { type: "resolve_effect_choice", playerId: "player1", instanceId: picked! });
    for (let i = 0; i < 20 && !fieldOf(s).some((x) => x.instanceId === inId(card)); i += 1) {
      const legal = getLegalActions(s).filter((a) => a.playerId === getActionPlayerId(s) && a.type === "resolve_effect_choice");
      const next = legal.find((a) => a.type === "resolve_effect_choice" && a.instanceId === "pay_power") ?? legal[0];
      if (!next) return null;
      s = step(s, next);
    }
    return fieldOf(s).some((x) => x.instanceId === inId(card)) ? { s, hostId: host.instanceId } : null;
  };

  it.each(ROUTES.map((r) => [r.name, r] as const))("%s", async (_, route) => {
    const bad: string[] = [];
    let seen = 0;
    const heldCommands = { seen: 0, hover: 0 };
    for (const [n, card] of route.cards.entries()) {
      if (n % 20 === 0) await yieldToEventLoop();
      const always = text(card).includes(HELD_TEXT);
      for (const area of route.areas)
        for (const c of [
          { hostHeld: false, inHeld: false, withText: false, hover: false },
          { hostHeld: true, inHeld: true, withText: false, hover: false },
          { hostHeld: false, inHeld: true, withText: true, hover: true },
        ]) {
          const r = swapNow(route, card, area, c);
          if (!r) continue;
          seen += 1;
          const label = `${card.id} ${card.name} ${area} ${JSON.stringify(c)}`;
          const entered = fieldOf(r.s).find((x) => x.instanceId === inId(card))!;
          const want = c.hostHeld || c.withText || always;
          if (!!entered.commandHeld !== want) bad.push(`${label}: ${want ? "ホールド" : "リリース"}状態で出るはず`);
          const placed = r.s.players.player1.command.find((x) => x.instanceId === r.hostId);
          if (!placed) continue;
          if (!!placed.commandHeld !== c.inHeld) bad.push(`${label}: 置き換えられたユニットが、コマンドの${c.inHeld ? "ホールド" : "リリース"}状態を引き継がない`);
          if (c.inHeld) heldCommands.seen += 1;
          // RS-385【特殊消化弾】は、ホールド状態で置いたその場で（出たユニットの効果より先に）尋ねる。
          if (!c.hover) continue;
          heldCommands.hover += 1;
          if (r.s.pendingEffectChoice?.sourceCardId !== HOVER) bad.push(`${label}: グリーンホバーを先に選べない（${r.s.pendingEffectChoice?.effectId ?? "選択なし"}）`);
        }
    }
    expect(bad).toEqual([]);
    expect(seen).toBeGreaterThan(0);
    if (/コマンドゾーン|XG6-036|XG7-055/.test(route.name)) expect(Math.min(heldCommands.seen, heldCommands.hover)).toBeGreaterThan(0);
  }, 240_000);
});
