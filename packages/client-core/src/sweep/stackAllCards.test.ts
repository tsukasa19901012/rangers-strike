/**
 * 重ねる・重ねたカードが減るすべての処理で、重なりが正しく動き、盤面の表示（ユニットの「重N」「裏N」とのぞく1枚）がそれに合うかを、全カードで確かめる。
 * 要望（2026-12-22）: 「全ての重ねる系の処理の網羅テストを追加して。重ねる場合だけでなく、減らす場合も網羅テストして。」
 * きっかけ: アークルで超変身の上から出したクウガUFが、追加条件で超変身を捨札にした後でまとめて捨札にされ、UF の下に重ねた
 * カードも消えていた（ユーザー報告 ?s=yMFPMJdU。rules/residentLeaveNet.ts）。
 *
 * 試し方（全ユニット・ビークル・オペレーション、選び方は先頭と末尾の2通り）:
 * - 効果: ラッシュしたとき・バトルエリアに出たとき・起動効果・オペレーション（sweep/effectBoard の盤面）。
 * - 常駐の起動: 常駐置き場に置いて、ラッシュフェイズにそのカードを使う手（activate_resident_operation）を全部。
 * - 1巡: 場（常駐は常駐置き場）に置いて、自軍ラッシュフェイズから敵軍ターンを経て次の自軍ラッシュフェイズまで進める
 *   （ターンの始め・終わり、アタックした・された、撃破した、で重ねる効果）。両軍とも出せるユニットをバトルエリアに出してアタックする。
 * - 減らす側: 上で実際にできた重なり（ユニットの下・常駐の上）を両軍の場に置いた盤面で、全カードの効果と1巡をもう一度試す
 *   （撃破・手札／山札／パワー／除外に送る・置き換え・重ねたカードを使う効果など、場を離れる手段と重なりを減らす効果のすべて）。
 *
 * 手を1つ進めるたびに見ること:
 * - 同じカードが2か所にない（重ねたカードが元の場所に残っていない）。
 * - 重なりから外れたカードがどこかにある（消えていない）。
 * - 場以外（手札・山札・捨札・パワー・コマンド・除外）のカードの下に重なりが残っていない。
 * - 重なりが変わった盤面で、ラッシュエリア・バトルエリアのユニットの表示が重なりの枚数・ウラ向きの枚数・いちばん近いカードに合う。
 * 最後に、本文に「重ね」「重な」がある全カードが、重ねるか減らすかの動きを1度は起こしたこと、できた重なりがどれも減ったこと（場を離れて、
 * 効果で）を確かめる。
 */
import { describe, expect, it } from "vitest";
import { applyAction, getActionPlayerId, getLegalActions, type CardInstance, type GameAction, type GameState } from "@rangers-strike/engine";
import type { CardDefinition } from "@rangers-strike/cards";
import {
  allFieldCards,
  allOperations,
  checkActivations,
  checkEnterBattle,
  checkOnRush,
  checkOperation,
  drive,
  guarded,
  mk,
  ownTurnBoard,
  type ChoicePolicy,
  type Probe,
  type Tweak,
} from "../../../engine/src/sweep/effectBoard";
import { EXTRA, OWNER, ROUTES } from "../../../engine/src/cardSpec/leaveRoutes.helpers";
import { deckCards, st } from "../../../engine/src/cardSpec/XG6-001-022.helpers";
import { buildGuiRows, computeGuiGeometry } from "../view/gui";
import { testEngine } from "../testing/engine";

type P = "player1" | "player2";
const PLAYERS: P[] = ["player1", "player2"];
const FIELD = ["battle", "rush", "operation"] as const;
const OFF_FIELD = ["deck", "hand", "discard", "power", "command", "exile", "commander"] as const;
const geometry = computeGuiGeometry({ width: 1280, height: 720 });

type Holder = { owner: P; zone: (typeof FIELD)[number]; card: CardInstance };
const zone = (s: GameState, owner: P, z: string): CardInstance[] => ((s.players[owner] as unknown as Record<string, CardInstance[] | undefined>)[z] ?? []);

