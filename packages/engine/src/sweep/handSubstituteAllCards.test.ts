/**
 * XG4-008 メガシルバー【I.N.E.T.特別開発班チーフ】（手札のカードを追加条件のユニットの代わりにする。1回ごとに ET の自軍コマンドを1つ
 * ホールドする）× 対象になる全カード（特徴「メカ」を持つ ET の L ユニットで、追加条件に自軍ユニットを使うもの）× 出し方。
 *
 * 2026-12-24 報告（?s=5BYLjv4h）: RS-605 異次元からの翼で XG6-020 アルティメットダイボウケンが候補に入らなかった。効果で出すときは
 * ラッシュのカテゴリのコマンドのホールドが要らない（R-RUSH-20・21）のに、手札からのラッシュと同じくその1つを取り分けていた。
 *
 * 素材のうち k 枚を手札に、残りを場に置き、リリース状態の ET のコマンドの数を変えて確かめる。
 * - 効果で出す・シーロンの光（RS-013）で出す: k 個で出せる。k-1 個では出せない。
 * - 手札からのラッシュ: カテゴリの分を足した k+1 個で出せる。k 個では出せない。ほかのカテゴリも持つ XG2-004 ファイブロボ（OT/ET）は、
 *   OT のコマンドでカテゴリの分を払えるので k 個で出せる（R-CAT-02）。
 * 出せるときは最後まで進め、手札の k 枚が手札を離れ、ET のコマンドがちょうど使う数だけホールドされることを見る。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { pickCpuAction } from "../ai/level1";
import { planEffectRush, startEffectRush } from "../rules/effectRush";
import type { CardInstance, EffectRushSourceZone, GameState } from "../types/game";
import { all, allUnitCards, buildRushBoard, plainUnits, rushThroughLegalActions } from "./rushBoard";

const defs = Object.fromEntries(all.map((d) => [d.id, d]));
const cats = (d: CardDefinition | undefined) => [d?.category].flat() as string[];
const sizeOf = (c: CardInstance) => (defs[c.cardId] as { size?: string }).size;

/** 追加条件に自軍ユニットを使う、ET・メカ・L のユニット。 */
const TARGETS = allUnitCards.filter(
  (d) =>
    (d as { size?: string }).size === "L" &&
    cats(d).includes("ET") &&
    (d.features ?? []).includes("メカ") &&
    /[+＋]/.test(String(d.powerCost)) &&
    /ユニット|自軍「/.test(d.rushAdditionalCondition?.text ?? ""),
);

const etUnit = plainUnits.find((d) => cats(d).join() === "ET")!.id;
const otherUnits = (d: CardDefinition) => cats(d).filter((c) => c !== "ET").map((c) => plainUnits.find((x) => cats(x).join() === c)!.id);

/** 場のメガシルバー自身が追加条件の素材になるか（「自軍Sユニットを5体」「特徴「シルバー」を持つ自軍Sユニット1体」）。 */
const megaSilverIsMaterial = (card: CardDefinition) => /^(特徴「シルバー」を持つ)?自軍Sユニット/.test((card.rushAdditionalCondition?.text ?? "").normalize("NFKC"));
/** 素材が1体で、メガシルバー自身で足りるカード（手札のカードがなくても出せる）。 */
const COVERED_BY_MEGA_SILVER = ["RS-625", "XG5-014"];

type Setup = { state: GameState; unit: CardInstance; inHand: string[] };

