import { recordPlayerUpdate } from "../log/effectScope";
import type { CardInstance, GameState, PendingRush, PlayerId, PlayerState } from "../types/game";

/**
 * 1体ずつ出す効果ラッシュの途中で、ほかの選択を開けないか（出すカードや素材を選んでいる途中）。出したユニットへの反応を処理している間は開く
 * （1体への反応をすべて終えてから次を出す。R-RUSH-23・R-TIME-04）。
 */
export function effectRushBlocks(state: Pick<GameState, "pendingEffectRush">): boolean {
  return !!state.pendingEffectRush && !state.pendingEffectRush.reacting;
}

export function opponent(playerId: PlayerId): PlayerId {
  return playerId === "player1" ? "player2" : "player1";
}

/**
 * ターンプレイヤー。反応窓・選択の間は activePlayer が応答する側（守る側）に移っているので、開いている待ちの phasePlayerId を先に見る。
 * 効果の選択を開くときの phasePlayerId にはこれを使う（activePlayer を使うと、選択を閉じたときにターンが入れ替わる。2026-11-12 報告）。
 * ダメージでウラ返すパワーを選ぶ間（pendingDamagePayment）は、終わったあとに戻す側（resume）がターンプレイヤー（2026-12-25 報告:
 * XG6-010 グレートタイタン【タイタンノバ】で相手が選ぶ間、相手のターンとして扱っていた）。
 */
export function turnPlayerOf(state: Pick<GameState, "activePlayer" | "pendingStrike" | "pendingBattle" | "pendingRush" | "pendingMorph" | "pendingLeave" | "pendingRegister" | "pendingBattleEntry" | "pendingRideOffChoice" | "pendingEffectChoice" | "pendingEffectRush"> & Partial<Pick<GameState, "pendingDamagePayment" | "pendingChase" | "pendingGiantBomb">>): PlayerId {
  const damage = state.pendingDamagePayment?.resume;
  return (
    state.pendingStrike?.battlePhasePlayer ??
    state.pendingBattle?.phasePlayerId ??
    state.pendingRush?.phasePlayerId ??
    state.pendingMorph?.phasePlayerId ??
    state.pendingLeave?.phasePlayerId ??
    state.pendingRegister?.phasePlayerId ??
    state.pendingBattleEntry?.phasePlayerId ??
    state.pendingRideOffChoice?.phasePlayerId ??
    state.pendingEffectChoice?.phasePlayerId ??
    state.pendingEffectRush?.phasePlayerId ??
    (damage?.kind === "strike" ? damage.pending.battlePhasePlayer : damage?.activePlayer) ??
    state.pendingChase?.phasePlayerId ??
    state.pendingGiantBomb?.phasePlayerId ??
    state.activePlayer
  );
}

/**
 * 応答を待つ窓（pending…）が開いているか。待ち行列（配列）と、スタートフェイズの戻しの持ち主（pendingBattleToRushPhasePlayerId。文字列で、
 * 戻し終えたあとも次の操作まで残る）は窓ではない。
 */
export function windowOpen(state: GameState): boolean {
  return Object.entries(state).some(([key, v]) => key.startsWith("pending") && v != null && typeof v === "object" && !Array.isArray(v));
}

/**
 * 開いた窓の phasePlayerId と、窓がないときの activePlayer を、ターンプレイヤー turnPlayer にそろえる。
 *
 * 「バトルエリアに出たとき」の効果は、ふつう自分のターンに出たものとして作られているので、選択や窓の phasePlayerId と activePlayer が
 * 出たユニットの持ち主になる。相手のターンに出たユニット（RK-087 ゼクトマイザー等）では、そのままだと処理のあとにターンが持ち主に移って
 * しまう（2026-12-24: RS-115 ウルザード等を出すと、相手のバトルフェイズになった）。
 */
export function keepTurnPlayer(state: GameState, turnPlayer: PlayerId): GameState {
  let next = state;
  for (const key of ["pendingEffectChoice", "pendingLeave", "pendingRegister", "pendingRideOffChoice", "pendingEffectRush", "pendingMorph", "pendingRush"] as const) {
    const pending = next[key] as { phasePlayerId: PlayerId } | undefined;
    if (pending && pending.phasePlayerId !== turnPlayer) next = { ...next, [key]: { ...pending, phasePlayerId: turnPlayer } };
  }
  // ダメージの支払い等、ターンプレイヤーを書いていない窓が開いていれば、応答する側の activePlayer をそのままにする。
  return windowOpen(next) || next.activePlayer === turnPlayer ? next : { ...next, activePlayer: turnPlayer };
}

