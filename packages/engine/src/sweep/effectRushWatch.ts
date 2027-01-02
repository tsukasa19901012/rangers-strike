/**
 * カードの効果でユニットがラッシュされたとき（置き換え・移動も含む）に、それに反応する効果の選択が飛ばない・重ならないことを見る道具
 * （effectRushReactionsAllCards.*.test.ts）。
 *
 * 2027-01-02 報告（?s=9LdbWAQ4）の横展開「効果でラッシュされる場合で同様の不具合がないかも調べて」。どのカード・どのきっかけで出たかに
 * かかわらず、次の目印を両軍に置いて、出たユニット1体ごとに選択が1回ずつ開くかを数える。
 * - 見張り: 「※モーフ」を持つ S ユニットと、特徴が同じホールド状態のコマンド（敵軍ユニットがモーフ以外でラッシュされるたびに選べる）。
 * - RS-504 獣人メレ【臨獣カメレオン拳】（自軍ユニットがバトルエリアに出るたびに選べる）。
 * - RS-385 グリーンホバー【特殊消化弾】（モーフで場を離れるユニットをコマンドゾーンにホールド状態で置くたびに選べる）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { allCards, runAllWays, type Way } from "./allTriggers";
import { mk, type ChoicePolicy, type Probe, type Tweak } from "./effectBoard";

const PIDS = ["player1", "player2"] as const;
const MORPH = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";
const GUARD = "TST-GUARD";
const INTO = "TST-GUARD-INTO";
const MELE = "RS-504";
const HOVER = "RS-385";
/** 「ラッシュしたとき」に使うかを選ぶカード（出たユニットの代わりに置く）。 */
const ON_RUSH = "RS-353";
const ON_RUSH_CHOICE = "rs353_fighter_change_reveal";
const text = (d: CardDefinition) => String(d.text ?? "").normalize("NFKC");
const byId = (id: string) => allCards.find((d) => d.id === id)!;
const plain = allCards.find((d) => d.type === "unit" && d.size === "S" && d.category === "DA")!;
const guardDef = (id: string) => ({ ...plain, rushAdditionalCondition: undefined, id, name: "見張り", features: ["見張り"], powerCost: 9, bp: 9000, text: MORPH }) as CardDefinition;
const GUARD_DEFS = { [GUARD]: guardDef(GUARD), [INTO]: guardDef(INTO) };

/** ユニットを場に出す・置き換える文を持つカード。 */
export const rushingCards = allCards.filter((d) => /置き換え|に出|を出|ラッシュ/.test(text(d)));
/** 出したユニット自身の効果は発動しないと書かれたカード。 */
export const silencesDeployed = (d: CardDefinition) => /出したユニットの効果は発動しない/.test(text(d));

const isSkip = (a: GameAction) => /^(skip|pass|decline)/.test(a.type);
const waiting = (s: GameState) => Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));
const field = (s: GameState, p: PlayerId): CardInstance[] => [...s.players[p].rush, ...s.players[p].battle];
const isUnit = (s: GameState, c: CardInstance) => s.definitions[c.cardId]?.type === "unit";
const other = (p: PlayerId): PlayerId => (p === "player1" ? "player2" : "player1");

/** 目印を両軍に足す。見張りは where に置く。 */
export const withMarkers = (where: "rush" | "battle"): Tweak => (s) => {
  const players = { ...s.players };
  for (const p of PIDS) {
    const pl = players[p];
    const next = { ...pl, rush: [...pl.rush, mk(MELE), mk(HOVER)], command: [...pl.command, mk(INTO, { commandHeld: true })] };
    players[p] = { ...next, [where]: [...next[where], mk(GUARD)] };
  }
  return { ...s, players, definitions: { ...s.definitions, ...GUARD_DEFS } };
};

/** 目印のカードの選択だけ、ここで答える（ほかは既定の選び方）。 */
const answerMarkers = (morph: boolean) => (s: GameState, actions: GameAction[]) => {
  const c = s.pendingEffectChoice;
  if (c?.effectId === "morph_replacement" || (!c && s.pendingMorph)) return actions.find((a) => isSkip(a) !== morph);
  return c?.sourceCardId === MELE || c?.sourceCardId === HOVER ? actions.find(isSkip) : undefined;
};

/** 調べるカード自身（手札から出す 1 枚目。ふつうのラッシュで、効果のラッシュではない）。 */
const isTested = (id: string) => id.endsWith("#0");

export type Seen = { rushed: Map<string, Set<string>>; units: number };

