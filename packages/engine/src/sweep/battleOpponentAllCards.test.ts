/**
 * 「アタックするとき、バトルの前にバトル相手のユニットを…してもよい」を持つ全カードの見張り。
 *
 * 公式Q&A（XG2-010 Q1・XG2-032 Q1・XG2-056 Q1。atwiki/page-1805・1800・1814）:
 *  - 発動の条件（DA を持つ・BP が本来の BP でない等）は、アタックした時点の相手で見る。
 *  - 使うのはバトルの前。相手が RS-018 隠流忍術でバトル相手を変えたあとに、変わったバトル相手に使う。使わずにバトルしてもよい。
 *  - 変わったバトル相手の持ち主は問わない（隠流忍術は、アタックした側のユニットも選べる）。
 * 「バトル相手」はアタックで決まっていて、効果では選ばない（ブレイカー等の「選ばれない」は効かない。atwiki/page-1944・2055・2143）。
 *
 * 2026-12-24: XG4-033・XG4-074・XG3-093 は、隠流忍術などのカウンターより先に使っていた。XG3-091 は変わったバトル相手に使えず、
 * XG2-032・XG2-056 は変わったバトル相手がアタックした側のユニットだと使えなかった。
 */
import { describe, expect, it } from "vitest";
import {
  PLAIN_VEHICLE,
  accept,
  act,
  attack,
  canSkip,
  faceDownCard,
  inst,
  ncEnter,
  p1Battle,
  powerCards,
  rcRideOff,
  releasedCat,
  resolveAll,
  sUnit,
  settle,
  skip,
  substitutes,
  useNinja,
  withStacked,
  zoneOf,
} from "../cardSpec/XG2-042-061.helpers";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { allCards } from "./allTriggers";

const PHRASE = /アタックするとき、?バトルの前に/;

/** アタックされる S ユニット（A）。どのカードの条件も満たす。 */
const A = sUnit("SPEC-A", { category: "DA", bp: 9000, features: ["獣"] });
/** 隠流忍術で代わりにバトルするユニット（B）。どのカードの条件も満たさない M ユニット。 */
const B = sUnit("SPEC-B", { category: "WB", bp: 9000, size: "M", sp: undefined });
/** アタックした側の、代わりにバトルするユニット。 */
const OWN = sUnit("SPEC-OWN", { category: "WB", bp: 9000, size: "M", sp: undefined });
const EXTRA = [A, B, OWN, PLAIN_VEHICLE];

type Opponent = { state: GameState; owner: PlayerId; id: string };
type Case = {
  name: string;
  id: string;
  /** これをアタックできる状態にする。own はアタックする側に置いておくユニット。 */
  ready: (own: CardInstance[], enemy: Partial<GameState["players"]["player2"]>) => GameState;
  /** A の代わりに使うアタックの相手（条件が A では足りないとき）。 */
  target?: (id: string) => CardInstance;
  /** 条件を満たす「選ばれない」ユニット（どちらでも満たすなら書かない）。 */
  unselectable?: string[];
  /** 効果がその相手に効いたか（使ったあと、バトルも終わった盤面）。 */
  affected: (o: Opponent) => boolean;
};

const inZone = (zone: string) => ({ state, owner, id }: Opponent) => zoneOf(state, owner, id) === zone;
/** BP の条件（XG2-056）を満たす、ユナイトベントを重ねたユニット。 */
const vented = (id: string): CardInstance => withStacked(inst(id, "a"), [inst("XG2-052", "uv"), faceDownCard("SPEC-B", "fd")]);

