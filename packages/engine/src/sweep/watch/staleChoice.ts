/** 後ろで待っている間に場から消えたカードが、開いた選択の候補に残らないかの見張り（staleChoiceAllCards.test.ts・allTriggersGuardsSuite.ts）。 */
import { applyAction } from "../../core/applyAction";
import { getLegalActions } from "../../core/legalActions";
import { stampWaitingChoices } from "../../rules/waitingChoiceCandidates";
import type { GameState, PendingEffectChoice, PlayerId } from "../../types/game";
import type { Probe } from "../effectBoard";

const CARD_PICK = /^(select_unit|select_unit_step|select_units_bp_budget|select_command|select_commands|select_hand|select_power|select_discard|scry_keep_one)$/;
const ZONES = ["rush", "battle", "command", "hand", "power", "discard", "deck", "operation"] as const;
type Zone = (typeof ZONES)[number];

/** 候補のカードがある所。host はカードを重ねている常駐・ユニット（重ねたカードのとき）。 */
function where(s: GameState, id: string): { pid: PlayerId; zone: Zone; host?: string } | null {
  for (const pid of ["player1", "player2"] as const) {
    for (const zone of ZONES) {
      for (const c of s.players[pid][zone]) {
        if (c.instanceId === id) return { pid, zone };
        if (c.stackedCards?.some((x) => x.instanceId === id)) return { pid, zone, host: c.instanceId };
      }
    }
  }
  return null;
}

const watcher = (c: PendingEffectChoice): PendingEffectChoice => ({
  playerId: "player1",
  phasePlayerId: c.phasePlayerId,
  effectId: "rs558_key_holder_wish",
  sourceCardId: "RS-558",
  sourceInstanceId: "WATCHER",
  kind: "optional_deck_draw",
  validInstanceIds: ["draw"],
  selectedInstanceIds: [],
  optional: true,
  resumeChoice: { ...c, selectedInstanceIds: [] },
});

/** 合格なら null、不合格なら理由。調べられない選択（候補が 2 枚未満等）は "skip"。 */
export function examine(s: GameState): string | null | "skip" {
  const c = s.pendingEffectChoice!;
  if (!CARD_PICK.test(c.kind)) return "skip";
  const cards = c.validInstanceIds.filter((id) => id !== c.sourceInstanceId && where(s, id));
  if (cards.length < 2) return "skip";
  const moved = cards[cards.length - 1]!;
  const from = where(s, moved)!;
  const to: Zone = from.zone === "discard" ? "deck" : "discard";
  // 見張り役の後ろに回す（アクションの終わりに候補の場所が書かれる）。
  let w = stampWaitingChoices({ ...s, pendingEffectChoice: watcher(c), activePlayer: "player1" });
  // 待っている間に、候補の1枚が別のゾーンへ移る。
  const p = w.players[from.pid];
  const card = from.host ? p[from.zone].find((x) => x.instanceId === from.host)!.stackedCards!.find((x) => x.instanceId === moved)! : p[from.zone].find((x) => x.instanceId === moved)!;
  const left = from.host
    ? p[from.zone].map((x) => (x.instanceId === from.host ? { ...x, stackedCards: x.stackedCards!.filter((y) => y !== card) } : x))
    : p[from.zone].filter((x) => x !== card);
  w = { ...w, players: { ...w.players, [from.pid]: { ...p, [from.zone]: left, [to]: [...p[to], card] } } };
  const skip = getLegalActions(w).find((a) => a.type === "skip_effect_choice" && a.playerId === "player1");
  if (!skip) return "skip";
  const r = applyAction(w, skip);
  if (!r.ok) return `skip refused: ${r.error}`;
  const reopened = r.state!.pendingEffectChoice;
  if (!reopened || reopened.effectId !== c.effectId) return "skip";
  if (reopened.validInstanceIds.includes(moved)) return `moved card still offered (${c.effectId})`;
  const lost = cards.filter((id) => id !== moved && !reopened.validInstanceIds.includes(id));
  if (lost.length > 0) return `unmoved candidates dropped (${c.effectId}: ${lost.join(",")})`;
  return null;
}

export function staleChoiceProbe(bad: string[], name: string, counts: { checked: number }): Probe {
  let done = false;
  return {
    see: (s) => {
      if (done) return;
      done = true;
      const why = examine(s);
      if (why === "skip") return;
      counts.checked += 1;
      if (why) bad.push(`${name} ${why}`);
    },
  };
}
