// 価値ネットワークの「盤面を再現できる」入力（2026-12-25 ユーザー「盤面再現できるレベルのパラメータを持ってれば良い」）。
// `playerId` から見える情報だけを、上限のない並び（トークン）にする。置き場ごとの枠は無く、カードが何枚あっても全部入る。
//   plain   見えているカード1枚ずつの [置き場, カード]（手札・捨札・山札の残り・公開したカード・使ったカードなど）
//   field   場・コマンド・常駐・重ねたカード1枚ずつの状態（並び順・ホールド・行動済み・BP・SP・乗っているビークルなど）と、
//           続いている効果1つずつ（1ターンに1回の使用済み・このターンだけの変化など）
//   events  このターンと1つ前のターンの出来事（history/boardHistory.ts）。使ったカードと対象のカードの組ごとに1行
//   globals プレイヤーごと・盤面全体の数値（枚数、フェイズの手順、処理待ちの種類など）
// 値はすべて Int16。列の意味は FIELD_SCHEMA・EVENT_SCHEMA・GLOBAL_NAMES で、学習側（scripts/nn/board_net.py）は selfplay.ts が
// features.json に書いた同じ表を読む。列・並びを変えたら BOARD_VERSION を上げる。
//
// 入れないもの: 相手の手札・山札の中身、相手のデッキレシピ、ウラ向きのカードの中身、山札の順番。自分のウラ向きのパワーは
// 本人にも中身が見えない（view/viewFor.ts と同じ）ので、自分の山札の残りと合わせて「どこかにあるカード」（self_unseen）に入れる。
import { effectiveBp, getDefinition, unitSizeOf } from "../core/catalog";
import { opponent, turnPlayerOf } from "../core/helpers";
import { HISTORY_ZONES, type HistoryEvent, type HistoryTarget } from "../history/boardHistory";
import { strikeDamageFor } from "../rules/combo";
import type { CardInstance, GameState, PlayerId } from "../types/game";

export const BOARD_VERSION = 1;

const SELF_PLAIN = ["battle", "rush", "command", "operation", "stack", "hand", "hand_known", "unseen", "discard", "power", "exile", "commander", "used"] as const;
const ENEMY_PLAIN = ["battle", "rush", "command", "operation", "stack", "hand_known", "gone", "discard", "power", "exile", "commander", "used"] as const;
/** hand_known = 相手に知られている手札。gone = 公開されたあと、いまどこにあるか見えないカード。used = これまでに使ったカード（1種類1つ）。 */
export const PLAIN_ZONES: readonly string[] = [...SELF_PLAIN.map((z) => `self_${z}`), ...ENEMY_PLAIN.map((z) => `enemy_${z}`)];
const FIELD_ZONE_NAMES = ["battle", "rush", "command", "operation", "stack", "resolving", "effect"] as const;
export const FIELD_ZONES: readonly string[] = [...FIELD_ZONE_NAMES.map((z) => `self_${z}`), ...FIELD_ZONE_NAMES.map((z) => `enemy_${z}`)];
const SIZES = ["", "S", "M", "L", "XL", "SC"] as const;
const SCOPES = ["", "turn", "rush_phase", "permanent", "next_turn"] as const;
const PHASES = ["start", "charge", "rush", "battle", "end"] as const;
/** 並び順の one-hot の数（これより後ろは最後の1つにまとめ、番号そのものは pos_n に入る）。 */
const POS_BINS = 10;
/** 種類・効果の名前の番号の数（名前のハッシュ。0 は無し）。 */
export const KIND_BUCKETS = 1024;

/**
 * 列の種類: pool = 足し合わせる先（one-hot でも入る）、card = カードの番号、kind = 名前のハッシュ、cat = one-hot、
 * num = 値 × scale、bits = 1 ビットずつの 0/1。
 */
export type TokenColumn =
  | { name: string; type: "pool" | "cat"; n: number }
  | { name: string; type: "card" | "kind" }
  | { name: string; type: "num"; scale: number }
  | { name: string; type: "bits"; names: readonly string[] };

