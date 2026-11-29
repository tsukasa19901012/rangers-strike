// The turn-change cut-in (「CPUのターン」 / 「あなたのターン」): a band across the middle of the screen for a moment
// whenever the turn passes, so a turn that the assist or the auto end finished is not missed (2026-11-29).
import type { GameState, PlayerId } from "../engineApi";
import { HUMAN } from "../engineApi";
import { turnPlayer } from "../view/gui";

/** How long the band shows (60 frames a second): slides in, holds, slides out. */
export const TURN_CUT_IN_FRAMES = 96;

export type TurnCutInView = {
  /** 「CPUのターン」 / 「あなたのターン」 */
  title: string;
  /** 「ターン6　あなたのターンは終わりました」 */
  sub: string;
  /** The person's own turn (blue) or the other side's (red). */
  mine: boolean;
  /** Frames shown so far, of `frames`. */
  frame: number;
  frames: number;
};

export class TurnCutIn {
  private shownKey: string | null = null;
  private current: TurnCutInView | null = null;

  /** A new match: its first turn gets a cut-in too. */
  reset(): void {
    this.shownKey = null;
    this.current = null;
  }

  /**
   * Call once per frame. `hold`: the moves before the change are still being played back, so the cut-in waits
   * for them (the CPU's last moves are seen before 「あなたのターン」). Returns true while the cut-in shows.
   */
  frame(state: GameState, labels: Readonly<Record<PlayerId, string>>, hold: boolean): boolean {
    if (this.current) {
      this.current = this.current.frame + 1 >= this.current.frames ? null : { ...this.current, frame: this.current.frame + 1 };
      return !!this.current;
    }
    if (state.winner || hold) return false;
    const player = turnPlayer(state);
    const key = `${state.turn}:${player}`;
    if (key === this.shownKey) return false;
    this.shownKey = key;
    const mine = player === HUMAN;
    const other: PlayerId = mine ? "player2" : "player1";
    const ended = state.turn > 1 ? `${labels[other] ?? other}のターンは終わりました` : "対戦開始";
    this.current = { title: `${labels[player] ?? player}のターン`, sub: `ターン${state.turn}　${ended}`, mine, frame: 0, frames: TURN_CUT_IN_FRAMES };
    return true;
  }

  view(): TurnCutInView | null {
    return this.current;
  }
}
