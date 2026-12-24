// Test-only: where each move that moves a card is dropped (app/dropSweep.test.ts over real games, sweep/dropAllCards.test.ts over
// every card). A new kind of move must be decided here: which area it is dropped on, or that it is not a drop.
import type { GameAction, GameState } from "@rangers-strike/engine";
import { dropOnCard, dropOnZone } from "../app/guiMatch";
import { actionSubjectId } from "../view/gui";

export const HUMAN = "player1";
export const CPU = "player2";
/** Rows whose cards can be picked up and dragged (web-pocket app.tsx: board-row tiles only, not the pile column). */
const DRAGGABLE = ["hand", "rush", "battle", "command", "operation"] as const;
/** Moves that do not move their card to another place: picked from the card's menu, never dropped. */
const NOT_DROPPED = new Set([
  "activate_field_unit_ability",
  "activate_resident_operation",
  "cancel_wing_hold",
  "use_juu_kun_do",
  "play_operation",
  "battle_dance_retreat",
  "five_tech_intercept",
  "play_counter",
  "use_super_shield",
  "use_plasma_energy",
  "use_magi_ticket",
  "shiron_light",
  "hidora_egg",
]);

/** Answers in a selection window or the phase buttons, not moves of a card on the board. */
const WINDOW_MOVES = /^(resolve_|confirm_|skip_|pass_|cancel_|select_|release_|return_all_|end_phase$|draw$|bonus_draw$)/;

export function zoneOf(state: GameState, id: string): { player: string; zone: string } | null {
  for (const player of [HUMAN, CPU] as const) {
    for (const zone of [...DRAGGABLE, "power", "discard", "deck", "exile"] as const) {
      const cards = (state.players[player] as unknown as Record<string, unknown>)[zone];
      if (Array.isArray(cards) && cards.some((c: { instanceId?: string }) => c.instanceId === id)) return { player, zone };
    }
  }
  return null;
}

/** Where a player would drop the card for this move; null when the move is not a drop. */
function expectedDrops(state: GameState, action: GameAction): { instanceId?: string; zone?: string }[] | null {
  const a = action as GameAction & Record<string, unknown>;
  switch (action.type) {
    case "rush":
    case "begin_zord_setup":
    case "self_rush_from_zone":
      return [{ zone: `${HUMAN}:rush` }];
    case "initiate_command_payment":
      if (action.kind === "category_use") {
        const card = state.players[HUMAN].hand.find((c) => c.instanceId === action.sourceInstanceId);
        // Operations and counters paid with a command are played from the menu (a drop on the rush area also works).
        return card && state.definitions[card.cardId]?.type === "unit" ? [{ zone: `${HUMAN}:rush` }] : null;
      }
      if (action.kind === "battle_entry") return [{ zone: `${HUMAN}:battle` }];
      return null;
    case "move_to_battle":
      return [{ zone: `${HUMAN}:battle` }];
    case "charge_command":
      return [{ zone: `${HUMAN}:command` }];
    case "charge_power":
      return [{ zone: `${HUMAN}:power` }];
    case "mount_ride":
      return [{ instanceId: String(a.vehicleInstanceId) }, { zone: `${HUMAN}:battle` }];
    case "battle": {
      const at = zoneOf(state, String(a.defenderInstanceId));
      return [{ instanceId: String(a.defenderInstanceId), zone: at ? `${at.player}:${at.zone}` : undefined }];
    }
    case "strike":
      return [{ zone: `${CPU}:battle` }, { zone: `${CPU}:rush` }, { zone: `${CPU}:command` }];
    case "hold_for_wing":
      return [{ zone: `${CPU}:battle` }, { zone: `${CPU}:rush` }];
    default:
      return null;
  }
}

export type DropFindings = { missing: Map<string, string>; undecided: Map<string, string>; seenTypes: Set<string> };

/** Every legal move of the person that starts from a card they can drag: it must start when dropped where it goes. */
export function checkDrops(state: GameState, actions: readonly GameAction[], found: DropFindings, name = ""): void {
  for (const action of actions) {
    if (action.playerId !== HUMAN) continue;
    const subject = actionSubjectId(action);
    const at = subject ? zoneOf(state, subject) : null;
    if (!subject || !at || at.player !== HUMAN || !(DRAGGABLE as readonly string[]).includes(at.zone)) continue;
    found.seenTypes.add(action.type);
    const drops = expectedDrops(state, action);
    const kind = action.type === "initiate_command_payment" ? `${action.type}:${action.kind}` : action.type;
    if (!drops) {
      if (!NOT_DROPPED.has(action.type) && !WINDOW_MOVES.test(action.type) && action.type !== "initiate_command_payment") found.undecided.set(kind, `${name} ${JSON.stringify(action)}`);
      continue;
    }
    if (!drops.some((to) => dropOnCard(action, to, subject) || dropOnZone(action, to.zone))) found.missing.set(`${kind} from ${at.zone}`, `${name} ${JSON.stringify(action)}`);
  }
}
