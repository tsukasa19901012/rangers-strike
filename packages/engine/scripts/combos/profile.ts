/**
 * コンボ一覧の 1 段目: カード 1 枚の効果が「どのゾーンの・どのカードを選べて、選んだカードがどこへ行くか」を、エンジンに聞いて記録する。
 *
 * 本文は読まない。自軍のゾーン 1 つに全カード（重いゾーンは 60 枚ずつ）を足して効果を使い、そのとき開いた選択の候補と、
 * 候補を 1 枚選んだあとの置き場所を JSONL に書く。1 行 = カード × きっかけ × ゾーン × 選択。
 *
 *   npx tsx scripts/combos/profile.ts --out .cache/combos/profile-0.jsonl --shard 0 --shards 4 [--ids RK-022] [--zones deck,discard]
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { applyAction } from "../../src/core/applyAction";
import { getActionPlayerId, getLegalActions } from "../../src/core/legalActions";
import { allCards, mayWorkAt, runAllWays, type Way } from "../../src/sweep/allTriggers";
import { drive, guarded, mk, ownTurnBoard, type DriveResult, type Probe } from "../../src/sweep/effectBoard";
import { placesOf } from "../../src/sweep/effectResult";
import { plainOperations, plainUnits } from "../../src/sweep/rushBoard";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState } from "../../src/types/game";
import { arg } from "./args";

/** stack: 常駐オペレーションに重ねたカード（ライダーパス・超変身）。 */
const ZONES = ["deck", "discard", "power", "command", "stack", "operation", "hand", "rush", "battle"] as const;
type Zone = (typeof ZONES)[number];
const WAYS: Way[] = ["rush", "enter", "act", "nc", "attack", "destroyed", "end", "endR", "op"];
const BATCH = 60;

const out = arg("out", ".cache/combos/profile.jsonl");
const shard = Number(arg("shard", "0"));
const shards = Number(arg("shards", "1"));
const ids = arg("ids", "").split(",").filter(Boolean);
const zones = arg("zones", ZONES.join(",")).split(",") as Zone[];
/** --events: 場にあるあいだ働く効果（runEvents）だけを通す。 */
const eventsOnly = process.argv.includes("--events");
/** runEvents が 50 秒たっても終わらないカード（原因は未調査）。ラッシュ・出たとき等の記録はある。 */
const TOO_MANY_IN_EVENTS = new Set(["RK-239", "XG3-017", "XG5-053"]);
/** --gate: 下調べ（openings）で候補が出たきっかけ×ゾーンだけを、全カードで通す。 */
const gated = process.argv.includes("--gate") || process.argv.includes("--openings");
/** --self: 選んだ相手ではなく、カード自身と自軍のほかのカードがどこへ動くかだけを記録する（効果で自分が捨札・手札・パワーへ動くカード）。 */
const selfOnly = process.argv.includes("--self");

const fieldCards = allCards.filter((c) => c.type !== "operation");
/** 並びの近いカードが 1 つの組に固まらないようにする（最初の組で「何でも選べる」かを見る）。 */
const spread = (cards: CardDefinition[]) => {
  const n = Math.ceil(cards.length / BATCH);
  return Array.from({ length: n }, (_, k) => cards.filter((_, i) => i % n === k));
};
const poolCard = (cardId: string, i: number, held?: boolean): CardInstance => ({ instanceId: `${cardId}~P${i}`, cardId, ...(held === undefined ? {} : { commandHeld: held }) });
const isPool = (id: string) => id.includes("~P");
const cardIdOf = (id: string) => id.split("~")[0]!;

/**
 * 本文に「」で出てくる名前・特徴のカードを、場・手札・捨札・パワーに 1 枚ずつ置く。効果に部品が 2 つ要るとき（重ねたカードと、
 * 置き換える場のユニット等）に、片方を探しているあいだもう片方で止まらないようにする。候補の答えには数えない（~P が付かない）。
 */
function quoted(card: CardDefinition): CardDefinition[] {
  const words = [...new Set([...(card.text ?? "").normalize("NFKC").matchAll(/「([^」]+)」/g)].map((m) => m[1]!))];
  const got = words.flatMap((w) => [
    fieldCards.find((d) => d.id !== card.id && d.name.normalize("NFKC") === w && !d.rushAdditionalCondition) ?? fieldCards.find((d) => d.id !== card.id && d.name.normalize("NFKC") === w),
    fieldCards.find((d) => d.id !== card.id && d.size === "S" && (d.features ?? []).includes(w) && !d.rushAdditionalCondition),
  ]);
  return [...new Set(got.filter((d): d is CardDefinition => !!d))].slice(0, 6);
}
let context: CardDefinition[] = [];