const FLAGS_A = [
  "held", "payment_held", "mothership_hold", "battle_acted", "attacked", "struck", "register_held", "discard_at_end", "resident_activated",
  "ability_used", "shiron_used", "cannot_enter_battle", "rushed_this_turn", "wing_held", "no_strike",
] as const;
const FLAGS_B = [
  "other_restriction", "mounted", "has_stack", "face_down", "sp_changed", "bp_set", "size_changed", "nc_activated", "jc_grant", "attacker",
  "defender", "striker", "just_rushed", "leaving", "choice_source",
] as const;

export const FIELD_SCHEMA: readonly TokenColumn[] = [
  { name: "zone", type: "pool", n: FIELD_ZONES.length },
  { name: "card", type: "card" },
  // 乗っているビークル・重なっている下のカード・効果の対象のカード。
  { name: "card2", type: "card" },
  { name: "kind", type: "kind" },
  { name: "effect", type: "kind" },
  { name: "pos", type: "cat", n: POS_BINS },
  { name: "size", type: "cat", n: SIZES.length },
  { name: "scope", type: "cat", n: SCOPES.length },
  { name: "pos_n", type: "num", scale: 0.1 },
  { name: "bp", type: "num", scale: 0.001 },
  { name: "bp_delta", type: "num", scale: 0.001 },
  { name: "sp", type: "num", scale: 0.01 },
  { name: "value", type: "num", scale: 0.1 },
  { name: "turn_delta", type: "num", scale: 1 },
  { name: "target_self", type: "num", scale: 1 },
  { name: "flags_a", type: "bits", names: FLAGS_A },
  { name: "flags_b", type: "bits", names: FLAGS_B },
];

const EVENT_FLAGS = [
  "actor_self", "turn_self", "chosen", "moved", "first", "owner_self", "to_owner_self", "face_down", "destroyed", "rule", "source_hidden", "target_hidden",
] as const;

export const EVENT_SCHEMA: readonly TokenColumn[] = [
  // このターン / 1つ前のターン
  { name: "turn", type: "pool", n: 2 },
  { name: "card", type: "card" },
  { name: "card2", type: "card" },
  { name: "kind", type: "kind" },
  { name: "effect", type: "kind" },
  { name: "from", type: "cat", n: HISTORY_ZONES.length },
  { name: "to", type: "cat", n: HISTORY_ZONES.length },
  { name: "phase", type: "cat", n: PHASES.length },
  // 何操作前か・何番目の出来事か（新しいほど 0 に近い）。
  { name: "steps_ago", type: "num", scale: 0.05 },
  { name: "order", type: "num", scale: 0.05 },
  { name: "flags", type: "bits", names: EVENT_FLAGS },
];

const PENDING_KEYS = [
  "pendingBattle", "pendingStrike", "pendingRush", "pendingMorph", "pendingLeave", "pendingChase", "pendingRideOffChoice", "pendingRegister",
  "pendingEffectChoice", "pendingBattleEntry", "pendingCommandPayment", "pendingZordSetup", "pendingDamagePayment", "pendingEffectRush",
  "pendingGiantBomb", "deferredAttack", "deferredStrike", "deferredBattleEntry", "deferredPowerFlip", "turnEndProgress",
] as const satisfies readonly (keyof GameState)[];

const PLAYER_GLOBALS = [
  "deck", "hand", "discard", "power_up", "power_down", "command", "damage", "charged", "drawn", "bonus_drawn", "released", "returned", "upkeep_paid",
  "damaged_on_enemy_turn", "damage_this_battle", "s_recovered", "extra_turns", "counter_locked", "decides",
] as const;

/** 値は GLOBAL_SCALE 倍して使う。 */
export const GLOBAL_NAMES: readonly string[] = [
  "has_history", "turn", "turn_self", "first_self", ...PHASES.map((p) => `phase_${p}`), "end_finalize",
  ...PENDING_KEYS, "strike_damage", "strike_cancelled", "battle_cancelled", "attacker_bonus", "defender_bonus", "damage_flips", "damage_draws",
  ...PLAYER_GLOBALS.map((n) => `self_${n}`), ...PLAYER_GLOBALS.map((n) => `enemy_${n}`),
];
export const GLOBAL_SCALE = 0.01;

