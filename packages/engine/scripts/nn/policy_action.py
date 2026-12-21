"""方策ネットワーク p2（手そのものに点を付ける形）。train_policy.py --arch action から呼ぶ。

2026-12-16、DeNA のポケポケ RL 講演（CEDEC 2026）を参考にした 3 点:
  1. 手そのものに点を付ける: 指す前の盤面を「盤面の塔」で 1 回だけ読み、各候補は [盤面の塔の出力, 手の種類, 動かすカード・
     対象のカードの埋め込み, 盤面の変化（指した後 − 指す前）] を「手の塔」で採点する（ゲーム側は src/ai/policyNet.ts）。
     支払いの開始など盤面が変わらない途中の手も、教師の点は「その手のあとターンの終わり（深い読みなら相手のターンの終わり）まで
     指し進めた点」なので、手が完了したときの伸びが途中の手にもそのまま付く（講演の「原子行動に同じ伸びを配る」）。
  2. 盤面が進まない手（盤面の特徴もカードも変わらない、フェイズを終える手以外）で選ばれなかったものの確率に罰則を足す
     （--noprog-penalty）。悪い手として盤面の評価を下げるのではなく、その手だけを抑える（講演の「罰則の項」）。
  3. 教師は「選ばれた 1 手」ではなく、読みの点を softmax(点/temp) にした分布（--temp）。

データは scripts/selfplay.ts --policy-out の shard-*.pol2.f32 / .pol2.ids（決定ごとに指す前の行 + 候補の行）。
"""
import glob
import json
import os
import time

import numpy as np
import torch
from torch import nn

from train import pick_device