/**
 * 最後の安全網: 1つの操作の前後で、ターンの持ち主が入れ替わっていたら元に戻す（core/applyAction.ts のいちばん外側）。
 *
 * 番を書き換える処理はカードごとに200か所以上あり、1か所が間違えると相手のターンが飛ぶ・自分のターンが相手に渡る（2026-11-12・12-24・
 * 12-25 の報告）。ターンが渡るのは advancePhase だけなので、同じターンなら操作の前の持ち主、ターンが進んだら advancePhase が決めた
 * 持ち主（turnStartedBy）にそろえる。テストの見張り（core/applyAudit.ts）は直す前の状態を見るので、間違いはテストで分かる。
 */
export function restoreTurnOwner(before: GameState, after: GameState): GameState {
  const { turnStartedBy, ...rest } = after;
  const next = turnStartedBy ? (rest as GameState) : after;
  if (next.winner) return next;
  const owner = next.turn === before.turn ? turnPlayerOf(before) : turnStartedBy;
  if (!owner || turnPlayerOf(next) === owner) return next;
  // 開いている窓のターンのプレイヤーを、どの窓も持ち主にそろえる（ダメージの窓は、選び終えたあとに戻す側）。
  const windows: Record<string, object> = {};
  for (const [key, v] of Object.entries(next)) {
    if (!key.startsWith("pending") || !v || typeof v !== "object" || Array.isArray(v)) continue;
    if ("phasePlayerId" in v) windows[key] = { ...v, phasePlayerId: owner };
    if ("battlePhasePlayer" in v) windows[key] = { ...v, battlePhasePlayer: owner };
  }
  const damage = next.pendingDamagePayment;
  if (damage) {
    const resume = damage.resume.kind === "strike" ? { ...damage.resume, pending: { ...damage.resume.pending, battlePhasePlayer: owner } } : { ...damage.resume, activePlayer: owner };
    windows.pendingDamagePayment = { ...damage, resume };
  }
  return keepTurnPlayer({ ...next, ...windows } as GameState, owner);
}

/**
 * ラッシュ反応窓（pendingRush）で応答するプレイヤー（ターンプレイヤーの相手。R-CTR-01）。
 * 相手の効果で出された自軍ユニット（RS-284【スワンウィング】）には持ち主が応答する。
 */
export function rushReactorId(pending: PendingRush): PlayerId {
  return pending.reactorPlayerId ?? opponent(pending.rusherPlayerId);
}

export function updatePlayer(
  state: { players: Record<PlayerId, PlayerState> },
  playerId: PlayerId,
  player: PlayerState,
): { players: Record<PlayerId, PlayerState> } {
  // 効果の結果のログ: 書き換えたその場で、ゾーンを移ったカードを記録する（log/effectScope.ts）。
  recordPlayerUpdate(playerId, state.players[playerId], player);
  return {
    players: {
      ...state.players,
      [playerId]: player,
    },
  };
}

export function findInZone(
  player: PlayerState,
  zone: keyof Pick<PlayerState, "hand" | "power" | "command" | "rush" | "battle" | "discard" | "operation" | "deck">,
  instanceId: string,
) {
  const index = player[zone].findIndex((c) => c.instanceId === instanceId);
  if (index < 0) return null;
  return { index, card: player[zone][index]! };
}

/** Wing attacks from rush; normal attacks from battle. */
export function findBattleAttacker(
  player: PlayerState,
  attackerInstanceId: string,
): CardInstance | null {
  const found =
    findInZone(player, "battle", attackerInstanceId) ??
    findInZone(player, "rush", attackerInstanceId);
  return found?.card ?? null;
}

/**
 * ルール: R-HOLD-02・R-ZONE-04 — コマンドゾーンを離れたカードは新しいカードとして置く。ホールド（横向き）・母艦ゾードの支払いの
 * ホールド・「支払いでホールドした」印はコマンドゾーンの中だけの状態なので持ち込まない（「ホールド状態で置く」効果は、置いたあとで
 * 新しくホールドする）。2026-12-14 報告: RS-121【遺跡発掘】でホールド状態のコマンドから出したユニットがホールドのままだった。
 */
export function leaveCommandZone(card: CardInstance): CardInstance {
  if (card.commandHeld === undefined && card.mothershipHold === undefined && card.paymentHeld === undefined) return card;
  const { commandHeld: _held, mothershipHold: _mothership, paymentHeld: _payment, ...rest } = card;
  return rest;
}

