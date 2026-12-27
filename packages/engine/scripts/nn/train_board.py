"""盤面を再現できる入力（src/ai/boardTokens.ts）で価値ネットワークを学習する。

    python3 scripts/nn/train_board.py .cache/selfplay/run20 [.cache/selfplay/run13 ...] --out .cache/nn/value-b1.json

- 学習と検証の分け方・早めに止める基準・--run-weights・--arch-decks は train.py と同じ。
- .br* の無い古い run も混ぜられる（カードの枠だけを使い、場の状態・出来事は「分からない」として読む。board_net.py）。
- 出力は src/ai/valueNet.ts で読む（cpu-arena.ts --nna にそのまま渡せる）。
- --init: 今までの入力（train.py --embed）で学習した重みから始める。新しい情報（場の状態・出来事など）の重みは 0 から足していくので、
  最初の周の前の検証 logloss は元の重みとほぼ同じになる。元の重みと同じ run を同じ順で渡す（検証の試合が同じになる）。
- --board-only: .br* のある行だけで学習・検証する。
- --dump: 検証の先頭の盤面の logit を書く（scripts/nn/check_board.ts でゲーム側の計算と突き合わせる）。
"""
import argparse
import json
import os
import queue
import threading
import time

import numpy as np
import torch
from torch import nn

from board_net import OLD_ZONES, BoardNet, batch_of, export, load, warm_start
from train import pick_device


def prefetch(make, count, ahead=4):
    """次のバッチを別のスレッドで先に作る（ネットの計算の間に、並びを集める）。"""
    q = queue.Queue(ahead)

    def work():
        try:
            for i in range(count):
                q.put(make(i))
        except BaseException as e:  # 作る側で落ちたら、学習側に伝えて止める
            q.put(e)

    threading.Thread(target=work, daemon=True).start()
    for _ in range(count):
        item = q.get()
        if isinstance(item, BaseException):
            raise item
        yield item