/** 足し合わせたあとに掛ける数（1/sqrt(だいたいの枚数)。置き場ごとの大きさを揃える）。 */
const PLAIN_TYPICAL: Record<string, number> = {
  battle: 8, rush: 6, command: 5, operation: 4, stack: 6, hand: 9, hand_known: 4, unseen: 30, discard: 20, gone: 6, power: 8, exile: 6, commander: 1, used: 20,
};
export const PLAIN_SCALES: readonly number[] = PLAIN_ZONES.map((z) => 1 / Math.sqrt(PLAIN_TYPICAL[z.replace(/^(self|enemy)_/, "")]!));
export const FIELD_POOL_SCALE = 0.5;
export const EVENT_POOL_SCALE = 0.25;

/** 学習側・重みのファイルに書く、列と並びの表。違う表で学習した重みは読まない。 */
export const BOARD_SCHEMA = {
  version: BOARD_VERSION,
  plainZones: PLAIN_ZONES,
  plainScales: PLAIN_SCALES,
  fieldZones: FIELD_ZONES,
  field: FIELD_SCHEMA,
  fieldPoolScale: FIELD_POOL_SCALE,
  events: EVENT_SCHEMA,
  eventPoolScale: EVENT_POOL_SCALE,
  globals: GLOBAL_NAMES,
  globalScale: GLOBAL_SCALE,
  kindBuckets: KIND_BUCKETS,
} as const;

export type BoardTokens = {
  /** [置き場（PLAIN_ZONES の番号）, カード] の並び。 */
  plain: Int16Array;
  /** FIELD_SCHEMA の列の並び。 */
  field: Int16Array;
  /** EVENT_SCHEMA の列の並び。 */
  events: Int16Array;
  /** GLOBAL_NAMES の並び。 */
  globals: Int16Array;
};

const kindCache = new Map<string, number>();
/** 名前の番号（FNV-1a。1〜KIND_BUCKETS-1、空なら 0）。 */
export function kindIndex(name: string): number {
  if (!name) return 0;
  let v = kindCache.get(name);
  if (v === undefined) {
    let h = 0x811c9dc5;
    for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193) >>> 0;
    v = 1 + (h % (KIND_BUCKETS - 1));
    kindCache.set(name, v);
  }
  return v;
}

const clip = (v: number) => (Number.isFinite(v) ? Math.max(-32_000, Math.min(32_000, Math.round(v))) : 0);
const plainIndex = new Map(PLAIN_ZONES.map((z, i) => [z, i]));
const fieldIndex = new Map(FIELD_ZONES.map((z, i) => [z, i]));
const historyZoneIndex = new Map<string, number>(HISTORY_ZONES.map((z, i) => [z, i]));
const ID_IN_TEXT = /[A-Za-z]{1,4}\d?-\d{3}(?:[-~:]\d+)?/g;

type PublicCard = { card: CardInstance; owner: PlayerId };

/** 公開のゾーンにオモテ向きであるカード（重ねたカードも）。続いている効果の対象は、ここにあるカードだけ番号を出す。 */
function publicCards(state: GameState): Map<string, PublicCard> {
  const out = new Map<string, PublicCard>();
  for (const owner of ["player1", "player2"] as const) {
    const p = state.players[owner];
    for (const cards of [p.battle, p.rush, p.command, p.operation, p.power, p.discard, p.exile, p.commander]) {
      for (const card of cards ?? []) {
        if (!card.faceDown) out.set(card.instanceId, { card, owner });
        for (const s of card.stackedCards ?? []) if (!s.faceDown) out.set(s.instanceId, { card: s, owner });
      }
    }
  }
  return out;
}