function holders(s: GameState): Map<string, Holder> {
  const m = new Map<string, Holder>();
  for (const owner of PLAYERS) for (const z of FIELD) for (const card of zone(s, owner, z)) m.set(card.instanceId, { owner, zone: z, card });
  return m;
}

/** 各ゾーンと重なりの中の instanceId の数。 */
function placed(s: GameState): Map<string, number> {
  const m = new Map<string, number>();
  const add = (c: CardInstance) => {
    m.set(c.instanceId, (m.get(c.instanceId) ?? 0) + 1);
    for (const x of c.stackedCards ?? []) add(x);
  };
  for (const owner of PLAYERS) for (const z of [...FIELD, ...OFF_FIELD]) for (const c of zone(s, owner, z)) add(c);
  return m;
}

/** 選択の途中で一時的に置かれている場所（公開中・解決中のオペレーション等）も含めて、どこかにあるか。 */
const anywhere = (s: GameState, id: string) => JSON.stringify(s).includes(`"instanceId":"${id}"`);

function displayIssues(s: GameState): string[] {
  const out: string[] = [];
  for (const row of buildGuiRows(testEngine, s, geometry, [])) {
    if (row.zone !== "battle" && row.zone !== "rush") continue;
    for (const tile of row.tiles) {
      const card = zone(s, row.player, row.zone).find((c) => c.instanceId === tile.instanceId)!;
      const stacked = card.faceDown ? [] : (card.stackedCards ?? []);
      const top = stacked[stacked.length - 1];
      const want = top ? { count: stacked.length, hidden: stacked.filter((c) => c.faceDown).length, topId: top.faceDown ? "back" : top.cardId } : undefined;
      if (JSON.stringify(tile.stack) !== JSON.stringify(want)) out.push(`display ${tile.instanceId}: ${JSON.stringify(tile.stack)} != ${JSON.stringify(want)}`);
    }
  }
  return out;
}

type Seed = { key: string; owner: P; zone: Holder["zone"]; card: CardInstance };

class Recorder {
  adds = new Map<string, number>();
  removes = new Map<string, number>();
  /** できた重なり（ホルダーのカード<重ねた効果のカード）が減った回数。left: ホルダーが場を離れた。effect: 場に残ったまま減った。 */
  seedDrops = new Map<string, { left: number; effect: number }>();
  seeds = new Map<string, Seed>();
  issues: string[] = [];
  steps = 0;

  step(source: string, variant: string, before: GameState, after: GameState, action: GameAction): void {
    this.steps++;
    const hb = holders(before);
    const ha = holders(after);
    const counts = placed(after);
    const where = `${variant} ${source} ${action.type}`;
    let changed = false;
    for (const [id, n] of counts) if (n > 1) this.issues.push(`${where}: ${id} is in ${n} places`);
    for (const [hid, b] of hb) {
      const a = ha.get(hid);
      const now = new Set((a?.card.stackedCards ?? []).map((c) => c.instanceId));
      const gone = (b.card.stackedCards ?? []).filter((c) => !now.has(c.instanceId));
      if (gone.length === 0) continue;
      changed = true;
      this.removes.set(source, (this.removes.get(source) ?? 0) + 1);
      const seed = (b.card as { seedKey?: string }).seedKey;
      if (seed) {
        const d = this.seedDrops.get(seed) ?? { left: 0, effect: 0 };
        if (a) d.effect++;
        else d.left++;
        this.seedDrops.set(seed, d);
      }
      for (const g of gone) if (!counts.has(g.instanceId) && !anywhere(after, g.instanceId)) this.issues.push(`${where}: ${g.cardId} (${g.instanceId}) under ${b.card.cardId} vanished`);
    }
    for (const [hid, a] of ha) {
      const was = new Set((hb.get(hid)?.card.stackedCards ?? []).map((c) => c.instanceId));
      if (!(a.card.stackedCards ?? []).some((c) => !was.has(c.instanceId))) continue;
      changed = true;
      this.adds.set(source, (this.adds.get(source) ?? 0) + 1);
      const key = `${a.card.cardId}<${source}`;
      if (variant !== "seeded" && !this.seeds.has(key)) this.seeds.set(key, { key, owner: a.owner, zone: a.zone, card: a.card });
    }
    for (const owner of PLAYERS) {
      for (const z of OFF_FIELD) {
        for (const c of zone(after, owner, z)) if (c.stackedCards?.length) this.issues.push(`${where}: ${c.cardId} in ${owner} ${z} keeps ${c.stackedCards.length} stacked`);
      }
    }
    if (changed) for (const d of displayIssues(after)) this.issues.push(`${where}: ${d}`);
  }
}

