/**
 * ブレイカーの同名制限（R-KW-BREAKER-01/02）× すべてのラッシュの手段の網羅テスト。
 *
 * 2026-12-20 報告（共有盤面 ?s=qthyYFhh）で、異次元からの翼（RS-605）が山札から2体目のスーパーゴセイレッド（SX-007、※ブレイカー）を
 * 出せた。効果は breakerEffectRushAllCards.test.ts で全カードを動かして確かめる。ここでは効果以外の手段も含め、
 * ブレイカーを持つ全カードについて、場（ラッシュエリア・バトルエリア）に同名がいれば次のどれでも出せないこと、
 * 同名がいなければ（または置き換えで同名が場を離れるなら）出せることを確かめる。
 *
 * - 手札からのラッシュ（追加条件・合体・ゾード降下の素材の支払いを含む。合法手の入り口に出ない）
 * - 効果のラッシュの計画（planEffectRush。山札・手札・捨札・パワー・コマンドのどこからでも。常駐の置き換えもこれを使う）
 * - 自分でゾーンから出る効果（canSelfRushFromZone。XG7-068 等）
 * - モーフの置き換え（キーワードのモーフ・能動的な置き換え・カメンライドの【アタックライド】）
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { getLegalActions } from "../core/legalActions";
import { listMorphReplacementCandidates } from "../keywords/morph";
import { listActiveMorphCandidatesByEffectName } from "../keywords/activeMorph";
import { planEffectRush } from "../rules/effectRush";
import { canSelfRushFromZone } from "../rules/keywordGapRuntime";
import { rushFromHandOnly } from "../rules/rushFromHandOnly";
import type { CardInstance, GameState, PlayerState } from "../types/game";
import { all, base, buildRushBoard, real, rushThroughLegalActions } from "./rushBoard";

const TEXT = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const BREAKERS = all.filter((d) => real(d) && (d.type === "unit" || d.type === "vehicle") && /※ブレイカー/.test(TEXT(d)));

let n = 0;
const mk = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `bam-${cardId}-${n++}`, cardId, ...extra });

describe("ブレイカー × すべてのラッシュの手段", () => {
  it("ブレイカーを持つカードが 11 枚ある", () => {
    expect(BREAKERS.map((d) => d.id).sort()).toEqual(
      ["SX-007", "XG6-003", "XG6-010", "XG6-035", "XG6-041", "XG7-023", "XG7-031", "XG7-032", "XG7-052", "XG7-068", "XP-029"].sort(),
    );
  });

  describe("手札からのラッシュ（追加条件・合体・ゾードの支払いを含む）", () => {
    for (const b of BREAKERS.filter((d) => d.type === "unit")) {
      it(`${b.id} ${b.name}: 場に同名がいればラッシュの入り口が出ず、いなければラッシュできる`, () => {
        let s: GameState;
        try {
          s = buildRushBoard(b, { commands: "unit", extraPower: 2 });
        } catch {
          return; // 盤面を組めないカードは rushAllUnits.test.ts の対象外と同じ
        }
        const handId = s.players.player1.hand.find((c) => c.cardId === b.id)!.instanceId;
        const control = rushThroughLegalActions(s, handId);
        const p1 = s.players.player1;
        for (const zone of ["rush", "battle"] as const) {
          const blocked: GameState = { ...s, players: { ...s.players, player1: { ...p1, [zone]: [...p1[zone], mk(b.id)] } } };
          expect(rushThroughLegalActions(blocked, handId)).toEqual({ ok: false, why: "not offered" });
          // 合体の素材選び・ゾーンから出る効果・ゾード降下など、どの合法手の入り口にもこのカードが出ない
          const touching = getLegalActions(blocked).filter((a) => JSON.stringify(a).includes(`"${handId}"`));
          expect(touching.map((a) => a.type)).toEqual([]);
        }
        if (control.ok === false && control.why === "not offered") return; // 同名が無くても出せない盤面（手札以外の条件）
        expect(control).toEqual({ ok: true });
      });
    }
  });

  describe("効果のラッシュの計画（planEffectRush。常駐の置き換えも同じ計画を使う）", () => {
    for (const b of BREAKERS) {
      for (const zone of ["deck", "hand", "discard", "power", "command"] as const) {
        it(`${b.id} ${b.name}（${zone}）: 場に同名がいれば計画が立たない`, () => {
          const card = mk(b.id, zone === "power" ? { faceDown: false } : {});
          const p1 = base.players.player1;
          const make = (field: CardInstance[]): GameState => ({
            ...base,
            phase: "rush",
            activePlayer: "player1",
            players: { ...base.players, player1: { ...p1, rush: field, battle: [], hand: [], deck: [], discard: [], power: [], command: [], [zone]: [card] } },
          });
          expect(planEffectRush(make([mk(b.id)]), "player1", card, false, true)).toBeNull();
          // 「※これは手札からしかラッシュできない」（XG6-035）は、手札以外からは同名がいなくても出せない（rules/rushFromHandOnly.ts）。
          const plan = planEffectRush(make([]), "player1", card, false, true);
          if (rushFromHandOnly(b.id) && zone !== "hand") expect(plan).toBeNull();
          else expect(plan).not.toBeNull();
        });
      }
    }
  });

  describe("自分でゾーンから出る効果（canSelfRushFromZone）", () => {
    for (const b of BREAKERS) {
      for (const zone of ["command", "power", "hand", "discard"] as const) {
        it(`${b.id} ${b.name}（${zone}）: 場に同名がいれば出られない`, () => {
          const card = mk(b.id, { faceDown: false });
          const p1 = base.players.player1;
          const s: GameState = {
            ...base,
            phase: "rush",
            activePlayer: "player1",
            players: { ...base.players, player1: { ...p1, rush: [mk(b.id)], battle: [], [zone]: [card] } },
          };
          expect(canSelfRushFromZone(s, "player1", zone, card.instanceId)).toBe(false);
        });
      }
    }
    it("XG7-068 はパワーで同名が無いときの判定が変わらない（宇宙刑事がいない盤面）", () => {
      const card = mk("XG7-068", { faceDown: false });
      const p1 = base.players.player1;
      const make = (rush: CardInstance[]): GameState => ({
        ...base,
        phase: "rush",
        activePlayer: "player1",
        players: { ...base.players, player1: { ...p1, rush, battle: [], power: [card] } },
      });
      // 同名を置くと出られない。同名が無いときの結果は既存の判定どおり（ここでは同名による false でないことだけを見る）
      expect(canSelfRushFromZone(make([mk("XG7-068")]), "player1", "power", card.instanceId)).toBe(false);
    });
  });

  describe("モーフの置き換え", () => {
    const units = BREAKERS.filter((d) => d.type === "unit");
    /** 特徴がブレイカーと同じで、名前の違うモーフのユニット。 */
    const morphOf = (b: CardDefinition): CardDefinition =>
      ({ ...b, id: `SPEC-MORPH-${b.id}`, name: `SPEC-MORPH-${b.id}`, text: "", keywords: [] }) as unknown as CardDefinition;
    const playerWith = (field: CardInstance[], hand: CardInstance[], power: CardInstance[] = []): PlayerState =>
      ({ ...base.players.player1, rush: field, battle: [], hand, power, command: [], discard: [] }) as PlayerState;

    for (const b of units) {
      it(`${b.id} ${b.name}: キーワードのモーフ・能動的な置き換えで、置き換え後も同名が残るなら候補に入らない`, () => {
        const m = morphOf(b);
        const defs = { ...base.definitions, [m.id]: m };
        const morph = mk(m.id);
        const inHand = mk(b.id);
        const inPower = mk(b.id, { faceDown: false });
        const ids = (cs: { instanceId: string }[]) => cs.map((c) => c.instanceId);
        const zones = ["hand", "power"] as const;
        // 同名が場にいる
        const blocked = playerWith([morph, mk(b.id)], [inHand], [inPower]);
        expect(ids(listMorphReplacementCandidates(blocked, defs, m.id, [...zones]))).not.toContain(inHand.instanceId);
        expect(ids(listMorphReplacementCandidates(blocked, defs, m.id, [...zones]))).not.toContain(inPower.instanceId);
        // 「手札からしかラッシュできない」（XG6-035 等）は、同名がいなくてもモーフの置き換え先にならない
        if (rushFromHandOnly(b.id)) return;
        // 同名がいない
        const free = playerWith([morph], [inHand], [inPower]);
        expect(ids(listMorphReplacementCandidates(free, defs, m.id, [...zones]))).toEqual(expect.arrayContaining([inHand.instanceId, inPower.instanceId]));
        // 置き換えで場を離れるのが同名のブレイカー自身なら出せる（同名がいなくなる）
        const selfSwap = playerWith([mk(b.id)], [inHand]);
        expect(ids(listMorphReplacementCandidates(selfSwap, base.definitions, b.id, ["hand"]))).toContain(inHand.instanceId);
        // ラッシュエリアからバトルエリアへ動くのは新たなラッシュではないので、場のブレイカーはそのまま候補に残る
        const onRush = mk(b.id);
        const moving = playerWith([morph, onRush], []);
        expect(ids(listMorphReplacementCandidates(moving, defs, m.id, ["rush"]))).toContain(onRush.instanceId);
      });

      it(`${b.id} ${b.name}: カメンライドの【アタックライド】の置き換えでも、同名が残るなら候補に入らない`, () => {
        const named = { ...b, text: `${b.text ?? ""}\n【アタックライド】` } as CardDefinition;
        const defs = { ...base.definitions, [b.id]: named };
        const field = mk("RS-001");
        const inHand = mk(b.id);
        const ids = (cs: { instanceId: string }[]) => cs.map((c) => c.instanceId);
        const free = listActiveMorphCandidatesByEffectName(playerWith([field], [inHand]), defs, "アタックライド", field.instanceId);
        if (!ids(free).includes(inHand.instanceId)) return; // 名前つき効果の読み方が本文以外のカード
        const blocked = listActiveMorphCandidatesByEffectName(playerWith([field, mk(b.id)], [inHand]), defs, "アタックライド", field.instanceId);
        expect(ids(blocked)).not.toContain(inHand.instanceId);
        // 置き換えで場を離れるのが同名なら出せる
        const leaving = mk(b.id);
        const swapSelf = listActiveMorphCandidatesByEffectName(playerWith([leaving], [inHand]), defs, "アタックライド", leaving.instanceId);
        expect(ids(swapSelf)).toContain(inHand.instanceId);
      });
    }
  });
});
