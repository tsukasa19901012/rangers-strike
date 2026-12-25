/**
 * ダメージを与えるカードの見張り: ダメージを受けるプレイヤーが、ウラ返すパワーを選ぶ窓（pendingDamagePayment）が開いても、ターンの持ち主が
 * 変わらない。
 *
 * この窓は、受ける側のオモテ向きのパワーが点数より多いときだけ開く。カードのテストの盤面は相手のパワーを置いていないことが多く、窓が開かない
 * ので、XG6-010 グレートタイタン【タイタンノバ】等で「相手のターン」として扱っていたのに気づけなかった（2026-12-25 報告）。
 * そこで、ダメージを受けた操作を、受ける側にオモテ向きのパワーを足した盤面でもう一度適用し、窓が開いている間と、選び終えたあとを見る。
 */
import { applyAction } from "../core/applyAction";
import { turnPlayerOf, windowOpen } from "../core/helpers";
import { getLegalActions } from "../core/legalActions";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { knownTurnOwner } from "./turnKeeper";

/** 足すカード（効果も追加条件もないユニット）。 */
const FILLER = "RS-048";
const FILLERS = 8;

const withPower = (s: GameState, playerId: PlayerId): GameState => {
  const p = s.players[playerId];
  const extra: CardInstance[] = Array.from({ length: FILLERS }, (_, i) => ({ instanceId: `damage-window~${i}`, cardId: FILLER, faceDown: false }));
  return { ...s, players: { ...s.players, [playerId]: { ...p, power: [...p.power, ...extra] } } };
};

/** 窓が開いたら onWindow を呼ぶ（どのカードで開いたかを数えるテスト用）。 */
export function damageWindowProblems(before: GameState, action: GameAction, after: GameState, onWindow?: (window: GameState) => void): string[] {
  if (after.winner || before.turn !== after.turn || before.phase === "end" || after.phase === "end" || before.pendingDamagePayment || !before.definitions[FILLER]) return [];
  const owner = knownTurnOwner(before);
  if (!owner) return [];
  const problems: string[] = [];
  for (const pid of ["player1", "player2"] as const) {
    if (after.players[pid].damage <= before.players[pid].damage) continue;
    const r = applyAction(withPower(before, pid), action);
    if (!r.ok || !r.state.pendingDamagePayment) continue;
    onWindow?.(r.state);
    const seen = turnPlayerOf(r.state);
    if (seen !== owner) problems.push(`${pid} がウラ返すパワーを選ぶ間、${owner} のターンなのに ${seen} のターンとして扱っている`);
    let s = r.state;
    for (let i = 0; i < 40 && s.pendingDamagePayment; i++) {
      const pay = getLegalActions(s).find((a) => a.type === "resolve_damage_payment");
      const paid = pay && applyAction(s, pay);
      if (!paid?.ok) return [...problems, `${pid} がウラ返すパワーを選べない`];
      s = paid.state;
    }
    if (s.winner || s.turn !== before.turn || s.phase === "end") continue;
    const now = windowOpen(s) ? turnPlayerOf(s) : s.activePlayer;
    if (now !== owner) problems.push(`${pid} がウラ返すパワーを選び終えたら、${owner} から ${now} にターンが移った`);
  }
  return problems;
}
