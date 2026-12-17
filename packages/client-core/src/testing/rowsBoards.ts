// Test-only: boards that put one card in hand with the cards its choices name around it (2026-12-17: every card whose
// choice differs only by a field card must open the card window, not a list of rows).
import { readFileSync } from "node:fs";
import { allCardsCatalog } from "@rangers-strike/cards";
import type { CardInstance, GameState } from "@rangers-strike/engine";

type Card = { id: string; name: string; type: string; category: string | string[]; size?: string; text?: string; features?: string[]; rushAdditionalCondition?: { text?: string; partnerName?: string } };
const CARDS = allCardsCatalog.cards as unknown as Card[];
const BY_ID = new Map(CARDS.map((c) => [c.id, c]));
const BY_NAME = new Map<string, Card[]>();
for (const c of CARDS) BY_NAME.set(c.name, [...(BY_NAME.get(c.name) ?? []), c]);

export type Placement = "rush" | "hand" | "command";
export const PLACEMENTS: Placement[] = ["rush", "hand", "command"];

const cats = (c: Card): string[] => (Array.isArray(c.category) ? c.category : [c.category]);
/** A plain operation of each category (used as released commands to pay with). */
const OP_OF: Record<string, string> = {};
for (const c of CARDS) if (c.type === "operation") for (const cat of cats(c)) if (cats(c).length === 1 && !OP_OF[cat]) OP_OF[cat] = c.id;

/** Cards the card's text names: 「name」 (by name) and 特徴「x」 (two cards with that feature). */
export function namedCandidates(cardId: string): string[] {
  const card = BY_ID.get(cardId)!;
  const text = `${card.text ?? ""} ${card.rushAdditionalCondition?.text ?? ""} ${card.rushAdditionalCondition?.partnerName ?? ""}`;
  const out: string[] = [];
  const add = (id: string | undefined) => id && id !== cardId && !out.includes(id) && out.push(id);
  for (const m of text.matchAll(/特徴「([^」]+)」/g)) for (const c of CARDS.filter((x) => x.features?.includes(m[1]!) && x.type === "unit" && x.size === "S").slice(0, 2)) add(c.id);
  for (const m of text.matchAll(/「([^」]+)」/g)) add(BY_NAME.get(m[1]!)?.[0]?.id);
  if (card.rushAdditionalCondition?.partnerName) add(BY_NAME.get(card.rushAdditionalCondition.partnerName)?.[0]?.id);
  return out.slice(0, 4);
}

const DRIVERS: ReadonlyArray<[string, string]> = [["XG7-045", "ロストドライバー"], ["XP-015", "ダブルドライバー"]];

const BASE: GameState = JSON.parse(readFileSync(new URL("../app/fixtures/share-rows-5-cyber-slider.json", import.meta.url), "utf8")).state;
const inst = (cardId: string, tag: string): CardInstance => ({ instanceId: `${cardId}~${tag}`, cardId });

/** The card `cardId` in hand (instance `${cardId}~u`), its named cards placed in `placement` (two copies each). */
export function rowsBoard(cardId: string, placement: Placement, subjectIn: "hand" | "rush" = "hand"): { state: GameState; subject: string } {
  const card = BY_ID.get(cardId)!;
  const state: GameState = structuredClone(BASE);
  const p = state.players.player1;
  const named = namedCandidates(cardId).flatMap((id, i) => [inst(id, `a${i}`), inst(id, `b${i}`)]);
  const units = named.filter((c) => BY_ID.get(c.cardId)?.type !== "operation");
  const payWith = cats(card).flatMap((cat) => (OP_OF[cat] ? [OP_OF[cat]!, OP_OF[cat]!] : []));
  p.hand = [inst(cardId, "u"), inst("PR-004", "h1"), inst("PK-004", "h2"), inst("RK-032", "h3")];
  p.rush = [inst("PR-008", "r1"), inst("PK-001", "r2")];
  p.command = payWith.map((id, i) => ({ ...inst(id, `c${i}`), commandHeld: false }));
  if (placement === "rush") p.rush = [...units.slice(0, 6), ...p.rush].slice(0, 8);
  if (placement === "hand") p.hand = [...p.hand, ...named.slice(0, 6)];
  if (placement === "command") p.command = [...named.slice(0, 4).map((c) => ({ ...c, commandHeld: false })), ...p.command].slice(0, 5);
  // A unit with a driver's feature can be rushed by holding that driver (XG7-045 ロストドライバー / XP-015 ダブルドライバー).
  for (const [driver, feature] of DRIVERS) if (card.features?.includes(feature)) p.command = [...p.command, { ...inst(driver, "x0"), commandHeld: false }, { ...inst(driver, "x1"), commandHeld: false }];
  if (subjectIn === "rush") {
    p.hand = p.hand.filter((c) => c.instanceId !== `${cardId}~u`);
    p.rush = [...p.rush.slice(0, 7), inst(cardId, "u")];
  }
  p.power = Array.from({ length: 12 }, (_, i) => ({ ...inst("PK-003", `p${i}`), faceDown: false }));
  return { state, subject: `${cardId}~u` };
}

export const CATALOG_IDS = CARDS.map((c) => c.id);
