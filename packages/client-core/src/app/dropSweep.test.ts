// 横展開ガード（2026-11-29、ダイタンケンをラッシュエリアへドラッグすると「そこへは動かせません」になった件）:
// カードのメニューに出る「カードを動かす」操作は、そのカードの行き先へドラッグしても始まること。
// 実カードのデッキで対戦を進め、出てきた合法手をすべて調べる。新しい種類の手が増えたら、
// ドラッグでどこに落とすか（または落とさない操作か）をここで決めないと失敗する。
import { describe, expect, it } from "vitest";
import { AppController } from "./controller";
import { input } from "../input/actions";
import { testPlatform } from "../testing/engine";
import { SHARE_VERSION } from "./share";
import * as engine from "@rangers-strike/engine";
import type { GameAction, GameState } from "@rangers-strike/engine";
import { dropOnCard, dropOnZone } from "./guiMatch";
import { actionSubjectId } from "../view/gui";

const HUMAN = "player1";
const CPU = "player2";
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

function zoneOf(state: GameState, id: string): { player: string; zone: string } | null {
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

function mulberry(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("drag and drop covers every move that moves a card (sweep over real-card games)", () => {
  it("each such move starts when its card is dropped where it goes", { timeout: 300_000 }, async () => {
    const missing = new Map<string, string>();
    const undecided = new Map<string, string>();
    const seenTypes = new Set<string>();
    for (let game = 0; game < 24; game++) {
      const rng = mulberry(7000 + game);
      let state = engine.createFullPromotedGame({ rng });
      for (let step = 0; step < 1500 && !state.winner; step++) {
        const actions = engine.getLegalActions(state);
        if (actions.length === 0) break;
        for (const action of actions) {
          if (action.playerId !== HUMAN) continue;
          const subject = actionSubjectId(action);
          const at = subject ? zoneOf(state, subject) : null;
          if (!subject || !at || at.player !== HUMAN || !(DRAGGABLE as readonly string[]).includes(at.zone)) continue;
          seenTypes.add(action.type);
          const drops = expectedDrops(state, action);
          if (!drops) {
            const kind = action.type === "initiate_command_payment" ? `${action.type}:${action.kind}` : action.type;
            if (!NOT_DROPPED.has(action.type) && !WINDOW_MOVES.test(action.type) && action.type !== "initiate_command_payment") undecided.set(kind, JSON.stringify(action));
            continue;
          }
          if (!drops.some((to) => dropOnCard(action, to, subject) || dropOnZone(action, to.zone))) {
            const kind = action.type === "initiate_command_payment" ? `${action.type}:${action.kind}` : action.type;
            missing.set(`${kind} from ${at.zone}`, JSON.stringify(action));
          }
        }
        const pick = rng() < 0.4 ? actions[Math.floor(rng() * actions.length)]! : (engine.pickCpuAction(state, undefined, 1) ?? actions[0]!);
        const result = engine.applyAction(state, pick) as unknown as { state?: GameState } & GameState;
        state = result.state ?? result;
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(Object.fromEntries(missing)).toEqual({});
    expect(Object.fromEntries(undecided)).toEqual({});
    // The games reach the drag moves this guards.
    for (const type of ["initiate_command_payment", "begin_zord_setup", "self_rush_from_zone", "move_to_battle", "mount_ride", "battle", "strike", "hold_for_wing", "charge_power", "charge_command"]) {
      expect(seenTypes, type).toContain(type);
    }
  });
});

/** A battle phase of the human where a ウイング unit in the rush area can hold to attack (from real-card games). */
function wingBoard(): { state: GameState; wing: string; defender: string } {
  for (let game = 0; game < 40; game++) {
    const rng = mulberry(9100 + game);
    let state = engine.createFullPromotedGame({ rng });
    for (let step = 0; step < 1500 && !state.winner; step++) {
      const actions = engine.getLegalActions(state);
      if (actions.length === 0) break;
      const hold = actions.find((a) => a.type === "hold_for_wing" && a.playerId === HUMAN);
      if (hold && hold.type === "hold_for_wing" && state.activePlayer === HUMAN) {
        const after = engine.applyAction(state, hold) as unknown as { state?: GameState } & GameState;
        const next = after.state ?? after;
        const attack = engine.getLegalActions(next).find((a) => a.type === "battle" && a.attackerInstanceId === hold.instanceId);
        if (attack && attack.type === "battle") return { state, wing: hold.instanceId, defender: attack.defenderInstanceId };
      }
      const pick = rng() < 0.4 ? actions[Math.floor(rng() * actions.length)]! : (engine.pickCpuAction(state, undefined, 1) ?? actions[0]!);
      const result = engine.applyAction(state, pick) as unknown as { state?: GameState } & GameState;
      state = result.state ?? result;
    }
  }
  throw new Error("no wing board");
}

describe("dropping a ウイング unit on an enemy unit", () => {
  it("holds it for the wing and attacks that unit", { timeout: 120_000 }, () => {
    const { state, wing, defender } = wingBoard();
    const app = new AppController({ platform: testPlatform(), viewport: { width: 480, height: 272 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
    app.dispatch(input.select(3, true));
    const { definitions: _d, ...rest } = state;
    app.startSharedMatch({ v: SHARE_VERSION, cpuLevel: 1, state: rest });
    const at = zoneOf(app.session!.state, defender)!;
    app.dropCard(wing, { instanceId: defender, zone: `${at.player}:${at.zone}` });
    const log = app.session!.state.log.join("\n");
    expect(log).toContain(`hold_for_wing|${wing}`);
    const wingCard = state.players[HUMAN].rush.find((c) => c.instanceId === wing)!.cardId;
    const tail = app.session!.state.log.slice(app.session!.state.log.indexOf(`player1|hold_for_wing|${wing}`));
    expect(tail.some((line) => line.startsWith(`player1|battle|${wingCard}|`))).toBe(true);
  });
});