/** 本文に「重ね」「重な」があるカード（1巡で試す。ターンの始め・終わり、アタック・撃破で重ねる効果があるため）。 */
const mentionsStack = (d: CardDefinition) => /重ね|重な/.test((d.text ?? "").normalize("NFKC"));
const isResident = (d: CardDefinition) => d.type === "operation" && /※\s*常駐/.test((d.text ?? "").normalize("NFKC"));

function choosePick(s: GameState, actions: GameAction[], actor: P, policy: ChoicePolicy): GameAction | undefined {
  const decline = (a: GameAction) => /^skip_|^pass_|decline/.test(a.type);
  if (actor === "player2") return actions.find(decline) ?? actions[0];
  if (s.pendingBattleEntry) return actions.find((a) => a.type === "pass_battle_entry") ?? actions[0];
  const use = actions.filter((a) => !decline(a));
  return (policy === "last" ? use[use.length - 1] : use[0]) ?? actions[0];
}

/** 自軍ラッシュフェイズから、敵軍ターンを経て次の自軍ラッシュフェイズまで進める。バトルフェイズは出せるだけ出してアタックする。 */
function oneRound(start: GameState, policy: ChoicePolicy, onStep: (b: GameState, a: GameState, act: GameAction) => void): void {
  let s = start;
  const turn = s.turn;
  let fights = 0;
  let lastPhase = "";
  for (let i = 0; i < 260; i++) {
    if (s.winner || (s.turn > turn + 1 && s.activePlayer === "player1" && s.phase === "rush")) return;
    if (s.phase !== lastPhase) {
      fights = 0;
      lastPhase = s.phase;
    }
    const actor = getActionPlayerId(s) as P;
    const actions = getLegalActions(s).filter((a) => a.playerId === actor && !/^cancel/.test(a.type));
    if (actions.length === 0) return;
    const pending = Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));
    let next: GameAction | undefined;
    if (pending) next = choosePick(s, actions.filter((a) => a.type !== "end_phase"), actor, policy) ?? actions[0];
    else if (s.phase === "battle" && fights < 4) next = actions.find((a) => a.type === "battle") ?? actions.find((a) => a.type === "move_to_battle");
    if (!next && !pending) next = actions.find((a) => a.type === "draw") ?? actions.find((a) => a.type === "release_start_commands") ?? actions.find((a) => a.type === "end_phase") ?? actions[0];
    if (!next) return;
    if (next.type === "battle" || next.type === "move_to_battle") fights++;
    const r = applyAction(s, next);
    if (!r.ok) return;
    onStep(s, r.state!, next);
    s = r.state!;
  }
}

let renumber = 0;
/** 重なりごと、新しい instanceId で複製する（同じ盤面に何度置いても重ならないように）。 */
function cloneSeed(seed: Seed): CardInstance {
  const tag = `~sd${renumber++}`;
  const re = (c: CardInstance): CardInstance => ({
    ...c,
    instanceId: `${c.instanceId}${tag}`,
    ...(c.stackedCards ? { stackedCards: c.stackedCards.map(re) } : {}),
    ...(c.mountedOnInstanceId ? { mountedOnInstanceId: undefined } : {}),
  });
  return { ...re(seed.card), seedKey: seed.key } as CardInstance;
}

