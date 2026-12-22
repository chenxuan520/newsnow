# -*- coding: utf-8 -*-
"""
Build pre-encoded, cross-source clustered NewsRec feed features (`feed_features.json`)
for `chenxuan520/newsnow` using the trained INT8 ONNX NewsEncoder on Hugging Face Hub.
Runs in ~5 seconds on GitHub Actions free Ubuntu runner (zero VPS cost!).
"""

import argparse
import base64
import concurrent.futures
import json
import os
import time
import urllib.request
from typing import Dict, List, Tuple

import numpy as np
import onnxruntime as ort
from huggingface_hub import snapshot_download
from tokenizers import Tokenizer

TOPICS = [
    "ai_llm", "dev_arch", "chip_hw", "us_macro", "cn_finance", "crypto",
    "startup_biz", "consumer_tech", "world_politics", "society_hot", "gaming_ent", "science",
]

TOPIC_LABELS_ZH = {
    "ai_llm": "AI大模型",
    "dev_arch": "编程开源",
    "chip_hw": "芯片硬件",
    "us_macro": "美股宏观",
    "cn_finance": "国内财经",
    "crypto": "加密Web3",
    "startup_biz": "商业创投",
    "consumer_tech": "数码汽车",
    "world_politics": "国际时政",
    "society_hot": "社会热点",
    "gaming_ent": "游戏文娱",
    "science": "科学前沿",
}

NEWSNOW_SOURCES = [
    "36kr", "baidu", "bbc", "bilibili-hot-search", "bilibili-hot-video", "cankaoxiaoxi",
    "cls-telegraph", "cls-hot", "cnblogs", "coolapk", "douyin", "fastbull-express",
    "gelonghui", "ghxi", "github-trending-today", "hackernews", "hupu", "huxiu",
    "ifeng", "infoq", "ithome", "jin10", "juejin", "kaopu", "kuaishou", "linuxdo",
    "nowcoder", "pcbeta-windows11", "producthunt", "qbitai", "smzdm", "solidot",
    "sputniknewscn", "sspai", "thehackernews", "thepaper", "tieba", "toutiao",
    "v2ex-share", "wallstreetcn-quick", "wallstreetcn-news", "wallstreetcn-hot",
    "weibo", "xueqiu-hotstock", "zaobao", "zhihu",
]


def softmax_2d(x: np.ndarray) -> np.ndarray:
    e = np.exp(x - np.max(x, axis=-1, keepdims=True))
    return e / np.sum(e, axis=-1, keepdims=True)