const withPool = (zone: Zone | null, cards: CardDefinition[]) => (s0: GameState): GameState => {
  const p0 = s0.players.player1;
  const near = (extra: Partial<CardInstance> = {}) => context.map((c) => mk(c.id, extra));
  const p = {
    ...p0,
    rush: [...p0.rush, ...near()],
    hand: [...p0.hand, ...near()],
    discard: [...p0.discard, ...near()],
    power: [...p0.power, ...near({ faceDown: false })],
    ...(zone === null ? { deck: [...near(), ...p0.deck], command: [...near({ commandHeld: false }), ...p0.command].slice(0, 5) } : {}),
  };
  const s = { ...s0, players: { ...s0.players, player1: p } };
  if (zone === null) return s;
  if (zone === "operation") {
    // 常駐置き場は常駐オペレーションだけ
    const residents = cards.filter((c) => c.type === "operation" && (c.text ?? "").includes("※常駐"));
    return { ...s, players: { ...s.players, player1: { ...p, operation: [...p.operation, ...residents.map((c, i) => poolCard(c.id, i))] } } };
  }
  if (zone === "stack") {
    const stackedCards = cards.map((c, i) => poolCard(c.id, i));
    return { ...s, players: { ...s.players, player1: { ...p, operation: p.operation.map((op) => ({ ...op, stackedCards })) } } };
  }
  const extra = cards.map((c, i) => (zone === "power" ? { ...poolCard(c.id, i), faceDown: false } : zone === "command" ? poolCard(c.id, i, eventsOnly) : poolCard(c.id, i)));
  return { ...s, players: { ...s.players, player1: { ...p, [zone]: [...p[zone], ...extra] } } };
};

type Row = { a: string; way: string; effect: string; from: Zone; ids: string[]; any?: boolean; pickable: number; pool: number; to?: string; held?: boolean; self?: string; others?: string[] };

const tally = (moves: string[]) => [...new Set(moves)].map((m) => `${m}x${moves.filter((x) => x === m).length}`);

/** 手札・捨札・コマンド・パワー・常駐にあるカード自身の起動（場の起動は runAllWays が通す）。 */
function runZoneActivations(card: CardDefinition, tweak: (s: GameState) => GameState, probe: (way: string) => Probe, finish: (r: { outcome: DriveResult }) => void): void {
  for (const zone of ["hand", "discard", "command", "power", "operation"] as const) {
    if (zone === "operation" && card.type !== "operation") continue;
    if (zone === "hand" && card.type === "operation") continue;
    for (const phase of ["start", "rush", "battle"] as const) {
      if (phase === "start" && zone !== "operation") continue;
      const inst = mk(card.id, zone === "power" ? { faceDown: false } : zone === "command" ? { commandHeld: false } : {});
      const s = tweak(ownTurnBoard(phase, { [zone]: [inst] }, 8));
      const seen = new Set<string>();
      for (const a of getLegalActions(s)) {
        const phaseEnd = a.type === "end_phase" && zone === "operation";
        if (!phaseEnd && !JSON.stringify(a).includes(`"${inst.instanceId}"`)) continue;
        if (!phaseEnd && !/^(activate_|self_rush|use_|play_operation|hidora|shiron|five_tech|initiate_command)/.test(a.type)) continue;
        // 手札からのふつうのラッシュ・コマンドとしての支払いは、ここでは見ない
        if (a.type === "initiate_command_payment" && (zone === "command" || (zone === "hand" && a.kind === "category_use"))) continue;
        const kind = "kind" in a ? `${a.type}/${String(a.kind)}` : a.type;
        if (seen.has(kind)) continue;
        seen.add(kind);
        const probed = probe(`${zone}/${phase}/${kind}`);
        finish({ outcome: guarded(() => drive(s, a, inst, "first", undefined, probed)) });
      }
    }
  }
}

