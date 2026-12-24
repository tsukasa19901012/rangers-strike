/**
 * 相手にカードを見ないで1枚選ばせる効果は、何が選ばれたかを見せる（利用者の報告 2026-12-24 シーロンの光「相手が選んだカードが何か
 * わからないから、通知するようして、ログに書いて」と「残り4枚も直して」）。
 *
 * - 捨札をウラ向きにしてシャッフルし、相手に選ばせてからオモテにする: 選ぶ間はウラ向き、選んだカードは両プレイヤーに見せる
 * - 手札を相手に見せずに選ばせる: 選ばれたカードは持ち主だけに見せ、選んだ相手には画面・ログのどちらにも出さない
 *
 * 対象のカードは本文の文言で集めるので、同じ書き方のカードが増えたらここで分かる。
 */
import { describe, expect, it } from "vitest";
import { pickCpuAction } from "../ai/level1";
import { applyAction } from "../core/applyAction";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { opponent } from "../core/helpers";
import { formatGameLog } from "../log/formatLog";
import { lastRevealFor, revealNotices } from "../rules/revealNotice";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { createIdAliasTable, redactNewLogLines, viewFor, visibleInstanceIds } from "../view/viewFor";
import { all, real } from "./rushBoard";
import { mk, ownTurnBoard } from "./effectBoard";

const text = (d: { text?: string }) => (d.text ?? "").normalize("NFKC");
const DISCARD_PICK = /捨札(にある[^。]*)?を?、?すべてウラ向きにしてシャッフル[\s\S]*相手に[^。]*1枚選ばせ/;
const SECRET_HAND_PICK = /手札を相手に見せずに1枚選ばせ/;

const unitOf = (test: (d: (typeof all)[number]) => boolean) => all.find((d) => real(d) && d.type === "unit" && test(d))!.id;
const S_UNIT = (c: string) => unitOf((d) => d.size === "S" && [d.category].flat().join() === c && Number(d.powerCost) >= 1 && Number(d.powerCost) <= 3 && !(d.features ?? []).includes("ミラーライダー"));
const PERMANENT = all.find((d) => real(d) && d.type === "operation" && text(d).startsWith("※常駐"))!.id;

/** 使う側（me）の盤面。カードごとに、効果を使えるところまで置く。 */
function boardOf(cardId: string, me: PlayerId): GameState {
  const phase = cardId === "RS-389" || cardId === "RS-475" ? "battle" : "rush";
  const own: Partial<GameState["players"]["player1"]> = { hand: [], rush: [], battle: [], command: [], operation: [], discard: [], deck: Array.from({ length: 8 }, () => mk(S_UNIT("ET"))) };
  if (cardId === "RS-389") Object.assign(own, { rush: [mk(cardId)], battle: [mk(S_UNIT("ET")), mk(S_UNIT("ET"))], discard: [mk(S_UNIT("WB")), mk(PERMANENT), mk(S_UNIT("MA"))] });
  if (cardId === "RS-475") Object.assign(own, { rush: [mk(cardId)], discard: [mk(S_UNIT("WB")), mk(PERMANENT), mk(S_UNIT("MA"))] });
  if (cardId === "XG3-049") Object.assign(own, { hand: [mk(cardId)], command: [mk(S_UNIT("WB"), { commandHeld: false })], discard: [mk(cardId), mk(S_UNIT("WB")), mk(PERMANENT), mk(S_UNIT("MA"))] });
  if (cardId === "RS-183") Object.assign(own, { hand: [mk(cardId), mk("RS-001"), mk("RS-124"), mk("XG6-019")], command: [mk(S_UNIT("MA"), { commandHeld: false })] });
  const s = ownTurnBoard(phase, own, 10);
  const enemy = { ...s.players.player2, hand: [mk("RS-002"), mk("RS-003"), mk("RS-013")], battle: [mk(S_UNIT("DA"))], rush: [], command: [], operation: [], discard: [], deck: Array.from({ length: 8 }, () => mk(S_UNIT("DA"))) };
  const mine = { ...s.players.player1, ...own };
  const seat = (p: GameState["players"]["player1"], id: PlayerId) => ({ ...p, id });
  return { ...s, activePlayer: me, players: me === "player1" ? { player1: seat(mine, "player1"), player2: seat(enemy, "player2") } : { player1: seat(enemy, "player1"), player2: seat(mine, "player2") } };
}

const must = (s: GameState, a: GameAction): GameState => {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state;
};