def load(tops):
    """全シャードを読む。決定（group）ごとに指す前の盤面 1 行、候補は複数行。"""
    meta0 = None
    bx, bids, cx, cids, act, ac, sc, ch, cg, game_of_group = [], [], [], [], [], [], [], [], [], []
    vocab_all = None
    n_groups, n_files = 0, 0
    dirs = [d for top in tops for d in ([top] if os.path.exists(os.path.join(top, "features.json")) else sorted(glob.glob(os.path.join(top, "*", ""))))]
    for d in dirs:
        files = sorted(glob.glob(os.path.join(d, "shard-*.pol2.f32")))
        if not files:
            continue
        meta = json.load(open(os.path.join(d, "features.json")))
        key = (meta["columns"][3:], meta["cardZones"], meta["actionTypes"], meta["actionExtra"], meta["cardVocab"])
        if meta0 is None:
            meta0, vocab_all = key, np.array([""] + meta["cardVocab"], dtype=object)
        elif key != meta0:
            raise SystemExit(f"{d}: 特徴の列・カードの枠・手の種類・語彙が他のデータと違います")
        cols, zones, types, extra, _ = meta0
        F, A = len(cols), len(types) + len(extra)
        S = sum(n for _, n in zones)
        width, iw = 5 + A + F, S + 2
        for f in files:
            raw = np.fromfile(f, dtype=np.float32)
            a = raw[: len(raw) // width * width].reshape(-1, width)
            idr = np.fromfile(f[: -len(".f32")] + ".ids", dtype=np.uint16)
            n = min(len(a), len(idr) // iw)
            a, idr = a[:n], idr[: n * iw].reshape(-1, iw)
            if n == 0:
                continue
            is_before = a[:, 4] < -0.5
            g = np.cumsum(is_before) - 1  # 行が属する決定（ファイル内の番号）
            if g[0] < 0:
                raise SystemExit(f"{f}: 先頭が指す前の行ではありません")
            # 途中で止めたシャードの最後の決定は候補が欠けているかもしれないので捨てる。
            last_complete = g.max() if raw.size % width == 0 and len(idr) == n * iw else g.max() - 1
            keep = g <= last_complete
            a, idr, g, is_before = a[keep], idr[keep], g[keep], is_before[keep]
            if len(a) == 0:
                continue
            b = np.flatnonzero(is_before)
            c = np.flatnonzero(~is_before)
            bx.append(a[b, 5 + A :])
            bids.append(idr[b, :S])
            game_of_group.append(a[b, 1].astype(np.int64) + n_files * 10_000_000)
            cx.append(a[c, 5 + A :])
            cids.append(idr[c, :S])
            act.append(a[c, 5 : 5 + A])
            ac.append(idr[c, S:])
            sc.append(a[c, 3])
            ch.append(a[c, 4])
            cg.append(g[c] + n_groups)
            n_groups += len(b)
            n_files += 1
    if meta0 is None:
        raise SystemExit("shard-*.pol2.f32 がありません（scripts/selfplay.ts --policy-out で作る）")
    cols, zones, types, extra, _ = meta0
    return dict(
        cols=cols, zones=[tuple(z) for z in zones], types=types, extra=extra, vocab_all=vocab_all,
        bx=np.concatenate(bx), bids=np.concatenate(bids), game=np.concatenate(game_of_group),
        cx=np.concatenate(cx), cids=np.concatenate(cids), act=np.concatenate(act), ac=np.concatenate(ac),
        score=np.concatenate(sc), chosen=np.concatenate(ch), group=np.concatenate(cg),
    )


class ActionPolicy(nn.Module):
    def __init__(self, F, A, vocab_size, emb_dim, zones, state_hidden, head_hidden):
        super().__init__()
        self.emb = nn.Embedding(vocab_size, emb_dim, padding_idx=0)
        nn.init.normal_(self.emb.weight, std=0.05)
        with torch.no_grad():
            self.emb.weight[0].zero_()
        S = sum(n for _, n in zones)
        # 枠 → ゾーンの和（1/sqrt(枠の数) 倍）を行列で。
        m = torch.zeros(S, len(zones))
        k = 0
        for z, (_, n) in enumerate(zones):
            m[k : k + n, z] = 1 / (n ** 0.5)
            k += n
        self.register_buffer("pool", m)
        self.Z, self.d = len(zones), emb_dim
        layers, last = [], F + emb_dim * len(zones)
        for h in state_hidden:
            layers += [nn.Linear(last, h), nn.ReLU()]
            last = h
        self.state = nn.Sequential(*layers)
        layers, last = [], last + A + 2 * emb_dim + F + emb_dim * len(zones)
        for h in head_hidden:
            layers += [nn.Linear(last, h), nn.ReLU()]
            last = h
        layers.append(nn.Linear(last, 1))
        self.head = nn.Sequential(*layers)

    def zone_sums(self, ids):
        e = self.emb(ids)  # (N, S, d)
        return torch.einsum("nsd,sz->nzd", e, self.pool).reshape(len(ids), self.Z * self.d)

    def forward(self, bxn, bids, gidx, diff, cids, act, actor_target):
        zb = self.zone_sums(bids)
        h = self.state(torch.cat([bxn, zb], dim=1))
        x = torch.cat([h[gidx], act, self.emb(actor_target).reshape(len(act), 2 * self.d), diff, self.zone_sums(cids) - zb[gidx]], dim=1)
        return self.head(x).squeeze(1)


def group_log_softmax(logits, gidx, n_groups):
    m = torch.full((n_groups,), -1e30, device=logits.device).scatter_reduce(0, gidx, logits, reduce="amax")
    e = torch.exp(logits - m[gidx])
    s = torch.zeros(n_groups, device=logits.device).index_add(0, gidx, e)
    return logits - m[gidx] - torch.log(s[gidx])


def run(args):
    D = load(args.runs)
    cols, zones, types, extra = D["cols"], D["zones"], D["types"], D["extra"]
    group, score, chosen = D["group"], D["score"], D["chosen"]
    n_groups = len(D["bx"])
    # 一番と二番の点の差が小さい決定（どちらでもよい手）は使わない。
    order = np.lexsort((-score, group))
    first = np.r_[True, group[order][1:] != group[order][:-1]]
    top = np.full(n_groups, -np.inf)
    second = np.full(n_groups, -np.inf)
    top[group[order][first]] = score[order][first]
    sec = np.r_[False, first[:-1]] & ~first
    second[group[order][sec]] = score[order][sec]
    ncand = np.bincount(group, minlength=n_groups)
    usable = ((top - second) >= args.min_gap) & (ncand > 1)
    if getattr(args, "charge_only", False):
        # チャージの決定（候補にチャージの手がある決定）だけを使う。Lv7 の深い読みはチャージだけなので、その置き換えを試す用。
        ccols = [types.index(t) for t in ("charge_power", "charge_command") if t in types]
        is_charge = np.zeros(n_groups, dtype=bool)
        np.logical_or.at(is_charge, group, D["act"][:, ccols].max(axis=1) > 0.5)
        print(f"charge-only: {int((usable & is_charge).sum())} of {int(usable.sum())} usable decisions")
        usable &= is_charge
    print(f"decisions {n_groups} ({int(usable.sum())} usable, gap >= {args.min_gap}), candidate rows {len(group)}, mean candidates {len(group) / max(1, n_groups):.2f}")
    gmap = np.full(n_groups, -1)
    gmap[usable] = np.arange(int(usable.sum()))
    keep_c = usable[group]
    bx, bids, game = D["bx"][usable], D["bids"][usable], D["game"][usable]
    cx, cids, act, ac = D["cx"][keep_c], D["cids"][keep_c], D["act"][keep_c], D["ac"][keep_c]
    score, chosen, group = score[keep_c], chosen[keep_c], gmap[group[keep_c]]
    n_groups = len(bx)
    F, A = len(cols), len(types) + len(extra)
    if not args.keep_duplicates:
        # 盤面の上で区別できない候補（同じカードの別の 1 枚を出すなど: 指した後の盤面・カード・手の特徴がすべて同じ）を 1 つにまとめる。
        # 読みはどれか 1 つを選ぶので、まとめないと同じ手なのに正解が揺れる（Kaggle PTCG コンペ 56 位の解法で一致率 62% → 75%）。
        key = np.concatenate([group[:, None].astype(np.float32).view(np.uint8), cx.view(np.uint8), cids.astype(np.uint16).view(np.uint8), act.view(np.uint8), ac.astype(np.uint16).view(np.uint8)], axis=1)
        _, first_idx, inv = np.unique(np.ascontiguousarray(key).view(np.dtype((np.void, key.shape[1]))).ravel(), return_index=True, return_inverse=True)
        inv = inv.ravel()
        dup = len(group) - len(first_idx)
        best_score = np.full(len(first_idx), -np.inf)
        np.maximum.at(best_score, inv, score)
        any_chosen = np.zeros(len(first_idx))
        np.maximum.at(any_chosen, inv, chosen)
        keep_rows = np.sort(first_idx)
        pos = np.empty(len(first_idx), dtype=np.int64)
        pos[np.argsort(first_idx)] = np.arange(len(first_idx))  # unique 番号 → keep_rows の位置
        rows_of_unique = keep_rows[pos]
        score2, chosen2 = score.copy(), chosen.copy()
        score2[rows_of_unique] = best_score
        chosen2[rows_of_unique] = any_chosen
        cx, cids, act, ac = cx[keep_rows], cids[keep_rows], act[keep_rows], ac[keep_rows]
        score, chosen, group = score2[keep_rows], chosen2[keep_rows], group[keep_rows]
        ncand = np.bincount(group, minlength=n_groups)
        groups_dup = int((np.bincount(inv, minlength=len(first_idx)) > 1).sum())
        print(f"merged {dup} indistinguishable candidates ({groups_dup} sets); decisions left with 1 candidate: {int((ncand == 1).sum())} (dropped)")
        ok = ncand > 1
        if not ok.all():
            gm = np.full(n_groups, -1)
            gm[ok] = np.arange(int(ok.sum()))
            kr = ok[group]
            cx, cids, act, ac, score, chosen = cx[kr], cids[kr], act[kr], ac[kr], score[kr], chosen[kr]
            group = gm[group[kr]]
            bx, bids, game = bx[ok], bids[ok], game[ok]
            n_groups = len(bx)

    init = json.load(open(args.init)) if args.init else None
    vocab_all = D["vocab_all"]
    if init:
        if init.get("columns", cols) != cols or len(init["mean"]) != F:
            raise SystemExit("--init の特徴の列がデータと違います")
        if "embed" not in init:
            raise SystemExit("--init はカード埋め込みのある価値ネットワーク（train.py --embed）にしてください")
        mean, std = np.array(init["mean"], np.float32), np.array(init["std"], np.float32)
        vocab, emb_dim = init["embed"]["vocab"], init["embed"]["dim"]
        state_hidden = [len(l["b"]) for l in init["layers"][:-1]]
    else:
        mean, std = bx.mean(axis=0), bx.std(axis=0)
        std[std < 1e-6] = 1.0
        counts = np.bincount(bids.ravel(), minlength=len(vocab_all)) + np.bincount(cids.ravel(), minlength=len(vocab_all))
        vocab = [str(vocab_all[i]) for i in range(1, len(vocab_all)) if counts[i] >= 20]
        emb_dim = args.embed
        state_hidden = [int(h) for h in args.hidden.split(",") if h]
    head_hidden = [int(h) for h in args.head_hidden.split(",") if h]
    # データの語彙番号 → モデルの語彙番号。
    index = {s: i + 1 for i, s in enumerate(vocab)}
    remap = np.array([0] + [index.get(str(s), 0) for s in vocab_all[1:]], dtype=np.int64)
    bids, cids, ac = remap[bids], remap[cids], remap[ac]

    diff = cx - bx[group]
    diff_std = diff.std(axis=0)
    diff_std[diff_std < 1e-6] = 1.0
    # 盤面が進まない手: 数値の特徴もカードの枠も変わらない（フェイズを終える手は除く）。
    end_col = types.index("end_phase")
    noprog = (np.abs(diff).max(axis=1) < 1e-6) & (cids == bids[group]).all(axis=1) & (act[:, end_col] < 0.5)
    bxn = ((bx - mean) / std).astype(np.float32)
    diffn = (diff / diff_std).astype(np.float32)
    # ゲーム側との突き合わせ用に、検証の最初の決定の生の入力を取っておく（--dump-val）。
    inv = np.array([""] + list(vocab), dtype=object)
    dump = []
    if args.dump_val:
        vg = np.flatnonzero((game * 2654435761 % 10) == 0)[: args.dump_val]
        for g0 in vg:
            for r in np.flatnonzero(group == g0):
                dump.append({"group": int(g0), "row": int(r), "before": bx[g0].tolist(), "beforeIds": inv[bids[g0]].tolist(), "after": cx[r].tolist(), "afterIds": inv[cids[r]].tolist(), "act": act[r].tolist(), "actor": inv[ac[r, 0]], "target": inv[ac[r, 1]]})
    del cx, diff
    print(f"no-progress candidates {int(noprog.sum())} ({noprog.mean() * 100:.1f}%), chosen among them {int((noprog & (chosen > 0.5)).sum())}")

    starts = np.r_[0, np.flatnonzero(group[1:] != group[:-1]) + 1]
    lens = np.diff(np.r_[starts, len(group)])
    assert len(starts) == n_groups and (group[starts] == np.arange(n_groups)).all()
    target = (chosen > 0.5).astype(np.float32)
    if args.temp > 0:
        z = score / args.temp
        z = z - np.repeat(np.maximum.reduceat(z, starts), lens)
        e = np.exp(z)
        target = (e / np.repeat(np.add.reduceat(e, starts), lens)).astype(np.float32)
    pen = (noprog & (chosen < 0.5)).astype(np.float32)

    device = pick_device()
    model = ActionPolicy(F, A, len(vocab) + 1, emb_dim, zones, state_hidden, head_hidden)
    if init:
        lin = [m for m in model.state if isinstance(m, nn.Linear)]
        with torch.no_grad():
            for l, w in zip(lin, init["layers"][:-1]):
                l.weight.copy_(torch.tensor(w["w"]))
                l.bias.copy_(torch.tensor(w["b"]))
            model.emb.weight.copy_(torch.tensor(init["embed"]["table"]))
    model = model.to(device)

    T = lambda a: torch.from_numpy(np.ascontiguousarray(a))
    t_bx, t_bids, t_diff, t_cids, t_act, t_ac = T(bxn), T(bids), T(diffn), T(cids), T(act), T(ac)
    t_target, t_pen, t_chosen = T(target), T(pen), T(chosen > 0.5)
    t_st, t_ln = T(starts), T(lens)

    def batch(gs):
        gs = torch.as_tensor(gs)
        ln = t_ln[gs]
        gid = torch.repeat_interleave(torch.arange(len(gs)), ln)
        offs = torch.arange(int(ln.sum())) - torch.repeat_interleave(torch.cumsum(ln, 0) - ln, ln)
        rows = torch.repeat_interleave(t_st[gs], ln) + offs
        lg = model(t_bx[gs].to(device), t_bids[gs].to(device), gid.to(device), t_diff[rows].to(device), t_cids[rows].to(device), t_act[rows].to(device), t_ac[rows].to(device))
        return lg, gid.to(device), rows, len(gs)

    def evaluate(gs, column=None):
        """一番点の高い候補が読みの選んだ手と一致した割合、選んだ手が上位 3・7 手に入った割合、選んだ手の平均 -log p。"""
        model.eval()
        hit, top3, top7, nll, n = 0, 0, 0, 0.0, 0
        with torch.no_grad():
            for i in range(0, len(gs), 2048):
                if column is None:
                    lg, gid, rows, k = batch(gs[i : i + 2048])
                else:
                    sub = torch.as_tensor(gs[i : i + 2048])
                    ln = t_ln[sub]
                    gid = torch.repeat_interleave(torch.arange(len(sub)), ln).to(device)
                    offs = torch.arange(int(ln.sum())) - torch.repeat_interleave(torch.cumsum(ln, 0) - ln, ln)
                    rows = torch.repeat_interleave(t_st[sub], ln) + offs
                    lg, k = column[rows].to(device), len(sub)
                lp = group_log_softmax(lg, gid, k)
                c = t_chosen[rows].to(device)
                # 選んだ手より点の高い候補の数（順位 - 1）。
                lc = torch.zeros(k, device=device).index_add(0, gid[c], lg[c])
                rank = torch.zeros(k, device=device).index_add(0, gid, (lg > lc[gid]).float())
                hit += int((rank < 1).sum())
                top3 += int((rank < 3).sum())
                top7 += int((rank < 7).sum())
                nll += float(-lp[c].sum())
                n += k
        model.train()
        return hit / n, top3 / n, top7 / n, nll / n

    val_group = (game * 2654435761 % 10) == 0
    tr, va = np.flatnonzero(~val_group), np.flatnonzero(val_group)
    print(f"device {device}, train decisions {len(tr)}, val decisions {len(va)}, state {state_hidden}, head {head_hidden}, embed {emb_dim}, vocab {len(vocab)}, temp {args.temp}, noprog-penalty {args.noprog_penalty}")
    ev = cols.index("eval")
    # 手書き評価（指した後の盤面の eval 列）で選んだ場合。
    eval_after = T((diffn[:, ev] * diff_std[ev] + bx[group][:, ev]).astype(np.float32))
    print("hand-written eval: val top-1 %.1f%%  top-3 %.1f%%  top-7 %.1f%%" % tuple(x * 100 for x in evaluate(va, column=eval_after)[:3]))
    print(f"random: val top-1 {float(np.mean(1.0 / lens[va])) * 100:.1f}%")
    acc = evaluate(va)
    print("start: val top-1 %.1f%%  top-3 %.1f%%  top-7 %.1f%%  nll %.4f" % (acc[0] * 100, acc[1] * 100, acc[2] * 100, acc[3]))

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)
    best, best_state, stale = acc[3], {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}, 0
    for epoch in range(args.epochs):
        t = time.time()
        perm = tr[np.random.permutation(len(tr))]
        for i in range(0, len(perm), args.groups_per_batch):
            lg, gid, rows, k = batch(perm[i : i + args.groups_per_batch])
            lp = group_log_softmax(lg, gid, k)
            loss = -(lp * t_target[rows].to(device)).sum() / k
            if args.noprog_penalty > 0:
                loss = loss + args.noprog_penalty * (torch.exp(lp) * t_pen[rows].to(device)).sum() / k
            opt.zero_grad()
            loss.backward()
            opt.step()
        acc = evaluate(va)
        mark = ""
        if acc[3] < best:
            best, best_state, stale, mark = acc[3], {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}, 0, " *"
        else:
            stale += 1
        print("epoch %3d  val top-1 %.1f%%  top-3 %.1f%%  top-7 %.1f%%  nll %.4f  (%.1fs)%s" % (epoch + 1, acc[0] * 100, acc[1] * 100, acc[2] * 100, acc[3], time.time() - t, mark))
        if stale >= args.patience:
            break

    model.load_state_dict(best_state)
    acc = evaluate(va)
    L = lambda seq: [{"w": m.weight.detach().cpu().numpy().round(6).tolist(), "b": m.bias.detach().cpu().numpy().round(6).tolist()} for m in seq if isinstance(m, nn.Linear)]
    out = {
        "kind": "action",
        "featureVersion": init["featureVersion"] if init else 3,
        "columns": cols,
        "mean": mean.tolist(),
        "std": std.tolist(),
        "diffStd": diff_std.astype(np.float32).tolist(),
        "embed": {"dim": emb_dim, "zones": [[z, n] for z, n in zones], "vocab": vocab, "table": model.emb.weight.detach().cpu().numpy().round(6).tolist()},
        "actionTypes": types,
        "state": L(model.state),
        "head": L(model.head),
        "policy": {"valTop1": acc[0], "valTop3": acc[1], "valTop7": acc[2], "valNll": acc[3], "valDecisions": int(len(va)), "temp": args.temp, "noprogPenalty": args.noprog_penalty},
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print("best val top-1 %.1f%% top-3 %.1f%% top-7 %.1f%% nll %.4f -> %s (%.1f MB)" % (acc[0] * 100, acc[1] * 100, acc[2] * 100, acc[3], args.out, os.path.getsize(args.out) / 1e6))
    if dump:
        # ゲーム側（ai/policyNet.ts の logitFromInputs）との突き合わせ用: 生の入力と、このモデルの logit。
        model.eval()
        with torch.no_grad():
            for d in dump:
                lg, gid, rows, _ = batch(np.array([d["group"]]))
                d["logit"] = float(lg[(rows == d["row"]).nonzero()[0, 0]].cpu())
        json.dump(dump, open(args.out + ".val.json", "w"))
