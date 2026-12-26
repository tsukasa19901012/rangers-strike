// Test-only: 効果の選択に、両者がそれぞれ自分の分だけを答えるカード（RK-146・RK-238・RK-259・XG5-024）で、player1 が答える窓の盤面を作る。
// 実カードだけを使うので、そのまま共有盤面にもできる。
import { applyAction, getLegalActions, type GameAction, type GameState } from "@rangers-strike/engine";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import { createTestState, inst } from "../../../engine/src/testing/fixtures";

type Card = GameState["players"]["player1"]["deck"][number];
type Setup = Parameters<typeof createTestState>[0];

const cards = (ids: string[], tag: string): Card[] => ids.map((id, i) => inst(id, `${tag}${i}`));

function board(setup: NonNullable<Setup>): GameState {
  const s = createTestState({
    turn: 7,
    ...setup,
    player1: { deck: cards(["XG5-011", "RS-186", "XG5-011", "RS-099", "XG5-011"], "d"), ...setup.player1 },
    player2: { deck: cards(["RS-099", "RS-186", "XG5-011", "XG5-011", "RS-099"], "e"), ...setup.player2 },
  });
  const definitions: GameState["definitions"] = {};
  for (const player of Object.values(s.players)) {
    for (const zone of Object.values(player)) {
      if (!Array.isArray(zone)) continue;
      for (const c of zone as Card[]) if (c?.cardId) definitions[c.cardId] ??= getFullPlayableCardById(c.cardId) as never;
    }
  }
  return { ...s, definitions };
}

/** 条件に合う手を1つ進める。 */
function act(s: GameState, want: (a: GameAction) => boolean): GameState {
  const action = getLegalActions(s).find(want);
  if (!action) throw new Error(`no action: ${getLegalActions(s).map((a) => a.type).join(",")}`);
  const r = applyAction(s, action);
  if (!r.ok) throw new Error(r.error);
  return r.state!;
}

/** 反応の窓をすべて見送り、効果の選択が開くまで進める。 */
function untilChoice(s: GameState): GameState {
  let next = s;
  for (let i = 0; i < 12 && !next.pendingEffectChoice; i++) next = act(next, (a) => a.type.startsWith("pass_"));
  return next;
}

/** 相手がデネブをラッシュした。 */
export function denebBoard(): GameState {
  let s = board({
    activePlayer: "player2",
    phase: "rush",
    player2: { hand: cards(["RK-146"], "h"), power: cards(["RS-099", "RS-099"], "p"), command: cards(["RS-186"], "c") },
  });
  s = act(s, (a) => a.type === "initiate_command_payment");
  for (let i = 0; i < 4 && s.pendingCommandPayment; i++) s = act(s, (a) => /command_payment/.test(a.type) && !a.type.startsWith("cancel"));
  return untilChoice(s);
}

/** キャッスルドランが相手の場にあり、自分の仮面ライダーが相手のユニットを撃破した。 */
export function castleDoranBoard(): GameState {
  const s = board({
    activePlayer: "player1",
    phase: "battle",
    player1: { battle: cards(["XG1-041"], "b") },
    player2: { battle: cards(["XG5-011"], "b"), rush: cards(["RK-238"], "r") },
  });
  return untilChoice(act(s, (a) => a.type === "battle"));
}

/** 相手のジェネラルシャドウが、必要パワー2のカードをオモテにした。 */
export function generalShadowBoard(): GameState {
  const s = board({ activePlayer: "player2", phase: "battle", player2: { rush: cards(["RK-259"], "r") } });
  return untilChoice(act(s, (a) => a.type === "move_to_battle"));
}

/** 相手のボウケンピンクが4番目に出て、相手は自分の分を置いた（command = 自分のコマンドゾーンの枚数）。 */
export function boukenPinkBoard(command = 0): GameState {
  const s = board({
    activePlayer: "player2",
    phase: "battle",
    player1: { command: cards(Array.from({ length: command }, () => "RS-186"), "c") },
    player2: { battle: cards(["XG5-011", "XG5-011", "XG5-011"], "b"), rush: cards(["XG5-024"], "r") },
  });
  return act(untilChoice(act(s, (a) => a.type === "move_to_battle")), (a) => a.type === "confirm_effect_choice");
}