function profile(card: CardDefinition, zone: Zone, pool: CardDefinition[], ways: ReadonlySet<Way>, open?: ReadonlySet<string>): Row[] {
  const rows = new Map<string, Row>();
  let picked: { row: Row; id: string }[] = [];
  const makeProbe = (way: string): Probe => {
    let used = 0;
    picked = [];
    return {
      pick: (s, actions, actor) => {
        const c = s.pendingEffectChoice;
        if (!c || actor !== "player1") return undefined;
        const mine = c.sourceCardId === card.id || cardIdOf(c.sourceInstanceId ?? "") === card.id;
        const cand = actions.filter((a) => a.type === "resolve_effect_choice" && isPool(a.instanceId));
        if (mine && cand.length > 0) {
          const idsHere = cand.map((a) => cardIdOf((a as { instanceId: string }).instanceId));
          const key = `${way}|${c.effectId}`;
          // 何枚も選ぶ窓は、選ぶたびに候補が 1 枚ずつ減る。最初（いちばん多いとき）の候補だけ残す。
          if (!rows.has(key)) rows.set(key, { a: card.id, way, effect: c.effectId ?? "", from: zone, ids: idsHere, pickable: idsHere.length, pool: pool.length });
          if (used++ === 0 || !actions.some((a) => /^(confirm|skip)_/.test(a.type))) {
            const a = cand[Math.min(used - 1, cand.length - 1)]! as { instanceId: string };
            picked.push({ row: rows.get(key)!, id: a.instanceId });
            return a as never;
          }
        }
        if (used > 0) return actions.find((a) => a.type === "confirm_effect_choice");
        return undefined;
      },
    };
  };
  const finish = (r: { outcome: DriveResult }) => {
    if (!r.outcome.state || !r.outcome.start) return;
    const after = placesOf(r.outcome.state);
    const before = placesOf(r.outcome.start);
    for (const { row, id } of picked) {
      const p = after.get(id);
      if (row.to || !p) continue;
      row.to = `${p.owner === "player1" ? "" : "enemy:"}${p.zone}${p.faceDown ? ":down" : ""}`;
      row.held = p.held || undefined;
      const src = r.outcome.source!;
      row.self = `${before.get(src)?.zone ?? "?"}>${after.get(src)?.zone ?? "?"}`;
      row.others = tally([...before].flatMap(([oid, b]) => {
        const a = after.get(oid);
        if (oid === id || oid === src || !a || b.owner !== "player1" || (a.zone === b.zone && a.owner === b.owner)) return [];
        return [`${b.zone}>${a.zone}`];
      }));
    }
  };
  const tweak = withPool(zone, pool);
  if (eventsOnly) {
    if (!open || open.has(`event|${zone}`)) runEvents(card, tweak, makeProbe, finish);
    return [...rows.values()];
  }
  for (const w of ways) {
    if (open && !open.has(`${w}|${zone}`)) continue;
    // きっかけ 1 つずつ回す（picked をきっかけごとに結び付けるため）
    const runs = runAllWays(card, "first", tweak, (way) => makeProbe(way), new Set([w]));
    // 起動は 1 回で場所×フェイズの分を回すので、最後のもの（picked が残っているもの）だけ見る
    runs.slice(-1).forEach(finish);
  }
  if (!open || open.has(`zone|${zone}`)) runZoneActivations(card, tweak, makeProbe, finish);
  return [...rows.values()];
}

const isPending = (s: GameState) => Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));

/**
 * 場にあるあいだ働く効果（常駐・「〜するたび」・「敵軍ユニットがラッシュされたとき」等）のきっかけ: A を場に置いて、自軍のターンと敵軍のターンを
 * 決まった順（ラッシュ → バトルエリアに出す → アタック → 終える）で 1 回ずつ進め、途中で開いた A の選択を記録する。
 */
