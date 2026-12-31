/**
 * 「このとき出したユニットの効果は発動しない」カードでバトルエリアに出したユニットの「バトルエリアに出たとき」は、ふつうに発動する（全ユニット）。
 *
 * 止まるのは「ラッシュしたとき」だけ: grnrngr/faq-card-6 RS-386 の Q「「発動しない効果」とは「これをラッシュしたとき」という条件で発動する効果を
 * 指します」、grnrngr/faq-card-1 RS-050 の Q（RS-009 でバトルエリアに直接出す）「ラッシュしたときに発動する効果に対してであると解釈してください」、
 * atwiki/page-1764 XG2-055 Q1「ラッシュしたときに発動できる効果だけが発動しません。それ以外の効果は有効です」（R-RUSH-24・R-TIME-08）。
 *
 * 2026-12-31 報告（share 3AGdxA5j）: XG5-078 で RS-090 を RK-233 に置き換えても【ハイパーライダーキック】が発動しなかった。
 *
 * 同じ盤面・同じ操作を、出すカードの文面から「効果は発動しない」を除いたとき（ふつうに効果で出したとき）と比べる。「ラッシュしたとき」を持つユニットは、
 * そのユニット自身の効果を、ラッシュエリアからバトルエリアに出したとき（「バトルエリアに出たとき」だけが働く）と比べる。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getDefinition } from "../core/catalog";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { listDslEffectsForTrigger } from "../dsl/effectLookup";
import { onRushDeclaration } from "../rules/onRushDeclaration";
import { enterBattleByEffect } from "../testing/battleEntry";
import { yieldToEventLoop } from "../testing/yieldToEventLoop";
import type { CardInstance, GameState, PendingEffectChoice, PlayerId } from "../types/game";
import { mk, ownTurnBoard } from "./effectBoard";
import { allUnitCards } from "./rushBoard";

type Opened = { s: GameState; card: CardInstance; owner: PlayerId };
type Choice = Pick<PendingEffectChoice, "sourceCardId" | "effectId" | "kind"> & Partial<PendingEffectChoice>;
type Route = { id: string; name: string; /** 「出たとき」の選択が開くはずの最少の枚数。 */ least: number; ok: (d: CardDefinition) => boolean; open: (d: CardDefinition) => Opened };

const choiceOf = (extra: Partial<PendingEffectChoice>): PendingEffectChoice =>
  ({ playerId: "player1", phasePlayerId: "player1", selectedInstanceIds: [], selectCount: 1, optional: true, ...extra }) as PendingEffectChoice;
const small = (d: CardDefinition) => d.size === "S";

/** 自軍ターンに、player1 の効果で player2 のカードを player2 のバトルエリアに出す。 */
const enemyCard = (zone: "power" | "command" | "deck", choice: Choice) => (d: CardDefinition): Opened => {
  const src = mk(choice.sourceCardId);
  const card = mk(d.id, zone === "command" ? { commandHeld: false } : zone === "power" ? { faceDown: false } : {});
  const s = ownTurnBoard("battle", { battle: [src] }, 8);
  const p2 = s.players.player2;
  const cards = zone === "command" ? [card, ...p2.command].slice(0, 5) : [card, ...p2[zone]];
  return {
    s: {
      ...s,
      players: { ...s.players, player2: { ...p2, [zone]: cards } },
      pendingEffectChoice: choiceOf({ ...choice, sourceInstanceId: src.instanceId, validInstanceIds: [card.instanceId] }),
    },
    card,
    owner: "player2",
  };
};

const ROUTES: Route[] = [
  {
    id: "XG5-078",
    name: "ファイナルフォームライド（自軍ラッシュフェイズの置き換え）",
    least: 60,
    ok: small,
    open: (d) => {
      const card = mk(d.id, { faceDown: false });
      const op = mk("XG5-078");
      const host = mk("RS-090");
      const s = ownTurnBoard("rush", { battle: [host], discard: [op] }, 11);
      const p1 = s.players.player1;
      return {
        s: {
          ...s,
          players: { ...s.players, player1: { ...p1, power: [...p1.power, card] } },
          pendingEffectChoice: choiceOf({
            sourceCardId: "XG5-078",
            sourceInstanceId: op.instanceId,
            effectId: "xg5_078_ffr_card",
            kind: "select_power",
            optional: false,
            validInstanceIds: [card.instanceId],
            xg5Meta: { target: host.instanceId },
          } as Partial<PendingEffectChoice>),
        },
        card,
        owner: "player1",
      };
    },
  },
  { id: "RK-061", name: "【一本釣り】（敵軍のパワーから）", least: 5, ok: small, open: enemyCard("power", { sourceCardId: "RK-061", effectId: "rk061_ippon_zuri", kind: "select_power" }) },
  { id: "RS-194", name: "【ビートハンマー】（敵軍のコマンドから）", least: 12, ok: () => true, open: enemyCard("command", { sourceCardId: "RS-194", effectId: "beat_hammer_deploy_enemy_command", kind: "select_command", optional: false }) },
  { id: "RS-351", name: "（敵軍のコマンドから）", least: 5, ok: small, open: enemyCard("command", { sourceCardId: "RS-351", effectId: "new_red_beet", kind: "select_command", commandAction: "battle_silent", commandFilter: "any" } as Choice) },
  { id: "XG2-049", name: "（敵軍の山札から）", least: 5, ok: small, open: enemyCard("deck", { sourceCardId: "XG2-049", effectId: "xg2_049_demons_fang", kind: "select_unit" }) },
];