/** 素材のうち k 枚を手札に置いた盤面。L の素材は、場にあると発動できない（「自軍Lユニットが1体もなければ」）ので必ず手札に置く。 */
function board(card: CardDefinition, k: number, etCommands: number, zone: EffectRushSourceZone, copies = 1): Setup | null {
  const s = buildRushBoard(card, { commands: "unit", extraPower: 2 });
  const p1 = s.players.player1;
  const large = p1.rush.filter((c) => sizeOf(c) === "L");
  // メガシルバー自身も素材になる（S ユニット・特徴「シルバー」）なら、場の素材を1体減らす。
  const selfCounts = megaSilverIsMaterial(card);
  const rest = p1.rush.filter((c) => sizeOf(c) !== "L").slice(selfCounts ? 1 : 0);
  if (large.length > k || k > large.length + rest.length) return null;
  const hand = [...large, ...rest.slice(0, k - large.length)];
  const field = rest.slice(k - large.length);
  const unit = p1.hand[0]!;
  const command = [
    ...Array.from({ length: etCommands }, (_, i) => ({ instanceId: `et#${i}`, cardId: etUnit, commandHeld: false })),
    ...otherUnits(card).map((id, i) => ({ instanceId: `other#${i}`, cardId: id, commandHeld: false })),
  ];
  const extra = copies > 1 ? hand.map((c) => ({ instanceId: `${c.instanceId}-copy`, cardId: c.cardId })) : [];
  const player1 = {
    ...p1,
    rush: [...field, { instanceId: "megasilver", cardId: "XG4-008" }],
    battle: [],
    hand: [...hand, ...extra],
    command,
  };
  const placed = { ...unit, ...(zone === "power" ? { faceDown: false } : {}) };
  return {
    unit: placed,
    inHand: hand.map((c) => c.instanceId),
    state: { ...s, players: { ...s.players, player1: { ...player1, [zone]: [placed, ...player1[zone]] } } },
  };
}

const heldEt = (s: GameState) => s.players.player1.command.filter((c) => c.instanceId.startsWith("et#") && c.commandHeld).length;
const onField = (s: GameState, id: string) => [...s.players.player1.rush, ...s.players.player1.battle].some((c) => c.instanceId === id);

/** 効果で出し、出るまで進める。cpu なら CPU の手で、そうでなければ合法手の先頭（選び終えたら確定）で進める。 */
function rushByEffect(setup: Setup, zone: EffectRushSourceZone, cpu = false): { state: GameState; windows: string[]; error?: string } {
  let s = startEffectRush(setup.state, {
    playerId: "player1",
    phasePlayerId: "player1",
    effectId: "sweep_effect_rush",
    sourceCardId: "RS-605",
    fromZone: zone,
    candidates: [setup.unit.instanceId],
    maxCount: 1,
    requireConditions: true,
    ignorePowerCost: true,
    mandatory: true,
    forced: true,
  });
  const windows: string[] = [];
  for (let i = 0; i < 40 && s.pendingEffectRush && !onField(s, setup.unit.instanceId); i++) {
    const actor = getActionPlayerId(s);
    if (s.pendingEffectChoice) windows.push(s.pendingEffectChoice.effectId);
    const legal = getLegalActions(s).filter((a) => a.playerId === actor && !/^skip|cancel|end_phase/.test(a.type));
    const action = cpu ? pickCpuAction(s, "player1") : (legal.find((a) => a.type === "confirm_effect_choice") ?? legal[0]);
    if (!action) return { state: s, windows, error: "手がない" };
    const r = applyAction(s, action);
    if (!r.ok) return { state: s, windows, error: `${action.type}: ${r.error}` };
    s = r.state;
  }
  return { state: s, windows };
}

function eachBoard(run: (card: CardDefinition, k: number, make: (et: number, zone: EffectRushSourceZone, copies?: number) => Setup) => string | undefined): { problems: string[]; cards: Set<string>; cases: number } {
  const problems: string[] = [];
  const cards = new Set<string>();
  let cases = 0;
  for (const card of TARGETS) {
    for (let k = 1; k <= 5; k++) {
      if (!board(card, k, k, "deck")) continue;
      cards.add(card.id);
      cases += 1;
      const problem = run(card, k, (et, zone, copies) => board(card, k, et, zone, copies)!);
      if (problem) problems.push(`${card.id} ${card.name}（手札から${k}枚）: ${problem}`);
    }
  }
  return { problems, cards, cases };
}

/** 出し終わったあとの盤面が、k 枚を手札から使った形になっているか。 */
function check(setup: Setup, s: GameState, held: number): string | undefined {
  if (!onField(s, setup.unit.instanceId)) return "出ていない";
  const left = setup.inHand.filter((id) => s.players.player1.hand.some((c) => c.instanceId === id));
  if (left.length > 0) return `手札に残った ${left.join(" ")}`;
  if (heldEt(s) !== held) return `ホールドした ET のコマンドが ${heldEt(s)} 個（${held} 個のはず）`;
  return undefined;
}

