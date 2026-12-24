/** 選択の後ろで待つ選択が消えないかの見張り（resumeChoiceAllCards.test.ts・allTriggersGuardsSuite.ts）。 */
import { appendResumeChoice } from "../../rules/pendingChoices";
import type { PendingEffectChoice } from "../../types/game";
import type { DriveResult, Probe } from "../effectBoard";

const PROBE_ID = "PROBE-WAITING";
const probeChoice: PendingEffectChoice = {
  playerId: "player1",
  phasePlayerId: "player1",
  effectId: "rs558_key_holder_wish",
  sourceCardId: "RS-558",
  sourceInstanceId: PROBE_ID,
  kind: "optional_deck_draw",
  validInstanceIds: ["draw"],
  selectedInstanceIds: [],
  optional: true,
};
export const waitingChoiceProbe = (): Probe => ({
  inject: (s) => (s.pendingEffectChoice ? { ...s, pendingEffectChoice: appendResumeChoice(s.pendingEffectChoice, probeChoice) } : s),
  isProbe: (c) => c.sourceInstanceId === PROBE_ID,
});

/** 見張り役を積んだのに一度も開かずに終わった（エラーで止まったものは effectsAllCards.test.ts の担当なので数えない）。 */
export const waitingChoiceDropped = (o: DriveResult, p: Probe) => o.kind !== "error" && !!p.injected && !p.seen;
