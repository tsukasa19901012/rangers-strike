/**
 * ウイングで撃破したとき／ウイングで撃破されたときの全量テスト（要望 2026-12-16）。
 * 「撃破したときの効果とウイングを持つカードに対して全量テストを追加して。
 *  同様に撃破されたときにのユニットに対してウイングで撃破したケースも全量テストに追加して。」
 *
 * ウイングはラッシュエリアからアタックするだけで、撃破は撃破（R-KW-WING）。ロケットブースター（XG4-031）等でどの S ユニットもウイングを得られるので、
 * 本文に「撃破した」「撃破され」を持つすべてのユニットについて、バトルエリアからアタックしたときとウイングでアタックしたときの結果が同じになることを確かめる。
 * 比べるのは、両者の場・手札・捨札・パワーゾーン・除外・山札・ダメージ、開いた選択（自動で解決したあと）、勝敗。アタックしたユニットの位置とウイングのホールドは比べない。
 */
import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { DEFS, deckCards, inst, resolveAll, st, sUnit, tryAct } from "./RS9-670-690.helpers";

const TEXT = (d: CardDefinition): string => (d as { text?: string }).text ?? "";
const UNITS = Object.values(DEFS).filter((d) => d.type === "unit" && !d.id.startsWith("SPEC-") && !d.id.startsWith("TST-"));
const DESTROYERS = UNITS.filter((d) => /撃破し(た|て)/.test(TEXT(d))).map((d) => d.id).sort();
const DESTROYED = UNITS.filter((d) => /撃破され/.test(TEXT(d))).map((d) => d.id).sort();

/** 撃破される側（本文なし）。BP・SP・サイズの条件を持つ効果が発動するよう、いくつか用意する。 */
const TARGETS = [
  sUnit("SPEC-WT500", { bp: 500, sp: undefined, powerCost: 2 } as never),
  sUnit("SPEC-WT1500", { bp: 1500, sp: 1, powerCost: 3 } as never),
  sUnit("SPEC-WTSP3", { bp: 1000, sp: 3, powerCost: 4 } as never),
  sUnit("SPEC-WTL", { bp: 1000, sp: 1, powerCost: 4, size: "L" } as never),
  sUnit("SPEC-WT4000", { bp: 4000, sp: 2, powerCost: 5 } as never),
];
const NEIGHBOR = sUnit("SPEC-WTN", { bp: 1000, sp: undefined, powerCost: 1 } as never);
/** 撃破されたときの全量テストでアタックするユニット（本文なし、BP30000）。 */
const STRIKER = sUnit("SPEC-WATK", { bp: 30000, sp: 1, powerCost: 3 } as never);

const withWing = (d: CardDefinition): CardDefinition =>
  ({ ...d, keywords: [...((d as { keywords?: string[] }).keywords ?? []), "wing"] }) as CardDefinition;

/** 本文が「ウイングでアタックするとき」だけ変わる効果（バトルエリアからのアタックと結果が違うのが正しい）。 */
const WING_ONLY: Record<string, string> = {
  "XG1-003": "【新飛羽返し】「この効果はこれがウイングでアタックするときはナンバーに関係なく発動する」",
  "XG7-025": "【正義のツバサ】ウイングでアタックしたときだけ隣り合う S ユニットを撃破できる",
};

/** ウイングはホールドしてアタックするので、ホールド状態で変わる本文を持つカードは結果が違うのが正しい。 */
const HELD_DIFFERS: Record<string, string> = {
  "XG4-046": "※これはホールド状態のときBP-3000される（ウイングでアタックするとホールド状態なので BP-3000 で比べる）",
};

/**
 * ホールド状態の間ビークルとして扱うカード。ウイングはホールドしてアタックするので、ホールドした時点でビークルになり、アタックできない
 * （ビークルはアタックできない。2026-12-17 X の報告 ?s=QCTkqg4U で、ホールド中のダークレイダーがアタックできていたのを直した）。
 */
const HELD_IS_VEHICLE: Record<string, string> = {
  "XG2-082": "※これは、自軍エリアでホールド状態かライドされている間、Lビークルとして扱う。",
};

/** 撃破される側の本文が、ウイングでのアタック（ホールド）そのものを止めるカード。 */
const BLOCKS_WING: Record<string, string> = {
  "XG5-025": "【上空からの牽制】リリース状態の敵軍ユニットは、自分自身のターン中、ホールドすることができない",
};

function snapshot(s: GameState): unknown {
  const zones = (pid: PlayerId, skipField: boolean) => {
    const p = s.players[pid] as unknown as Record<string, CardInstance[] | number | undefined>;
    const out: Record<string, unknown> = { damage: p.damage };
    for (const z of ["hand", "discard", "power", "exile", "deck", "operation", ...(skipField ? [] : ["rush", "battle", "command"])]) {
      out[z] = ((p[z] as CardInstance[] | undefined) ?? []).map((c) => `${c.instanceId}${c.faceDown ? "(裏)" : ""}`).sort();
    }
    return out;
  };
  const ch = s.pendingEffectChoice;
  return {
    player1: zones("player1", true),
    player2: zones("player2", false),
    choice: ch ? { source: ch.sourceCardId, effect: ch.effectId, ids: [...(ch.validInstanceIds ?? [])].sort() } : null,
    winner: s.winner ?? null,
  };
}