describe("XG4-008 の手札の代わりの素材は、出し方ごとに正しい数の ET のコマンドで使える", () => {
  it("対象のカード", () => {
    expect(TARGETS.map((d) => d.id)).toEqual(expect.arrayContaining(["XG6-020", "RS-625", "RS-617", "XG6-006", "XG3-006", "RS-346"]));
    expect(TARGETS.length).toBeGreaterThanOrEqual(29);
  });

  for (const zone of ["deck", "discard", "hand", "power"] as const) {
    it(`効果で出す（${zone}）: k 個で最後まで出せて、k-1 個では候補に入らない`, () => {
      const { problems, cards, cases } = eachBoard((_card, k, make) => {
        const enough = make(k, zone);
        const r = rushByEffect(enough, zone);
        const bad = r.error ?? check(enough, r.state, k);
        if (bad) return bad;
        const short = make(k - 1, zone);
        return planEffectRush(short.state, "player1", short.unit, true, true) ? "ET のコマンドが足りないのに候補に入る" : undefined;
      });
      if (process.env.SWEEP_SHOW) console.log(zone, cards.size, cases);
      expect(problems).toEqual([]);
      expect(TARGETS.filter((d) => !cards.has(d.id)).map((d) => d.id)).toEqual(COVERED_BY_MEGA_SILVER);
    });
  }

  it("効果で出す: 同じカードが手札に2枚ずつあるとき、素材を選ぶ窓からでも CPU でも最後まで出せる", () => {
    let picked = 0;
    const { problems } = eachBoard((_card, k, make) => {
      const setup = make(k, "deck", 2);
      const human = rushByEffect({ ...setup, state: { ...setup.state, fusionPickPlayers: ["player1"] } }, "deck");
      if (human.windows.length > 0) picked += 1;
      const cpu = rushByEffect(setup, "deck", true);
      for (const [who, r] of [["人", human], ["CPU", cpu]] as const) {
        if (r.error) return `${who} ${r.error}`;
        if (!onField(r.state, setup.unit.instanceId)) return `${who} 出ていない`;
        const used = setup.state.players.player1.hand.length - r.state.players.player1.hand.length;
        if (used > k || heldEt(r.state) !== used) return `${who} 手札から${used}枚・ホールド${heldEt(r.state)}個`;
      }
      return undefined;
    });
    expect(problems).toEqual([]);
    expect(picked).toBeGreaterThan(20);
  });

  it("手札からのラッシュ: カテゴリの分を足した k+1 個（OT で払えるファイブロボは k 個）で出せて、1つ少なければ出せない", () => {
    const { problems } = eachBoard((card, k, make) => {
      const need = k + (otherUnits(card).length > 0 ? 0 : 1);
      const enough = make(need, "hand");
      const r = rushThroughLegalActions(enough.state, enough.unit.instanceId);
      if (!r.ok) return r.why;
      const short = make(need - 1, "hand");
      return rushThroughLegalActions(short.state, short.unit.instanceId).ok ? "ET のコマンドが足りないのに出せる" : undefined;
    });
    expect(problems).toEqual([]);
  });

  it("シーロンの光（RS-013）で出す: カテゴリのホールドが要らないので k 個で出せる", () => {
    const { problems } = eachBoard((_card, k, make) => {
      const shiron = (et: number) => {
        const setup = make(et, "hand");
        const p1 = { ...setup.state.players.player1, shironLightRushInstanceId: setup.unit.instanceId };
        return { ...setup, state: { ...setup.state, players: { ...setup.state.players, player1: p1 } } };
      };
      const enough = shiron(k);
      const r = rushThroughLegalActions(enough.state, enough.unit.instanceId);
      if (!r.ok) return r.why;
      const short = shiron(k - 1);
      return rushThroughLegalActions(short.state, short.unit.instanceId).ok ? "ET のコマンドが足りないのに出せる" : undefined;
    });
    expect(problems).toEqual([]);
  });
});

