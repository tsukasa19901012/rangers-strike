/**
 * 「ホールド状態のカードがバトルエリアに出たとき」の網羅テスト（wakeUpEntryAllUnits・commandOpReofferAllUnits・selfHoldNeedsReleased）の
 * 盤面づくりと進め方。どちらの席でも同じ盤面を組める（seat の側が自分）。
 */
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { settleUnitSizes } from "../rules/sizeSync";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId, PlayerState } from "../types/game";
import { all, base, plainUnits, real } from "./rushBoard";

export { all, real };
export const WAKE = "RK-239";
export const SEATS: PlayerId[] = ["player1", "player2"];
export const sUnits = all.filter((d) => real(d) && d.type === "unit" && d.size === "S");
export const units = all.filter((d) => real(d) && d.type === "unit");
export const plain = (i: number) => plainUnits[i]!.id;

export const card = (cardId: string, instanceId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId, cardId, ...extra });
export const held = (h: boolean): Partial<CardInstance> => (h ? { commandHeld: true } : {});

const other = (p: PlayerId): PlayerId => (p === "player1" ? "player2" : "player1");

export type Side = Partial<Pick<PlayerState, "hand" | "rush" | "battle" | "command" | "power" | "operation" | "discard" | "deck">>;

/**
 * seat のターンの盤面（active を渡せばそのプレイヤーのターン）。書かなかったゾーンは空、パワーは 6 枚、山札は 20 枚。
 * 条件で変わるサイズは合わせ終わった盤面にする（対戦中は1手ごとに合っている。XG6-053 アークは、ラッシュエリアにいる時点で L ユニット）。
 */
export function boardOf(seat: PlayerId, own: Side, enemy: Side, options: { phase?: GameState["phase"]; enemyTurn?: boolean } = {}): GameState {
  const side = (id: PlayerId, tag: string, z: Side): PlayerState => ({
    ...base.players[id],
    hand: [],
    rush: [],
    battle: [],
    command: [],
    power: [0, 1, 2, 3, 4, 5].map((i) => card(plain(i), `${tag}p${i}`, { faceDown: false })),
    operation: [],
    discard: [],
    exile: [],
    deck: base.players[id].deck.slice(0, 20),
    hasChargedThisTurn: true,
    ...z,
  });
  return settleUnitSizes({
    ...base,
    turn: 5,
    phase: options.phase ?? "battle",
    activePlayer: options.enemyTurn ? other(seat) : seat,
    log: [],
    players: { [seat]: side(seat, "m", own), [other(seat)]: side(other(seat), "e", enemy) } as GameState["players"],
  });
}

export function step(s: GameState, a: GameAction): GameState {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${JSON.stringify(a)}: ${r.error}`);
  return r.state!;
}

/** 条件に合う手を打ち、コマンドの支払いがあれば avoid で始まるもの以外で払う。手が無ければ null。 */
export function play(s: GameState, match: (a: GameAction) => boolean, avoid?: string): GameState | null {
  const action = getLegalActions(s).find(match);
  if (!action) return null;
  let next = step(s, action);
  for (let i = 0; i < 6 && next.pendingCommandPayment; i++) {
    const pay = getLegalActions(next).find((a) => a.type === "resolve_command_payment" && !(avoid && JSON.stringify(a).includes(`"${avoid}`)));
    if (!pay) return null;
    next = step(next, pay);
  }
  return next;
}

/** instanceId のユニットを（コマンドを払ってでも）バトルエリアに出す。vehicle を渡せばそれにライドして出る。 */
export function enterBattle(s: GameState, instanceId: string, options: { vehicle?: string; avoid?: string } = {}): GameState | null {
  const { vehicle, avoid } = options;
  return play(
    s,
    (a) =>
      vehicle
        ? (a.type === "mount_ride" && a.riderInstanceId === instanceId && a.vehicleInstanceId === vehicle) ||
          (a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === instanceId && a.vehicleInstanceId === vehicle)
        : (a.type === "move_to_battle" && a.instanceId === instanceId) ||
          (a.type === "initiate_command_payment" && a.kind === "battle_entry" && a.sourceInstanceId === instanceId && !a.vehicleInstanceId),
    avoid,
  );
}

export const isWake = (p: PendingEffectChoice) => p.sourceCardId === WAKE;
export const answers = (s: GameState) => getLegalActions(s).filter((a) => /_effect_choice$/.test(a.type) && !/^cancel/.test(a.type));
export const skipOf = (s: GameState) => answers(s).find((a) => a.type === "skip_effect_choice");
export const idOf = (a: GameAction) => (a as { instanceId?: string }).instanceId;

const interrupted = (s: GameState) => !!(s.pendingDamagePayment || s.pendingLeave || s.pendingRegister || s.pendingRideOffChoice);
/** 選択でない割り込み（ダメージの支払い・ライドオフするか等）を先頭の手で進める。 */
function passInterrupt(s: GameState): GameState | null {
  const legal = getLegalActions(s);
  const a = legal.find((x) => x.type === "resolve_ride_off_choice" || /^(pass|decline|skip)/.test(x.type)) ?? legal[0];
  return a ? step(s, a) : null;
}
/** 次の選択が開くまで割り込みを進める。 */
export function toNextChoice(s: GameState): GameState {
  let next = s;
  for (let i = 0; i < 20 && !next.pendingEffectChoice && interrupted(next); i++) next = passInterrupt(next) ?? next;
  return next;
}

/** 開いた選択に answer で答え、割り込みは先頭の手で進める。選択が無くなるまで（最大 max 回。超えたら例外 = 終わらない）。 */
export function settle(s: GameState, answer: (s: GameState, p: PendingEffectChoice) => GameAction | undefined, max = 80): { state: GameState; opened: PendingEffectChoice[] } {
  const opened: PendingEffectChoice[] = [];
  let next = s;
  for (let i = 0; ; i++) {
    const p = next.pendingEffectChoice;
    if (!p && !interrupted(next)) return { state: next, opened };
    if (i >= max) throw new Error(`選択が終わらない: ${opened.slice(-6).map((x) => x.effectId).join(" → ")}`);
    if (!p) {
      const passed = passInterrupt(next);
      if (!passed) return { state: next, opened };
      next = passed;
      continue;
    }
    opened.push(p);
    const a = answer(next, p) ?? answers(next)[0];
    if (!a) return { state: next, opened };
    next = step(next, a);
  }
}

/** 使ったウエイクアップ！等を除いた、両者の場とゾーンの中身（ホールド・ウラ向きも）。 */
export function signature(s: GameState, ignore: (instanceId: string) => boolean = () => false): string {
  const zones = ["battle", "rush", "command", "power", "hand", "discard", "operation", "exile"] as const;
  return SEATS.map((id) =>
    zones
      .map((z) => (s.players[id][z] ?? []).filter((c) => !ignore(c.instanceId)).map((c) => `${c.instanceId}${c.commandHeld ? "H" : ""}${c.faceDown ? "D" : ""}`).join(","))
      .join("|"),
  ).join(" // ");
}
