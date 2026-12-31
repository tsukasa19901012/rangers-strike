/**
 * コンボ一覧の 2 段目: 効果の選択を通らない組み合わせ（追加条件・ゾードダウン・合体の素材、モーフ、ライド、ジョイント）を、
 * エンジンの判定関数に全カードを渡して総当たりで出す。
 *
 *   npx tsx scripts/combos/relations.ts --out .cache/combos/relations.jsonl
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { matchesJointLPartnerById, matchesJointRPartnerById } from "@rangers-strike/cards";
import { canRiderMountVehicle } from "../../src/keywords/ride";
import { cardHasKeyword } from "../../src/keywords/cardKeywords";
import { listPlaceableMorphReplacementCandidates } from "../../src/keywords/morph";
import { collectZordMaterials, fusionPickCandidates } from "../../src/rules/zord";
import { collectZordDownMaterials, zordDownPowerCardMaterials } from "../../src/rules/zordDown";
import { collectExtendedZordMaterials } from "../../src/rules/zordExtended";
import { withZordFeatureContext } from "../../src/rules/zordFeatureContext";
import { allCards } from "../../src/sweep/allTriggers";
import { base, plainOperations } from "../../src/sweep/rushBoard";
import type { CardInstance, GameState, PlayerState } from "../../src/types/game";
import { arg } from "./args";

export type Relation = { a: string; kind: "material" | "fusion" | "morph" | "ride" | "joint-l" | "joint-r"; from: string; to?: string; need?: number; text?: string; ids: string[]; pool: number };

const out = arg("out", ".cache/combos/relations.jsonl");
const fieldCards = allCards.filter((c) => c.type !== "operation");
const units = fieldCards.filter((c) => c.type === "unit");
const vehicles = fieldCards.filter((c) => c.type === "vehicle");
const pool = (cards: typeof allCards, extra: Partial<CardInstance> = {}): CardInstance[] => cards.map((c) => ({ instanceId: `${c.id}~P`, cardId: c.id, ...extra }));
const idOf = (instanceId: string) => instanceId.split("~")[0]!;
const board = (zones: Partial<PlayerState>): GameState => ({
  ...base,
  turn: 5,
  phase: "rush",
  activePlayer: "player1",
  players: { ...base.players, player1: { ...base.players.player1, hand: [], power: [], command: [], rush: [], battle: [], discard: [], operation: [], ...zones } },
});

const rows: Relation[] = [];
const add = (r: Relation) => {
  const ids = [...new Set(r.ids)].filter((id) => id !== r.a || r.kind === "morph");
  if (ids.length) rows.push({ ...r, ids });
};

/** 素材の行き先は追加条件の種類で決まる。 */
const destination = (conditionId: string, text: string): string => {
  if (/コマンドゾーンに送るか/.test(text) || /command_or_discard/.test(conditionId)) return "command|discard";
  if (/to_power/.test(conditionId)) return "power";
  if (/to_hand/.test(conditionId)) return "hand";
  if (/to_zones/.test(conditionId)) return "power|command";
  return "discard";
};

// 自分自身も素材・置き換え先になる（同名 2 枚）ので、出すカードは別の instanceId で手札に置く。
const field = board({ rush: pool(fieldCards) });
const commands = board({ command: pool(allCards, { commandHeld: false }) });
const powers = board({ power: pool(allCards, { faceDown: false }) });
for (const card of allCards) {
  const cond = card.rushAdditionalCondition;
  if (!cond) continue;
  const me: CardInstance = { instanceId: `${card.id}~me`, cardId: card.id };
  const text = cond.text.normalize("NFKC");
  const common = { a: card.id, to: destination(cond.conditionId, text), need: cond.unitCount ?? 1, text, pool: fieldCards.length };
  for (const [from, state] of [["field", field], ["command", commands], ["power", powers]] as const) {
    const p = { ...state.players.player1, hand: [me] };
    const s = { ...state, players: { ...state.players, player1: p } };
    withZordFeatureContext(s, () => {
      if (from === "field") {
        const fused = fusionPickCandidates(p, s.definitions, card.id, me.instanceId).map(idOf);
        if (fused.length) return add({ ...common, kind: "fusion", from, need: undefined, ids: fused });
        add({ ...common, kind: "material", from, ids: [...collectZordMaterials(p, s.definitions, card.id, me.instanceId), ...collectZordDownMaterials(p, s.definitions, card.id, me.instanceId)].map((c) => c.cardId) });
      }
      const zone = from === "field" ? ["rush", "battle"] : [from];
      add({ ...common, kind: "material", from, ids: collectExtendedZordMaterials(p, s.definitions, card.id, me.instanceId).filter((m) => zone.includes(m.zone)).map((m) => m.card.cardId) });
      if (from === "power") add({ ...common, kind: "material", from, ids: (zordDownPowerCardMaterials(p, s.definitions, card.id)?.ids ?? []).map(idOf) });
    });
  }
}

const morphPool = board({ power: pool(units, { faceDown: false }) });
for (const unit of units) {
  const me: CardInstance = { instanceId: `${unit.id}~me`, cardId: unit.id };
  const s = { ...morphPool, players: { ...morphPool.players, player1: { ...morphPool.players.player1, rush: [me] } } };
  if (!cardHasKeyword(s.definitions, unit.id, "morph", { state: s, playerId: "player1" })) continue;
  add({ a: unit.id, kind: "morph", from: "power|command", to: "field", ids: listPlaceableMorphReplacementCandidates(s, "player1", me).map((c) => c.card.cardId), pool: units.length });
}

const released = pool(plainOperations.slice(0, 5), { commandHeld: false });
for (const v of vehicles) {
  const s = board({ rush: [...pool([v]), ...pool(units)], command: released });
  add({ a: v.id, kind: "ride", from: "field", ids: units.filter((u) => canRiderMountVehicle(s, "player1", { instanceId: `${u.id}~P`, cardId: u.id }, `${v.id}~P`)).map((u) => u.id), pool: units.length });
}

for (const c of fieldCards) {
  if (c.comboNumber === "L") add({ a: c.id, kind: "joint-l", from: "field", ids: fieldCards.filter((x) => matchesJointLPartnerById(c.id, c, x)).map((x) => x.id), pool: fieldCards.length });
  if (c.comboNumber === "R") add({ a: c.id, kind: "joint-r", from: "field", ids: fieldCards.filter((x) => matchesJointRPartnerById(c.id, c, x)).map((x) => x.id), pool: fieldCards.length });
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const count = new Map<string, [number, number]>();
for (const r of rows) {
  const [n, m] = count.get(r.kind) ?? [0, 0];
  count.set(r.kind, [n + 1, m + r.ids.length]);
}
for (const [k, [n, m]] of count) console.log(`${k}: ${n} 枚 / ${m} 組`);
const missing = allCards.filter((c) => c.rushAdditionalCondition && !rows.some((r) => r.a === c.id && (r.kind === "material" || r.kind === "fusion")));
console.log(`追加条件はあるが素材のカードを選ばないもの: ${missing.length} ${[...new Set(missing.map((c) => c.rushAdditionalCondition!.conditionId))].join(",")}`);
