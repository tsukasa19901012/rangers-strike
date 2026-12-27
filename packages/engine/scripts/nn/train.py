"""自己対戦データ（scripts/selfplay.ts の出力）から価値ネットワークを学習する（ロードマップ Phase 3）。

    python3 scripts/nn/train.py .cache/selfplay/run1 [.cache/selfplay/run2 ...] --out .cache/nn/value-v1.json

- 入力は valueFeatures.ts の特徴、出力は「この盤面から勝つ確率」1 つ。
- 試合単位で 9:1 に学習と検証を分ける（同じ試合の盤面が両方に入ると当たりやすく見えるため）。
- M1 の GPU（MPS）、CUDA、CPU の順に使えるものを使う。データは CPU のメモリに置き、バッチごとに GPU へ送る
  （MPS は 1 つのテンソルに約 21 億要素までしか載らず、500 万行 × 413 列を超えると全部は載せられないため）。
- 検証の logloss が一番よかった時点の重みを JSON で書き出す。ゲーム側は src/ai/valueNet.ts で読む。
- 比較のため、手書き評価（列 "eval"）だけのロジスティック回帰の検証 logloss も出す。
"""
import argparse
import glob
import json
import os
import time

import numpy as np
import torch
from torch import nn


def arch_columns(a, meta_path, arch):
    """FEATURE_VERSION 2 のシャードの行に、デッキタイプの列（scripts/nn/archdecks.ts の JSON）を足す。
    行は試合ごとに player1, player2 の順に並ぶ（scripts/selfplay.ts）ので、試合の中の偶数番目は d1、奇数番目は d2 のデッキ。"""
    decks = {}
    for line in open(meta_path):
        m = json.loads(line)
        decks[m["game"]] = (m["d1"], m["d2"])
    zero = [0.0] * len(arch["columns"])
    g = a[:, 1].astype(np.int64)
    start = np.r_[True, g[1:] != g[:-1]]
    first = np.maximum.accumulate(np.where(start, np.arange(len(g)), 0))
    parity = (np.arange(len(g)) - first) % 2
    extra = np.empty((len(a), len(zero)), dtype=np.float32)
    missing = set()
    for i in range(len(a)):
        d = decks.get(int(g[i]), (None, None))[parity[i]]
        v = arch["decks"].get(d)
        if v is None:
            missing.add(d)
            v = zero
        extra[i] = v
    if missing:
        print(f"{meta_path}: デッキタイプの無いデッキ {sorted(map(str, missing))[:5]}（0 で埋めた）")
    return np.concatenate([a, extra], axis=1)