export function removeAt<T>(items: T[], index: number): [T, T[]] {
  const copy = [...items];
  const [removed] = copy.splice(index, 1);
  return [removed!, copy];
}

export function drawOne(player: PlayerState): PlayerState {
  return performDeckDraws(player, 1, "top");
}

/** 山札の上または下から手札へドロー（超電子頭脳の2枚目が引けなくても敗北にしない）。 */
export function performDeckDraws(
  player: PlayerState,
  count: number,
  from: "top" | "bottom",
  superBrainDiscardSecond?: boolean,
): PlayerState {
  let next = player;
  for (let i = 0; i < count; i++) {
    if (next.deck.length === 0) {
      // 引くべきときに引けなければ敗北（公式FAQ RS-027 Q4）。超電子頭脳の2枚目は本来のドローではない。
      if (!(superBrainDiscardSecond && i === 1)) next = { ...next, deckedOut: true };
      break;
    }
    const index = from === "top" ? 0 : next.deck.length - 1;
    const [drawn, deck] = removeAt(next.deck, index);
    // 超電子頭脳の2枚目もいったん手札に入れ、どちらを残すかは呼び出し側の選択（super_brain_keep）で決める。
    // 手札に加えるカードは山札のカードそのもの（場での状態の持ち越し、ウラ向き等は持たない）。山札に戻すときに状態を落とし忘れた
    // カードがあっても、手札でウラ向きに見えたりしないようにする（X #レンストアプリ改善 の報告 2026-12-12・疾風流超忍法）。
    next = { ...next, deck, hand: [...next.hand, { instanceId: drawn.instanceId, cardId: drawn.cardId }] };
  }
  return next;
}

/**
 * 山札の上から count 枚「ひく」（手札に加えないドロー以外の「ひく」も含む）。
 * 足りなければ引けるだけ引き、引くべきときに引けなかったので敗北フラグを立てる。
 * ルール: R-START-05, R-WIN-03（ダイノガッツ RS-027 のような「ひく」だけの効果でも敗北）
 */
export function takeFromDeckTop(
  player: PlayerState,
  count: number,
): { player: PlayerState; taken: CardInstance[] } {
  const want = Math.max(0, count);
  const taken = player.deck.slice(0, want);
  const deck = player.deck.slice(taken.length);
  const short = taken.length < want;
  return {
    player: { ...player, deck, ...(short ? { deckedOut: true } : {}) },
    taken,
  };
}

export {
  canAffordPower,
  canAffordAvailablePower,
  countAvailablePower,
  countOpponentMultiCategoryCommands,
  effectivePowerCost,
  enemyPowerCostReduction,
  ENEMY_POWER_COST_MINUS_RULE,
  isMultiCategoryCommand,
  payPowerCost,
} from "./power";

/** 表向きパワーを裏向きにし、必要なら山札から裏向きパワーをドロー。 */
export function applyPlayerDamage(
  player: PlayerState,
  amount: number,
): PlayerState {
  if (amount <= 0) return player;

  let remaining = amount;
  const power = player.power.map((card) => ({ ...card }));
  let deck = [...player.deck];

  for (let i = 0; i < power.length && remaining > 0; i++) {
    const card = power[i]!;
    if (!card.faceDown) {
      power[i] = { ...card, faceDown: true };
      remaining -= 1;
    }
  }

  while (remaining > 0 && deck.length > 0) {
    const [drawn, rest] = removeAt(deck, 0);
    deck = rest;
    power.push({ ...drawn, faceDown: true });
    remaining -= 1;
  }

  return {
    ...player,
    power,
    deck,
    // ルール: R-DMG-01 ダメージはパワーゾーンのウラ向き枚数（独立カウンタとの乖離を防ぐ）
    damage: Math.max(player.damage + amount, power.filter((c) => c.faceDown).length),
  };
}

/** instanceId のカードが、いずれかのゾーン（場のユニットの下に重ねたカードを含む）に置かれているか。 */
export function isInstancePlacedAnywhere(state: Pick<GameState, "players">, instanceId: string): boolean {
  for (const player of Object.values(state.players)) {
    for (const zone of ["hand", "deck", "discard", "power", "command", "rush", "battle", "operation", "exile"] as const) {
      const cards = (player as unknown as Record<string, CardInstance[] | undefined>)[zone] ?? [];
      if (cards.some((c) => c.instanceId === instanceId)) return true;
    }
    for (const unit of [...player.rush, ...player.battle]) {
      if ((unit.stackedCards ?? []).some((c) => c.instanceId === instanceId)) return true;
    }
  }
  return false;
}
