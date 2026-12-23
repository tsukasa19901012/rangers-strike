/**
 * 盤面の決まりの見張り（全テスト共通）。合法手を1つ適用するたびに、前後の盤面を比べて、どのカードの効果でも
 * 守られるはずの決まりが崩れていないかを見る。カードごとのテストは見たいカードの行き先だけを確かめるので、
 * 「行き先には置かれたが元の場所にも残った」「別のカードが消えた」「相手の側に置かれた」を見落としていた。
 *
 *  - 同じカード（instanceId）が2か所に増えない（R-ZONE-*）
 *  - カードが消えない（場・ゾーン・手札・山札・捨札・除外・重ねたカード・処理待ちのどこにもない）
 *  - 相手の側に移らない（「持ち主の」）
 *  - ダメージの数とパワーゾーンのウラ向きの枚数が同じだけ動く（R-DMG-01。前から合わない盤面と、負けが決まった盤面は見ない）
 *  - コマンドゾーンが5枚を超えない（R-ZONE-08）
 *  - ウラ向きなのはパワーゾーンのダメージと重ねたカードだけ（場・手札・捨札・コマンドに、ウラ向きの印が付いたまま移らない）。
 *    2026-12-09 X の報告「なぜかバトルエリアでカードが裏向きになって、カードが見えなくなる」の見張り
 */
import type { CardInstance, GameState, PlayerId } from "../types/game";

const ZONES = ["deck", "hand", "discard", "power", "command", "rush", "battle", "operation", "exile"] as const;
type Where = { player: PlayerId; zone: string };

function collect(s: GameState): Map<string, Where[]> {
  const out = new Map<string, Where[]>();
  const add = (c: CardInstance, player: PlayerId, zone: string) => {
    const list = out.get(c.instanceId);
    if (list) list.push({ player, zone });
    else out.set(c.instanceId, [{ player, zone }]);
    for (const x of c.stackedCards ?? []) add(x, player, `${zone}/stacked`);
  };
  for (const player of ["player1", "player2"] as const) for (const zone of ZONES) for (const c of s.players[player][zone] ?? []) add(c, player, zone);
  return out;
}

export function integrityProblems(before: GameState, after: GameState): string[] {
  const out: string[] = [];
  const b = collect(before);
  const a = collect(after);
  for (const [id, places] of a) {
    if (places.length > 1 && places.length > (b.get(id)?.length ?? 1)) out.push(`${id} が2か所にある（${places.map((p) => `${p.player}.${p.zone}`).join("・")}）`);
    const was = b.get(id);
    if (was && !was.some((w) => places.some((p) => p.player === w.player))) out.push(`${id} が相手の側に移った（${was[0]!.player}.${was[0]!.zone}→${places[0]!.player}.${places[0]!.zone}）`);
  }
  let pending: string | undefined;
  for (const id of b.keys()) {
    if (a.has(id)) continue;
    // RS-325 マジチケットがコマンドを使う間だけの仮のカード（rules/magiTicketStage.ts）
    if (id.endsWith("#magi_ticket")) continue;
    // 使っている途中のオペレーション等は、処理待ちの中にある
    pending ??= JSON.stringify({ ...after, log: undefined, definitions: undefined, players: undefined });
    if (!pending.includes(`"${id}"`)) out.push(`${id} が消えた（元は ${b.get(id)!.map((p) => `${p.player}.${p.zone}`).join("・")}）`);
  }
  for (const player of ["player1", "player2"] as const) {
    const fd = (s: GameState) => s.players[player].power.filter((c) => c.faceDown).length;
    const dFd = fd(after) - fd(before);
    const dDamage = after.players[player].damage - before.players[player].damage;
    if (dFd !== dDamage && fd(before) === before.players[player].damage && !after.winner) out.push(`${player} のダメージ ${before.players[player].damage}→${after.players[player].damage} とウラ向きのパワー ${fd(before)}→${fd(after)} が合わない`);
    // 捨札をウラ向きにしてシャッフルする効果（RS-389・RS-475・XG3-049）は、もう捨札にあったカードなので数えない。
    for (const zone of ["battle", "rush", "command", "hand", "discard", "deck", "operation"] as const) {
      const was = new Set(before.players[player][zone].filter((c) => c.faceDown || zone === "discard").map((c) => c.instanceId));
      for (const c of after.players[player][zone]) if (c.faceDown && !was.has(c.instanceId)) out.push(`${c.instanceId} がウラ向きのまま ${player}.${zone} にある`);
    }
    if (after.players[player].command.length > 5 && after.players[player].command.length > before.players[player].command.length) out.push(`${player} のコマンドゾーンが${after.players[player].command.length}枚`);
  }
  return out;
}