def load_runs(tops, arch=None, embed=False):
    """全シャードの行を読む。特徴は標準化して float16 で持つ（float32 のまま全部つなぐと、2,770 万行で 64GB の Mac のメモリに
    収まらず学習が止められた。2026-12-27）。平均と分散は、先に学習側の行だけを読んで求める。
    返すのは dict: cols, version, x（標準化済み float16）, y, val（検証の行か）, source（コマンドラインの何番目の run か）, mean, std。
    arch（--arch-decks）を渡すと、FEATURE_VERSION 2 の run にデッキタイプの列を足して 3 として読む。
    embed=True なら、カードの枠（shard-*.ids、ai/cardSlots.ts）も読み、ids（カード番号 int16 の行列）, ptr（各行がその何行目か。無ければ -1）,
    names（番号 → カードの ID。0 は空き）, zones を足す。番号は run ごとの語彙（features.json の cardVocab）から付け直して揃える。"""
    cols, version, zones, shards = None, None, None, []
    # features.json の無いフォルダは、その下の run（小分けにして回したもの）をまとめて読む。
    dirs = [(k, d) for k, top in enumerate(tops) for d in ([top] if os.path.exists(os.path.join(top, "features.json")) else sorted(glob.glob(os.path.join(top, "*", ""))))]
    for k, d in dirs:
        meta = json.load(open(os.path.join(d, "features.json")))
        backfill = arch is not None and meta["version"] == 2
        here = meta["columns"] + arch["columns"] if backfill else meta["columns"]
        if cols is None:
            cols, version = here, (3 if backfill else meta["version"])
        elif here != cols:
            raise SystemExit(f"{d}: 特徴の列が他のデータと違います（FEATURE_VERSION {meta['version']} と {version}）")
        # 方策ネットワークの教師データ（shard-*.pol.f32 / .pol2.f32、--policy-out）は別の形なので読まない。
        for f in sorted(x for x in glob.glob(os.path.join(d, "shard-*.f32")) if ".pol" not in os.path.basename(x)):
            shards.append((k, f[: -len(".f32")], meta, backfill))

    def rows_of(i):
        """i 番目のシャードの行と、試合ごとに一意な番号（別のシャードの同じ試合番号と混ざらないようずらす。float32 では桁が足りない）。"""
        _, base, meta, backfill = shards[i]
        raw = np.fromfile(base + ".f32", dtype=np.float32)
        # 途中で止めたシャードは最後の行が欠けていることがあるので、行の幅で切り詰める。
        w = len(meta["columns"])
        a = raw[: len(raw) // w * w].reshape(-1, w)
        if backfill:
            a = arch_columns(a, base + ".jsonl", arch)
        return a, (a[:, 1].astype(np.int64) + i * 10_000_000) * 2654435761 % 10 == 0

    total, n, s1, s2 = 0, 0, 0.0, 0.0
    for i in range(len(shards)):
        a, held = rows_of(i)
        x = a[~held, 3:].astype(np.float64)
        total, n, s1, s2 = total + len(a), n + len(x), s1 + x.sum(axis=0), s2 + (x * x).sum(axis=0)
    mean = (s1 / n).astype(np.float32)
    std = np.sqrt(np.maximum(s2 / n - (s1 / n) ** 2, 0)).astype(np.float32)
    std[std < 1e-6] = 1.0

    out = {
        "cols": cols, "version": version, "mean": mean, "std": std, "x": np.empty((total, len(cols) - 3), np.float16),
        "y": np.empty(total, np.float32), "val": np.empty(total, bool), "source": np.empty(total, np.int8),
    }
    number, id_parts, ptr, used, id_rows = {"": 0}, [], np.full(total, -1, np.int64), 0, 0
    for i, (k, base, meta, _) in enumerate(shards):
        a, held = rows_of(i)
        here = slice(used, used + len(a))
        out["x"][here] = (a[:, 3:] - mean) / std
        out["y"][here], out["val"][here], out["source"][here] = a[:, 0], held, k
        if embed and "cardVocab" in meta and os.path.exists(base + ".ids"):
            z = [tuple(x) for x in meta["cardZones"]]
            if zones is None:
                zones = z
            elif z != zones:
                raise SystemExit(f"{base}: カードの枠（cardZones）が他のデータと違います")
            width = sum(c for _, c in zones)
            ids = np.fromfile(base + ".ids", dtype=np.uint16)
            ids = ids[: min(len(ids) // width, len(a)) * width].reshape(-1, width)
            to = np.array([number.setdefault(c, len(number)) for c in [""] + meta["cardVocab"]], np.int16)
            id_parts.append(to[ids])
            ptr[used : used + len(ids)] = np.arange(id_rows, id_rows + len(ids))
            id_rows += len(ids)
        used += len(a)
    if embed:
        if not id_parts:
            raise SystemExit("--embed: カードの枠（shard-*.ids）のある run がありません")
        out.update(ids=np.concatenate(id_parts), ptr=ptr, names=list(number), zones=zones)
    return out


class EmbedNet(nn.Module):
    """特徴（標準化済み）に、ゾーンごとのカードのベクトルの和（1/sqrt(枠の数) 倍）をつないで全結合層に通す。"""

    def __init__(self, dim, vocab_size, emb_dim, zones, hidden):
        super().__init__()
        self.emb = nn.Embedding(vocab_size, emb_dim, padding_idx=0)
        nn.init.normal_(self.emb.weight, std=0.05)
        with torch.no_grad():
            self.emb.weight[0].zero_()
        self.zones = zones
        self.mlp = make_model(dim + emb_dim * len(zones), hidden)

    def forward(self, x, ids):
        e = self.emb(ids)
        pooled, k = [], 0
        for _, n in self.zones:
            pooled.append(e[:, k : k + n].sum(dim=1) / (n ** 0.5))
            k += n
        return self.mlp(torch.cat([x] + pooled, dim=1))


class TagEmbedNet(EmbedNet):
    """--embed-tags: カードのベクトルを、本文から付けたタグと数値（scripts/nn/card_tags.py）の線形変換で作る。
    学習の行に --embed-min 回以上出るカードには、カード固有の小さな補正（最初は 0）を足す。
    学習で見ていないカードも、タグから意味のあるベクトルになる（2026-12-06 ユーザー「効果をジャンル分けして保持」）。"""

    def __init__(self, dim, tag_matrix, resid_mask, emb_dim, zones, hidden, resid=True):
        super().__init__(dim, 1, emb_dim, zones, hidden)
        del self.emb
        self.register_buffer("tags", torch.from_numpy(tag_matrix.astype(np.float32)))
        self.register_buffer("mask", torch.from_numpy(resid_mask.astype(np.float32))[:, None])
        self.proj = nn.Linear(tag_matrix.shape[1], emb_dim, bias=False)
        nn.init.normal_(self.proj.weight, std=0.05)
        self.resid = nn.Embedding(len(tag_matrix), emb_dim) if resid else None
        if self.resid is not None:
            nn.init.zeros_(self.resid.weight)

    def table(self):
        t = self.proj(self.tags)
        if self.resid is not None:
            t = t + self.resid.weight * self.mask
        return t  # 行 0（空き）はタグも補正も 0 なので 0 ベクトル

    def forward(self, x, ids):
        # 足し合わせは線形なので、ゾーンごとにタグを足してから線形変換する（勾配が要るのは小さな proj と補正だけ）。
        # 表を先に作って引く形（table()[ids]）は、逆伝播が MPS でとても遅く、run14 の学習が 1 周も終わらなかった（2026-12-06）。
        with torch.no_grad():
            t = self.tags[ids]  # (B, 枠, タグ)
            m = self.mask[ids]  # (B, 枠, 1)
        r = self.resid(ids) * m if self.resid is not None else None
        pooled, k = [], 0
        for _, n in self.zones:
            z = self.proj(t[:, k : k + n].sum(dim=1))
            if r is not None:
                z = z + r[:, k : k + n].sum(dim=1)
            pooled.append(z / (n ** 0.5))
            k += n
        return self.mlp(torch.cat([x] + pooled, dim=1))


def pick_device():
    if torch.backends.mps.is_available():
        return torch.device("mps")
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def make_model(dim, hidden):
    layers, last = [], dim
    for h in hidden:
        layers += [nn.Linear(last, h), nn.ReLU()]
        last = h
    layers.append(nn.Linear(last, 1))
    return nn.Sequential(*layers)


def evaluate(model, x, y, rows, device, batch=65536, ids=None):
    """rows の行で評価する。ids を渡すと model(x, ids) で評価する（--embed）。ids は行番号 → カード番号（LongTensor）の関数。"""
    model.eval()
    total = 0.0
    correct = 0
    with torch.no_grad():
        for i in range(0, len(rows), batch):
            r = rows[i : i + batch]
            yb = y[r].to(device)
            xb = x[r].float().to(device)
            logits = (model(xb, ids(r).to(device)) if ids else model(xb)).squeeze(1)
            total += nn.functional.binary_cross_entropy_with_logits(logits, yb, reduction="sum").item()
            correct += ((logits > 0) == (yb > 0.5)).sum().item()
    return total / len(rows), correct / len(rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", nargs="+")
    ap.add_argument("--out", default=".cache/nn/value.json")
    ap.add_argument("--hidden", default="256,128", help="隠れ層の幅（カンマ区切り）")
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch", type=int, default=1024)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--weight-decay", type=float, default=1e-4)
    ap.add_argument("--patience", type=int, default=5, help="検証が改善しないエポックがこれだけ続いたら止める")
    ap.add_argument("--arch-decks", default="", help="FEATURE_VERSION 2 の run にデッキタイプの列を足す（scripts/nn/archdecks.ts の JSON）")
    ap.add_argument("--embed", type=int, default=0, help="カード埋め込みの次元（0 で使わない）。shard-*.ids のある run が要る（ai/cardSlots.ts）")
    ap.add_argument("--embed-tags", default=None, help="カードのタグ（scripts/nn/card_tags.py --out）。カードのベクトルをタグから作る（--embed と一緒に使う）")
    ap.add_argument("--no-embed-resid", action="store_true", help="--embed-tags のとき、カード固有の補正を足さない（タグだけ）")
    ap.add_argument("--embed-min", type=int, default=20, help="学習の行にこれより少なくしか出ないカードは語彙に入れない（0 の扱い）")
    ap.add_argument("--run-weights", default="", help="run ごとの学習での重み（カンマ区切り、run と同じ順。例 1,1,4 で 3 つめの run を 4 倍重く見る）")
    args = ap.parse_args()

    arch = json.load(open(args.arch_decks)) if args.arch_decks else None
    loaded = load_runs(args.runs, arch, embed=args.embed > 0)
    cols, version, val, source, mean, std = (loaded[k] for k in ("cols", "version", "val", "source", "mean", "std"))
    # 列ごとに平均 0・分散 1 に揃えてある（値は JSON に入れ、ゲーム側でも同じ変換をする）。
    x, y = torch.from_numpy(loaded["x"]), torch.from_numpy(loaded["y"])
    train, held = torch.from_numpy(np.nonzero(~val)[0]), torch.from_numpy(np.nonzero(val)[0])
    print(f"rows {len(y)} (train {len(train)}, val {len(held)}), features {x.shape[1]}, FEATURE_VERSION {version}", flush=True)

    device = pick_device()
    print(f"device {device}")
    run_w = np.array([float(w) for w in args.run_weights.split(",")] if args.run_weights else [1.0] * len(args.runs), dtype=np.float32)
    if len(run_w) != len(args.runs):
        raise SystemExit("--run-weights の数が run の数と違います")
    wt = torch.from_numpy(run_w[source])
    if args.run_weights:
        print("run weights " + ", ".join(f"{r}={w:g} ({int((source[~val] == k).sum())} rows)" for k, (r, w) in enumerate(zip(args.runs, run_w))))
    if args.embed:
        id_num, ptr, names, zones = (loaded.pop(k) for k in ("ids", "ptr", "names", "zones"))
        in_train = np.zeros(len(id_num), bool)
        in_train[ptr[~val & (ptr >= 0)]] = True
        count = np.zeros(len(names), np.int64)
        for i in range(0, len(id_num), 1_000_000):
            count += np.bincount(id_num[i : i + 1_000_000][in_train[i : i + 1_000_000]].ravel(), minlength=len(names))
        seen = {names[i] for i in range(1, len(names)) if count[i] > 0}
        vocab = sorted(names[i] for i in range(1, len(names)) if count[i] >= max(1, args.embed_min))
        if args.embed_tags:
            # タグがあれば、学習で見ていないカードも語彙に入れる（ベクトルはタグから作る）。補正は --embed-min 回以上のカードだけ。
            tag_data = json.load(open(args.embed_tags, encoding="utf-8"))
            frequent = set(vocab)
            vocab = sorted(set(tag_data["cards"]) | seen)
            k = len(tag_data["names"])
            tag_matrix = np.zeros((len(vocab) + 1, k), np.float32)
            resid_mask = np.zeros(len(vocab) + 1, np.float32)
            for i, s in enumerate(vocab):
                if s in tag_data["cards"]:
                    tag_matrix[i + 1] = tag_data["cards"][s]
                resid_mask[i + 1] = 1.0 if s in frequent else 0.0
            print(f"embed tags {k} columns, {len(vocab)} cards ({int(resid_mask.sum())} with their own correction)")
        index = {s: i + 1 for i, s in enumerate(vocab)}
        to = np.array([index.get(c, 0) for c in names], np.int16)
        for i in range(0, len(id_num), 1_000_000):
            id_num[i : i + 1_000_000] = to[id_num[i : i + 1_000_000]]
        id_tensor, id_row = torch.from_numpy(id_num), torch.from_numpy(ptr)
        print(f"embed dim {args.embed}, vocab {len(vocab)} cards (>= {args.embed_min} rows), rows with cards {int((ptr >= 0).sum())}", flush=True)

        def ids_of(rows):
            p = id_row[rows]
            return id_tensor[p.clamp(min=0)].long() * (p >= 0)[:, None]  # カードの枠の無い行は 0（空き）

    # 比較: 手書き評価だけのロジスティック回帰。
    ev = cols.index("eval") - 3
    base = nn.Linear(1, 1).to(device)
    opt = torch.optim.LBFGS(base.parameters(), max_iter=200)

    ev_only = x[:, ev : ev + 1].contiguous()
    ev_col, yt_dev = ev_only[train].float().to(device), y[train].to(device)

    def closure():
        opt.zero_grad()
        loss = nn.functional.binary_cross_entropy_with_logits(base(ev_col).squeeze(1), yt_dev)
        loss.backward()
        return loss

    opt.step(closure)
    base_loss, base_acc = evaluate(base, ev_only, y, held, device)
    del ev_col, yt_dev
    print(f"baseline (hand-written eval only): val logloss {base_loss:.4f}  accuracy {base_acc * 100:.1f}%")

    hidden = [int(h) for h in args.hidden.split(",") if h]
    if args.embed and args.embed_tags:
        model = TagEmbedNet(x.shape[1], tag_matrix, resid_mask, args.embed, zones, hidden, resid=not args.no_embed_resid).to(device)
    else:
        model = (EmbedNet(x.shape[1], len(vocab) + 1, args.embed, zones, hidden) if args.embed else make_model(x.shape[1], hidden)).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)
    best, best_state, stale = float("inf"), None, 0
    n = len(train)
    for epoch in range(args.epochs):
        t = time.time()
        model.train()
        perm = torch.randperm(n)
        for i in range(0, n, args.batch):
            idx = train[perm[i : i + args.batch]]
            w = wt[idx].to(device)
            xb = x[idx].float().to(device)
            out_b = model(xb, ids_of(idx).to(device)) if args.embed else model(xb)
            loss = (nn.functional.binary_cross_entropy_with_logits(out_b.squeeze(1), y[idx].to(device), reduction="none") * w).sum() / w.sum()
            opt.zero_grad()
            loss.backward()
            opt.step()
        val_loss, val_acc = evaluate(model, x, y, held, device, ids=ids_of if args.embed else None)
        mark = ""
        if val_loss < best:
            best, best_state, stale, mark = val_loss, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}, 0, " *"
        else:
            stale += 1
        print(f"epoch {epoch + 1:3d}  val logloss {val_loss:.4f}  accuracy {val_acc * 100:.1f}%  ({time.time() - t:.1f}s){mark}", flush=True)
        if stale >= args.patience:
            break

    model.load_state_dict(best_state)
    # run ごとの検証 logloss（新しい run の盤面にどれだけ合っているかを見る）。
    if len(args.runs) > 1:
        for k, r in enumerate(args.runs):
            m = held[torch.from_numpy(source[val] == k)]
            if len(m):
                l, acc = evaluate(model, x, y, m, device, ids=ids_of if args.embed else None)
                bl, _ = evaluate(base, ev_only, y, m, device)
                print(f"  {r}: val logloss {l:.4f} (hand-written {bl:.4f}), accuracy {acc * 100:.1f}%, {len(m)} rows")
    linears = [m for m in (model.mlp if args.embed else model) if isinstance(m, nn.Linear)]
    out = {
        "featureVersion": version,
        "columns": cols[3:],
        "mean": mean.tolist(),
        "std": std.tolist(),
        # layers[i].w は [出力][入力] の行列。最後の層以外は ReLU を通す。
        "layers": [{"w": l.weight.detach().cpu().numpy().round(6).tolist(), "b": l.bias.detach().cpu().numpy().round(6).tolist()} for l in linears],
        "val": {"logloss": best, "baselineLogloss": base_loss, "rows": int(val.sum())},
    }
    if args.embed:
        # 埋め込み: table[0] は空き（0 ベクトル）、table[i] は vocab[i-1] のカード。ゲーム側（src/ai/valueNet.ts）は
        # ai/cardSlots.ts の枠でカードを並べ、ゾーンごとに足して 1/sqrt(枠の数) 倍し、標準化した特徴の後ろにつなぐ。
        out["embed"] = {
            "dim": args.embed,
            "zones": [[z, n] for z, n in zones],
            "vocab": vocab,
            "table": (model.table() if args.embed_tags else model.emb.weight).detach().cpu().numpy().round(6).tolist(),
        }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"best val logloss {best:.4f} (baseline {base_loss:.4f}) -> {args.out} ({os.path.getsize(args.out) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
