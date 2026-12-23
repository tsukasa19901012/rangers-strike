/**
 * 選べるカードが文面どおりかの見張り（XG）。XG のカードの選択が開くたびに、同じ場面に
 * 「条件を全部満たすカード」と「条件を1つだけ外したカード」（selectionOracle.ts witnesses）を足してもう一度進め、
 * 候補に入った・入らなかったカードを文面から読んだ条件と比べる。
 *
 * カードごとのテストは、選べる相手だけを置いて「選べる」ことを見ていることが多く、条件を外した相手が
 * 混じっても気づかなかった（XG3-093 ビーファイターミン・XG5-066 ベルデ・XG3-072 キバーラ）。
 * 効果 ID と文面の対応は xgSelections.ts。表に無い効果の選択が開いたらテストを失敗にする（書き足すまで通らない）。
 */
import { applyAction } from "../core/applyAction";
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameAction } from "../types/actions";
import type { GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { matches, parseSelections, phraseOf, toDefinition, toInstance, witnesses, type Attr, type Phrase, type Zone } from "./selectionOracle";
import { NOT_A_CARD_SELECTION, XG_SELECTIONS } from "./xgSelections";

type Side = "own" | "enemy";
export type Witness = { id: string; attr: Attr; side: Side; zone: Zone };

const FIELD: Zone[] = ["battle", "rush"];
const other = (p: PlayerId): PlayerId => (p === "player1" ? "player2" : "player1");
const ALL: Zone[] = ["battle", "rush", "hand", "command", "power", "discard", "operation", "deck"];

/** 効果の持ち主（相手が選ぶ選択でも、文面の「自軍」はカードの持ち主の側）。 */
export function ownerOf(s: GameState, c: PendingEffectChoice): PlayerId {
  for (const pid of ["player1", "player2"] as const) {
    for (const z of [...ALL, "exile"] as const) {
      if ((s.players[pid][z] ?? []).some((x) => (c.sourceInstanceId ? x.instanceId === c.sourceInstanceId : x.cardId === c.sourceCardId))) return pid;
    }
  }
  return c.playerId;
}

/** 効果 ID ごとの対象（複数あるときは、そのどれかと合えばよい）。null: 見張らない。undefined: 表に無い。 */
export function phrasesFor(cardId: string, text: string, effectId: string): { phrases: Phrase[]; partial: boolean } | null | undefined {
  if (NOT_A_CARD_SELECTION[effectId] !== undefined) return null;
  const row = XG_SELECTIONS[effectId];
  if (row === undefined) return undefined;
  if (row === "@本文") return { phrases: parseSelections(text).filter((p) => p.zones.length > 0), partial: false };
  const partial = row.startsWith("？");
  return { phrases: row.replace(/^？/, "").split("／").map(phraseOf), partial };
}

function witnessCards(p: Phrase): Witness[] {
  const zones = [...new Set([...p.zones, ...(p.alt?.zones ?? [])])];
  const out: Witness[] = [];
  const put = (attr: Attr, side: Side, zone: Zone) => {
    if (FIELD.includes(zone) && attr.type === "operation") return;
    if (attr.faceDown && zone !== "power") return;
    if (zone === "operation" && attr.type !== "operation") return;
    out.push({ id: "", attr, side, zone });
  };
  for (const part of p.alt ? [p, p.alt] : [p]) {
    witnesses(part).forEach((attr, i) => {
      // 条件を全部満たすカードは、文面に無い場所・軍にも置く（パワーと捨札の取り違え等）
      for (const side of i === 0 || part.side === "any" ? (["own", "enemy"] as const) : ([part.side] as const)) {
        for (const zone of i === 0 ? [...new Set<Zone>([...zones, "battle", "rush", "discard", "hand", "power"])] : zones) put(attr, side, zone);
      }
    });
  }
  return out;
}

let seq = 0;
function place(before: GameState, owner: PlayerId, ws: Witness[]): { state: GameState; placed: Witness[] } {
  const definitions: Record<string, CardDefinition> = { ...before.definitions };
  const players = { player1: { ...before.players.player1 }, player2: { ...before.players.player2 } };
  const placed = ws.map((w) => {
    const id = `見張り${seq++}`;
    definitions[id] = toDefinition(w.attr, id);
    const pid = w.side === "own" ? owner : other(owner);
    players[pid] = { ...players[pid], [w.zone]: [...(players[pid][w.zone] ?? []), toInstance(w.attr, id, id, w.zone)] };
    return { ...w, id };
  });
  return { state: { ...before, definitions, players }, placed };
}

const LADDER = { cost: [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9], bp: [0, 1000, 2000, 2500, 3000, 4000, 5000, 5500, 6000, 7000, 8000, 8500, 10000, 11500, 13000, 14500, 16000] };

/** 候補に入ったカード（inside）が、この対象の文と合わない点。動く数字（「その数以下」等）は、どれか1つの数で全部合えばよい。 */
function mismatches(p: Phrase, partial: boolean, ws: Witness[], inside: Set<string>): Witness[] {
  const moving = p.atoms.find((a) => a.dynamic);
  const lenient = partial || p.leftover !== "";
  const check = (bound?: number) =>
    ws.filter((w) => {
      let fits = matches(p, w.attr, w.side, w.zone);
      if (fits && moving && bound !== undefined) {
        const v = moving.ladder === "cost" ? w.attr.cost : w.attr.bp;
        fits = moving.dynamic === "le" ? v <= bound : moving.dynamic === "ge" ? v >= bound : v === bound;
      }
      return lenient ? !fits && inside.has(w.id) : fits !== inside.has(w.id);
    });
  if (!moving) return check();
  let best: Witness[] | null = null;
  for (const bound of LADDER[moving.ladder!]) {
    const bad = check(bound);
    if (!best || bad.length < best.length) best = bad;
  }
  return best!;
}

const show = (w: Witness, inside: Set<string>) =>
  `${inside.has(w.id) ? "選べてしまう" : "選べない"}: ${w.side === "own" ? "自軍" : "敵軍"}${w.zone} ${w.attr.type} ${w.attr.size} ${w.attr.cats.join("/")} BP${w.attr.bp} 必要${w.attr.cost}${w.attr.addCond ? "+" : ""} 特徴「${w.attr.features.join("・")}」${w.attr.held ? " ホールド" : ""}${w.attr.faceDown ? " ウラ" : ""}${w.attr.cn ? ` CN${w.attr.cn}` : ""}${w.attr.words.length ? ` ※${w.attr.words.join("※")}` : ""}${w.attr.name ? ` 名「${w.attr.name}」` : ""}`;

export type AuditResult = { kind: "ok" | "skipped" | "not-reopened" } | { kind: "unlisted" } | { kind: "bad"; lines: string[] };

/** before に action を適用して effectId の選択が開いた場面を、見張りのカードを足して見直す。 */
export function auditSelection(before: GameState, action: GameAction, after: GameState): AuditResult {
  const choice = after.pendingEffectChoice!;
  const card = after.definitions[choice.sourceCardId]!;
  const found = phrasesFor(card.id, card.text ?? "", choice.effectId);
  if (found === undefined) return { kind: "unlisted" };
  if (found === null || found.phrases.length === 0) return { kind: "skipped" };
  const owner = ownerOf(before, choice);
  const reopen = (ws: Witness[]): { inside: Set<string>; placed: Witness[] } | null => {
    const { state, placed } = place(before, owner, ws);
    const r = applyAction(state, action);
    if (!r.ok || r.state?.pendingEffectChoice?.effectId !== choice.effectId) return null;
    return { inside: new Set(r.state.pendingEffectChoice.validInstanceIds), placed };
  };
  let best: { bad: Witness[]; inside: Set<string>; phrase: Phrase } | null = null;
  for (const phrase of found.phrases) {
    const ws = witnessCards(phrase);
    // 自軍バトルエリアに足すと並び順（ナンバー）が変わることがあるので、開かなければ足さずに見る。それでも開かなければ1枚ずつ。
    const whole = reopen(ws) ?? reopen(ws.filter((w) => !(w.side === "own" && w.zone === "battle")));
    const runs = whole ? [whole] : ws.map((w) => reopen([w])).filter((x) => x !== null);
    if (runs.length === 0) continue;
    const placed = runs.flatMap((r) => r.placed);
    const inside = new Set(runs.flatMap((r) => [...r.inside]));
    const bad = mismatches(phrase, found.partial, placed, inside);
    if (!best || bad.length < best.bad.length) best = { bad, inside, phrase };
    if (bad.length === 0) break;
  }
  if (!best) return { kind: "not-reopened" };
  if (best.bad.length === 0) return { kind: "ok" };
  return { kind: "bad", lines: [`${card.id} ${card.name}（${choice.effectId}）「${best.phrase.raw}」`, ...best.bad.slice(0, 6).map((w) => `  ${show(w, best.inside)}`)] };
}
