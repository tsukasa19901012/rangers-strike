/**
 * 効果名のない効果（※のテキスト）の「ユニット」の判定は、ビークルとして扱っているユニットのカード（ホールド状態の RK-280 ダークレイダー等）を
 * ユニットとして数えない（rules/unitNow.ts・2026-12-18 の利用者の判断）。
 *
 * 利用者の報告（2026-12-22「ダークレイダーがビークルの時、電王SFがストライクできない。」?s=CQECeDDd）と依頼
 * 「効果名のない効果に対して横展開して網羅テストを追加して」から、※のテキストに場のユニットの有無・数を見る条件があるユニットのカードを全部確かめる。
 *
 * 確かめ方（差分）: 条件に合う形（本文の特徴・大きさ）にしたホールド状態の RK-280 を、自軍・敵軍のバトルエリア・ラッシュエリアのどこかに置いた盤面と、
 * 置かない盤面とで、そのカードの BP と、合法手（バトルエリアに出る・アタック・ストライク・アタックされるか）が同じこと。
 * ビークル扱いのカードを数えてしまうと、どちらかが変わる。本文に「ビークル」があるもの（ビークルを数える条件）は除く。
 */
import { describe, expect, it } from "vitest";
import { getCardById, type CardDefinition } from "@rangers-strike/cards";
import { effectiveBp } from "../core/catalog";
import { getLegalActions } from "../core/legalActions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { deckCards, inst, st } from "../cardSpec/RK1-001-021.helpers";
import { allFieldCards } from "./effectBoard";

const COND = /(あれば|あるとき|ある間|なければ|ないとき|につき|だけなら|いれば|の数|より多い|より少ない)/;
const KEYWORD_REMINDER = /（[^）]*）/g;

function unnamedSegments(text: string): string[] {
  return (text.normalize("NFKC").match(/※[^※【]*/g) ?? []).map((s) => s.replace(KEYWORD_REMINDER, ""));
}

const targets = allFieldCards.filter((d) => {
  if (d.type !== "unit" || d.id === "RK-280" || d.id === "RK-281") return false;
  const segs = unnamedSegments(d.text ?? "").filter((s) => /ユニット/.test(s) && COND.test(s));
  return segs.length > 0 && !segs.some((s) => /ビークル/.test(s));
});

const BASE = getCardById("RK-280") as CardDefinition;

/** 本文の条件に合う形にした RK-280（特徴は本文の「」をすべて、大きさは size）。 */
function probeDef(subject: CardDefinition, size: "S" | "M" | "L"): CardDefinition {
  const text = (subject.text ?? "").normalize("NFKC");
  const features = [...new Set([...(BASE.features ?? []), ...[...text.matchAll(/特徴「([^」]+)」/g)].map((m) => m[1]!)])];
  return { ...BASE, size, features };
}

const V = "RK-280:probe";
const ZONES = [
  ["player1", "battle"],
  ["player1", "rush"],
  ["player2", "battle"],
  ["player2", "rush"],
] as const;

type Place = "own_rush" | "own_entered" | "enemy_battle";

/**
 * own_rush: そのカードが自軍ラッシュエリア（バトルエリアに出られるか）。own_entered: 自軍バトルエリアに出た直後（アタック・ストライク）。
 * enemy_battle: 敵軍バトルエリア（自軍のユニットからアタックされるか）。RK-280 は、バトルエリアでは並び順を変えないようそのカードの後ろに置く。
 */
function board(place: Place, subjectId: string, probe?: { pid: PlayerId; zone: "battle" | "rush"; def: CardDefinition }): GameState {
  const subject = inst(subjectId, "subj");
  const attacker = inst("TST-UNIT-0", "atk");
  const p1 = { deck: deckCards(5), rush: [] as CardInstance[], battle: [] as CardInstance[] };
  const p2 = { deck: deckCards(5, "e"), rush: [] as CardInstance[], battle: [] as CardInstance[] };
  if (place === "own_rush") p1.rush.push(subject);
  else if (place === "own_entered") p1.battle.push(subject);
  else {
    p2.battle.push(subject);
    p1.battle.push(attacker);
  }
  if (probe) (probe.pid === "player1" ? p1 : p2)[probe.zone].push({ instanceId: V, cardId: "RK-280", commandHeld: true });
  const s = st({ player1: p1, player2: p2 }, probe ? [probe.def] : []);
  return place === "own_entered" ? { ...s, pendingBattleEntry: { playerId: "player1", instanceId: subject.instanceId, phasePlayerId: "player1" } } : s;
}

/** 盤面の見え方（RK-280 自身が出てくる手は除く）。 */
function fingerprint(s: GameState): string[] {
  const out = getLegalActions(s).map((a) => JSON.stringify(a)).filter((j) => !j.includes(V)).sort();
  for (const pid of ["player1", "player2"] as PlayerId[]) {
    for (const c of [...s.players[pid].battle, ...s.players[pid].rush]) {
      if (c.instanceId === V) continue;
      out.push(`bp ${c.instanceId} ${effectiveBp(s, pid, c)}`);
    }
  }
  return out;
}

describe("効果名のない効果のユニットの判定は、ビークル扱いのカードを数えない", () => {
  it("対象のカードがある", () => {
    expect(targets.length).toBeGreaterThan(40);
  });
  for (const d of targets) {
    it(`${d.id} ${d.name}`, () => {
      const diffs: string[] = [];
      for (const place of ["own_rush", "own_entered", "enemy_battle"] as const) {
        const without = fingerprint(board(place, d.id));
        for (const size of ["S", "M", "L"] as const) {
          for (const [pid, zone] of ZONES) {
            // RK-280【疾風断】はビークルの間も働き、敵軍バトルエリアの S ユニットは特徴を持たない。XG6-046 は自分の「仮面ライダー」も
            // 数えるので、相手のバトルエリアに RK-280 があれば BP が下がるのが正しい（数え間違いではない）。
            if (d.id === "XG6-046" && zone === "battle" && pid !== (place === "enemy_battle" ? "player2" : "player1")) continue;
            const withV = fingerprint(board(place, d.id, { pid, zone, def: probeDef(d, size) }));
            if (JSON.stringify(withV) !== JSON.stringify(without)) {
              const added = withV.filter((x) => !without.includes(x)).slice(0, 2);
              const removed = without.filter((x) => !withV.includes(x)).slice(0, 2);
              diffs.push(`${place} ${size} ${pid}.${zone}: +${added.join(" ")} -${removed.join(" ")}`);
            }
          }
        }
      }
      expect(diffs).toEqual([]);
    });
  }
});