/** カードを使い、`until` になるまで先頭の手で進める。各手の前後を渡す。 */
function play(cardId: string, me: PlayerId, until: (s: GameState) => boolean, step: (before: GameState, after: GameState) => void = () => {}): GameState {
  let s = boardOf(cardId, me);
  const used = (a: GameAction) => ["move_to_battle", "initiate_command_payment"].includes(a.type) && JSON.stringify(a).includes(`"${cardId}~`);
  for (let i = 0; i < 24 && !until(s); i++) {
    const legal = getLegalActions(s);
    const a = i === 0 ? legal.find(used) : s.pendingEffectChoice || s.pendingCommandPayment ? (legal.find((x) => /^(resolve_|confirm_effect)/.test(x.type)) ?? legal[0]) : undefined;
    if (!a) break;
    const next = must(s, a);
    step(s, next);
    s = next;
  }
  return s;
}
const cardAt = (s: GameState, id: string): CardInstance => Object.values(s.players).flatMap((p) => [...p.discard, ...p.hand, ...p.deck]).find((c) => c.instanceId === id)!;
const labelsFor = (viewer: PlayerId) => ({ [viewer]: "あなた", [opponent(viewer)]: "相手" }) as Record<PlayerId, string>;
const nameOf = (s: GameState, id: string) => s.definitions[cardAt(s, id).cardId]!.name;

