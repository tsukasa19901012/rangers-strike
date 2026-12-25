// 学習側（board_net.py）とゲーム側（src/ai/valueNet.ts）の計算が同じ logit を出すか確かめる。
//   python3 scripts/nn/train_board.py <run> --out b.json --dump dump.json   （run は 1 つ）
//   npx tsx scripts/nn/check_board.ts b.json dump.json
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createValueNet } from "../../src/ai/valueNet";
import { EVENT_SCHEMA, FIELD_SCHEMA, GLOBAL_NAMES } from "../../src/ai/boardTokens";

const net = createValueNet(JSON.parse(readFileSync(process.argv[2]!, "utf8")));
const dump = JSON.parse(readFileSync(process.argv[3]!, "utf8")) as { runs: string[]; rows: number[]; logits: number[] };
const dir = dump.runs[0]!;
const meta = JSON.parse(readFileSync(join(dir, "features.json"), "utf8")) as { columns: string[]; cardVocab: string[] };
const width = meta.columns.length;

const read = (path: string) => {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const want = new Map(dump.rows.map((r, i) => [r, dump.logits[i]!]));
let row = 0, checked = 0, worst = 0;
// board_net.py load と同じく、ファイル名の順に行を数える。
for (const f of readdirSync(dir).filter((x) => /^shard-\d+\.f32$/.test(x)).sort()) {
  const base = join(dir, f.slice(0, -4));
  const x = new Float32Array(read(`${base}.f32`));
  const n = new Uint16Array(read(`${base}.brn`));
  const [g, p, fl, ev] = ["brg", "brp", "brf", "bre"].map((e) => new Int16Array(read(`${base}.${e}`))) as [Int16Array, Int16Array, Int16Array, Int16Array];
  let ip = 0, jf = 0, ie = 0;
  for (let i = 0; i < x.length / width; i++, row++) {
    const [np, nf, ne] = [n[3 * i]! * 2, n[3 * i + 1]! * FIELD_SCHEMA.length, n[3 * i + 2]! * EVENT_SCHEMA.length];
    const logit = want.get(row);
    if (logit !== undefined) {
      const tokens = { plain: p.slice(ip, ip + np), field: fl.slice(jf, jf + nf), events: ev.slice(ie, ie + ne), globals: g.slice(i * GLOBAL_NAMES.length, (i + 1) * GLOBAL_NAMES.length) };
      worst = Math.max(worst, Math.abs(net.logitFromTokens(x.subarray(i * width + 3, (i + 1) * width), tokens, meta.cardVocab) - logit));
      checked++;
    }
    ip += np;
    jf += nf;
    ie += ne;
  }
}
console.log(`${checked} / ${dump.rows.length} 行、logit の差の最大 ${worst.toExponential(2)}`);
if (checked !== dump.rows.length || worst > 0.02) process.exit(1);