/** モーフを使わない。効果で出たユニット1体ごとに、相手のモーフと、バトルエリアに出たときの獣人メレの選択が開くか。 */
export function offersMissing(card: CardDefinition, policy: ChoicePolicy, seen: Seen, only?: ReadonlySet<Way>): string[] {
  const bad = new Set<string>();
  const runs = runAllWays(card, policy, withMarkers("rush"), (way): Probe => {
    const owed = { morph: new Map<string, PlayerId>(), mele: new Map<string, PlayerId>() };
    const settle = (s: GameState) => {
      for (const [id, p] of owed.morph) {
        const foe = other(p);
        if (field(s, foe).some((c) => c.cardId === GUARD) && s.players[foe].command.some((c) => c.cardId === INTO)) bad.add(`${way}: ${id.split("~")[0]} へのモーフ`);
      }
      for (const [id, p] of owed.mele) if (field(s, p).some((c) => c.cardId === MELE)) bad.add(`${way}: ${id.split("~")[0]} が出たときの獣人メレ`);
      owed.morph.clear();
      owed.mele.clear();
    };
    return {
      pick: answerMarkers(false),
      afterAction: (before, after) => {
        for (const p of PIDS) {
          const was = new Set(field(before, p).map((c) => c.instanceId));
          for (const c of field(after, p)) {
            if (was.has(c.instanceId) || !isUnit(after, c) || isTested(c.instanceId)) continue;
            seen.units += 1;
            owed.morph.set(c.instanceId, p);
            (seen.rushed.get(way) ?? seen.rushed.set(way, new Set()).get(way)!).add(c.cardId);
          }
          const inBattle = new Set(before.players[p].battle.map((c) => c.instanceId));
          for (const c of after.players[p].battle) if (!inBattle.has(c.instanceId) && isUnit(after, c) && c.cardId !== MELE) owed.mele.set(c.instanceId, p);
        }
        const c = after.pendingEffectChoice;
        if (after.pendingMorph) owed.morph.delete(after.pendingMorph.rushedInstanceId);
        if (c?.sourceCardId === MELE && c !== before.pendingEffectChoice) owed.mele.delete(c.sourceInstanceId ?? "");
        if (!waiting(after)) settle(after);
      },
    };
  }, only);
  for (const r of runs) if (r.outcome.kind === "error" && !KNOWN_STOPS.has(`${card.id} ${r.way}`)) bad.add(`${r.way}: ${r.outcome.why}`);
  return [...bad];
}

/** この道具の盤面では試せないもの（撃破されても場に留まる）。 */
const KNOWN_STOPS = new Set(["XG2-042 destroyed", "XP-005 destroyed"]);

/**
 * バトルエリアの見張りをモーフさせる。モーフ1回ごとに【特殊消化弾】→（出たユニットの効果）→ 獣人メレの順に1回ずつ開き、
 * そのモーフの効果が終わるまで、次の敵軍ユニットへのモーフは開かないか。
 */
export function swapsBroken(card: CardDefinition, policy: ChoicePolicy, seen: { swaps: number }, only?: ReadonlySet<Way>): string[] {
  const bad = new Set<string>();
  runAllWays(card, policy, withMarkers("battle"), (way): Probe => {
    let swaps: { id: string; held: boolean; order: string[] }[] = [];
    return {
      pick: answerMarkers(true),
      afterAction: (before, after, action) => {
        if (before.pendingEffectChoice?.effectId === "morph_replacement" && "instanceId" in action && !isSkip(action)) {
          const id = action.instanceId!;
          swaps.push({ id, held: PIDS.some((p) => before.players[p].command.some((x) => x.instanceId === id && x.commandHeld)), order: [] });
        }
        const c = after.pendingEffectChoice;
        const now = swaps.at(-1);
        const was = before.pendingEffectChoice;
        const opened = c && (was?.sourceCardId !== c.sourceCardId || was.sourceInstanceId !== c.sourceInstanceId);
        if (now && opened && (c.sourceCardId === HOVER || (c.sourceCardId === MELE && c.sourceInstanceId === now.id))) now.order.push(c.sourceCardId);
        if (waiting(after)) return;
        for (const { id, held, order } of swaps) {
          seen.swaps += 1;
          const side = PIDS.find((p) => after.players[p].battle.some((x) => x.instanceId === id));
          // 前の効果で目印が場を離れていれば、その分は開かない。見張りが入れ替わりで出入りしたときは、最後にいる側だけを見る。
          if (!side) continue;
          // リリース状態のコマンド（XG1-040 虎折神がリリースした等）に置き換えたときは、ホールド状態で置くカードが無いので【特殊消化弾】は開かない。
          const want = [...(held ? [HOVER] : []), MELE].filter((m) => after.players[side].rush.some((x) => x.cardId === m));
          if (order.join() !== want.join()) bad.add(`${way}: ${order.join(" → ") || "なし"}`);
        }
        swaps = [];
      },
    };
  }, only);
  return [...bad];
}