/**
 * できた重なりを両軍の場に置く。全部を一度に置くと盤面が重く（ラッシュの手の列挙が遅く）なるので、カードごとに順に
 * 3つずつ（ユニット2つ・常駐1つ）置く。全カードを回すと、どの重なりも百回以上置かれる。
 */
let rotation = 0;
function seededTweak(seeds: Seed[], all = false): Tweak {
  const units = seeds.filter((x) => x.zone !== "operation");
  const ops = seeds.filter((x) => x.zone === "operation");
  return (s) => {
    const n = rotation++;
    const pickU = all || units.length === 0 ? units : [units[n % units.length]!, units[(n + 1) % units.length]!];
    const pickO = all ? ops : ops.length ? [ops[n % ops.length]!] : [];
    const p1 = s.players.player1;
    const p2 = s.players.player2;
    return {
      ...s,
      players: {
        player1: {
          ...p1,
          rush: [...p1.rush, ...pickU.map(cloneSeed)],
          // 全部置くときは自軍バトルエリアにも（ゴーゴーダンプの置きかえ等、バトルエリアの重なりを扱う効果）。
          battle: all ? [...p1.battle, ...pickU.map(cloneSeed)] : p1.battle,
          operation: [...p1.operation, ...pickO.map(cloneSeed)],
        },
        player2: { ...p2, battle: [...p2.battle, ...pickU.map(cloneSeed)], operation: [...p2.operation, ...pickO.map(cloneSeed)] },
      },
    };
  };
}

/**
 * 重ねる効果の条件をそろえた盤面（自軍側）: DA を持たない L ユニット（【翼合体】【侍武装】等の重ね先）、特徴「怪人」「獣」の S ユニット、
 * ライドされていないビークル（ギンガの重ね先）、コマンドゾーンのリリース状態の S ユニットのカード（オートスライダー）、捨札の追加条件のない
 * DA の S ユニットのカード（ゴレムカード）、下にカードを重ねた常駐（異次元調達屋カブト）と超変身（クウガPF）。
 */
const richTweak: Tweak = (s) => {
  const p1 = s.players.player1;
  return {
    ...s,
    players: {
      ...s.players,
      player1: {
        ...p1,
        rush: [...p1.rush, mk("RM-030"), mk("RK-092"), mk("RK-093"), mk("RK-034"), mk("RK-035"), mk("RK-024"), mk("PK-001")],
        power: [...p1.power, mk("PK-002", { faceDown: false })],
        battle: [...p1.battle, mk("RK-096"), mk("RK-037")],
        command: [...p1.command.slice(0, 3), mk("RK-101", { commandHeld: false })],
        discard: [...p1.discard, mk("PK-006"), mk("PR-008")],
        operation: [
          ...p1.operation,
          mk("RK-021", { stackedCards: [mk("RK-029", { faceDown: true }), mk("RK-130", { faceDown: true })] }),
          mk("RK-080", { stackedCards: [mk("RK-029")] }),
        ],
      },
    },
  };
};

