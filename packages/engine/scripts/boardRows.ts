// 盤面を再現できる入力（ai/boardTokens.ts）を、学習用のファイルに書く。selfplay.ts と replay-game-records.ts で共有する。
// shard-<k>.f32 の行と同じ順に、行ごとに長さの違う並びをそのままつなげて書く（リトルエンディアン）:
//   shard-<k>.brn  uint16 × 3    その行の plain・field・events の件数
//   shard-<k>.brg  int16 × GLOBAL_NAMES の数
//   shard-<k>.brp  int16 × 2     plain  [置き場, カード]
//   shard-<k>.brf  int16 × FIELD_SCHEMA の列の数
//   shard-<k>.bre  int16 × EVENT_SCHEMA の列の数
// カードは features.json の cardVocab の番号（1 始まり、0 は無し・見えない）。列の意味は features.json の board（BOARD_SCHEMA）。
import { closeSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { BOARD_SCHEMA, EVENT_SCHEMA, FIELD_SCHEMA, type BoardTokens } from "../src/ai/boardTokens";

export { BOARD_SCHEMA };

const FILES = ["brn", "brg", "brp", "brf", "bre"] as const;

export type BoardRowWriter = { write(rows: readonly BoardTokens[]): void; close(): void };

export function openBoardRows(dir: string, shard: number): BoardRowWriter {
  const fds = FILES.map((ext) => openSync(join(dir, `shard-${shard}.${ext}`), "w"));
  const put = (fd: number, arrays: readonly (Int16Array | Uint16Array)[]) => {
    const buf = Buffer.concat(arrays.map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
    for (let at = 0; at < buf.length; ) at += writeSync(fd, buf, at);
  };
  return {
    write(rows) {
      if (rows.length === 0) return;
      put(fds[0]!, rows.map((r) => Uint16Array.of(r.plain.length / 2, r.field.length / FIELD_SCHEMA.length, r.events.length / EVENT_SCHEMA.length)));
      put(fds[1]!, rows.map((r) => r.globals));
      put(fds[2]!, rows.map((r) => r.plain));
      put(fds[3]!, rows.map((r) => r.field));
      put(fds[4]!, rows.map((r) => r.events));
    },
    close: () => fds.forEach((fd) => closeSync(fd)),
  };
}
