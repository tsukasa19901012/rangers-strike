/**
 * 「撃破されて捨札になったとき」「ターンを終えるとき」「アタックするとき」の効果を全カードで試す盤面と進め方
 * （triggersAllCards.test.ts）。盤面は effectBoard.ts の enrichBoard、進め方は drive を使う。
 */
import { withDeckLookView } from "../rules/deckLook";
import type { CardDefinition } from "@rangers-strike/cards";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { applyAction } from "../core/applyAction";
import type { GameAction } from "../types/actions";
import { destroyAll } from "../rules/rm/rm1Effects";
import { enterBattleByEffect } from "../testing/battleEntry";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { drive, enrichBoard, guarded, mk, type ChoicePolicy, type DriveResult, type Probe, type Tweak } from "./effectBoard";
import { all, buildRushBoard, plainUnits, real } from "./rushBoard";
import { movesBetween, placesOf } from "./effectResult";

const other = (p: PlayerId): PlayerId => (p === "player1" ? "player2" : "player1");

/** player1 のバトルエリア（または where）にカードを置いた盤面。turn はターンプレイヤー、phase はフェイズ。 */
export function placed(unit: CardDefinition, where: "battle" | "rush", turn: PlayerId, phase: "rush" | "battle", tweak?: Tweak) {
  const b = buildRushBoard(unit, { commands: "operation", extraPower: 2 });
  const card = mk(unit.id);
  const p1 = b.players.player1;
  const s0: GameState = {
    ...b,
    activePlayer: turn,
    phase,
    players: { ...b.players, player1: { ...p1, hand: p1.hand.slice(1), [where]: [card, ...p1[where]] } },
  };
  const s = withNamedCards(enrichBoard(s0, "variety"), unit);
  return { s: tweak ? tweak(s) : s, card };
}

const norm = (x: string) => x.normalize("NFKC").replace(/\s/g, "");
/** 文面に「名前」で出てくるカード（自分以外）を、自軍の捨札と手札に 1 枚ずつ足す（「自軍捨札の「X」があれば」等の条件を満たす）。 */
function withNamedCards(s: GameState, unit: CardDefinition): GameState {
  const names = [...new Set([...(unit.text ?? "").normalize("NFKC").matchAll(/「([^」]+)」/g)].map((m) => norm(m[1]!)))];
  const defs = names
    .map((n) => all.find((d) => real(d) && d.id !== unit.id && (d.type === "unit" || d.type === "vehicle") && norm(d.name) === n))
    .filter((d): d is CardDefinition => !!d);
  if (defs.length === 0) return s;
  const p1 = s.players.player1;
  return {
    ...s,
    players: {
      ...s.players,
      player1: { ...p1, discard: [...defs.map((d) => mk(d.id)), ...p1.discard], hand: [...p1.hand, ...defs.map((d) => mk(d.id))] },
    },
  };
}

/** 文面からどちらのターンに試すか（「自軍ターン中」は自軍、それ以外は敵軍ターン）。 */
export function destroyTurn(unit: CardDefinition): PlayerId {
  const t = (unit.text ?? "").normalize("NFKC");
  return /自軍ターン中[、,]?これが撃破/.test(t) ? "player1" : "player2";
}

/** 自軍バトルエリアのこれを、相手の効果で撃破する（「これが撃破されて捨札になったとき」）。 */
export function checkDestroyed(unit: CardDefinition, policy: ChoicePolicy, turn: PlayerId = destroyTurn(unit), tweak?: Tweak, probe?: Probe): DriveResult {
  return guarded(() => {
    const { s, card } = placed(unit, "battle", turn, "rush", tweak);
    const destroyed = destroyAll(s, { playerId: "player2", phasePlayerId: turn }, "SWEEP", "sweep_destroy", [card.instanceId]);
    if (!destroyed.players.player1.discard.some((c) => c.instanceId === card.instanceId) && !destroyed.pendingEffectChoice && !hasPending(destroyed))
      return { kind: "error", why: "撃破できなかった" };
    // 撃破の処理の中で開いた効果・出た行も見るため、比べる起点は撃破の前にする
    // applyAction を通さずに撃破したので、applyAction の後処理（山札の全部を見せる。rules/deckLook.ts）をここで当てる。
    const r = drive(withDeckLookView(destroyed), undefined, card, policy, undefined, probe);
    return r.state ? { ...r, start: s } : r;
  });
}