/** 効果で出るカード rushedId を「ラッシュしたとき」に選択のあるユニットにして、その選択が1体につき1回ずつ開くか（count は出た数と開いた回数）。 */
export function onRushChoices(card: CardDefinition, policy: ChoicePolicy, way: Way, rushedId: string): { entered: number; opened: number } {
  const count = { entered: 0, opened: 0 };
  const swapIn: Tweak = (s) => {
    const replace = (v: unknown) => (Array.isArray(v) ? v.map((c: CardInstance) => (c?.cardId === rushedId ? { ...c, cardId: ON_RUSH } : c)) : v);
    const players = Object.fromEntries(PIDS.map((p) => [p, Object.fromEntries(Object.entries(s.players[p]).map(([k, v]) => [k, replace(v)]))])) as unknown as GameState["players"];
    return { ...s, players, definitions: { ...s.definitions, [ON_RUSH]: { ...s.definitions[rushedId]!, id: ON_RUSH, text: byId(ON_RUSH).text } } };
  };
  runAllWays(card, policy, swapIn, () => countOnRush(count), new Set([way]));
  return count;
}

function countOnRush(count: { entered: number; opened: number }): Probe {
  return {
    pick: (s, actions) => (s.pendingEffectChoice?.effectId === ON_RUSH_CHOICE ? actions.find(isSkip) : undefined),
    afterAction: (before, after) => {
      for (const p of PIDS) {
        const was = new Set(field(before, p).map((c) => c.instanceId));
        count.entered += field(after, p).filter((c) => c.cardId === ON_RUSH && !was.has(c.instanceId)).length;
      }
      const [a, b] = [before.pendingEffectChoice, after.pendingEffectChoice];
      if (b?.effectId === ON_RUSH_CHOICE && (a?.effectId !== ON_RUSH_CHOICE || a.sourceInstanceId !== b.sourceInstanceId)) count.opened += 1;
      // パワーゾーンか山札にカードが無ければ、選ばずに終わる。
      count.opened += after.log.slice(before.log.length).filter((l) => l.includes(`named_effect|${ON_RUSH}|`) && l.includes("no_targets")).length;
    },
  };
}

const allFeatures = [...new Set(allCards.flatMap((d) => d.features ?? []))].filter((f) => !/ビークル/.test(f));
/** まとめて2体以上を出せるカード（盤面に候補を多く置いて確かめる）。 */
export const MANY_AT_ONCE = ["RK-084", "RS-005", "RS-284", "RS-446", "RS-471", "RS-626", "SM-001", "XG3-053", "XG3-069", "XG4-004", "XG7-016", "RM-043", "XG7-049"];

/** どの条件にも合うユニット（name はカードごとに違う）を手札・山札・コマンド・捨札・パワーに置き、できるだけ多く出す。出た数の最大と、モーフが開かなかった数。 */
export function manyAtOnce(id: string, size: "S" | "M", own: boolean): { most: number; missing: number } {
  const card = byId(id);
  const result = { most: 0, missing: 0 };
  const hero = (i: number) => `TST-HERO-${i}`;
  const ids = [0, 1, 2, 3].map((i) => (own ? id : hero(i)));
  const base = allCards.find((d) => d.type === "unit" && d.size === size)!;
  const heroes = Object.fromEntries(
    [0, 1, 2, 3].map((i) => [hero(i), { ...base, rushAdditionalCondition: undefined, id: hero(i), name: `勇者${i}`, features: allFeatures, category: ["DA", "WB", "OT", "ET", "MA"], powerCost: 1, bp: 3500, text: "※ウイング" } as unknown as CardDefinition]),
  );
  const fill: Tweak = (s) => {
    const more = (zone: CardInstance[], extra: Partial<CardInstance> = {}) => [...ids.map((x) => mk(x, extra)), ...zone];
    const marked = withMarkers("rush")({ ...s, definitions: { ...s.definitions, ...heroes } });
    const players = { ...marked.players };
    for (const p of PIDS) {
      const q = players[p];
      players[p] = { ...q, hand: more(q.hand), deck: more(q.deck), discard: more(q.discard), command: more(q.command), power: more(q.power, { faceDown: false }) };
    }
    return { ...marked, players };
  };
  const answer = answerMarkers(false);
  runAllWays(card, "first", fill, (): Probe => {
    const owed = new Set<string>();
    let entered = 0;
    return {
      pick: (s, actions) => {
        const mine = answer(s, actions);
        if (mine || s.pendingBattleEntry) return mine;
        const use = actions.filter((a) => !isSkip(a) && !/^confirm/.test(a.type));
        return use.find((a) => "instanceId" in a && ids.some((x) => a.instanceId?.startsWith(`${x}~`))) ?? use[0];
      },
      afterAction: (before, after) => {
        for (const p of PIDS) {
          const was = new Set(field(before, p).map((c) => c.instanceId));
          for (const c of field(after, p)) {
            if (was.has(c.instanceId) || !isUnit(after, c) || isTested(c.instanceId)) continue;
            entered += 1;
            owed.add(c.instanceId);
          }
        }
        if (after.pendingMorph) owed.delete(after.pendingMorph.rushedInstanceId);
        if (waiting(after)) return;
        result.most = Math.max(result.most, entered);
        result.missing += owed.size;
        owed.clear();
        entered = 0;
      },
    };
  });
  return result;
}
