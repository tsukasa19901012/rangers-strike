"""深い読みの手を真似る方策ネットワークを学習する（scripts/selfplay.ts --policy-out の出力から）。

    p2（2026-12-16、手そのものに点を付ける形。説明は scripts/nn/policy_action.py）:
    python3 scripts/nn/train_policy.py .cache/selfplay/run18pol --arch action --init .cache/nn/value-v14m.json --temp 2500 --noprog-penalty 0.5 --out .cache/nn/policy-p2.json

    以下は p1（指した直後の盤面だけで採点する形、--arch board）の説明:

    python3 scripts/nn/train_policy.py .cache/selfplay/run15 --init .cache/nn/value-v12m.json --out .cache/nn/policy-p1.json

- 1 つの決定 = 深い読みで比べた候補の手。行は「その候補を指した直後の盤面」の特徴（手番の側から見たもの）。
- ネットワークは盤面 1 つに点を 1 つ出し、同じ決定の候補どうしで softmax をとって、深い読みが選んだ手の確率を上げる
  （手そのものを数値にしなくても、指した後の盤面の違いで手を見分けられる）。
- 形は価値ネットワーク（train.py）と同じ（特徴の標準化 + カードの埋め込み + 全結合）。--init で価値ネットワークの重みから始める。
  書き出す JSON も同じ形なので、ゲーム側は src/ai/valueNet.ts の createValueNet で読み、logit を手の点として使う。
- 検証は試合単位で 1 割。深い読みとの一致率（top-1）を、学習前（--init の価値ネットワークそのまま）と手書き評価と比べて出す。
"""
import argparse
import glob
import json
import os
import time

import numpy as np
import torch
from torch import nn

from train import EmbedNet, make_model, pick_device