function runEvents(card: CardDefinition, tweak: (s: GameState) => GameState, probe: (way: string) => Probe, finish: (r: { outcome: DriveResult }) => void): void {
  for (const zone of card.type === "operation" ? (["operation"] as const) : (["battle", "rush"] as const)) {
    for (const turn of ["player1", "player2"] as const) {
      const inst = mk(card.id);
      const own = ownTurnBoard("start", { [zone]: [inst] }, 8);
      const s0 = tweak(own);
      const near = context.filter((c) => c.type === "unit").map((c) => mk(c.id));
      const foe = (n: number) => Array.from({ length: n }, (_, i) => plainUnits[(i * 5 + 1) % plainUnits.length]!);
      const start: GameState = { ...s0, activePlayer: turn, players: { player1: { ...s0.players.player1, hand: [...near, ...s0.players.player1.hand] }, player2: { ...s0.players.player2, hasChargedThisTurn: true, hand: foe(3).map((d) => mk(d.id)), power: foe(9).map((d) => mk(d.id, { faceDown: false })), command: ["WB", "MA", "OT", "ET", "DA"].map((c) => mk(plainOperations.find((d) => d.category === c)!.id, { commandHeld: false })) } } };
      const p = probe(`event/${zone}/${turn === "player1" ? "own" : "enemy"}`);
      const until = performance.now() + 6000;
      const used = { rush: 0, battle: 0, move: 0 };
      let s = start;
      try {
        for (let i = 0; i < 90 && performance.now() < until && s.turn === start.turn && !s.winner; i++) {
          const actor = getActionPlayerId(s);
          const legal = getLegalActions(s).filter((a) => a.playerId === actor && !/^cancel_/.test(a.type));
          if (legal.length === 0) break;
          const find = (re: RegExp) => legal.find((a) => re.test(a.type));
          let next = p.pick?.(s, legal, actor);
          if (!next && isPending(s)) next = legal.find((a) => !/^(skip|pass|decline)/.test(a.type)) ?? legal[0];
          if (!next && s.phase === "rush" && used.rush < 2) {
            next = legal.find((a) => a.type === "initiate_command_payment" && a.kind === "category_use" && s.players[actor].hand.some((c) => c.instanceId === a.sourceInstanceId && !isPool(c.instanceId) && s.definitions[c.cardId]?.type === "unit"));
            if (next) used.rush++;
          }
          if (!next && s.phase === "battle") {
            const attack = used.battle < 3 ? find(/^battle$/) : undefined;
            const move = used.move < 4 ? find(/^move_to_battle$/) : undefined;
            next = attack ?? move;
            if (attack) used.battle++;
            else if (move) used.move++;
          }
          next ??= find(/^end_phase$/) ?? find(/^(draw|release|skip|pass)/) ?? legal[0];
          const r = applyAction(s, next!);
          if (!r.ok) break;
          s = r.state;
        }
      } catch {
        // 全カードを足した盤面で効果が動かなかっただけなので、それまでの記録を使う
      }
      finish({ outcome: { kind: "logged", state: s, start, source: inst.instanceId } });
    }
  }
}

/** 重いゾーン（手札・場）は、本文にその話が出るカードだけ通す（出ないカードが自軍の手札・場から選ぶことはない）。 */
function worth(card: CardDefinition, zone: Zone): boolean {
  const t = (card.text ?? "").normalize("NFKC");
  if (zone === "operation") return /常駐置き場|オペレーション/.test(t);
  if (zone === "stack") return card.type === "operation" && /重ね/.test(t);
  // XG6-032 はパワーのカードを 5 枚選ぶ組み合わせを全部数えるので、全カードを足すとメモリが足りなくなる
  if (zone === "power" && card.rushAdditionalCondition?.conditionId === "zord_down_discard_power_cards") return false;
  if (zone === "hand") return /手札|ラッシュ(する|し|でき)|出(す|し)/.test(t);
  if (zone === "rush") return /自軍|ユニット|ビークル|エリア/.test(t);
  if (zone === "battle") return /自軍|ユニット|ビークル|エリア/.test(t);
  return true;
}

/**
 * どのきっかけで、自軍のどのゾーンのカードを選ぶ窓が開くか（全カードを足す前の下調べ）。いろいろなカードと、本文に出る名前・特徴の
 * カードを置いた盤面を 1 回ずつ通す。重いゾーンは、ここで候補が出たきっかけだけ全カードで通す。
 */
function openings(card: CardDefinition, ways: ReadonlySet<Way>): Set<string> {
  const got = new Set<string>();
  const probe = (way: string): Probe => ({
    pick: (s, _actions, actor) => {
      const c = s.pendingEffectChoice;
      if (!c || actor !== "player1" || (c.sourceCardId !== card.id && cardIdOf(c.sourceInstanceId ?? "") !== card.id)) return undefined;
      const places = placesOf(s);
      for (const id of c.validInstanceIds) {
        const p = places.get(id);
        if (p?.owner === "player1") got.add(`${way.split("/")[0]}|${p.zone.includes("/") ? "stack" : p.zone}`);
      }
      return undefined;
    },
  });
  const tweak = withPool(null, []);
  if (eventsOnly) {
    runEvents(card, tweak, probe, () => undefined);
    return got;
  }
  for (const policy of ["first", "last"] as const) runAllWays(card, policy, tweak, probe, ways);
  runZoneActivations(card, tweak, (way) => {
    const p = probe("zone");
    void way;
    return p;
  }, () => undefined);
  return got;
}

