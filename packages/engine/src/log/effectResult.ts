import type { CardDefinition } from "@rangers-strike/cards";
import { effectiveBp, unitSizeOf } from "../core/catalog";
import { deckShuffledSince } from "../core/deckShuffle";
import { activeSearchCache } from "../core/searchCache";
import { unitFeatures } from "../rules/addedFeatures";
import { revealNotices } from "../rules/revealNotice";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerId } from "../types/game";
import { isNoteworthyResolveEffectChoice } from "./effectChoiceNotice";

/**
 * 効果の選択（resolve_effect_choice・confirm_effect_choice）で、解決の前後に盤面がどう変わったか（処理の結果）を、その選択の行の
 * 後ろに `|res=…` として書く。formatGameLog が「あなたの「赤射」の効果 → 「X」の特徴に「レッド」を追加」のような文にする。
 *
 * 1枚ずつ文言を書かずに済むよう、結果は盤面の差分から作る: カードの移動（どこからどこへ）、重ねた、コマンドのホールド・リリース、
 * ダメージ、BP・SP の変化、特徴の追加、山札のシャッフル。項目は `;` 区切り、各項目は `,` 区切り（カードは instanceId で書く。
 * 対人戦の相手のログでは view/viewFor.ts redactNewLogLines が見えないカードを「?」にする）。
 *
 * 新しい行は足さない（ログの行数を数える処理がある: rules/simultaneousEffects.ts 等）。CPU の探索の中では何もしない。
 */
export const EFFECT_RESULT_PREFIX = "res=";

type Zone = "deck" | "hand" | "discard" | "power" | "command" | "rush" | "battle" | "operation" | "exile" | "commander";
const ZONES: readonly Zone[] = ["deck", "hand", "discard", "power", "command", "rush", "battle", "operation", "exile", "commander"];
const FIELD: ReadonlySet<Zone> = new Set(["rush", "battle"]);
const HIDDEN_ZONES: ReadonlySet<Zone> = new Set(["deck", "hand"]);

type Place = { owner: PlayerId; zone: Zone; index: number; size: number; base?: string; card: CardInstance };

function places(state: GameState): Map<string, Place> {
  const found = new Map<string, Place>();
  for (const owner of ["player1", "player2"] as const) {
    const p = state.players[owner];
    for (const zone of ZONES) {
      const cards = (p as unknown as Record<string, CardInstance[] | undefined>)[zone] ?? [];
      cards.forEach((card, index) => {
        found.set(card.instanceId, { owner, zone, index, size: cards.length, card });
        for (const stacked of card.stackedCards ?? []) {
          found.set(stacked.instanceId, { owner, zone, index, size: cards.length, base: card.instanceId, card: stacked });
        }
      });
    }
  }
  return found;
}

const clean = (text: string) => text.replace(/[|;,]/g, " ");

function deckSpot(place: Place): string {
  if (place.index === 0) return "deck_top";
  if (place.index === place.size - 1) return "deck_bottom";
  return "deck";
}

/** この操作で新しく公開された（両プレイヤーに見せた）カード。 */
function newlyRevealed(before: GameState, after: GameState): Set<string> {
  const seq = before.lastReveal?.seq ?? 0;
  const ids = new Set<string>();
  for (const notice of revealNotices(after)) {
    if (notice.seq <= seq) continue;
    for (const c of notice.cards) ids.add(c.instanceId);
  }
  return ids;
}