function sweep(rec: Recorder, variant: "plain" | "seeded" | "rich", policies: ChoicePolicy[], baseTweak?: Tweak, stackTweaks?: Tweak[]): void {
  const cards = [...allFieldCards, ...allOperations].filter((d) => variant !== "rich" || mentionsStack(d));
  for (const d of cards) {
    // 重なりを扱うカードは、できた重なりを少しずつ置いた盤面で何度も試す（どの重なりにも効果が届くように）。
    for (const tweak of stackTweaks && mentionsStack(d) ? stackTweaks : [baseTweak]) {
      for (const policy of policies) {
        const probe = (): Probe => ({ afterAction: (b, a, act) => rec.step(d.id, variant, b, a, act) });
        if (d.type === "operation") {
          checkOperation(d, policy, undefined, tweak, probe());
          if (!isResident(d) && mentionsStack(d)) {
            // 敵軍ターンに使えるもの（RS-255 巨大化爆弾等）: 手札に持って1巡。
            const t = (tweak ?? ((x: GameState) => x))(ownTurnBoard("rush", { hand: [mk(d.id)], battle: [mk("RK-096")] }, 8));
            try {
              oneRound(t, policy, (b, a, act) => rec.step(d.id, variant, b, a, act));
            } catch (e) {
              rec.issues.push(`${variant} ${d.id} round threw ${String(e).slice(0, 120)}`);
            }
          }
          if (isResident(d) && mentionsStack(d)) {
            const inst = mk(d.id);
            const s = (tweak ?? ((x: GameState) => x))(ownTurnBoard("rush", { operation: [inst] }, 8));
            for (const a of getLegalActions(s)) {
              if (a.type === "activate_resident_operation" && JSON.stringify(a).includes(`"${inst.instanceId}"`)) guarded(() => drive(s, a, inst, policy, undefined, probe()));
            }
            const t = (tweak ?? ((x: GameState) => x))(ownTurnBoard("rush", { operation: [mk(d.id)] }, 8));
            try {
              oneRound(t, policy, (b, a, act) => rec.step(d.id, variant, b, a, act));
            } catch (e) {
              rec.issues.push(`${variant} ${d.id} round threw ${String(e).slice(0, 120)}`);
            }
          }
        } else {
          checkOnRush(d, policy, undefined, tweak, probe());
          checkEnterBattle(d, policy, undefined, tweak, probe());
          checkActivations(d, policy, tweak, probe);
          if (!mentionsStack(d)) continue;
          const t = (tweak ?? ((x: GameState) => x))(ownTurnBoard("rush", { battle: [mk(d.id)], rush: [mk(d.id)] }, 8));
          try {
            oneRound(t, policy, (b, a, act) => rec.step(d.id, variant, b, a, act));
          } catch (e) {
            rec.issues.push(`${variant} ${d.id} round threw ${String(e).slice(0, 120)}`);
          }
        }
      }
    }
  }
}