def load(tops):
    """全シャードの決定を読み、(列名, 特徴, カード ID の文字列, 決定の番号, 試合の番号, 点, 選んだか, ゾーン) を返す。"""
    cols, zones = None, None
    feats, ids, groups, games, scores, chosen = [], [], [], [], [], []
    dirs = [d for top in tops for d in ([top] if os.path.exists(os.path.join(top, "features.json")) else sorted(glob.glob(os.path.join(top, "*", ""))))]
    n_groups, n_files = 0, 0
    for d in dirs:
        meta = json.load(open(os.path.join(d, "features.json")))
        here = meta["columns"][3:]
        if cols is None:
            cols = here
        elif here != cols:
            raise SystemExit(f"{d}: 特徴の列が他のデータと違います")
        z = [tuple(x) for x in meta["cardZones"]]
        if zones is None:
            zones = z
        elif z != zones:
            raise SystemExit(f"{d}: カードの枠が他のデータと違います")
        width = 5 + len(cols)
        slots = sum(n for _, n in zones)
        vocab = np.array([""] + meta["cardVocab"], dtype=object)
        for f in sorted(glob.glob(os.path.join(d, "shard-*.pol.f32"))):
            raw = np.fromfile(f, dtype=np.float32)
            a = raw[: len(raw) // width * width].reshape(-1, width)
            idr = np.fromfile(f[: -len(".f32")] + ".ids", dtype=np.uint16)
            n = min(len(a), len(idr) // slots)
            a, idr = a[:n], idr[: n * slots].reshape(-1, slots)
            if n == 0:
                continue
            g = a[:, 0].astype(np.int64)
            # 途中で止めたシャードの最後の決定は候補が欠けているかもしれないので捨てる。
            keep = g != g[-1] if raw.size % width or len(idr) < len(a) else np.ones(n, bool)
            a, idr, g = a[keep], idr[keep], g[keep]
            _, inv = np.unique(g, return_inverse=True)
            groups.append(inv + n_groups)
            n_groups += inv.max() + 1 if len(inv) else 0
            games.append(a[:, 1].astype(np.int64) + n_files * 10_000_000)
            n_files += 1
            scores.append(a[:, 3])
            chosen.append(a[:, 4])
            feats.append(a[:, 5:])
            ids.append(vocab[idr])
    return cols, np.concatenate(feats), np.concatenate(ids), np.concatenate(groups), np.concatenate(games), np.concatenate(scores), np.concatenate(chosen), zones


def group_log_softmax(logits, gidx, n_groups):
    """gidx（0..n_groups-1）ごとの log softmax。"""
    m = torch.full((n_groups,), -1e30, device=logits.device).scatter_reduce(0, gidx, logits, reduce="amax")
    e = torch.exp(logits - m[gidx])
    s = torch.zeros(n_groups, device=logits.device).index_add(0, gidx, e)
    return logits - m[gidx] - torch.log(s[gidx])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", nargs="+")
    ap.add_argument("--init", default="", help="始める価値ネットワークの JSON（train.py の出力。標準化・語彙・形もこれに揃える）")
    ap.add_argument("--out", default=".cache/nn/policy.json")
    ap.add_argument("--hidden", default="256,128")
    ap.add_argument("--embed", type=int, default=16, help="--init が無いときの埋め込みの次元")
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--groups-per-batch", type=int, default=256)
    ap.add_argument("--lr", type=float, default=3e-4)
    ap.add_argument("--weight-decay", type=float, default=1e-4)
    ap.add_argument("--patience", type=int, default=4)
    ap.add_argument("--temp", type=float, default=0.0, help="0 なら選んだ手だけを正解にする。>0 なら softmax(点/temp) を正解の分布にする（点は evaluateState の単位）")
    ap.add_argument("--min-gap", type=float, default=1.0, help="一番の手と二番の手の点の差がこれ未満の決定は使わない（同点はどちらでもよい）")
    ap.add_argument("--arch", default="board", choices=["board", "action"], help="board: p1（指した直後の盤面だけ、.pol.f32）。action: p2（指す前の盤面 + 手、.pol2.f32、scripts/nn/policy_action.py）")
    ap.add_argument("--head-hidden", default="128", help="--arch action の手の塔の幅")
    ap.add_argument("--noprog-penalty", type=float, default=0.0, help="--arch action: 盤面が進まない手で選ばれなかったものの確率への罰則の重み")
    ap.add_argument("--charge-only", action="store_true", help="--arch action: チャージの決定（候補にチャージの手がある決定）だけで学習・検証する")
    ap.add_argument("--keep-duplicates", action="store_true", help="--arch action: 盤面の上で区別できない候補をまとめずに使う（既定はまとめる）")
    ap.add_argument("--dump-val", type=int, default=0, help="--arch action: 検証の最初の N 決定の生の入力と logit を <out>.val.json に書く（ai/policyNet.ts との突き合わせ用）")
    args = ap.parse_args()
    if args.arch == "action":
        from policy_action import run
        return run(args)

    cols, x, id_str, group, game, score, chosen, zones = load(args.runs)
    n_groups = int(group.max()) + 1
    # 決定ごとの一番と二番の点の差。
    order = np.lexsort((-score, group))
    first = np.r_[True, group[order][1:] != group[order][:-1]]
    top = np.full(n_groups, -np.inf)
    second = np.full(n_groups, -np.inf)
    top[group[order][first]] = score[order][first]
    sec_mask = np.r_[False, first[:-1]] & ~first
    second[group[order][sec_mask]] = score[order][sec_mask]
    usable = (top - second) >= args.min_gap
    keep = usable[group]
    print(f"decisions {n_groups} ({int(usable.sum())} with gap >= {args.min_gap}), candidate rows {len(x)}, mean candidates {len(x) / n_groups:.2f}")
    x, id_str, group, game, score, chosen = x[keep], id_str[keep], group[keep], game[keep], score[keep], chosen[keep]
    _, group = np.unique(group, return_inverse=True)
    n_groups = int(group.max()) + 1

    init = json.load(open(args.init)) if args.init else None
    if init:
        if init["columns"] != cols if "columns" in init else len(init["mean"]) != len(cols):
            raise SystemExit("--init の特徴の列がデータと違います")
        mean, std = np.array(init["mean"], np.float32), np.array(init["std"], np.float32)
        vocab = init["embed"]["vocab"] if "embed" in init else []
        emb_dim = init["embed"]["dim"] if "embed" in init else 0
        hidden = [len(l["b"]) for l in init["layers"][:-1]]
    else:
        mean, std = x.mean(axis=0), x.std(axis=0)
        std[std < 1e-6] = 1.0
        u, c = np.unique(id_str, return_counts=True)
        vocab = [s for s, k in zip(u.tolist(), c.tolist()) if s and k >= 20]
        emb_dim = args.embed
        hidden = [int(h) for h in args.hidden.split(",") if h]
    x = ((x - mean) / std).astype(np.float32)
    index = {s: i + 1 for i, s in enumerate(vocab)}
    ids = np.vectorize(lambda s: index.get(s, 0), otypes=[np.int64])(id_str) if emb_dim else None
    del id_str

    device = pick_device()
    if emb_dim:
        model = EmbedNet(x.shape[1], len(vocab) + 1, emb_dim, zones, hidden)
    else:
        model = make_model(x.shape[1], hidden)
    if init:
        linears = [m for m in (model.mlp if emb_dim else model) if isinstance(m, nn.Linear)]
        with torch.no_grad():
            for l, w in zip(linears, init["layers"]):
                l.weight.copy_(torch.tensor(w["w"]))
                l.bias.copy_(torch.tensor(w["b"]))
            if emb_dim:
                model.emb.weight.copy_(torch.tensor(init["embed"]["table"]))
    model = model.to(device)

    val_game = (game * 2654435761 % 10) == 0
    val_group = np.zeros(n_groups, bool)
    val_group[group[val_game]] = True
    # 決定ごとの行の範囲（行は決定ごとにまとまっている）。
    starts = np.r_[0, np.flatnonzero(group[1:] != group[:-1]) + 1]
    lens = np.diff(np.r_[starts, len(group)])
    assert len(starts) == n_groups
    target = chosen.astype(np.float32)
    if args.temp > 0:
        z = score / args.temp
        z = z - np.repeat(np.maximum.reduceat(z, starts), lens)
        e = np.exp(z)
        target = (e / np.repeat(np.add.reduceat(e, starts), lens)).astype(np.float32)

    xt = torch.from_numpy(x)
    it = torch.from_numpy(ids) if ids is not None else None
    tt = torch.from_numpy(target)
    st = torch.from_numpy(starts)
    lt = torch.from_numpy(lens)

    def rows_of(gs):
        gs = torch.as_tensor(gs)
        ln = lt[gs]
        gid = torch.repeat_interleave(torch.arange(len(gs)), ln)
        offs = torch.arange(int(ln.sum())) - torch.repeat_interleave(torch.cumsum(ln, 0) - ln, ln)
        return torch.repeat_interleave(st[gs], ln) + offs, gid

    def logits_of(rows):
        xb = xt[rows].to(device)
        return (model(xb, it[rows].to(device)) if it is not None else model(xb)).squeeze(1)

    def evaluate(gs, use_model=True, column=None):
        """検証の決定で、一番点の高い候補が深い読みの選んだ手と一致した割合と、選んだ手の平均 -log p。"""
        model.eval()
        hit, nll, n = 0, 0.0, 0
        with torch.no_grad():
            for i in range(0, len(gs), 4096):
                rows, gid = rows_of(gs[i : i + 4096])
                k = int(gid.max()) + 1
                if column is not None:
                    lg = xt[rows, column].to(device)
                else:
                    lg = logits_of(rows)
                gid = gid.to(device)
                lp = group_log_softmax(lg, gid, k)
                ch = torch.from_numpy(chosen).to(device)[rows.to(device)] > 0.5
                best = torch.full((k,), -1e30, device=device).scatter_reduce(0, gid, lg, reduce="amax")
                hit += int(((lg >= best[gid]) & ch).sum().item())
                nll += float(-(lp[ch]).sum().item())
                n += k
        return hit / n, nll / n

    tr = np.flatnonzero(~val_group)
    va = np.flatnonzero(val_group)
    print(f"device {device}, train decisions {len(tr)}, val decisions {len(va)}, hidden {hidden}, embed {emb_dim}, vocab {len(vocab)}")
    ev = cols.index("eval")
    acc0, nll0 = evaluate(va, column=ev)
    print(f"hand-written eval: val top-1 {acc0 * 100:.1f}%")
    rnd = float(np.mean(1.0 / lens[va]))
    print(f"random: val top-1 {rnd * 100:.1f}%")
    acc, nll = evaluate(va)
    print(f"start ({'init ' + os.path.basename(args.init) if init else 'random init'}): val top-1 {acc * 100:.1f}%  nll {nll:.4f}")

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)
    best, best_state, stale = nll, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}, 0
    for epoch in range(args.epochs):
        t = time.time()
        model.train()
        perm = tr[np.random.permutation(len(tr))]
        for i in range(0, len(perm), args.groups_per_batch):
            rows, gid = rows_of(perm[i : i + args.groups_per_batch])
            k = int(gid.max()) + 1
            lp = group_log_softmax(logits_of(rows), gid.to(device), k)
            loss = -(lp * tt[rows].to(device)).sum() / k
            opt.zero_grad()
            loss.backward()
            opt.step()
        acc, nll = evaluate(va)
        mark = ""
        if nll < best:
            best, best_state, stale, mark = nll, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}, 0, " *"
        else:
            stale += 1
        print(f"epoch {epoch + 1:3d}  val top-1 {acc * 100:.1f}%  nll {nll:.4f}  ({time.time() - t:.1f}s){mark}")
        if stale >= args.patience:
            break

    model.load_state_dict(best_state)
    acc, nll = evaluate(va)
    linears = [m for m in (model.mlp if emb_dim else model) if isinstance(m, nn.Linear)]
    out = {
        "featureVersion": init["featureVersion"] if init else 3,
        "columns": cols,
        "mean": mean.tolist(),
        "std": std.tolist(),
        "layers": [{"w": l.weight.detach().cpu().numpy().round(6).tolist(), "b": l.bias.detach().cpu().numpy().round(6).tolist()} for l in linears],
        "policy": {"valTop1": acc, "valNll": nll, "handTop1": acc0, "randomTop1": rnd, "valDecisions": int(len(va))},
    }
    if emb_dim:
        out["embed"] = {"dim": emb_dim, "zones": [[z, n] for z, n in zones], "vocab": vocab, "table": model.emb.weight.detach().cpu().numpy().round(6).tolist()}
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"best val top-1 {acc * 100:.1f}% nll {nll:.4f} -> {args.out} ({os.path.getsize(args.out) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