/** 解決の前後の差分を `res=` の中身にする。変化がなければ null。 */
export function describeEffectResult(before: GameState, after: GameState, shuffleEpoch?: number): string | null {
  const from = places(before);
  const to = places(after);
  const revealed = newlyRevealed(before, after);
  const items: string[] = [];
  const moves: string[] = [];
  for (const [id, now] of to) {
    const was = from.get(id);
    // 重ねたカード（解決中のオペレーションのように、前はどのゾーンにもなかったカードも含む）。
    if (now.base && now.base !== was?.base) {
      moves.push(`st,${id},${now.base}`);
      continue;
    }
    if (!was || now.base || was.base) continue;
    const zoneChanged = was.owner !== now.owner || was.zone !== now.zone;
    if (zoneChanged) {
      const dest = now.zone === "deck" ? deckSpot(now) : now.zone;
      // 山札・手札に入ったカードは、もともと見えていて（場・捨札など）公開されたままか、この操作で公開されたときだけ名前を出す。
      const hidden = HIDDEN_ZONES.has(now.zone) && (HIDDEN_ZONES.has(was.zone) || was.card.faceDown === true) && !revealed.has(id);
      moves.push(`mv,${id},${was.owner}.${was.zone},${now.owner}.${dest},${hidden ? "h" : "p"}`);
      continue;
    }
    if (now.zone === "command") {
      if (!was.card.commandHeld && now.card.commandHeld) items.push(`hd,${id}`);
      else if (was.card.commandHeld && !now.card.commandHeld) items.push(`rl,${id}`);
    }
    if (FIELD.has(now.zone)) {
      if (now.card.spOverride && now.card.spOverride !== was.card.spOverride) items.push(`sp,${id},${clean(String(now.card.spOverride))}`);
      const size0 = unitSizeOf(before.definitions, was.card);
      const size1 = unitSizeOf(after.definitions, now.card);
      if (size1 && size0 !== size1) items.push(`sz,${id},${size1}`);
      const addedFeatures = unitFeatures(after, now.owner, now.card).filter((f) => !unitFeatures(before, was.owner, was.card).includes(f));
      for (const f of [...new Set(addedFeatures)]) items.push(`ft,${id},${clean(f)}`);
      const bp0 = effectiveBp(before, was.owner, was.card);
      const bp1 = effectiveBp(after, now.owner, now.card);
      if (bp0 !== bp1) items.push(`bp,${id},${bp0},${bp1}`);
    }
  }
  for (const pid of ["player1", "player2"] as const) {
    const damage = (s: GameState) => s.players[pid].power.filter((c) => c.faceDown).length;
    const d = damage(after) - damage(before);
    if (d !== 0) items.push(`dm,${pid},${d}`);
    if (shuffleEpoch !== undefined && deckShuffledSince(after, pid, shuffleEpoch)) items.push(`sh,${pid}`);
  }
  const all = [...moves, ...items];
  return all.length > 0 ? all.join(";") : null;
}

const RESULT_ACTIONS = new Set(["resolve_effect_choice", "confirm_effect_choice"]);

/**
 * 効果の選択を解決した操作（いちばん外側）の、選んだプレイヤーの選択の行に `|res=…` を足す。行がカードの付かない
 * `player|resolve_effect_choice` だけのときは、効果のカード付きの行に書き換える（行の数は変えない）。
 * 対象の名前と行き先をもう書いている行（log/effectChoiceNotice.ts の対象付きの効果）には足さない。
 */
export function noteEffectResult(before: GameState, after: GameState, action: GameAction, shuffleEpoch?: number): GameState {
  if (!RESULT_ACTIONS.has(action.type) || activeSearchCache()) return after;
  const pending = before.pendingEffectChoice;
  if (!pending || pending.playerId !== action.playerId) return after;
  const start = before.log.length;
  const lines = after.log.slice(start);
  const kinds = [`${action.playerId}|resolve_effect_choice`, `${action.playerId}|confirm_effect_choice`];
  const isChoiceLine = (line: string) => kinds.some((k) => line === k || line.startsWith(`${k}|`));
  const withCard = (line: string) => line.startsWith(`${kinds[0]}|`) && line.split("|").length >= 4;
  let at = lines.findIndex((line) => withCard(line) && line.split("|")[2] === pending.sourceCardId);
  if (at < 0) at = lines.findIndex(withCard);
  const bare = at < 0 ? lines.findIndex((line) => isChoiceLine(line) && line.split("|").length <= 3) : -1;
  if (at < 0 && bare < 0) return after;
  if (at >= 0 && isNoteworthyResolveEffectChoice(lines[at]!.split("|")[4])) return after;
  const result = describeEffectResult(before, after, shuffleEpoch);
  if (!result) return after;
  const mark = `${EFFECT_RESULT_PREFIX}${result}`;
  const log = [...after.log];
  if (at >= 0) {
    const line = lines[at]!;
    log[start + at] = line.split("|").length >= 5 ? `${line}|${mark}` : `${line}||${mark}`;
  } else {
    const name = after.definitions[pending.sourceCardId]?.name ?? pending.sourceCardId;
    log[start + bare] = `${action.playerId}|resolve_effect_choice|${pending.sourceCardId}|${name}|${pending.effectId}|${mark}`;
  }
  return { ...after, log };
}

// ---------------------------------------------------------------------------
// 文にする（formatGameLog から呼ぶ）

const ZONE_FROM: Record<string, string> = {
  deck: "山札から",
  hand: "手札から",
  discard: "捨札から",
  power: "パワーゾーンから",
  command: "コマンドゾーンから",
  rush: "",
  battle: "",
  operation: "",
  exile: "除外から",
  commander: "",
};