const CASES: Case[] = [
  { name: "気伝武人龍星王【龍星キック】", id: "XG2-010", ready: (own, enemy) => p1Battle({ battle: [inst("XG2-010", "me"), ...own] }, enemy, EXTRA), unselectable: ["XG6-041"], affected: inZone("deck") },
  { name: "デカレンジャーロボ【ジャイロワッパー】", id: "XG2-032", ready: (own, enemy) => p1Battle({ battle: [inst("XG2-032", "me"), ...own] }, enemy, EXTRA), affected: inZone("power") },
  { name: "ファイズBF【強化クリムゾンスマッシュ】", id: "XG2-056", ready: (own, enemy) => p1Battle({ battle: [inst("XG2-056", "me"), ...own] }, enemy, EXTRA), target: vented, affected: inZone("command") },
  {
    name: "ジースタッグ【パルセイバー】",
    id: "XG3-091",
    ready: (own, enemy) => settle(rcRideOff(p1Battle({ rush: [inst("XG3-091", "me"), inst("SPEC-VEHICLE", "v")], battle: own }, enemy, EXTRA), "XG3-091:me", "SPEC-VEHICLE:v")),
    affected: ({ state, id }) => state.log.some((l) => l.includes(`xg3091_pulse_saber:${id}`)),
  },
  {
    name: "ビーファイターミン【ソニックプレッシャー】",
    id: "XG3-093",
    ready: (own, enemy) => ncEnter("XG3-093:me", 0, { rush: own }, enemy, EXTRA),
    // ホールドしたかを見るので、バトルのあとも残る相手だけ。
    unselectable: ["XG6-035", "XG6-041"],
    affected: ({ state, owner, id }) => !!state.players[owner].battle.concat(state.players[owner].rush).find((c) => c.instanceId === id)?.commandHeld,
  },
  { name: "ゴーオンシルバー【フリージングダガー】（NC）", id: "XG4-033", ready: (own, enemy) => ncEnter("XG4-033:me", 2, { rush: own }, enemy, EXTRA), affected: inZone("power") },
  {
    name: "ゴーオンシルバー【フリージングダガー】（ウイング）",
    id: "XG4-033",
    ready: (own, enemy) => act(p1Battle({ rush: [inst("XG4-033", "me")], battle: own }, enemy, EXTRA), { type: "hold_for_wing", playerId: "player1", instanceId: "XG4-033:me" }),
    affected: inZone("power"),
  },
  {
    name: "仮面ライダーX【ライドルスティック】",
    id: "XG4-074",
    ready: (own, enemy) => settle(rcRideOff(p1Battle({ rush: [inst("XG4-074", "me"), inst("SPEC-VEHICLE", "v")], battle: own }, enemy, EXTRA), "XG4-074:me", "SPEC-VEHICLE:v")),
    affected: inZone("command"),
  },
];

/** アタックの相手に条件があるカードと、条件を満たさない相手。 */
const NOT_MET: Array<[string, string]> = [
  ["XG2-010", "SPEC-B"],
  ["XG2-056", "SPEC-A"],
  ["XG3-093", "SPEC-B"],
  ["XG4-033", "SPEC-B"],
  ["XG4-074", "SPEC-B"],
];

/** 文面にあるが、バトル相手を動かす・変える選択を持たないカード。 */
const NO_OPPONENT_CHOICE: Record<string, string> = {
  "RK-101": "アタックしたユニット自身の BP-3000",
  "XG1-045": "アタックした側の山札の上をオモテにする",
  "XG3-097": "アタックした側の山札の上をオモテにして、バトルする数字を決める",
};

const NINJA: Partial<GameState["players"]["player2"]> = { hand: [inst("RS-018", "c")], command: releasedCat("MA", 2), power: powerCards(5, "ep") };
const SUB = "SPEC-B:b";
const OWN_SUB = "SPEC-OWN:o";

function attacked(c: Case, opts: { ninja: boolean; target?: string }): { s: GameState; targetId: string } {
  const card = (c.target ?? ((id: string) => inst(id, "a")))(opts.target ?? "SPEC-A");
  const enemy = { battle: [card, inst("SPEC-B", "b")], ...(opts.ninja ? NINJA : { hand: [] }) };
  return { s: attack(c.ready([inst("SPEC-OWN", "o")], enemy), `${c.id}:me`, card.instanceId), targetId: card.instanceId };
}
const asked = (s: GameState, c: Case) => s.pendingEffectChoice?.sourceCardId === c.id && s.pendingEffectChoice.playerId === "player1";
const ownerOf = (s: GameState, id: string): PlayerId => ((["player1", "player2"] as const).find((p) => zoneOf(s, p, id)) ?? "player2");
const affected = (c: Case, s: GameState, id: string) => c.affected({ state: s, owner: ownerOf(s, id), id });

