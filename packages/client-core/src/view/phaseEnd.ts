// The web layouts' two phase-end buttons (2027-01-02 user's choice, 案B): 「ラッシュ終了」 and 「バトル終了」 each have a
// place, a colour and a shape of their own, so neither ever appears where the other was. Every other thing the button
// says (「チャージ終了」「進入を終える」「CPUのターン中…」) keeps the one wide button.
import { PHASE_ORDER } from "./gui";
import type { GuiView } from "../app/guiMatch";
import type { Rect } from "./layout";

export type PhaseEnd = "rush" | "battle";
export const PHASE_ENDS: readonly PhaseEnd[] = ["rush", "battle"];
export const PHASE_END_TEXT: Record<PhaseEnd, string> = { rush: "ラッシュ終了", battle: "バトル終了" };

/** The button says nothing and nothing on the board can be picked: pressing it opens the list of moves (「操作を選ぶ」). */
export function endButtonChoose(view: GuiView): boolean {
  return !view.endButton.enabled && !view.dialog && view.endButton.lines.includes("×:操作") && !view.rows.some((row) => row.tiles.some((tile) => tile.actionable));
}

/**
 * The two buttons, in the person's own rush and battle phases: `live` is the one that can be pressed, null while a
 * choice is open (both dark). Null when the one wide button is shown, and on a layout without the slots (the Vita).
 */
export function phaseEndSlots(view: GuiView): { live: PhaseEnd | null } | null {
  if (!view.geometry.endSlots || !view.turnMine) return null;
  const phase = PHASE_ORDER[view.phases.findIndex((p) => p.active)];
  if (phase !== "rush" && phase !== "battle") return null;
  if (view.endButton.endsPhase) return { live: phase };
  const blank = !view.endButton.enabled && view.endButton.lines.includes("×:操作");
  return blank && !endButtonChoose(view) ? { live: null } : null;
}

/** Where a tap presses the phase-end button: the live slot, or the whole button when it is one. */
export function endButtonTapRect(view: GuiView): Rect {
  const live = phaseEndSlots(view)?.live;
  return live ? view.geometry.endSlots![live] : view.endButton.rect;
}

/** What a press of the button does now, when it does something (「チャージ終了」…): null while it is blank or the other side's. */
function endButtonWord(view: GuiView): string | null {
  return view.endButton.enabled ? view.endButton.lines.join("") : null;
}

/** A press this soon after the button turned into 「ラッシュ終了」 / 「バトル終了」 was meant for what it said before. */
export const PHASE_END_GUARD_MS = 500;

/**
 * Holds back a press of 「ラッシュ終了」 / 「バトル終了」 right after the button said something else: the rush phase can end
 * on its own (nothing left to rush) under a finger already on its way, and the key (Space) is the same for both.
 * A choice that opened and closed in between (the button was blank) does not count as a change.
 */
export class PhaseEndGuard {
  private word: string | null = null;
  private changedAt = -Infinity;

  /** Call every frame with the view shown (null outside a match). */
  watch(view: GuiView | null, now: number): void {
    if (!view || !view.turnMine) {
      this.word = null;
      return;
    }
    const word = endButtonWord(view);
    if (word === null || word === this.word) return;
    if (this.word !== null) this.changedAt = now;
    this.word = word;
  }

  /** The press at `now` is to be ignored. */
  holds(view: GuiView, now: number): boolean {
    this.watch(view, now);
    return !!phaseEndSlots(view)?.live && now - this.changedAt < PHASE_END_GUARD_MS;
  }
}