describe("重ねる・重なりが減るすべての処理", () => {
  const rec = new Recorder();
  sweep(rec, "plain", ["first", "last"]);
  sweep(rec, "rich", ["first", "last"], richTweak);
  const seeds = [...rec.seeds.values()];
  // 重なりを扱うカード用: できた重なりを4つずつ、両軍の場（自軍はラッシュエリアとバトルエリア）に置く盤面。
  const chunks: Tweak[] = [];
  for (let i = 0; i < seeds.length; i += 4) chunks.push(seededTweak(seeds.slice(i, i + 4), true));
  sweep(rec, "seeded", ["first"], seededTweak(seeds), chunks);
  // できた重なりを両軍の場に置いて、1巡（両軍が出せるユニットを出してアタックする。撃破・バトルで場を離れる）。
  for (const policy of ["first", "last"] as const) oneRound(seededTweak(seeds, true)(ownTurnBoard("rush", {}, 8)), policy, (b, a, act) => rec.step("(1巡)", "seeded", b, a, act));
  // できた重なりのユニットを、エリアを離れる全ての動き（バトルで撃破・効果で撃破・手札・コマンドゾーン・パワーゾーン・山札の上・除外）で離す。
  const routeLeft = new Map<string, Set<string>>();
  for (const seed of seeds.filter((x) => x.zone !== "operation")) {
    for (const route of ROUTES) {
      const holder = cloneSeed(seed);
      const before = st({ phase: "rush", activePlayer: "player1", player1: { deck: deckCards(8) }, player2: { deck: deckCards(8, "e"), battle: [holder] } }, EXTRA);
      let after: GameState;
      try {
        after = route.run(before, holder.instanceId);
      } catch (e) {
        rec.issues.push(`route ${route.name} ${seed.key} threw ${String(e).slice(0, 120)}`);
        continue;
      }
      rec.step(`route:${route.name}`, "seeded", before, after, { type: "end_phase", playerId: "player1" } as GameAction);
      const now = [...after.players[OWNER].battle, ...after.players[OWNER].rush].find((c) => c.instanceId === holder.instanceId);
      const ids = (c?: CardInstance) => JSON.stringify((c?.stackedCards ?? []).map((x) => x.instanceId));
      // 離れた／留まる効果で重なりが減った（動いた）か、対象にならず重なりもそのまま（L ユニットは S ユニットを選ぶ効果で選べない等）。
      if (!now || ids(now) !== ids(holder)) routeLeft.set(seed.key, new Set([...(routeLeft.get(seed.key) ?? []), route.name]));
    }
  }
  const stackText = [...allFieldCards, ...allOperations].filter(mentionsStack).map((d) => d.id);

  it("どの手でも、カードが2か所に置かれたり消えたりせず、場以外に重なりが残らず、表示が重なりに合う", () => {
    expect(rec.steps).toBeGreaterThan(10_000);
    expect(rec.issues.slice(0, 30)).toEqual([]);
  });

  it("本文に「重ね」「重な」があるカードは、どれも重ねるか減らすかを1度は起こす", () => {
    const moved = new Set([...rec.adds.keys(), ...rec.removes.keys()]);
    const missing = stackText.filter((id) => !moved.has(id) && !NOT_REACHED[id]);
    expect(missing).toEqual([]);
  });

  it("重なりのあるユニットは、エリアを離れる動き（7通り）のどれでも、離れるか留まる効果で重なりが減り、重ねたカードもなくならない", () => {
    const units = seeds.filter((x) => x.zone !== "operation");
    expect(units.length).toBeGreaterThan(10);
    // どの重なりも3通り以上で動く（残りは対象にならない離れ方。重なりはそのまま）。
    const few = units.map((x) => `${x.key}: ${routeLeft.get(x.key)?.size ?? 0}`).filter((l) => Number(l.split(": ")[1]) < 3);
    expect(few).toEqual([]);
    // 7通りのどの離れ方も、どれかの重なりを動かす。
    const used = new Set([...routeLeft.values()].flatMap((x) => [...x]));
    expect(ROUTES.map((r) => r.name).filter((n) => !used.has(n))).toEqual([]);
  });

  it("できた重なりは、どれも場を離れても効果でも減る", () => {
    expect(seeds.length).toBeGreaterThan(15);
    // 留まる効果があるもの（下のカードやオペレーションを捨札にして留まる）は、場に残ったまま減る。
    const notDropped = seeds
      .filter((x) => {
        const d = rec.seedDrops.get(x.key);
        return STAY_SOURCES.has(x.key.split("<")[1]!) ? !d?.effect : !d?.left;
      })
      .map((x) => x.key);
    expect(notDropped).toEqual([]);
  });
});

/**
 * 本文に「重ね」「重な」があっても、この盤面と進め方では重ねる・減らす動きにならないカードと理由。
 */
const NOT_REACHED: Record<string, string> = {
  "RK-095": "「ユニットとビークルは重ねたまま扱う」はライドの説明で、カードの下に重ねる処理ではない（ライド中の表示）",
  "XG1-046": "同上（ライドの説明）",
  "XG1-039": "捨札の【侍武装】を「重ねられているかのように」発動させるだけで、カードは重ねない",
  "XG4-013": "ビークルを下に重ねる効果は、ライド（mountedOnInstanceId）として記録する（ライド中の表示）",
  "XG4-014": "同上（ビークルを下に重ねる＝ライドとして記録）",
  "XG3-067": "インビジブルはラッシュエリアに別のカードとして置き、組は state.xg3.invisible の記録で結ぶ（重なりの配列には入らない）",
  "XP-027": "5体以上の合体の素材を捨札にそろえる必要があり、この盤面では起きない（cardSpec で個別に確認）",
};

/** 重ねた効果が「ユニットでなくなるとき…その場に留める」もの（SK-004【凄まじき戦士】・RK-277【究極の闇をもたらす者】・RK-250 サバイブ）。 */
const STAY_SOURCES = new Set(["SK-004", "RK-250", "RK-277"]);