type Outcome = { state?: GameState; error?: string };

/** player1 の attackerId が、player2 のバトルエリア中央の defenderId にアタックする（ウイングならラッシュエリアから）。 */
function fight(attackerId: string, defenderId: string, wing: boolean, extra: CardDefinition[]): Outcome {
  const attacker = inst(attackerId, "atk");
  const defender = inst(defenderId, "def");
  let s = st(
    {
      phase: "battle",
      turn: 3,
      player1: { [wing ? "rush" : "battle"]: [attacker], deck: deckCards(5) },
      player2: { battle: [inst("SPEC-WTN", "n0"), defender, inst("SPEC-WTN", "n1")], deck: deckCards(5, "e") },
    } as never,
    extra,
  );
  try {
    if (wing) {
      const held = tryAct(s, { type: "hold_for_wing", playerId: "player1", instanceId: attacker.instanceId });
      if (!held.ok) return { error: `ウイング: ${held.error}` };
      s = held.state;
    }
    const r = tryAct(s, { type: "battle", playerId: "player1", attackerInstanceId: attacker.instanceId, defenderInstanceId: defender.instanceId });
    if (!r.ok) return { error: `アタック: ${r.error}` };
    return { state: resolveAll(r.state) };
  } catch (e) {
    return { error: String(e) };
  }
}

function compare(attackerId: string, defenderId: string, extra: CardDefinition[]): { battle: Outcome; wing: Outcome } {
  return { battle: fight(attackerId, defenderId, false, extra), wing: fight(attackerId, defenderId, true, extra) };
}

describe("「撃破した」効果を持つユニットがウイングでアタックしても、バトルエリアからのアタックと同じ結果になる（全量）", () => {
  it("対象のカードがある", () => {
    expect(DESTROYERS.length).toBeGreaterThan(100);
    expect(DESTROYERS).toContain("RS-685");
    expect(DESTROYERS).toContain("XG7-037");
  });

  for (const id of DESTROYERS) {
    it(`${id}（出典: ${id} 本文・R-KW-WING ウイングはラッシュエリアからアタックする）`, () => {
      const extra = [...TARGETS, NEIGHBOR, withWing(DEFS[id]!)];
      for (const target of TARGETS) {
        const { battle, wing } = compare(id, target.id, extra);
        // アタックできないカード（本文の制限）は、どちらでもアタックできない。
        if (battle.error) {
          expect(wing.error, `${target.id}: バトルエリアからはアタックできない（${battle.error}）`).toBeDefined();
          continue;
        }
        if (HELD_IS_VEHICLE[id]) {
          expect(wing.error, `${target.id}: ホールドするとビークルなのでウイングでアタックできない（${HELD_IS_VEHICLE[id]}）`).toBeDefined();
          continue;
        }
        expect(wing.error, `${target.id}`).toBeUndefined();
        if (WING_ONLY[id] || HELD_DIFFERS[id]) continue;
        expect(snapshot(wing.state!), `${target.id} を撃破`).toEqual(snapshot(battle.state!));
      }
    });
  }

  for (const [id, why] of Object.entries(WING_ONLY)) {
    it(`${id}: ウイングのときだけ働く効果は、ウイングでアタックしたときに追加で撃破する（出典: ${why}）`, () => {
      const extra = [...TARGETS, NEIGHBOR, withWing(DEFS[id]!)];
      const { battle, wing } = compare(id, "SPEC-WTN", extra);
      expect(wing.state!.players.player2.discard.length).toBeGreaterThan(battle.state!.players.player2.discard.length);
    });
  }

  it("XG4-046 腑破十臓: ウイングでアタックするとホールド状態なので BP-3000 され、BP4000 のユニットには負ける（出典: XG4-046 本文「※これはホールド状態のときBP-3000される」）", () => {
    const extra = [...TARGETS, NEIGHBOR, withWing(DEFS["XG4-046"]!)];
    const { battle, wing } = compare("XG4-046", "SPEC-WT4000", extra);
    expect(battle.state!.players.player2.discard.map((c) => c.instanceId)).toContain("SPEC-WT4000:def");
    expect(wing.state!.players.player1.discard.map((c) => c.instanceId)).toContain("XG4-046:atk");
  });
});

describe("「撃破され」効果を持つユニットをウイングで撃破しても、バトルエリアからのアタックで撃破したのと同じ結果になる（全量）", () => {
  it("対象のカードがある", () => {
    expect(DESTROYED.length).toBeGreaterThan(200);
  });

  for (const id of DESTROYED) {
    it(`${id}（出典: ${id} 本文・R-KW-WING）`, () => {
      const extra = [STRIKER, NEIGHBOR, withWing(STRIKER)];
      const { battle, wing } = compare("SPEC-WATK", id, extra);
      if (battle.error) {
        expect(wing.error, `バトルエリアからはアタックできない（${battle.error}）`).toBeDefined();
        return;
      }
      if (BLOCKS_WING[id]) {
        expect(wing.error, BLOCKS_WING[id]).toBeDefined();
        return;
      }
      expect(wing.error).toBeUndefined();
      expect(snapshot(wing.state!)).toEqual(snapshot(battle.state!));
    });
  }
});