const OWNER_KEYS = ["playerId", "ownerId", "restrictedPlayerId"] as const;
const SOURCE_KEYS = ["sourceInstanceId", "instanceId", "cardInstanceId"] as const;
const TARGET_KEYS = ["targetInstanceId", "target", "unitInstanceId", "partnerInstanceId", "vehicleInstanceId", "ref"] as const;
const VALUE_KEYS = ["value", "count", "n", "delta", "bp", "sp", "cost", "declaredCost", "powerCost", "remaining"] as const;
const NAME_KEYS = ["key", "kind"] as const;
/** 効果の中身の文字列のうち、宣言・指定として公開されているもの。 */
const TEXT_KEYS = ["category", "declaredName", "features", "effectId", "restriction", "stat"] as const;
/** カードごとの記録（ターンを限った効果・使用済みの印）を持つ、盤面の欄。 */
const EFFECT_STATE_KEYS = ["xg2", "xg3", "xg5", "xg6", "xg7", "set8cMeta", "set9cMeta", "set9aState", "rk8Seized"] as const satisfies readonly (keyof GameState)[];

type Rec = Record<string, unknown>;
const pickString = (rec: Rec, keys: readonly string[]) => {
  for (const k of keys) if (typeof rec[k] === "string") return rec[k] as string;
  return undefined;
};
const pickNumber = (rec: Rec, keys: readonly string[]) => {
  for (const k of keys) if (typeof rec[k] === "number") return rec[k] as number;
  return 0;
};

/**
 * `playerId` から見える盤面。indexOf はカード番号 → 語彙の番号（知らないカードは 0）。
 */