describe("「アタックするとき、バトルの前に」を持つ全カード", () => {
  it("一覧が、文面を持つ全カードと一致する", () => {
    const withText = allCards.filter((d) => PHRASE.test((d.text ?? "").normalize("NFKC"))).map((d) => d.id).sort();
    expect(withText).toEqual([...new Set([...CASES.map((c) => c.id), ...Object.keys(NO_OPPONENT_CHOICE)])].sort());
  });

  for (const c of CASES) {
    describe(`${c.id} ${c.name}`, () => {
      it("効果で選ばれないユニット（ブレイカー・「アタックされる以外では選ばれない」）でも、バトル相手なら使える", () => {
        for (const id of c.unselectable ?? ["XG6-035", "RK-057"]) {
          const { s, targetId } = attacked(c, { ninja: false, target: id });
          expect(asked(s, c), id).toBe(true);
          expect(affected(c, resolveAll(accept(s)), targetId), id).toBe(true);
        }
      });

      it("カウンターが無ければ、アタックした相手に使える。使わなくてもよい", () => {
        const { s, targetId } = attacked(c, { ninja: false });
        expect(asked(s, c)).toBe(true);
        expect(canSkip(s)).toBe(true);
        expect(affected(c, resolveAll(accept(s)), targetId)).toBe(true);
        expect(affected(c, resolveAll(skip(s)), targetId)).toBe(false);
      });

      it("相手のカウンターの窓が先に開き、使わなければアタックした相手に使える", () => {
        const { s, targetId } = attacked(c, { ninja: true });
        expect(s.pendingEffectChoice).toBeUndefined();
        expect(substitutes(s, "RS-018:c")).toContain(SUB);
        const after = settle(s);
        expect(asked(after, c)).toBe(true);
        expect(affected(c, resolveAll(accept(after)), targetId)).toBe(true);
      });

      for (const [who, sub] of [["相手の M ユニット", SUB], ["アタックした側のユニット", OWN_SUB]] as const) {
        it(`隠流忍術で${who}に変わったら、変わったバトル相手に使える。元の相手には何も起きない。使わずにバトルしてもよい`, () => {
          const { s, targetId } = attacked(c, { ninja: true });
          expect(substitutes(s, "RS-018:c")).toContain(sub);
          const changed = settle(useNinja(s, "RS-018:c", sub));
          expect(asked(changed, c)).toBe(true);
          const used = resolveAll(accept(changed));
          expect(affected(c, used, sub)).toBe(true);
          expect(affected(c, used, targetId)).toBe(false);
          expect(zoneOf(used, "player2", targetId)).toBe("battle");
          expect(canSkip(changed)).toBe(true);
          const skipped = resolveAll(skip(changed));
          expect(affected(c, skipped, sub)).toBe(false);
          expect(zoneOf(skipped, "player2", targetId)).toBe("battle");
          for (const done of [used, skipped]) {
            expect(done.pendingBattle).toBeUndefined();
            expect(done.activePlayer).toBe("player1");
            expect(done.phase).toBe("battle");
          }
        });
      }
    });
  }

  for (const [id, target] of NOT_MET) {
    for (const c of CASES.filter((x) => x.id === id)) {
      it(`${c.id} ${c.name}: 条件を満たさない相手にアタックしたら、隠流忍術で条件を満たす相手に変わっても使えない`, () => {
        const met = c.target?.("SPEC-A") ?? inst("SPEC-A", "a");
        const s = attack(c.ready([], { battle: [inst(target, "x"), { ...met, instanceId: "SPEC-A:met" }], ...NINJA }), `${c.id}:me`, `${target}:x`);
        const changed = settle(useNinja(s, "RS-018:c", "SPEC-A:met"));
        expect(changed.players.player2.discard.map((x) => x.cardId)).toContain("RS-018");
        expect(asked(changed, c)).toBe(false);
      });
    }
  }
});
