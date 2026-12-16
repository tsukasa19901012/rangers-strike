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
    """全シャードの行と、試合ごとに一意な番号（int64）と、各行がコマンドラインの何番目の run から来たかを返す。
    arch（--arch-decks）を渡すと、FEATURE_VERSION 2 の run にデッキタイプの列を足して 3 として読む。
    embed=True なら、カードの枠（shard-*.ids、ai/cardSlots.ts）も読み、(カード ID の行列, 各行がその何行目か（無ければ -1）, ゾーン) を返す。
    カード ID は run ごとの語彙（features.json の cardVocab）から、カードの ID の文字列に揃える。"""
    cols, parts, games, source = None, [], [], []
    id_parts, id_ptr, zones, n_id_rows, n_rows = [], [], None, 0, 0
    # features.json の無いフォルダは、その下の run（小分けにして回したもの）をまとめて読む。
    dirs = [(k, d) for k, top in enumerate(tops) for d in ([top] if os.path.exists(os.path.join(top, "features.json")) else sorted(glob.glob(os.path.join(top, "*", ""))))]
    for k, d in dirs:
        meta = json.load(open(os.path.join(d, "features.json")))
        run_cols, run_version = meta["columns"], meta["version"]
        backfill = arch is not None and run_version == 2
        here = run_cols + arch["columns"] if backfill else run_cols
        if cols is None:
            cols, version = here, (3 if backfill else run_version)
        elif here != cols:
            raise SystemExit(f"{d}: 特徴の列が他のデータと違います（FEATURE_VERSION {run_version} と {version}）")
        # 方策ネットワークの教師データ（shard-*.pol.f32 / .pol2.f32、--policy-out）は別の形なので読まない。
        for f in sorted(x for x in glob.glob(os.path.join(d, "shard-*.f32")) if ".pol" not in os.path.basename(x)):
            raw = np.fromfile(f, dtype=np.float32)
            # 途中で止めたシャードは最後の行が欠けていることがあるので、行の幅で切り詰める。
            a = raw[: len(raw) // len(run_cols) * len(run_cols)].reshape(-1, len(run_cols))
            if backfill:
                a = arch_columns(a, f[: -len(".f32")] + ".jsonl", arch)
            # 別のシャード・run の同じ試合番号と混ざらないよう、ファイルごとにずらす（float32 では桁が足りないので int64 で持つ）。
            games.append(a[:, 1].astype(np.int64) + len(parts) * 10_000_000)
            source.append(np.full(len(a), k, dtype=np.int8))
            parts.append(a)
            if embed:
                idf = f[: -len(".f32")] + ".ids"
                if "cardVocab" in meta and os.path.exists(idf):
                    z = [tuple(x) for x in meta["cardZones"]]
                    if zones is None:
                        zones = z
                    elif z != zones:
                        raise SystemExit(f"{d}: カードの枠（cardZones）が他のデータと違います")
                    width = sum(n for _, n in zones)
                    ids = np.fromfile(idf, dtype=np.uint16)[: len(a) * width].reshape(-1, width)
                    vocab = np.array([""] + meta["cardVocab"], dtype=object)
                    id_parts.append(vocab[ids])
                    id_ptr.append(np.arange(n_id_rows, n_id_rows + len(ids), dtype=np.int64))
                    n_id_rows += len(ids)
                    if len(ids) < len(a):
                        id_ptr.append(np.full(len(a) - len(ids), -1, dtype=np.int64))
                else:
                    id_ptr.append(np.full(len(a), -1, dtype=np.int64))
            n_rows += len(a)
    out = (cols, version, np.concatenate(parts), np.concatenate(games), np.concatenate(source))
    if not embed:
        return out
    if not id_parts:
        raise SystemExit("--embed: カードの枠（shard-*.ids）のある run がありません")
    return out + ((np.concatenate(id_parts), np.concatenate(id_ptr), zones),)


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


def evaluate(model, x, y, device, batch=65536, ids=None):
    """ids を渡すと model(x, ids) で評価する（--embed）。ids は行ごとのカード番号を返す関数（行の範囲 → LongTensor）。"""
    model.eval()
    total = 0.0
    correct = 0
    with torch.no_grad():
        for i in range(0, len(y), batch):
            yb = y[i : i + batch].to(device)
            xb = x[i : i + batch].to(device)
            logits = (model(xb, ids(i, i + batch).to(device)) if ids else model(xb)).squeeze(1)
            total += nn.functional.binary_cross_entropy_with_logits(logits, yb, reduction="sum").item()
            correct += ((logits > 0) == (yb > 0.5)).sum().item()
    return total / len(y), correct / len(y)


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
    cols, version, data, game, source = loaded[:5]
    y_all = data[:, 0]
    x_all = data[:, 3:]
    val = (game * 2654435761 % 10) == 0
    print(f"rows {len(y_all)} (train {int((~val).sum())}, val {int(val.sum())}), features {x_all.shape[1]}, FEATURE_VERSION {version}")

    # 列ごとに平均 0・分散 1 に揃える（値は JSON に入れ、ゲーム側でも同じ変換をする）。
    mean = x_all[~val].mean(axis=0)
    std = x_all[~val].std(axis=0)
    std[std < 1e-6] = 1.0
    x_all = (x_all - mean) / std

    device = pick_device()
    print(f"device {device}")
    run_w = np.array([float(w) for w in args.run_weights.split(",")] if args.run_weights else [1.0] * len(args.runs), dtype=np.float32)
    if len(run_w) != len(args.runs):
        raise SystemExit("--run-weights の数が run の数と違います")
    wt = torch.from_numpy(run_w[source[~val]])
    if args.run_weights:
        print("run weights " + ", ".join(f"{r}={w:g} ({int((source[~val] == k).sum())} rows)" for k, (r, w) in enumerate(zip(args.runs, run_w))))
    if args.embed:
        id_str, id_ptr, zones = loaded[5]
        tr_ptr = id_ptr[~val]
        u, c = np.unique(id_str[tr_ptr[tr_ptr >= 0]], return_counts=True)
        vocab = [s for s, n in zip(u.tolist(), c.tolist()) if s and n >= args.embed_min]
        if args.embed_tags:
            # タグがあれば、学習で見ていないカードも語彙に入れる（ベクトルはタグから作る）。補正は --embed-min 回以上のカードだけ。
            tag_data = json.load(open(args.embed_tags, encoding="utf-8"))
            frequent = set(vocab)
            seen = {s for s in u.tolist() if s}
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
        id_num = np.vectorize(lambda s: index.get(s, 0), otypes=[np.int16])(id_str) if len(id_str) else np.zeros((0, 1), np.int16)
        id_num = np.concatenate([id_num, np.zeros((1, id_num.shape[1]), np.int16)])  # 最後の行 = カードの枠の無い行
        id_tensor = torch.from_numpy(id_num.astype(np.int64))
        del id_str, id_num
        print(f"embed dim {args.embed}, vocab {len(vocab)} cards (>= {args.embed_min} rows), rows with cards {int((id_ptr >= 0).sum())}")

        def ids_for(ptr):
            p = torch.from_numpy(np.where(ptr >= 0, ptr, len(id_tensor) - 1))
            return lambda i, j: id_tensor[p[i:j]]

        ids_train_ptr = torch.from_numpy(np.where(tr_ptr >= 0, tr_ptr, len(id_tensor) - 1))
        ids_val = ids_for(id_ptr[val])
    xt = torch.from_numpy(np.ascontiguousarray(x_all[~val]))
    yt = torch.from_numpy(np.ascontiguousarray(y_all[~val]))
    xv = torch.from_numpy(np.ascontiguousarray(x_all[val]))
    yv = torch.from_numpy(np.ascontiguousarray(y_all[val]))
    del x_all

    # 比較: 手書き評価だけのロジスティック回帰。
    ev = cols.index("eval") - 3
    base = nn.Linear(1, 1).to(device)
    opt = torch.optim.LBFGS(base.parameters(), max_iter=200)

    ev_col, yt_dev = xt[:, ev : ev + 1].contiguous().to(device), yt.to(device)

    def closure():
        opt.zero_grad()
        loss = nn.functional.binary_cross_entropy_with_logits(base(ev_col).squeeze(1), yt_dev)
        loss.backward()
        return loss

    opt.step(closure)
    base_loss, base_acc = evaluate(base, xv[:, ev : ev + 1], yv, device)
    del ev_col, yt_dev
    print(f"baseline (hand-written eval only): val logloss {base_loss:.4f}  accuracy {base_acc * 100:.1f}%")

    hidden = [int(h) for h in args.hidden.split(",") if h]
    if args.embed and args.embed_tags:
        model = TagEmbedNet(xt.shape[1], tag_matrix, resid_mask, args.embed, zones, hidden, resid=not args.no_embed_resid).to(device)
    else:
        model = (EmbedNet(xt.shape[1], len(vocab) + 1, args.embed, zones, hidden) if args.embed else make_model(xt.shape[1], hidden)).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)
    best, best_state, stale = float("inf"), None, 0
    n = len(yt)
    for epoch in range(args.epochs):
        t = time.time()
        model.train()
        perm = torch.randperm(n)
        for i in range(0, n, args.batch):
            idx = perm[i : i + args.batch]
            w = wt[idx].to(device)
            xb = xt[idx].to(device)
            out_b = model(xb, id_tensor[ids_train_ptr[idx]].to(device)) if args.embed else model(xb)
            loss = (nn.functional.binary_cross_entropy_with_logits(out_b.squeeze(1), yt[idx].to(device), reduction="none") * w).sum() / w.sum()
            opt.zero_grad()
            loss.backward()
            opt.step()
        val_loss, val_acc = evaluate(model, xv, yv, device, ids=ids_val if args.embed else None)
        mark = ""
        if val_loss < best:
            best, best_state, stale, mark = val_loss, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}, 0, " *"
        else:
            stale += 1
        print(f"epoch {epoch + 1:3d}  val logloss {val_loss:.4f}  accuracy {val_acc * 100:.1f}%  ({time.time() - t:.1f}s){mark}")
        if stale >= args.patience:
            break

    model.load_state_dict(best_state)
    # run ごとの検証 logloss（新しい run の盤面にどれだけ合っているかを見る）。
    if len(args.runs) > 1:
        sv = torch.from_numpy(source[val])
        for k, r in enumerate(args.runs):
            m = sv == k
            if m.any():
                l, acc = evaluate(model, xv[m], yv[m], device, ids=ids_for(id_ptr[val][m.numpy()]) if args.embed else None)
                bl, _ = evaluate(base, xv[m][:, ev : ev + 1], yv[m], device)
                print(f"  {r}: val logloss {l:.4f} (hand-written {bl:.4f}), accuracy {acc * 100:.1f}%, {int(m.sum())} rows")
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
