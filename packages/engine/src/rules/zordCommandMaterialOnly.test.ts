/**
 * 追加条件「自軍コマンドを1つ選び捨札にする」で選べるのは自軍コマンドゾーンのカードだけ（atwiki/page-151「自軍コマンド」）。
 * 2026-12-18 ユーザー報告「冥府神ドレイクをラッシュする時、追加条件が手札の戒律を捨てるようになってる？」（?s=QJHiM7mn）:
 * 手札のオペレーション「闇の戒律」（RS-256）が素材に選べていた。同じ追加条件を持つ全カードで、手札・パワーゾーンのカードが
 * 選べず、コマンドゾーンのカードだけが選べることを見る。
 */
import { resolveRushAdditionalCondition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { DEFS, inst, legal, powerCards, released, specState } from "../cardSpec/RS1-001-023.helpers";
import { listExtendedZordRushVariants } from "./zordExtended";

const cards = Object.values(DEFS).filter((d) => {
  const c = resolveRushAdditionalCondition(d.id, d);
  return c?.conditionId === "discard_command_card" && !c.text.startsWith("自軍ゾーンのオモテ向きのカードから");
});

describe("追加条件「自軍コマンドを捨札にする」はコマンドゾーンのカードだけ", () => {
  it("対象のカードがある（冥府神 RS-409〜RS-418 を含む）", () => {
    const ids = cards.map((d) => d.id);
    for (let n = 409; n <= 418; n++) expect(ids).toContain(`RS-${n}`);
  });

  it.each(cards.map((d) => [d.id, d.name] as const))("%s %s: 手札のオペレーション・ユニット、パワーゾーンのカードは選べず、コマンドゾーンのカードは選べる", (id) => {
    const s = specState([id, "RS-256", "RS-409"], {
      phase: "rush",
      player1: {
        hand: [inst(id, "me"), inst("RS-256", "op"), inst("RS-409", "hu")],
        command: [released("RS-409", "cm")],
        power: powerCards(12),
      },
    });
    const p = s.players.player1;
    const picked = listExtendedZordRushVariants(p, s.definitions, id, `${id}:me`).flatMap((v) => v.zordMaterialInstanceIds ?? []);
    expect(picked).toContain("RS-409:cm");
    expect(picked).not.toContain("RS-256:op");
    expect(picked).not.toContain("RS-409:hu");
    for (const pw of p.power) expect(picked).not.toContain(pw.instanceId);
  });

  it("RS-410 冥府神ドレイク: ラッシュの合法手に手札の「闇の戒律」を捨てる手が無い（?s=QJHiM7mn）", () => {
    const s = specState(["RS-410", "RS-256", "RS-409"], {
      phase: "rush",
      player1: {
        hand: [inst("RS-410", "me"), inst("RS-256", "op")],
        command: [released("RS-409", "cm")],
        power: powerCards(12),
      },
    });
    const rushes = legal(s).filter((a) => JSON.stringify(a).includes("RS-410:me"));
    expect(rushes.some((a) => JSON.stringify(a).includes("RS-409:cm"))).toBe(true);
    expect(rushes.some((a) => JSON.stringify(a).includes("RS-256:op"))).toBe(false);
  });

  it("RS-410: コマンドゾーンが空なら、手札に「闇の戒律」があってもラッシュできない", () => {
    const s = specState(["RS-410", "RS-256"], {
      phase: "rush",
      player1: { hand: [inst("RS-410", "me"), inst("RS-256", "op")], power: powerCards(12) },
    });
    expect(legal(s).some((a) => JSON.stringify(a).includes("RS-410:me"))).toBe(false);
  });
});