function hasPending(s: GameState): boolean {
  return Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));
}

/**
 * バトルフェイズに、ラッシュエリアのこれを comboNumber 番目にバトルエリアに出す（ナンバーコンビネーションを成立させる）。
 * 出るまでの選択は policy で進める。出せなければ undefined。
 */
function enterAtComboNumber(unit: CardDefinition, policy: ChoicePolicy, tweak?: Tweak, probe?: Probe) {
  const { s, card } = placed(unit, "rush", "player1", "battle");
  const n = Math.max(0, ((unit as { comboNumber?: number }).comboNumber ?? 1) - 1);
  const fillers = Array.from({ length: n }, (_, i) => mk(plainUnits[i % plainUnits.length]!.id));
  const filled: GameState = { ...s, players: { ...s.players, player1: { ...s.players.player1, battle: fillers } } };
  const board = tweak ? tweak(filled) : filled;
  const first = getLegalActions(board).find(
    (a) =>
      (a.type === "move_to_battle" && a.instanceId === card.instanceId) ||
      (a.type === "initiate_command_payment" && a.sourceInstanceId === card.instanceId),
  );
  if (!first) return { board, card, entered: undefined };
  const entered = drive(board, first, card, policy, undefined, probe);
  return { board, card, entered };
}

/**
 * 自軍バトルフェイズに、ラッシュエリアのこれをナンバーコンビネーションが成立する順番でバトルエリアに出す（NC の効果）。
 * tweak は前に並べるユニットを置いた後の盤面に当てる（バトルエリアの並びを変えると NC が成立しないので、足すのはラッシュエリアか敵軍に）。
 */
export function checkNumberCombo(unit: CardDefinition, policy: ChoicePolicy, tweak?: Tweak, probe?: Probe): DriveResult {
  return guarded(() => enterAtComboNumber(unit, policy, tweak, probe).entered ?? { kind: "not-offered" });
}

/**
 * これを自軍のラッシュエリアかバトルエリア（where）に置いて、自軍バトルフェイズを終える（「自分がターンを終えるとき」）。
 * バトルエリアは、ナンバーコンビネーションが成立する順番で出してから終える。
 */
export function checkTurnEnd(unit: CardDefinition, policy: ChoicePolicy, where: "battle" | "rush", tweak?: Tweak, probe?: Probe): DriveResult {
  return guarded(() => {
    let start: GameState;
    let card: CardInstance;
    if (where === "battle") {
      const e = enterAtComboNumber(unit, policy, tweak);
      if (!e.entered) return { kind: "not-offered" };
      if (e.entered.kind === "error" || !e.entered.state) return e.entered;
      start = e.entered.state;
      card = e.card;
    } else {
      ({ s: start, card } = placed(unit, "rush", "player1", "battle", tweak));
    }
    const first = getLegalActions(start).find((a) => a.type === "end_phase" && a.playerId === "player1");
    return first ? drive(start, first, card, policy, undefined, probe) : { kind: "not-offered" };
  });
}

/**
 * 自軍バトルフェイズに、これをナンバーコンビネーションが成立する順番で出し、出たときの「アタック」で敵軍ユニットに
 * アタックする（「これがアタックするとき」）。出るまでの選択（出たときの効果等）は policy で進める。
 */
