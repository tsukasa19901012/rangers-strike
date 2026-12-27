"""盤面を再現できる入力（src/ai/boardTokens.ts、scripts/boardRows.ts が書く shard-*.br*）の読み込みとネット。train_board.py が使う。

1 行（盤面を 1 人のプレイヤーから見たもの）の入力:
  x       標準化した valueFeatures.ts の特徴（float16 で持つ）
  globals int16 × 0.01
  plain   [置き場, カード] の並び。カードのベクトルを置き場ごとに足す
  field   1 件ずつ [カード, カード2, 種類, 効果, 残りの列] を 2 層に通して、置き場ごとに足す
  events  同じ形で、このターン・1 つ前のターンごとに足す
計算の中身・順番は src/ai/valueNet.ts と同じにする（一致は train_board.py --dump と scripts/nn/check_board.ts で確かめる）。

.br* の無い古い run は、カードの枠（.ids、src/ai/cardSlots.ts）を plain に直し、field・events・globals は無し（has_history = 0）で読む。
"""
import glob
import json
import os

import numpy as np
import torch
from torch import nn

from train import arch_columns, make_model

# 古い .ids の置き場 → plain の置き場。self_deck（自分の山札の残り）は unseen に入れる。
OLD_ZONES = {"self_deck": "self_unseen"}


class Ragged:
    """行ごとに長さの違う並び。data は全行の並びをつないだもの（1 件 1 行）、start は行ごとの始まり、count は件数。"""

    def __init__(self, width):
        self.width, self.parts, self.counts = width, [], []

    def add(self, data, count):
        self.parts.append(data)
        self.counts.append(count.astype(np.int32))

    def done(self):
        self.data = np.concatenate(self.parts) if self.parts else np.zeros((0, self.width), np.int16)
        self.count = np.concatenate(self.counts).astype(np.int64)
        self.start = np.concatenate([[0], np.cumsum(self.count)[:-1]])
        self.parts = self.counts = None
        return self

    def take(self, rows):
        """rows の行の並びをつなげて返す: (data, 各件が rows の何番目の行か)。"""
        n = self.count[rows]
        owner = np.repeat(np.arange(len(rows)), n)
        first = np.repeat(self.start[rows] - np.concatenate([[0], np.cumsum(n)[:-1]]), n)
        return self.data[first + np.arange(len(owner))], owner


def old_plain(ids, zones, schema):
    """古いカードの枠（.ids）を [置き場, カード] の並びにする。"""
    index = {z: i for i, z in enumerate(schema["plainZones"])}
    zone_of = np.concatenate([np.full(n, index.get(OLD_ZONES.get(z, z), -1), np.int16) for z, n in zones])
    row, col = np.nonzero((ids > 0) & (zone_of >= 0))
    return np.stack([zone_of[col], ids[row, col].astype(np.int16)], axis=1), np.bincount(row, minlength=len(ids))


def run_dirs(tops):
    """features.json の無いフォルダは、その下の run（小分けにして回したもの）をまとめて読む。"""
    for k, top in enumerate(tops):
        here = [top] if os.path.exists(os.path.join(top, "features.json")) else sorted(glob.glob(os.path.join(top, "*", "")))
        for d in here:
            yield k, d