/** 出すカードの文面から「（このとき出したユニットの効果は発動しない）」を除く。 */
function withoutSilentText(s: GameState, source: string): GameState {
  const def = getDefinition(s.definitions, source)!;
  const text = (def.text ?? "").normalize("NFKC").replace(/[((]?(このとき)?[、,]?出したユニットの効果は発動しない[))]?/g, "");
  if (/発動しない/.test(text) || text === (def.text ?? "").normalize("NFKC")) throw new Error(`${source} の文面を読めない: ${def.text}`);
  return { ...s, definitions: { ...s.definitions, [source]: { ...def, text } } };
}

const waiting = (s: GameState) => Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));

type Run = { s: GameState; opened: string[]; stuck: string | null };
/** 出したユニットの選択は「する」、ほかは見送って最後まで進める。 */
function settle(start: GameState, card: CardInstance): Run {
  const opened: string[] = [];
  let s = start;
  for (let i = 0; i < 80; i += 1) {
    if (!waiting(s) || s.winner) return { s, opened, stuck: null };
    const own = s.pendingEffectChoice?.sourceCardId === card.cardId;
    if (own) opened.push(s.pendingEffectChoice!.effectId);
    const actor = getActionPlayerId(s);
    const actions = getLegalActions(s).filter((a) => a.playerId === actor && !/cancel|end_phase|end_turn/.test(a.type));
    const a = actions.find((x) => /^(skip|pass|decline)/.test(x.type) !== own) ?? actions[0];
    if (!a) return { s, opened, stuck: `${s.pendingEffectChoice?.effectId ?? "選択以外の待ち"} で手が無い` };
    const r = applyAction(s, a);
    if (!r.ok) return { s, opened, stuck: `${a.type}: ${r.error}` };
    s = r.state;
  }
  return { s, opened, stuck: "終わらない" };
}

/** 選んで出す。選べないカード（バトルエリアに出られない等）は null。 */
function deploy(s: GameState, card: CardInstance): Run | null {
  const r = applyAction(s, { type: "resolve_effect_choice", playerId: "player1", instanceId: card.instanceId });
  return r.ok ? settle(r.state, card) : null;
}

/** 同じ盤面で、ラッシュエリアからバトルエリアに出す（「ラッシュしたとき」は働かない）。 */
function enterOnly({ s, card, owner }: Opened): Run {
  const zones = Object.fromEntries((["power", "command", "deck"] as const).map((z) => [z, s.players[owner][z].filter((c) => c.instanceId !== card.instanceId)]));
  const own = { ...s.players[owner], ...zones };
  const ready: GameState = { ...s, pendingEffectChoice: undefined, players: { ...s.players, [owner]: { ...own, rush: [...own.rush, { instanceId: card.instanceId, cardId: card.cardId }] } } };
  return settle(enterBattleByEffect(ready, owner, card.instanceId), card);
}

/** 「ラッシュしたとき」「ラッシュしたターン」の効果を持つ。 */
const hasOnRush = (id: string) => onRushDeclaration(id) !== "none" || listDslEffectsForTrigger(id, "on_rush").length > 0;

describe("「出したユニットの効果は発動しない」カードでバトルエリアに出しても、「バトルエリアに出たとき」は発動する（全ユニット）", () => {
  it.each(ROUTES)("$id $name", async ({ id, ok, open, least }) => {
    const bad: string[] = [];
    let fired = 0;
    let stopped = 0;
    for (const d of allUnitCards.filter(ok)) {
      await yieldToEventLoop();
      const opened = open(d);
      const { s, card } = opened;
      const label = `${d.id} ${d.name}`;
      const silent = deploy(s, card);
      if (!silent) continue;
      if (silent.stuck) bad.push(`${label}: ${silent.stuck}`);
      const lines = (r: Run) => r.s.log.slice(s.log.length);
      const plain = deploy(withoutSilentText(s, id), card)!;
      const onRush = hasOnRush(d.id);
      const want = onRush ? enterOnly(opened) : plain;
      const own = (l: string) => !onRush || (l.includes(`|${d.id}|`) && !l.includes(`|${id}|`));
      const [got, expected] = [silent, want].map((r) => [...r.opened.map((x) => `選択 ${x}`), ...lines(r).filter(own).map((l) => (onRush ? l.replace(/\|res=.*/, "") : l))].join("\n"));
      if (got !== expected) bad.push(`${label}:\n${got || "なし"}\n≠\n${expected || "なし"}`);
      else if (!onRush && JSON.stringify(silent.s.players) !== JSON.stringify(plain.s.players)) bad.push(`${label}: 盤面が違う`);
      if (onRush && lines(plain).join() !== lines(silent).join()) stopped += 1;
      // 出たことで番・フェイズ・手番のユニットが変わらない。
      if (!silent.s.winner && [silent.s.phase, silent.s.activePlayer, silent.s.turn].join() !== [s.phase, s.activePlayer, s.turn].join()) bad.push(`${label}: 番が動いた ${silent.s.phase}/${silent.s.activePlayer}`);
      if (silent.opened.length > 0) fired += 1;
    }
    if (process.env.SWEEP_SHOW) console.log(id, "選択が開いた", fired, "「ラッシュしたとき」が止まった", stopped);
    expect(bad).toEqual([]);
    // 見たつもりで何も見ていない、を防ぐ。
    expect(fired).toBeGreaterThanOrEqual(least);
  }, 300_000);
});