export function checkAttack(unit: CardDefinition, policy: ChoicePolicy, tweak?: Tweak, probe?: Probe): DriveResult {
  return guarded(() => {
    const { s, card } = placed(unit, "rush", "player1", "battle");
    const n = Math.max(0, ((unit as { comboNumber?: number }).comboNumber ?? 1) - 1);
    const fillers = Array.from({ length: n }, (_, i) => mk(plainUnits[i % plainUnits.length]!.id));
    let st: GameState = { ...s, players: { ...s.players, player1: { ...s.players.player1, battle: fillers } } };
    if (tweak) st = tweak(st);
    const isAttack = (a: GameAction) => a.type === "battle" && a.attackerInstanceId === card.instanceId;
    const enter = getLegalActions(st).find(
      (a) =>
        (a.type === "move_to_battle" && a.instanceId === card.instanceId) ||
        (a.type === "initiate_command_payment" && a.sourceInstanceId === card.instanceId),
    );
    if (!enter) return { kind: "not-offered" };
    // 出てからアタックの手が出るまで、相手は見送り・自分は先頭（または見送り）で進める
    let next: GameAction | undefined = enter;
    for (let step = 0; step < 40 && next; step++) {
      const r = applyAction(st, next);
      if (!r.ok) return { kind: "error", why: `${next.type} refused: ${r.error}` };
      st = r.state!;
      const actions = getLegalActions(st);
      const attack = actions.find(isAttack);
      if (attack) return drive(st, attack, card, policy, undefined, probe);
      const actor = getActionPlayerId(st);
      const mine = actions.filter((a) => a.playerId === actor && a.type !== "end_phase");
      next =
        actor === "player2"
          ? (mine.find((a) => /^(pass|skip|decline)/.test(a.type)) ?? mine[0])
          : (mine.find((a) => /^(resolve|confirm)_/.test(a.type)) ?? mine.find((a) => /^(skip|pass)_/.test(a.type) && a.type !== "pass_battle_entry"));
    }
    return { kind: "not-offered" };
  });
}
/**
 * drive の結果を、始めた盤面より後に足されたログだけで見直す（アタックやバトルエリアに出た行は一般の行なので数えない）。
 * drive は盤面全体のログを見るため、出してからアタック・ターンを終える等では、出たときの行を効果の行と取り違える。
 */
const GENERIC_LOG = /^player\d\|(rush|move_to_battle|pass_battle_entry|end_phase|battle|number_combo|zord_setup_pending|command_payment_pending|enter_battle)\b/;
export function relogged(r: DriveResult, cardId: string): DriveResult {
  if (r.kind !== "logged" && r.kind !== "no-target") return r;
  if (!r.state || !r.start) return r;
  const lines = r.state.log.slice(r.start.log.length).filter((l) => l.includes(`|${cardId}|`) && !GENERIC_LOG.test(l));
  const kind = lines.some((l) => /no_target/.test(l)) ? "no-target" : lines.length > 0 ? "logged" : "silent";
  return { ...r, kind };
}
export { other };

/** 盤面の動き（カードの id によらない形。どちらの何ゾーンから何ゾーンへ・ホールド・ダメージ）。 */
export function movementSignature(r: DriveResult, cardInstanceId: string): string {
  if (!r.state || !r.start) return "";
  const moves = movesBetween(r.start, r.state, new Set([cardInstanceId]))
    .map((m) => `${m.from?.owner ?? "-"}:${m.from?.zone ?? "-"}${m.from?.held ? "H" : ""}>${m.to?.owner ?? "-"}:${m.to?.zone ?? "-"}${m.to?.held ? "H" : ""}`)
    .sort();
  const self = placesOf(r.state).get(cardInstanceId);
  const dmg = (["player1", "player2"] as const).map((p) => (r.state!.players[p] as { damage?: unknown }).damage ?? "").join("/");
  return `${self?.owner}:${self?.zone}${self?.held ? "H" : ""}|${dmg}|${moves.join(",")}`;
}

/**
 * 効果で、ラッシュエリアのこれを turn のターンのバトルフェイズにバトルエリアに出す（相手の効果などで出された場合）。
 * 「自軍ターン中、これがバトルエリアに出たとき」は、turn が敵軍（player2）なら発動しないはず。
 */
export function checkEnteredByEffect(unit: CardDefinition, policy: ChoicePolicy, turn: PlayerId, tweak?: Tweak, probe?: Probe): DriveResult {
  return guarded(() => {
    const { s, card } = placed(unit, "rush", turn, "battle", tweak);
    const entered = enterBattleByEffect(s, "player1", card.instanceId);
    const r = drive(entered, undefined, card, policy, undefined, probe);
    return r.state ? { ...r, start: s } : r;
  });
}