def read_rows(path, width):
    """途中で止めたシャードは最後の行が欠けていることがあるので、行の幅で切り詰める。"""
    raw = np.memmap(path, np.float32, "r") if os.path.getsize(path) >= 4 * width else np.zeros(0, np.float32)
    return raw[: len(raw) // width * width].reshape(-1, width)


def load(tops, arch=None):
    schema, vocab, cols, version = None, None, None, None
    shards = []
    for k, d in run_dirs(tops):
        meta = json.load(open(os.path.join(d, "features.json")))
        backfill = arch is not None and meta["version"] == 2
        here = meta["columns"] + arch["columns"] if backfill else meta["columns"]
        if cols is None:
            cols, version = here, 3 if backfill else meta["version"]
        elif here != cols:
            raise SystemExit(f"{d}: 特徴の列が他のデータと違います")
        if "board" in meta:
            if schema is not None and meta["board"] != schema:
                raise SystemExit(f"{d}: 盤面の入力の形（board）が他のデータと違います")
            schema, vocab = meta["board"], (vocab or meta["cardVocab"])
        for f in sorted(x for x in glob.glob(os.path.join(d, "shard-*.f32")) if ".pol" not in os.path.basename(x)):
            shards.append((k, f[: -len(".f32")], meta, backfill))
    if schema is None:
        raise SystemExit("盤面を再現できる入力（shard-*.br*）のある run がありません")
    index = {c: i + 1 for i, c in enumerate(vocab)}

    def rows_of(base, meta, backfill, step=1):
        a = read_rows(base + ".f32", len(meta["columns"]))
        return arch_columns(np.array(a), base + ".jsonl", arch)[::step] if backfill else a[::step]

    # 平均と分散は 5 行ごとに抜き出して求める（全部を float32 で一度に持たない）。
    n, s1, s2 = 0, 0.0, 0.0
    for _, base, meta, backfill in shards:
        x = np.asarray(rows_of(base, meta, backfill, 5)[:, 3:], np.float64)
        n, s1, s2 = n + len(x), s1 + x.sum(axis=0), s2 + (x * x).sum(axis=0)
    mean = (s1 / n).astype(np.float32)
    std = np.sqrt(np.maximum(s2 / n - (s1 / n) ** 2, 0)).astype(np.float32)
    std[std < 1e-6] = 1.0

    plain, field, events = Ragged(2), Ragged(len(schema["field"])), Ragged(len(schema["events"]))
    ng = len(schema["globals"])
    # 特徴は一番大きいので、行の数だけ先に場所を取ってから詰める（つなぎ直すと一時的に 2 倍のメモリが要る）。
    total = sum(os.path.getsize(base + ".f32") // (4 * len(meta["columns"])) for _, base, meta, _ in shards)
    xs, used = np.empty((total, len(cols) - 3), np.float16), 0
    ys, games, source, globs = [], [], [], []
    for i, (k, base, meta, backfill) in enumerate(shards):
        a = rows_of(base, meta, backfill)
        m = len(a)
        if "board" in meta:
            count = np.fromfile(base + ".brn", np.uint16)
            count = count[: len(count) // 3 * 3].reshape(-1, 3).astype(np.int64)
            g = np.fromfile(base + ".brg", np.int16)
            g = g[: len(g) // ng * ng].reshape(-1, ng)
            data = []
            m = min(m, len(count), len(g))
            for j, (ext, r) in enumerate((("brp", plain), ("brf", field), ("bre", events))):
                t = np.fromfile(f"{base}.{ext}", np.int16)
                t = t[: len(t) // r.width * r.width].reshape(-1, r.width)
                m = min(m, int(np.searchsorted(np.cumsum(count[:, j]), len(t), side="right")))
                data.append(t)
            for j, r in enumerate((plain, field, events)):
                r.add(data[j][: count[:m, j].sum()], count[:m, j])
            globs.append(g[:m])
        else:
            zero = np.zeros(m, np.int64)
            field.add(np.zeros((0, field.width), np.int16), zero)
            events.add(np.zeros((0, events.width), np.int16), zero)
            globs.append(np.zeros((m, ng), np.int16))
            if "cardVocab" in meta and os.path.exists(base + ".ids"):
                width = sum(c for _, c in meta["cardZones"])
                ids = np.fromfile(base + ".ids", np.uint16)
                ids = ids[: len(ids) // width * width].reshape(-1, width)[:m]
                to = np.array([0] + [index.get(c, 0) for c in meta["cardVocab"]], np.int16)
                t, c = old_plain(to[ids], meta["cardZones"], schema)
                plain.add(t, np.concatenate([c, np.zeros(m - len(ids), np.int64)]))
            else:
                plain.add(np.zeros((0, 2), np.int16), zero)
        a = np.asarray(a[:m])
        xs[used : used + m] = (a[:, 3:] - mean) / std
        used += m
        ys.append(a[:, 0].copy())
        # 別のシャード・run の同じ試合番号と混ざらないよう、ファイルごとにずらす。
        games.append(a[:, 1].astype(np.int64) + i * 10_000_000)
        source.append(np.full(m, k, np.int8))
    return {
        "cols": cols, "version": version, "schema": schema, "vocab": vocab, "mean": mean, "std": std,
        "x": xs[:used], "y": np.concatenate(ys), "game": np.concatenate(games), "source": np.concatenate(source),
        "globals": np.concatenate(globs), "plain": plain.done(), "field": field.done(), "events": events.done(),
    }


def bucket(n):
    """MPS は大きさの違う入力ごとに計算を組み直すので、件数を 2 の冪とその 1.5 倍に切り上げる。"""
    b = 256
    while b < n:
        if b * 3 // 2 >= n:
            return b * 3 // 2
        b *= 2
    return b


def pad(data, owner, rows):
    """件数を bucket に揃える。埋めた分は rows 番目（使わない行）に足す。"""
    n = bucket(len(owner))
    d = np.zeros((n, data.shape[1]), np.int32)
    o = np.full(n, rows, np.int64)
    d[: len(owner)], o[: len(owner)] = data, owner
    return torch.from_numpy(d), torch.from_numpy(o)


def batch_of(data, rows):
    n = len(rows)
    return [
        torch.from_numpy(data["x"][rows].astype(np.float32)),
        torch.from_numpy(data["globals"][rows].astype(np.float32)),
        *(t for key in ("plain", "field", "events") for t in pad(*data[key].take(rows), n)),
    ]


class TokenNet(nn.Module):
    """field・events の 1 件ずつを 2 層に通し、置き場ごとに足す。"""

    def __init__(self, columns, card_dim, kind_dim, hidden, out, scale):
        super().__init__()
        self.columns, self.scale, self.out = columns, scale, out
        self.pool_at, self.pools = next((i, c["n"]) for i, c in enumerate(columns) if c["type"] == "pool")
        inp = 0
        for i, c in enumerate(columns):
            if c["type"] in ("card", "kind"):
                inp += card_dim if c["type"] == "card" else kind_dim
            elif c["type"] == "num":
                inp += 1
            elif c["type"] == "bits":
                self.register_buffer(f"pow{i}", 2 ** torch.arange(len(c["names"]), dtype=torch.int32), persistent=False)
                inp += len(c["names"])
            else:
                self.register_buffer(f"eye{i}", torch.eye(c["n"]), persistent=False)
                inp += c["n"]
        self.layers = nn.Sequential(nn.Linear(inp, hidden), nn.ReLU(), nn.Linear(hidden, out), nn.ReLU())

    def forward(self, t, owner, rows, cards, kinds):
        first, rest = [], []
        for i, c in enumerate(self.columns):
            v = t[:, i]
            if c["type"] == "card":
                first.append(cards(v))
            elif c["type"] == "kind":
                first.append(kinds(v))
            elif c["type"] == "num":
                rest.append((v.float() * c["scale"])[:, None])
            elif c["type"] == "bits":
                rest.append(((v[:, None] // getattr(self, f"pow{i}")) % 2).float())
            else:
                rest.append(getattr(self, f"eye{i}")[v])
        h = self.layers(torch.cat(first + rest, dim=1))
        pooled = torch.zeros((rows + 1) * self.pools, self.out, device=h.device)
        pooled = pooled.index_add(0, owner * self.pools + t[:, self.pool_at], h)
        return pooled[: rows * self.pools].view(rows, -1) * self.scale


class BoardNet(nn.Module):
    def __init__(self, dim, schema, vocab_size, hidden, card_dim=16, kind_dim=8, token_hidden=32, token_out=16, dropout=0.0):
        super().__init__()
        self.schema = schema
        self.cards = nn.Embedding(vocab_size, card_dim, padding_idx=0)
        self.kinds = nn.Embedding(schema["kindBuckets"], kind_dim, padding_idx=0)
        for e in (self.cards, self.kinds):
            nn.init.normal_(e.weight, std=0.05)
            with torch.no_grad():
                e.weight[0].zero_()
        self.register_buffer("plain_scale", torch.tensor(schema["plainScales"], dtype=torch.float32), persistent=False)
        self.field = TokenNet(schema["field"], card_dim, kind_dim, token_hidden, token_out, schema["fieldPoolScale"])
        self.events = TokenNet(schema["events"], card_dim, kind_dim, token_hidden, token_out, schema["eventPoolScale"])
        self.zones = len(schema["plainZones"])
        self.drop = nn.Dropout(dropout)
        self.mlp = make_model(dim + len(schema["globals"]) + self.zones * card_dim + (self.field.pools + self.events.pools) * token_out, hidden)

    def forward(self, x, g, pt, po, ft, fo, et, eo):
        n = len(x)
        zone = pt[:, 0].long()
        e = self.cards(pt[:, 1]) * self.plain_scale[zone][:, None]
        plain = torch.zeros((n + 1) * self.zones, e.shape[1], device=e.device).index_add(0, po * self.zones + zone, e)
        parts = [
            plain[: n * self.zones].view(n, -1),
            self.field(ft, fo, n, self.cards, self.kinds),
            self.events(et, eo, n, self.cards, self.kinds),
        ]
        return self.mlp(torch.cat([x, g * self.schema["globalScale"], self.drop(torch.cat(parts, dim=1))], dim=1)).squeeze(1)


def warm_start(model, data, vocab, base):
    """今までの入力の重み（train.py --embed の JSON）を写し、それ以外の入力の重みを 0 にする。
    写した入力の列（最初の層の重みの列番号、BoolTensor）を返す。"""
    emb, schema = base["embed"], data["schema"]
    if base["columns"] != data["cols"][3:]:
        raise SystemExit("--init: 特徴の列がデータと違います")
    if emb["dim"] != model.cards.embedding_dim or [len(l["b"]) for l in base["layers"]] != [m.out_features for m in model.mlp if isinstance(m, nn.Linear)]:
        raise SystemExit("--init: カードの次元（--card-dim）か隠れ層（--hidden）が違います")
    index, d = {c: i + 1 for i, c in enumerate(emb["vocab"])}, emb["dim"]
    first, xs = np.array(base["layers"][0]["w"], np.float32), len(base["columns"])
    w = np.zeros(tuple(model.mlp[0].weight.shape), np.float32)
    kept = np.zeros(w.shape[1], bool)
    # 標準化の平均・分散の違いを、重みとバイアスで打ち消す。
    mean, std = np.array(base["mean"], np.float32), np.array(base["std"], np.float32)
    w[:, :xs], kept[:xs] = first[:, :xs] * (data["std"] / std), True
    bias = np.array(base["layers"][0]["b"], np.float32) + first[:, :xs] @ ((data["mean"] - mean) / std)
    at = xs + len(schema["globals"])
    for i, (zone, n) in enumerate(emb["zones"]):
        j = schema["plainZones"].index(OLD_ZONES.get(zone, zone))
        here = slice(at + j * d, at + (j + 1) * d)
        w[:, here], kept[here] = first[:, xs + i * d : xs + (i + 1) * d] / (n ** 0.5 * schema["plainScales"][j]), True
    linear = [m for m in model.mlp if isinstance(m, nn.Linear)]
    with torch.no_grad():
        table = torch.tensor(emb["table"], dtype=torch.float32)
        for i, c in enumerate(vocab):
            model.cards.weight[i + 1] = table[index[c]] if c in index else 0.0
        linear[0].weight.copy_(torch.from_numpy(w))
        linear[0].bias.copy_(torch.from_numpy(bias))
        for m, l in zip(linear[1:], base["layers"][1:]):
            m.weight.copy_(torch.tensor(l["w"]))
            m.bias.copy_(torch.tensor(l["b"]))
    return torch.from_numpy(kept).to(model.mlp[0].weight.device)


def export(model, data, vocab):
    """src/ai/valueNet.ts の ValueNetWeights（board つき）の形にする。"""
    arr = lambda t: t.detach().cpu().numpy().round(6).tolist()
    layers = lambda m: [{"w": arr(l.weight), "b": arr(l.bias)} for l in m if isinstance(l, nn.Linear)]
    return {
        "featureVersion": data["version"], "columns": data["cols"][3:], "mean": data["mean"].tolist(), "std": data["std"].tolist(),
        "layers": layers(model.mlp),
        "board": {
            "schema": data["schema"], "vocab": vocab,
            "cardDim": model.cards.embedding_dim, "cards": arr(model.cards.weight),
            "kindDim": model.kinds.embedding_dim, "kinds": arr(model.kinds.weight),
            "field": layers(model.field.layers), "events": layers(model.events.layers),
        },
    }