/** 報告の状況（?s=5BYLjv4h でメガシルバーを出したあと）: メガシルバーが場、ダイボウケン・ダイタンケンが手札、アルティメットダイボウケンが山札。 */
describe("RS-605 異次元からの翼で XG6-020 アルティメットダイボウケンを出す（2026-12-24 報告 ?s=5BYLjv4h）", () => {
  const reported = (et: number, human: boolean): GameState => {
    const s = buildRushBoard(defs["XG6-020"]!, { commands: "unit", extraPower: 0 });
    const p1 = s.players.player1;
    return {
      ...s,
      ...(human ? { fusionPickPlayers: ["player1" as const] } : {}),
      players: {
        ...s.players,
        player1: {
          ...p1,
          hand: [
            { instanceId: "wing", cardId: "RS-605" },
            { instanceId: "dbk1", cardId: "XG6-019" },
            { instanceId: "dtk", cardId: "XG6-006" },
            { instanceId: "dbk2", cardId: "XG6-019" },
          ],
          command: [
            { instanceId: "ot", cardId: "RS-605", commandHeld: false },
            ...Array.from({ length: et }, (_, i) => ({ instanceId: `et#${i}`, cardId: etUnit, commandHeld: false })),
          ],
          // 必要パワーは異次元からの翼の4だけ（アルティメットダイボウケンの10は要らない）。
          power: p1.power.slice(0, 7),
          rush: [{ instanceId: "megasilver", cardId: "XG4-008" }, { instanceId: "shark", cardId: "RS-439" }],
          battle: [],
          discard: [],
          deck: [{ instanceId: "ult", cardId: "XG6-020" }, { instanceId: "gold", cardId: "XG4-032" }, ...p1.deck],
        },
      },
    };
  };
  const step = (s: GameState, find: Record<string, unknown>): GameState => {
    const legal = getLegalActions(s);
    const action = legal.find((a) => Object.entries(find).every(([k, v]) => JSON.stringify((a as Record<string, unknown>)[k]) === JSON.stringify(v)));
    if (!action) throw new Error(`合法手にない ${JSON.stringify(find)}: ${legal.map((a) => JSON.stringify(a)).join(" ")}`);
    const r = applyAction(s, action);
    if (!r.ok) throw new Error(r.error);
    return r.state;
  };
  const useWing = (s: GameState) =>
    step(step(s, { type: "initiate_command_payment", sourceInstanceId: "wing" }), { type: "resolve_command_payment", commandInstanceIds: ["ot"] });

  it("ET のコマンドが2つあれば候補に入り、素材を選んで最後まで出せる", () => {
    let s = useWing(reported(2, true));
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(expect.arrayContaining(["ult", "gold"]));
    s = step(s, { type: "resolve_effect_choice", instanceId: "ult" });
    // ダイボウケンが手札に2枚あるので、素材を選ぶ窓が開く。
    s = step(s, { type: "resolve_effect_choice", instanceId: "dbk2" });
    s = step(s, { type: "resolve_effect_choice", instanceId: "dtk" });
    s = step(s, { type: "confirm_effect_choice" });
    const p = s.players.player1;
    expect(p.rush.map((c) => c.instanceId).sort()).toEqual(["megasilver", "shark", "ult"]);
    expect(p.hand.map((c) => c.instanceId)).toEqual(["dbk1"]);
    expect(p.discard.map((c) => c.instanceId).sort()).toEqual(["dbk2", "dtk", "wing"]);
    expect(p.command.every((c) => c.commandHeld)).toBe(true);
  });

  it("ET のコマンドが1つでは、2体を手札で代えられないので候補に入らない（公式Q&A XG4-008: 1回のラッシュで複数回発動できる＝1回ごとに1つホールド）", () => {
    const s = useWing(reported(1, true));
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["gold"]);
  });

  it("CPU も、使うと決めた異次元からの翼でアルティメットダイボウケンを出せる", () => {
    let s = useWing(reported(2, false));
    for (let i = 0; i < 10 && (s.pendingEffectChoice || s.pendingEffectRush); i++) {
      const action = pickCpuAction(s, "player1")!;
      const r = applyAction(s, action);
      if (!r.ok) throw new Error(`${JSON.stringify(action)} ${r.error}`);
      s = r.state;
    }
    expect(s.players.player1.rush.map((c) => c.instanceId)).toContain("ult");
  });
});
