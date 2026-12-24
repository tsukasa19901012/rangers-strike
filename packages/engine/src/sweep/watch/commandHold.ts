/** コマンドゾーンを離れたカードに、コマンドゾーンのホールドの状態が残らないかの見張り（commandLeaveHoldAllCards.test.ts・allTriggersGuardsSuite.ts）。 */
import { getDefinition } from "../../core/catalog";
import type { GameAction } from "../../types/actions";
import { COMMAND_ZONE_MAX, type CardInstance, type GameState, type PlayerState } from "../../types/game";
import { mk, type Probe } from "../effectBoard";

const PLAYERS = ["player1", "player2"] as const;
const ZONES = ["deck", "hand", "discard", "power", "rush", "battle", "operation", "exile"] as const;

/** ホールド状態のユニットのカード（「SユニットかMユニットのカード」「ユニットのカード」の対象）を両軍のコマンドゾーンに足す。 */
export function holdCommandUnits(s: GameState): GameState {
  const unitIdsOfSize = (size: string) =>
    Object.values(s.definitions).filter((d) => d.type === "unit" && d.size === size && !/^TST/.test(d.id) && !((d as { effects?: unknown[] }).effects ?? []).length).map((d) => d.id);
  const extraS = unitIdsOfSize("S")[0];
  const extraM = unitIdsOfSize("M")[0];
  const players = { ...s.players };
  for (const pid of PLAYERS) {
    const p = players[pid];
    const isUnit = (c: CardInstance) => getDefinition(s.definitions, c.cardId)?.type === "unit";
    const extra = [extraM, extraS].filter((id): id is string => !!id).map((id) => mk(id));
    const command = [...p.command, ...extra.slice(0, Math.max(0, COMMAND_ZONE_MAX - p.command.length))].map((c) =>
      isUnit(c) || c.commandHeld ? { ...c, commandHeld: true, paymentHeld: true } : c,
    );
    players[pid] = { ...p, command };
  }
  return { ...s, players };
}

/** 相手（player2）は、自分のコマンドゾーンのカードを選べる手があれば選ぶ。 */
function pickOwnCommand(s: GameState, actions: GameAction[]): GameAction | undefined {
  const ids = new Set(s.players.player2.command.map((c) => c.instanceId));
  return actions.find((a) => a.type === "resolve_effect_choice" && "instanceId" in a && typeof a.instanceId === "string" && ids.has(a.instanceId));
}

function staleIn(p: PlayerState, fromCommand: Set<string>): CardInstance[] {
  const out: CardInstance[] = [];
  const visit = (c: CardInstance) => {
    if (fromCommand.has(c.instanceId) && c.paymentHeld) out.push(c);
    for (const st of c.stackedCards ?? []) visit(st);
  };
  for (const zone of ZONES) for (const c of p[zone] ?? []) visit(c);
  // コマンドゾーンのカードに重ねたカード
  for (const c of p.command) for (const st of c.stackedCards ?? []) visit(st);
  return out;
}

export type CommandHoldTally = { moved: Map<string, number>; problems: string[] };

export function commandHoldProbe(tally: CommandHoldTally, label: string): Probe {
  return {
    react: pickOwnCommand,
    afterAction: (before: GameState, after: GameState, action: GameAction) => {
      const inCommand = new Set(PLAYERS.flatMap((pid) => before.players[pid].command.filter((c) => c.commandHeld).map((c) => c.instanceId)));
      const stillInCommand = new Set(PLAYERS.flatMap((pid) => after.players[pid].command.map((c) => c.instanceId)));
      const left = new Set([...inCommand].filter((id) => !stillInCommand.has(id)));
      if (left.size === 0) return;
      for (const pid of PLAYERS) {
        const p = after.players[pid];
        for (const zone of ZONES) {
          const n = (p[zone] ?? []).filter((c) => left.has(c.instanceId)).length;
          if (n > 0) tally.moved.set(zone, (tally.moved.get(zone) ?? 0) + n);
        }
        for (const c of staleIn(p, left)) {
          if (tally.problems.length < 40) tally.problems.push(`${label} after ${action.type}: ${pid} ${c.cardId} ${c.instanceId} held=${c.commandHeld} paymentHeld=${c.paymentHeld}`);
        }
      }
    },
  };
}