describe("相手に見ないで1枚選ばせる効果は、何が選ばれたかを見せる", () => {
  it("本文から集めた対象のカード", () => {
    const ids = (re: RegExp) => all.filter((d) => real(d) && re.test(text(d))).map((d) => d.id).sort();
    expect(ids(DISCARD_PICK)).toEqual(["RS-389", "RS-475", "XG3-049"]);
    expect(ids(SECRET_HAND_PICK)).toEqual(["RS-183"]);
  });

  for (const cardId of ["RS-389", "RS-475", "XG3-049"]) {
    for (const me of ["player1", "player2"] as const) {
      const you = opponent(me);
      const picking = () => play(cardId, me, (s) => s.pendingEffectChoice?.playerId === you);

      it(`${cardId}（${me} が使う）: 選ぶ間はウラ向きで、どちらのプレイヤーにも中身が見えない`, () => {
        const s = picking();
        const ids = s.pendingEffectChoice!.validInstanceIds;
        expect(ids).toHaveLength(3);
        for (const id of ids) expect(cardAt(s, id).faceDown).toBe(true);
        for (const viewer of ["player1", "player2"] as const) {
          let n = 0;
          const view = viewFor(s, viewer, { aliases: createIdAliasTable(), newAliasBody: () => `t${n++}` });
          expect(view.state.players[me].discard.filter((c) => c.faceDown).map((c) => c.cardId)).toEqual(["?", "?", "?"]);
        }
        // ストレンジベントはウラ向きにしない。
        if (cardId === "XG3-049") expect(s.players[me].discard.filter((c) => !c.faceDown).every((c) => c.cardId === cardId)).toBe(true);
      });

      it(`${cardId}（${me} が使う）: 選んだカードを両プレイヤーに見せてログに書き、捨札はすべてオモテに戻る`, () => {
        for (const index of [0, 1, 2]) {
          const s = picking();
          const id = s.pendingEffectChoice!.validInstanceIds[index]!;
          const after = must(s, { type: "resolve_effect_choice", playerId: you, instanceId: id });
          expect(after.lastReveal).toMatchObject({ playerId: you, ownerId: me, sourceCardId: cardId, from: "discard" });
          expect(after.lastReveal!.onlyFor).toBeUndefined();
          const inHand = after.players[me].hand.some((c) => c.instanceId === id);
          expect(after.lastReveal!.cards).toEqual([{ instanceId: id, cardId: cardAt(s, id).cardId, destination: inHand ? "hand" : "stay" }]);
          expect(after.players[me].discard.every((c) => !c.faceDown)).toBe(true);
          for (const viewer of ["player1", "player2"] as const) {
            const lines = redactNewLogLines(s, after, viewer).map((l) => formatGameLog(l, s.definitions, labelsFor(viewer)));
            const [picker, owner] = viewer === you ? ["あなた", "相手"] : ["相手", "あなた"];
            expect(lines.some((l) => l.startsWith(`${picker}が`) && l.includes(`${owner}の捨札から「${nameOf(s, id)}」を選んだ`))).toBe(true);
          }
        }
      });

      it(`${cardId}（${me} が使う）: CPU は中身を見ずに選ぶ（捨札の中身を入れ替えても同じ場所を選ぶ）`, () => {
        const s = picking();
        const at = (state: GameState) => {
          const a = pickCpuAction(state, you, { enableSearch: true, maxCandidates: 8 });
          return a?.type === "resolve_effect_choice" ? state.pendingEffectChoice!.validInstanceIds.indexOf(a.instanceId) : -1;
        };
        const ids = s.pendingEffectChoice!.validInstanceIds;
        const cardIds = ids.map((id) => cardAt(s, id).cardId);
        for (const shift of [0, 1, 2]) {
          const swapped = { ...s, players: { ...s.players, [me]: { ...s.players[me], discard: s.players[me].discard.map((c) => (ids.includes(c.instanceId) ? { ...c, cardId: cardIds[(ids.indexOf(c.instanceId) + shift) % 3]! } : c)) } } };
          expect(at(swapped)).toBe(0);
        }
      });
    }
  }

  it("RS-389: 手札に加わる S ユニットは「手札に加えた」と書き、ほかは書かない", () => {
    for (const index of [0, 1, 2]) {
      const s = play("RS-389", "player1", (x) => x.pendingEffectChoice?.playerId === "player2");
      const id = s.pendingEffectChoice!.validInstanceIds[index]!;
      const after = must(s, { type: "resolve_effect_choice", playerId: "player2", instanceId: id });
      const isUnit = s.definitions[cardAt(s, id).cardId]!.type === "unit";
      const line = after.log.slice(s.log.length).map((l) => formatGameLog(l, s.definitions)).find((l) => l.includes("を選んだ"))!;
      expect(line.endsWith("手札に加えた")).toBe(isUnit);
    }
  });

  for (const me of ["player1", "player2"] as const) {
    it(`RS-183（${me} が使う）: 選ばれて山札の上に戻ったカードは、持ち主だけに画面とログで見せる`, () => {
      const seen: PlayerId[] = [];
      play("RS-183", me, () => false, (before, after) => {
        for (const notice of revealNotices(after).filter((n) => n.seq > (before.lastReveal?.seq ?? 0))) {
          const owner = notice.ownerId;
          const other = opponent(owner);
          seen.push(owner);
          expect(notice).toMatchObject({ playerId: other, onlyFor: owner, sourceCardId: "RS-183", from: "hand" });
          // 記録のカードは、戻した順に山札の上に積まれている。
          expect(notice.cards).toHaveLength(3);
          expect(after.players[owner].deck.slice(0, 3).map((c) => c.instanceId).reverse()).toEqual(notice.cards.map((c) => c.instanceId));
          expect(notice.cards.every((c) => c.destination === "deck_top")).toBe(true);

          expect(lastRevealFor(after, owner)?.seq).toBe(notice.seq);
          expect(revealNotices({ lastReveal: lastRevealFor(after, other) }).some((n) => n.seq === notice.seq)).toBe(false);
          const hidden = visibleInstanceIds(after, other);
          expect(notice.cards.some((c) => hidden.has(c.instanceId))).toBe(false);

          const linesOf = (viewer: PlayerId) => redactNewLogLines(before, after, viewer).map((l) => formatGameLog(l, after.definitions, labelsFor(viewer)));
          const names = notice.cards.map((c) => after.definitions[c.cardId]!.name);
          for (const name of names) expect(linesOf(owner)).toContain(`相手が「黒子ロボの記憶操作」であなたの手札から「${name}」を選んだ → 山札の上に戻した`);
          expect(linesOf(other).filter((l) => l === "あなたが「黒子ロボの記憶操作」で相手の手札から1枚選んだ → 山札の上に戻した")).toHaveLength(3);
          for (const name of names) expect(linesOf(other).join("\n")).not.toContain(name);
          // CPU 戦（伏せ字を通さないログ）でも、相手のカードの名前は出さない。
          const raw = after.log.slice(before.log.length).map((l) => formatGameLog(l, after.definitions, labelsFor(other))).join("\n");
          for (const name of names) expect(raw).not.toContain(name);
        }
      });
      expect(seen).toEqual([me, opponent(me)]);
    });
  }

  it("RS-183: コマンドをホールドするか選ぶ間があれば、戻した1枚ずつ見せる。引いた行は戻した行より前に書く", () => {
    let s = boardOf("RS-183", "player1");
    const me = s.players.player1;
    s = { ...s, players: { ...s.players, player1: { ...me, command: [...me.command, mk(S_UNIT("DA"), { commandHeld: false })] } } };
    const go = (a: GameAction | undefined) => (s = must(s, a!));
    go(getLegalActions(s).find((a) => a.type === "initiate_command_payment" && a.sourceInstanceId.startsWith("RS-183")));
    if (s.pendingCommandPayment) go(getLegalActions(s).find((a) => a.type === "resolve_command_payment" && a.commandInstanceIds[0] === me.command[0]!.instanceId));
    go({ type: "resolve_effect_choice", playerId: "player1", instanceId: "draw" });
    go({ type: "skip_effect_choice", playerId: "player1" });
    expect(s.pendingEffectChoice?.kind).toBe("select_command");
    expect(s.lastReveal).toBeUndefined();
    go({ type: "skip_effect_choice", playerId: "player1" });
    expect(s.lastReveal).toMatchObject({ seq: 1, onlyFor: "player1" });
    expect(s.lastReveal!.cards).toHaveLength(1);
    expect(getActionPlayerId(s)).toBe("player1");

    play("RS-183", "player1", () => false, (before, after) => {
      const added = after.log.slice(before.log.length);
      const back = added.findIndex((l) => l.includes("kuroko_memory:return"));
      if (back >= 0) expect(added.findIndex((l) => l.includes("kuroko_memory:draw"))).toBeLessThan(back);
      if (back >= 0) expect(added.filter((l) => l.includes("kuroko_memory:"))).toHaveLength(4);
    });
  });
});