export function encodeBoardTokens(state: GameState, playerId: PlayerId, indexOf: (cardId: string) => number): BoardTokens {
  const enemyId = opponent(playerId);
  const history = state.boardHistory;
  const open = publicCards(state);
  const plain: number[] = [];
  const field: number[] = [];
  const events: number[] = [];

  // --- plain ---
  const addPlain = (zone: string, cardIds: Iterable<string>) => {
    const z = plainIndex.get(zone)!;
    // 置き場の中の並びは順番の情報になる（山札・手札）ので、番号の順に並べ替える。場の並びは field の pos に入る。
    const ids: number[] = [];
    for (const c of cardIds) {
      const i = indexOf(c);
      if (i > 0) ids.push(i);
    }
    ids.sort((a, b) => a - b);
    for (const i of ids) plain.push(z, i);
  };
  for (const [side, id] of [["self", playerId], ["enemy", enemyId]] as const) {
    const p = state.players[id];
    const up = (cards: readonly CardInstance[] | undefined) => (cards ?? []).filter((c) => !c.faceDown).map((c) => c.cardId);
    const all = [p.battle, p.rush, p.command, p.operation, p.power, p.discard, p.exile ?? [], p.commander ?? []];
    const stacked = all.flatMap((cards) => cards.flatMap((c) => c.stackedCards ?? []));
    addPlain(`${side}_battle`, up(p.battle));
    addPlain(`${side}_rush`, up(p.rush));
    addPlain(`${side}_command`, up(p.command));
    addPlain(`${side}_operation`, up(p.operation));
    addPlain(`${side}_stack`, up(stacked));
    addPlain(`${side}_discard`, up(p.discard));
    addPlain(`${side}_power`, up(p.power));
    addPlain(`${side}_exile`, up(p.exile));
    addPlain(`${side}_commander`, up(p.commander));
    const known = history?.knownHand[id] ?? [];
    addPlain(`${side}_hand_known`, known);
    addPlain(`${side}_used`, Object.keys(history?.used[id] ?? {}));
    if (side === "self") {
      addPlain("self_hand", p.hand.map((c) => c.cardId));
      const down = [...all.flat(), ...stacked].filter((c) => c.faceDown);
      addPlain("self_unseen", [...p.deck, ...down].map((c) => c.cardId));
    } else if (history) {
      const here = new Map<string, number>();
      const count = (cardId: string) => here.set(cardId, (here.get(cardId) ?? 0) + 1);
      for (const c of [...all.flat(), ...stacked]) if (!c.faceDown) count(c.cardId);
      known.forEach(count);
      for (const e of state.resolvingOperations ?? []) if (e.playerId === id) count(e.card.cardId);
      const gone: string[] = [];
      for (const [cardId, n] of Object.entries(history.shown[id])) for (let i = here.get(cardId) ?? 0; i < n; i++) gone.push(cardId);
      addPlain("enemy_gone", gone);
    }
  }

  // --- field ---
  const battle = state.pendingBattle ?? state.deferredAttack?.battle;
  const strike = state.pendingStrike ?? state.deferredStrike;
  const leavingId = state.pendingLeave?.instanceId;
  const choice = state.pendingEffectChoice;
  const bits = (flags: readonly (boolean | undefined)[]) => flags.reduce((n, f, i) => (f ? n | (1 << i) : n), 0);
  const addCard = (id: PlayerId, side: string, zone: string, card: CardInstance, pos: number, host: CardInstance | undefined) => {
    const p = state.players[id];
    const onField = zone === "battle" || zone === "rush";
    const shown = !card.faceDown;
    const def = shown ? getDefinition(state.definitions, card.cardId) : undefined;
    const restrictions = new Set<string>();
    for (const m of p.modifiers ?? []) if (m.kind === "restriction" && m.instanceId === card.instanceId) restrictions.add(m.restriction);
    const acted = p.unitActionsThisTurn?.[card.instanceId];
    const abilityUsed =
      p.fieldAbilityUsedThisRush?.includes(card.instanceId) ||
      (p.modifiers ?? []).some((m) => m.kind === "rule" && m.ruleId === "field_ability_used" && (m.payload as { instanceId?: string } | undefined)?.instanceId === card.instanceId);
    const bp = onField && def ? effectiveBp(state, id, card) : 0;
    const size = def ? unitSizeOf(state.definitions, card) : undefined;
    const known = new Set(["cannot_enter_battle", "rushed_this_turn", "wing_turn_no_strike", "no_strike_after_rideoff"]);
    field.push(
      fieldIndex.get(`${side}_${zone}`)!,
      shown ? indexOf(card.cardId) : 0,
      host && !host.faceDown ? indexOf(host.cardId) : 0,
      0,
      0,
      Math.min(pos, POS_BINS - 1),
      Math.max(0, SIZES.indexOf((size ?? "") as (typeof SIZES)[number])),
      0,
      clip(pos),
      clip(bp / 10),
      clip(onField && def ? (bp - (def.bp ?? 0)) / 10 : 0),
      clip(onField && def ? strikeDamageFor(state.definitions, card, state, id) * 100 : 0),
      clip(card.stackedCards?.length ?? 0),
      0,
      0,
      bits([
        card.commandHeld, card.paymentHeld, card.mothershipHold, card.battleActed, acted?.attacked, acted?.struck, card.registerHeld,
        card.gegeruDiscardAtEnd || card.tempDiscardAtTurnEnd, card.residentActivatedThisRush, abilityUsed, card.shironLightUsedThisRush,
        restrictions.has("cannot_enter_battle"), restrictions.has("rushed_this_turn"), restrictions.has("wing_turn_no_strike"), restrictions.has("no_strike_after_rideoff"),
      ]),
      bits([
        [...restrictions].some((r) => !known.has(r)), card.mountedOnInstanceId !== undefined, (card.stackedCards?.length ?? 0) > 0, card.faceDown,
        card.spOverride !== undefined || card.spUntilLeave !== undefined || (card.spModifier ?? 0) !== 0, card.bpSetValue !== undefined, card.sizeOverride !== undefined,
        (card.activatedNcEffects?.length ?? 0) > 0, (card.jointComboGrants?.length ?? 0) > 0,
        battle?.attackerInstanceId === card.instanceId, battle?.defenderInstanceId === card.instanceId || battle?.substituteInstanceId === card.instanceId,
        strike?.strikerInstanceId === card.instanceId, state.pendingRush?.rushedInstanceId === card.instanceId || state.pendingMorph?.rushedInstanceId === card.instanceId,
        leavingId === card.instanceId, choice?.sourceInstanceId === card.instanceId,
      ]),
    );
  };
  for (const [side, id] of [["self", playerId], ["enemy", enemyId]] as const) {
    const p = state.players[id];
    for (const zone of ["battle", "rush", "command", "operation"] as const) {
      p[zone].forEach((card, pos) => {
        const ride = card.mountedOnInstanceId ?? card.ridePausedOnInstanceId;
        addCard(id, side, zone, card, pos, ride ? open.get(ride)?.card : undefined);
        for (const s of card.stackedCards ?? []) addCard(id, side, "stack", s, pos, card);
      });
    }
    for (const e of state.resolvingOperations ?? []) if (e.playerId === id) addCard(id, side, "resolving", e.card, 0, undefined);
  }

  // 続いている効果（ターン中だけの効果・1ターンに1回の使用済みの記録など）。
  const addEffect = (owner: PlayerId, name: string, rec: Rec, scope: string) => {
    const payload = (typeof rec.payload === "object" && rec.payload !== null ? rec.payload : {}) as Rec;
    const both: Rec = { ...payload, ...rec };
    const direct = pickString(both, ["sourceCardId"]) ?? (state.definitions[pickString(both, ["cardId"]) ?? ""] ? (both.cardId as string) : undefined);
    const holder = open.get(pickString(both, SOURCE_KEYS) ?? "");
    const target = open.get(pickString(both, TARGET_KEYS) ?? "") ?? (direct && holder?.card.cardId !== direct ? holder : undefined);
    const texts = TEXT_KEYS.flatMap((k) => (typeof both[k] === "string" ? [both[k] as string] : Array.isArray(both[k]) ? (both[k] as unknown[]).filter((x): x is string => typeof x === "string") : []));
    const turn = typeof both.turn === "number" ? both.turn - state.turn : 0;
    const source = direct ?? holder?.card.cardId;
    field.push(
      fieldIndex.get(owner === playerId ? "self_effect" : "enemy_effect")!,
      source ? indexOf(source) : 0,
      target ? indexOf(target.card.cardId) : 0,
      kindIndex(name.replace(ID_IN_TEXT, "")),
      kindIndex(texts.join("+").replace(ID_IN_TEXT, "")),
      0,
      0,
      Math.max(0, SCOPES.indexOf(scope as (typeof SCOPES)[number])),
      0,
      0,
      0,
      0,
      clip(both.used === true ? -1 : pickNumber(both, VALUE_KEYS)),
      clip(turn),
      (target ?? holder)?.owner === playerId ? 1 : 0,
      0,
      0,
    );
  };
  for (const id of [playerId, enemyId]) {
    for (const m of state.players[id].modifiers ?? []) {
      if (m.kind === "rule") addEffect(id, m.ruleId, m as unknown as Rec, m.scope);
      else addEffect(id, m.kind === "stat" ? `stat_${m.stat}` : `restriction_${m.restriction}`, m as unknown as Rec, m.scope);
    }
  }
  const walk = (value: unknown, name: string, owner: PlayerId | undefined, depth: number) => {
    if (typeof value !== "object" || value === null || depth > 4) return;
    if (Array.isArray(value)) {
      for (const v of value) walk(v, name, owner, depth + 1);
      return;
    }
    const rec = value as Rec;
    const who = pickString(rec, OWNER_KEYS) as PlayerId | undefined;
    const card = pickString(rec, [...SOURCE_KEYS, ...TARGET_KEYS, "sourceCardId"]);
    if (who || card) {
      // 前のターンより前の記録は、もう効いていない。
      if (typeof rec.turn === "number" && rec.turn < state.turn - 1) return;
      const holder = who ?? open.get(card ?? "")?.owner ?? owner ?? state.activePlayer;
      addEffect(holder, [name, pickString(rec, NAME_KEYS)].filter(Boolean).join("."), rec, "");
      return;
    }
    for (const [k, v] of Object.entries(rec)) walk(v, `${name}.${k}`, owner, depth + 1);
  };
  for (const key of EFFECT_STATE_KEYS) if (state[key]) walk(state[key], key, undefined, 0);

  // --- events ---
  if (history) {
    const mine = playerId === "player1" ? 1 : 2;
    const n = history.events.length;
    history.events.forEach((e: HistoryEvent, i) => {
      const targets: (HistoryTarget | null)[] = e.targets.length > 0 ? e.targets : [null];
      const sourceSeen = (e.seenBy & mine) !== 0;
      targets.forEach((t, k) => {
        const seen = t !== null && (t.seenBy & mine) !== 0;
        events.push(
          e.turn === state.turn ? 0 : 1,
          e.card && sourceSeen ? indexOf(e.card) : 0,
          t && seen ? indexOf(t.card) : 0,
          kindIndex(e.kind),
          kindIndex(e.effect),
          historyZoneIndex.get(t?.from ?? "none")!,
          historyZoneIndex.get(t?.to ?? "none")!,
          PHASES.indexOf(e.phase),
          clip(history.step - e.step),
          clip(n - 1 - i),
          bits([
            e.actor === playerId, e.turnPlayer === playerId, t?.role === "chosen", t?.role === "moved", k === 0, t?.owner === playerId, t?.toOwner === playerId,
            t?.faceDown, t?.destroyed, t?.rule, e.card !== null && !sourceSeen, t !== null && !seen,
          ]),
        );
      });
    });
  }

  // --- globals（× 100 で入れる。GLOBAL_SCALE） ---
  const g: number[] = [];
  const put = (v: number | boolean | undefined) => g.push(clip((typeof v === "number" ? v : v ? 1 : 0) * 100));
  const turnPlayer = turnPlayerOf(state);
  put(history !== undefined);
  put(state.turn / 20);
  put(turnPlayer === playerId);
  put(state.firstPlayer === playerId);
  for (const p of PHASES) put(state.phase === p);
  put(state.endPhaseStep === "finalize");
  for (const k of PENDING_KEYS) put(state[k] !== undefined);
  put(strike?.damage ?? 0);
  put(strike?.damageCancelled);
  put(battle?.battleCancelled);
  put((battle?.attackerBpBonus ?? 0) / 10_000);
  put((battle?.defenderBpBonus ?? 0) / 10_000);
  put(state.pendingDamagePayment?.remainingFlips ?? 0);
  put(state.pendingDamagePayment?.deckDraws ?? 0);
  // 処理待ちに答えるプレイヤー。
  const decider =
    state.pendingDamagePayment?.choosingPlayerId ?? state.pendingDamagePayment?.playerId ?? choice?.playerId ?? state.pendingCommandPayment?.playerId ?? state.activePlayer;
  for (const id of [playerId, enemyId]) {
    const p = state.players[id];
    const down = p.power.filter((c) => c.faceDown).length;
    put(p.deck.length / 10);
    put(p.hand.length / 5);
    put(p.discard.length / 10);
    put((p.power.length - down) / 5);
    put(down / 5);
    put(p.command.length / 5);
    put(p.damage / 7);
    put(p.hasChargedThisTurn);
    put(p.hasDrawnThisStart);
    put(p.hasBonusDrawnThisStart);
    put(p.hasReleasedCommandsThisStart);
    put(p.hasReturnedBattleThisStart);
    put(p.hasPaidEarthForceUpkeep);
    put(p.damagedOnEnemyTurn);
    put(state.phase === "battle" ? Math.max(0, p.damage - (p.damageAtBattlePhaseStart ?? p.damage)) / 7 : 0);
    put(p.sUnitsRecoveredFromDiscardThisTurn ?? 0);
    put((state.extraTurns ?? []).filter((x) => x === id).length);
    put(state.counterLockedPlayerId === id);
    put(decider === id);
  }
  if (g.length !== GLOBAL_NAMES.length) throw new Error(`encodeBoardTokens wrote ${g.length} of ${GLOBAL_NAMES.length} globals`);
  return { plain: Int16Array.from(plain), field: Int16Array.from(field), events: Int16Array.from(events), globals: Int16Array.from(g) };
}