function destinationText(fromZone: string, dest: string): string {
  switch (dest) {
    case "rush":
      return fromZone === "battle" ? "ラッシュエリアに戻した" : "ラッシュエリアに出した";
    case "battle":
      return "バトルエリアに出した";
    case "hand":
      return FIELD.has(fromZone as Zone) || fromZone === "power" || fromZone === "command" ? "手札に戻した" : "手札に加えた";
    case "discard":
      return "捨札にした";
    case "power":
      return "パワーゾーンに置いた";
    case "command":
      return "コマンドゾーンに置いた";
    case "deck_top":
      return "山札の上に置いた";
    case "deck_bottom":
      return "山札の下に置いた";
    case "deck":
      return "山札に戻した";
    case "exile":
      return "ゲームから除外した";
    case "operation":
      return "常駐オペレーションとして置いた";
    default:
      return "移動した";
  }
}

function cardNameOf(id: string, definitions: Record<string, CardDefinition>): string | null {
  if (!id || id === "?") return null;
  if (definitions[id]) return definitions[id]!.name;
  const m = /^(.+)[-:][^-:]+$/.exec(id);
  return (m && definitions[m[1]!]?.name) || null;
}

/** `res=…` → 「「X」をラッシュエリアに出した、…」。印でなければ null。 */
export function effectResultNotice(
  part: string | undefined,
  actor: PlayerId,
  definitions: Record<string, CardDefinition>,
  labels: Readonly<Record<PlayerId, string>>,
): string | null {
  if (!part?.startsWith(EFFECT_RESULT_PREFIX)) return null;
  const viewer = (Object.keys(labels) as PlayerId[]).find((p) => labels[p] === "あなた");
  const whose = (owner: string) => (owner && owner !== actor ? `${labels[owner as PlayerId] ?? owner}の` : "");
  const quote = (id: string) => {
    const name = cardNameOf(id, definitions);
    return name ? `「${name}」` : "カード";
  };
  // 同じ持ち主・同じ行き先の移動はまとめる（「A」「B」を山札の下に置いた）。
  const groups = new Map<string, { owner: string; fromZone: string; dest: string; named: string[]; hidden: number }>();
  const out: string[] = [];
  let shuffled = false;
  for (const item of part.slice(EFFECT_RESULT_PREFIX.length).split(";")) {
    const f = item.split(",");
    switch (f[0]) {
      case "mv": {
        const [fromOwner, fromZone] = (f[2] ?? "").split(".");
        const [toOwner, dest] = (f[3] ?? "").split(".");
        const owner = toOwner ?? fromOwner ?? "";
        const key = `${owner}|${fromOwner}.${fromZone}|${dest}`;
        const g = groups.get(key) ?? { owner, fromZone: fromZone ?? "", dest: dest ?? "", named: [], hidden: 0 };
        // 非公開の行き先（山札・手札）に入った見えないカードは、持ち主が自分（あなた）のときだけ名前を出す。
        const name = cardNameOf(f[1] ?? "", definitions);
        const showName = name && (f[4] !== "h" || owner === viewer);
        if (showName) g.named.push(`「${name}」`);
        else g.hidden += 1;
        groups.set(key, g);
        if (!out.includes(`@${key}`)) out.push(`@${key}`);
        break;
      }
      case "st":
        out.push(`${quote(f[1] ?? "")}を${quote(f[2] ?? "")}に重ねた`);
        break;
      case "hd":
        out.push(`${quote(f[1] ?? "")}をホールドした`);
        break;
      case "rl":
        out.push(`${quote(f[1] ?? "")}をリリースした`);
        break;
      case "sz":
        out.push(`${quote(f[1] ?? "")}が${f[2]}ユニットになった`);
        break;
      case "sp":
        out.push(`${quote(f[1] ?? "")}をSP${f[2]}にした`);
        break;
      case "ft":
        out.push(`${quote(f[1] ?? "")}の特徴に「${f[2]}」を追加`);
        break;
      case "bp":
        out.push(`${quote(f[1] ?? "")}のBP ${f[2]}→${f[3]}`);
        break;
      case "dm": {
        const n = Number(f[2]);
        const who = labels[f[1] as PlayerId] ?? f[1];
        out.push(n > 0 ? `${who}に${n}ダメージ` : `${who}のダメージを${-n}回復`);
        break;
      }
      case "sh":
        shuffled = true;
        break;
    }
  }
  const texts = out.map((entry) => {
    if (!entry.startsWith("@")) return entry;
    const g = groups.get(entry.slice(1))!;
    const cards = [...g.named, ...(g.hidden > 0 ? [`カード${g.hidden}枚`] : [])].join("");
    const fromText = g.dest.startsWith("deck") && g.fromZone === "deck" ? "" : (ZONE_FROM[g.fromZone] ?? "");
    return `${whose(g.owner)}${cards}を${fromText}${destinationText(g.fromZone, g.dest)}`;
  });
  if (texts.length === 0 && !shuffled) return null;
  if (texts.length === 0) return "山札をシャッフルした";
  return `${texts.join("、")}${shuffled ? "（山札をシャッフル）" : ""}`;
}