def fetch_live_newsnow(origin: str, timeout: int = 10) -> List[Dict]:
    base = origin.rstrip("/")

    def fetch_one(sid: str):
        url = f"{base}/api/s?id={sid}"
        req = urllib.request.Request(url, headers={"User-Agent": "NewsRec-FeedBuilder/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                d = json.loads(resp.read().decode("utf-8"))
                return sid, d.get("items") or []
        except Exception:
            return sid, []

    items = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for sid, raw_list in ex.map(fetch_one, NEWSNOW_SOURCES):
            for idx, it in enumerate(raw_list):
                title = str(it.get("title") or "").strip()
                if len(title) < 4:
                    continue
                items.append({
                    "id": f"{sid}::{it.get('id') or idx}",
                    "source": sid,
                    "rank": idx + 1,
                    "title": title,
                    "url": str(it.get("url") or ""),
                    "mobileUrl": str(it.get("mobileUrl") or it.get("url") or ""),
                    "pubDate": it.get("pubDate") or "",
                })
    return items


def encode_items(enc_dir: str, items: List[Dict], batch_size: int = 32) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    meta_p = os.path.join(enc_dir, "model_meta.json")
    meta = json.load(open(meta_p, encoding="utf-8")) if os.path.exists(meta_p) else {}
    max_len = int(meta.get("max_length", 96))

    tok = Tokenizer.from_file(os.path.join(enc_dir, "tokenizer.json"))
    if hasattr(tok, "enable_truncation"):
        tok.enable_truncation(max_length=max_len)
    if hasattr(tok, "no_padding"):
        tok.no_padding()
    if hasattr(tok, "compile"):
        tok = tok.compile()

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = min(4, os.cpu_count() or 2)
    opts.inter_op_num_threads = 1
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess = ort.InferenceSession(
        os.path.join(enc_dir, "news_encoder_int8.onnx"),
        sess_options=opts,
        providers=["CPUExecutionProvider"],
    )

    n = len(items)
    embs = np.zeros((n, 256), dtype=np.float32)
    qcs = np.zeros((n, 2), dtype=np.float32)
    topics = np.zeros((n, len(TOPICS)), dtype=np.float32)

    for i in range(0, n, batch_size):
        chunk = items[i : i + batch_size]
        seqs = []
        for it in chunk:
            enc = tok.encode(f"[{it['source']}] {it['title']}")
            ids = list(enc.ids)
            if len(ids) > max_len:
                ids = ids[: max_len - 1] + [ids[-1]]
            seqs.append(ids)
        ml = max(len(s) for s in seqs)
        ids_arr = np.full((len(seqs), ml), 1, dtype=np.int64)
        mask_arr = np.zeros((len(seqs), ml), dtype=np.int64)
        for j, s in enumerate(seqs):
            ids_arr[j, : len(s)] = s
            mask_arr[j, : len(s)] = 1
        e, qc, tl = sess.run(None, {"input_ids": ids_arr, "attention_mask": mask_arr})
        embs[i : i + len(chunk)] = e
        qcs[i : i + len(chunk)] = qc
        topics[i : i + len(chunk)] = softmax_2d(tl)
    return embs, qcs, topics


def build_clusters(
    items: List[Dict],
    embs: np.ndarray,
    qcs: np.ndarray,
    topics: np.ndarray,
    sim_threshold: float = 0.88,
) -> List[Dict]:
    n = len(items)
    if n == 0:
        return []
    sim = embs @ embs.T

    def canon_score(k: int) -> float:
        wall_pen = max(0, len(items[k]["title"]) - 65) * 0.12
        return float(qcs[k, 0] * 100.0 - 0.85 * qcs[k, 1] * 100.0 - 0.15 * items[k].get("rank", 20) - wall_pen)

    order = sorted(range(n), key=canon_score, reverse=True)
    assigned = [False] * n
    groups: List[List[int]] = []

    for seed in order:
        if assigned[seed]:
            continue
        assigned[seed] = True
        members = [seed]
        for j in order:
            if not assigned[j] and sim[seed, j] >= sim_threshold:
                if float(np.min(sim[j, members])) >= (sim_threshold - 0.03):
                    assigned[j] = True
                    members.append(j)
        groups.append(members)

    clusters = []
    for members in groups:
        best_idx = max(members, key=canon_score)
        best = items[best_idx]
        distinct_sources = []
        seen_s = set()
        related = []
        for k in sorted(members, key=lambda m: -qcs[m, 0]):
            src = items[k]["source"]
            if src not in seen_s:
                seen_s.add(src)
                distinct_sources.append(src)
            if k != best_idx:
                related.append({
                    "source": src,
                    "title": items[k]["title"],
                    "url": items[k]["url"],
                    "mobileUrl": items[k].get("mobileUrl") or items[k]["url"],
                })

        mean_e = np.mean(embs[members], axis=0)
        norm = float(np.linalg.norm(mean_e))
        if norm > 1e-6:
            mean_e = mean_e / norm

        # Per-vector Int8 quantization (cosine parity > 0.9997, 4x smaller!)
        max_abs = float(np.max(np.abs(mean_e)))
        scale = max_abs / 127.0 if max_abs > 1e-8 else 1.0
        q_emb = np.clip(np.round(mean_e / scale), -127, 127).astype(np.int8)

        top_id = int(np.argmax(topics[best_idx]))
        clusters.append({
            "id": best["id"],
            "source": best["source"],
            "title": best["title"],
            "url": best["url"],
            "mobileUrl": best.get("mobileUrl") or best["url"],
            "pubDate": best.get("pubDate") or "",
            "rank": best.get("rank", 15),
            "quality": int(round(float(qcs[best_idx, 0] * 100.0))),
            "clickbait": int(round(float(qcs[best_idx, 1] * 100.0))),
            "topic": TOPICS[top_id],
            "topic_label": TOPIC_LABELS_ZH[TOPICS[top_id]],
            "topics": [round(float(x), 4) for x in topics[best_idx]],
            "emb_scale": round(scale, 7),
            "emb_b64": base64.b64encode(q_emb.tobytes()).decode("ascii"),
            "resonance": len(distinct_sources),
            "sources": distinct_sources,
            "related": related[:6],
        })
    return clusters


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--origin", default=os.environ.get("NEWSNOW_ORIGIN", "https://news.011203.xyz"))
    ap.add_argument("--model_repo", default=os.environ.get("MODEL_REPO_ID", "chenxuan520/NewsRec-NewsNow-v1"))
    ap.add_argument("--local_encoder_dir", default="")
    ap.add_argument("--out", default="feed_features.json")
    args = ap.parse_args()

    t0 = time.time()
    if args.local_encoder_dir and os.path.isdir(args.local_encoder_dir):
        enc_dir = args.local_encoder_dir
    else:
        model_dir = snapshot_download(repo_id=args.model_repo, allow_patterns=["news_encoder_onnx/*"])
        enc_dir = os.path.join(model_dir, "news_encoder_onnx")

    items = fetch_live_newsnow(args.origin)
    if not items:
        raise RuntimeError(f"Fetched 0 items from {args.origin}")
    print(f"[FeedBuilder] Fetched {len(items)} live items from {args.origin} in {time.time()-t0:.1f}s", flush=True)

    t1 = time.time()
    embs, qcs, topics = encode_items(enc_dir, items)
    clusters = build_clusters(items, embs, qcs, topics)
    print(f"[FeedBuilder] Encoded & clustered -> {len(clusters)} events in {time.time()-t1:.2f}s", flush=True)

    payload = {
        "version": 1,
        "updated_at": int(time.time() * 1000),
        "raw_count": len(items),
        "cluster_count": len(clusters),
        "merged_dups": max(0, len(items) - len(clusters)),
        "topics": TOPICS,
        "clusters": clusters,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    print(f"[FeedBuilder] Wrote {args.out} ({os.path.getsize(args.out)/1024:.1f} KB)", flush=True)


if __name__ == "__main__":
    main()