function selfMoves(card: CardDefinition, ways: ReadonlySet<Way>): Row[] {
  const got: Row[] = [];
  const see = (way: string, r: DriveResult) => {
    if (!r.state || !r.start || !r.source) return;
    const before = placesOf(r.start);
    const after = placesOf(r.state);
    const from = before.get(r.source)?.zone ?? "?";
    const to = after.get(r.source)?.zone ?? "?";
    const others = tally([...before].flatMap(([id, b]) => {
      const a = after.get(id);
      return id === r.source || !a || b.owner !== "player1" || (a.zone === b.zone && a.owner === b.owner) ? [] : [`${b.zone}>${a.zone}`];
    }));
    // ふつうの動き（手札からラッシュ・ラッシュエリアからバトルエリア・オペレーションの捨札）だけなら書かない
    const plain = ["hand>rush", "rush>battle", "battle>discard", "rush>rush", "battle>battle", card.type === "operation" ? "hand>discard" : "", card.type === "operation" ? "hand>operation" : ""];
    if (plain.includes(`${from}>${to}`) && others.length === 0) return;
    got.push({ a: card.id, way, effect: "", from: "deck", ids: [], pickable: 0, pool: 0, self: `${from}>${to}`, others });
  };
  for (const policy of ["first", "last"] as const) for (const r of runAllWays(card, policy, undefined, () => ({}), ways)) see(r.way, r.outcome);
  return [...new Map(got.map((r) => [JSON.stringify([r.way, r.self, r.others]), r])).values()];
}

/** --skip: このファイル（カードの ID を 1 行ずつ）のカードは飛ばす（途中から続けるとき）。 */
const skip = arg("skip", "");
const done = new Set(skip ? readFileSync(skip, "utf8").split("\n") : []);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, "");
const t0 = performance.now();
const targets = allCards.filter((c, i) => !(eventsOnly && TOO_MANY_IN_EVENTS.has(c.id)) && (ids.length ? ids.includes(c.id) : i % shards === shard && !done.has(c.id)) && (c.text ?? "").length > 0);
const errors: string[] = [];
for (const [n, card] of targets.entries()) {
  const tc = performance.now();
  context = quoted(card);
  const ways = new Set(WAYS.filter((w) => mayWorkAt(card, w)));
  if (selfOnly) {
    const rows = selfMoves(card, ways);
    if (rows.length) appendFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  }
  let open: Set<string> | undefined;
  if (gated) {
    try {
      open = openings(card, ways);
    } catch (e) {
      errors.push(`${card.id} openings ${String(e).slice(0, 120)}`);
    }
    if (process.argv.includes("--openings")) {
      appendFileSync(out, JSON.stringify({ a: card.id, open: [...(open ?? [])] }) + "\n");
      continue;
    }
  }
  for (const zone of selfOnly ? [] : zones) {
    if (!worth(card, zone) || (open && ![...open].some((o) => o.endsWith(`|${zone}`)))) continue;
    const rows: Row[] = [];
    const run = (pool: CardDefinition[]) => {
      try {
        return profile(card, zone, pool, ways, open);
      } catch (e) {
        errors.push(`${card.id} ${zone} ${String(e).slice(0, 120)}`);
        return [];
      }
    };
    if (zone === "deck" || zone === "discard" || zone === "power" || zone === "command" || zone === "stack" || zone === "operation") rows.push(...run(allCards));
    else {
      const batches = spread(zone === "hand" ? allCards : fieldCards);
      const merged = new Map<string, Row>();
      for (const [k, batch] of batches.entries()) {
        const got = run(batch);
        for (const r of got) {
          const key = `${r.way}|${r.effect}`;
          const m = merged.get(key);
          if (!m) merged.set(key, { ...r, pool: r.pool });
          else {
            m.ids.push(...r.ids.filter((x) => !m.ids.includes(x)));
            m.to ??= r.to;
            m.self ??= r.self;
            m.others ??= r.others;
          }
        }
        // 最初の組で候補が無い、または 7 割以上選べる（何でもよい）なら、残りの組は回さない。候補ゼロは次の 2 組も見る。
        if (k === 0 && got.length > 0 && got.every((r) => r.pickable >= 0.7 * r.pool)) {
          for (const m of merged.values()) m.any = true;
          break;
        }
        if (k === 0 && got.length === 0 && (eventsOnly || !(card.text ?? "").includes("「"))) break;
      }
      for (const m of merged.values()) m.pickable = m.ids.length;
      rows.push(...merged.values());
    }
    if (rows.length) appendFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  }
  if (performance.now() - tc > 15000) console.log(`遅い: ${card.id} ${Math.round((performance.now() - tc) / 1000)}s`);
  if (n % 25 === 0) console.log(`${n}/${targets.length} ${Math.round((performance.now() - t0) / 1000)}s`);
}
console.log(`done ${targets.length} cards, ${Math.round((performance.now() - t0) / 1000)}s, errors ${errors.length}`);
for (const e of errors.slice(0, 20)) console.log(e);