def run(model, data, rows, device, size):
    """rows の行の logit。"""
    model.eval()
    out = []
    with torch.no_grad():
        for b in prefetch(lambda i: batch_of(data, rows[i * size : (i + 1) * size]), (len(rows) + size - 1) // size):
            out.append(model(*(t.to(device) for t in b)).float().cpu())
    return torch.cat(out).numpy()


def score(logits, y):
    loss = np.maximum(logits, 0) - logits * y + np.log1p(np.exp(-np.abs(logits)))
    return float(loss.mean()), float(((logits > 0) == (y > 0.5)).mean())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", nargs="+")
    ap.add_argument("--out", default=".cache/nn/value-board.json")
    ap.add_argument("--hidden", default="256,128")
    ap.add_argument("--card-dim", type=int, default=16)
    ap.add_argument("--kind-dim", type=int, default=8)
    ap.add_argument("--token-hidden", type=int, default=32)
    ap.add_argument("--token-out", type=int, default=16)
    ap.add_argument("--dropout", type=float, default=0.0, help="足し合わせたカード・場・出来事のベクトルに掛ける dropout")
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch", type=int, default=1024)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--weight-decay", type=float, default=1e-4)
    ap.add_argument("--patience", type=int, default=3)
    ap.add_argument("--embed-min", type=int, default=20, help="学習の行にこれより少なくしか出ないカードは語彙に入れない（0 の扱い）")
    ap.add_argument("--run-weights", default="", help="run ごとの学習での重み（カンマ区切り、run と同じ順）")
    ap.add_argument("--arch-decks", default="", help="FEATURE_VERSION 2 の run にデッキタイプの列を足す（scripts/nn/archdecks.ts の JSON）")
    ap.add_argument("--init", default="", help="今までの入力で学習した重み（train.py --embed の JSON）から始める")
    ap.add_argument("--freeze-base", action="store_true", help="--init の重みは動かさず、新しい情報の重みだけを学習する")
    ap.add_argument("--board-only", action="store_true", help="盤面を再現できる入力（.br*）のある行だけで学習・検証する")
    ap.add_argument("--old-only", action="store_true", help="今までの入力（カードの枠と特徴）だけを見せる。新しい情報の効果と、学習のしかたの効果を分ける比較用（--init と一緒に使う）")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--dump", default="", help="検証の先頭 --dump-rows 行の番号と logit を JSON で書く（run が 1 つのときだけ）")
    ap.add_argument("--dump-rows", type=int, default=300)
    args = ap.parse_args()
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)

    t = time.time()
    data = load(args.runs, json.load(open(args.arch_decks)) if args.arch_decks else None)
    y, source = data["y"], data["source"]
    val = (data["game"] * 2654435761 % 10) == 0
    train, held = np.nonzero(~val)[0], np.nonzero(val)[0]
    known = data["globals"][:, data["schema"]["globals"].index("has_history")] > 0
    if args.old_only:
        if not args.init:
            raise SystemExit("--old-only には --init が要ります（使わない入力の重みを 0 のままにするため）")
        old = {OLD_ZONES.get(z, z) for z, _ in json.load(open(args.init))["embed"]["zones"]}
        hidden = [i for i, z in enumerate(data["schema"]["plainZones"]) if z not in old]
        data["plain"].data[np.isin(data["plain"].data[:, 0], hidden), 1] = 0
        data["field"].count[:] = data["events"].count[:] = 0
        data["globals"][:] = 0
    if args.board_only:
        train, held = train[known[train]], held[known[held]]
    print(f"rows {len(y)} (train {len(train)}, val {len(held)}, with board {int(known.sum())}), features {data['x'].shape[1]}, load {time.time() - t:.0f}s", flush=True)

    # カードの語彙: 学習の行に --embed-min 件以上出るカードだけ。番号を詰め直す。
    seen = np.bincount(data["plain"].take(train[:: max(1, len(train) // 2_000_000)])[0][:, 1], minlength=len(data["vocab"]) + 1)
    base = json.load(open(args.init)) if args.init else None
    had = set(base["embed"]["vocab"]) if base else set()
    keep = [i for i in range(1, len(seen)) if seen[i] >= args.embed_min or data["vocab"][i - 1] in had]
    vocab = [data["vocab"][i - 1] for i in keep]
    to = np.zeros(len(data["vocab"]) + 1, np.int16)
    to[keep] = np.arange(1, len(keep) + 1)
    data["plain"].data[:, 1] = to[data["plain"].data[:, 1]]
    for key in ("field", "events"):
        for i, c in enumerate(data["schema"][key]):
            if c["type"] == "card":
                data[key].data[:, i] = to[data[key].data[:, i]]

    weights = np.array([float(w) for w in args.run_weights.split(",")] if args.run_weights else [1.0] * len(args.runs), np.float32)
    if len(weights) != len(args.runs):
        raise SystemExit("--run-weights の数が run の数と違います")
    device = pick_device()
    model = BoardNet(data["x"].shape[1], data["schema"], len(vocab) + 1, [int(h) for h in args.hidden.split(",") if h], args.card_dim, args.kind_dim, args.token_hidden, args.token_out, args.dropout).to(device)
    print(f"device {device}, vocab {len(vocab)} cards, parameters {sum(p.numel() for p in model.parameters())}", flush=True)
    keep_base = warm_start(model, data, vocab, base) if base else None
    if args.freeze_base and keep_base is None:
        raise SystemExit("--freeze-base には --init が要ります")
    trained = [p for n, p in model.named_parameters() if not args.freeze_base or n.split(".")[0] in ("field", "events", "kinds") or n == "mlp.0.weight"]
    # weight decay は最初の層の元の重みも縮めてしまうので、元の重みを動かさないときは掛けない。
    opt = torch.optim.AdamW(trained, lr=args.lr, weight_decay=0.0 if args.freeze_base else args.weight_decay)
    best, best_state, stale = float("inf"), None, 0
    if base:
        loss, acc = score(run(model, data, held, device, 8192), y[held])
        best, best_state = loss, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        print(f"epoch   0  val logloss {loss:.4f}  accuracy {acc * 100:.1f}%  ({args.init})", flush=True)
    for epoch in range(args.epochs):
        t = time.time()
        model.train()
        order = rng.permutation(train)

        def make(i):
            rows = order[i * args.batch : (i + 1) * args.batch]
            return batch_of(data, rows) + [torch.from_numpy(y[rows]), torch.from_numpy(weights[source[rows]])]

        for b in prefetch(make, len(order) // args.batch if len(order) >= args.batch else 1):
            *inputs, yb, wb = (v.to(device) for v in b)
            loss = (nn.functional.binary_cross_entropy_with_logits(model(*inputs), yb, reduction="none") * wb).sum() / wb.sum()
            opt.zero_grad()
            loss.backward()
            if args.freeze_base:
                model.mlp[0].weight.grad[:, keep_base] = 0
            opt.step()
        loss, acc = score(run(model, data, held, device, 8192), y[held])
        mark = ""
        if loss < best:
            best, best_state, stale, mark = loss, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}, 0, " *"
        else:
            stale += 1
        print(f"epoch {epoch + 1:3d}  val logloss {loss:.4f}  accuracy {acc * 100:.1f}%  ({time.time() - t:.1f}s){mark}", flush=True)
        if stale >= args.patience:
            break

    model.load_state_dict(best_state)
    logits = run(model, data, held, device, 8192)
    # run ごとの検証 logloss（新しい run の盤面にどれだけ合っているかを見る）。
    for k, r in enumerate(args.runs):
        m = source[held] == k
        if m.any():
            loss, acc = score(logits[m], y[held][m])
            print(f"  {r}: val logloss {loss:.4f}, accuracy {acc * 100:.1f}%, {int(m.sum())} rows, weight {weights[k]:g}")
    out = export(model, data, vocab)
    out["val"] = {"logloss": best, "rows": len(held)}
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"best val logloss {best:.4f} -> {args.out} ({os.path.getsize(args.out) / 1e6:.1f} MB)")
    if args.dump:
        rows = held[: args.dump_rows]
        json.dump({"runs": args.runs, "rows": rows.tolist(), "logits": logits[: len(rows)].tolist()}, open(args.dump, "w"))


if __name__ == "__main__":
    main()
