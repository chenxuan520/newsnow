export type PersonaKey = "tech_ai" | "finance_macro" | "balanced"

export interface RelatedHeadline {
  source: string
  title: string
  url: string
  mobileUrl?: string
}

export interface FeedCluster {
  id: string
  source: string
  title: string
  url: string
  mobileUrl?: string
  pubDate?: string | number
  rank: number
  quality: number
  clickbait: number
  topic: string
  topic_label: string
  topics: number[]
  emb_scale: number
  emb_b64: string
  resonance: number
  sources: string[]
  related: RelatedHeadline[]
}

export interface FeedFeaturesPayload {
  version: number
  updated_at: number
  raw_count: number
  cluster_count: number
  merged_dups: number
  topics: string[]
  clusters: FeedCluster[]
}

export interface HistoryItem {
  id: string
  source: string
  title: string
  topic_label: string
  quality: number
  clickbait: number
  topics: number[]
  emb_scale: number
  emb_b64: string
  ts: number
}

export interface RankedCluster extends FeedCluster {
  rec_rank: number
  rec_score: number
  din_z: number
  reasons: string[]
}

interface QuantMatrix {
  shape: [number, number]
  scales: number[]
  q_b64: string
}

interface DinWeightsJson {
  version: number
  emb_dim: number
  topic_dim: number
  max_hist: number
  proj_dim: number
  n_heads: number
  recency_bias: number[]
  ln_w: number[]
  ln_b: number[]
  layers: Record<string, { W: QuantMatrix, b: number[] }>
}

interface DecodedLayer {
  inDim: number
  outDim: number
  W: Float32Array // row-major [inDim, outDim]
  b: Float32Array
}

export interface DecodedDinWeights {
  maxHist: number
  projDim: number
  nHeads: number
  headDim: number
  recencyBias: Float32Array
  lnW: Float32Array
  lnB: Float32Array
  candProj: DecodedLayer
  histProj: DecodedLayer
  valProj: DecodedLayer
  scorer0: DecodedLayer
  scorer4: DecodedLayer
  scorer6: DecodedLayer
}

const TOPICS = [
  "ai_llm",
  "dev_arch",
  "chip_hw",
  "us_macro",
  "cn_finance",
  "crypto",
  "startup_biz",
  "consumer_tech",
  "world_politics",
  "society_hot",
  "gaming_ent",
  "science",
] as const

export const PERSONA_PROFILES: Record<PersonaKey, {
  name: string
  desc: string
  topicWeights: Record<string, number>
  minQualityPref: number
  clickbaitPenalty: number
}> = {
  tech_ai: {
    name: "AI & 程序员",
    desc: "大模型、开源、工程、芯片优先",
    topicWeights: {
      ai_llm: 1.0,
      dev_arch: 0.95,
      chip_hw: 0.85,
      science: 0.5,
      startup_biz: 0.45,
      gaming_ent: -0.45,
      society_hot: -0.35,
    },
    minQualityPref: 1.0,
    clickbaitPenalty: 1.2,
  },
  finance_macro: {
    name: "宏观 & 财经",
    desc: "美股、国内财经、创投、国际地缘",
    topicWeights: {
      us_macro: 1.0,
      cn_finance: 0.95,
      crypto: 0.75,
      startup_biz: 0.8,
      chip_hw: 0.6,
      world_politics: 0.55,
      gaming_ent: -0.5,
    },
    minQualityPref: 1.0,
    clickbaitPenalty: 1.1,
  },
  balanced: {
    name: "全网精选",
    desc: "跨平台高含金量、强反标题党",
    topicWeights: {
      ai_llm: 0.4,
      dev_arch: 0.3,
      us_macro: 0.35,
      cn_finance: 0.3,
      world_politics: 0.35,
      science: 0.4,
      consumer_tech: 0.25,
    },
    minQualityPref: 1.15,
    clickbaitPenalty: 1.3,
  },
}

function b64ToInt8(b64: string): Int8Array {
  const bin = atob(b64)
  const len = bin.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i)
  }
  return new Int8Array(bytes.buffer)
}

export function decodeEmbedding(b64: string, scale: number): Float32Array {
  const q = b64ToInt8(b64)
  const out = new Float32Array(q.length)
  for (let i = 0; i < q.length; i++) {
    out[i] = q[i] * scale
  }
  return out
}

function decodeLayer(raw: { W: QuantMatrix, b: number[] }): DecodedLayer {
  const [inDim, outDim] = raw.W.shape
  const q = b64ToInt8(raw.W.q_b64)
  const scales = raw.W.scales
  const W = new Float32Array(inDim * outDim)
  for (let r = 0; r < inDim; r++) {
    const base = r * outDim
    for (let c = 0; c < outDim; c++) {
      W[base + c] = q[base + c] * scales[c]
    }
  }
  return {
    inDim,
    outDim,
    W,
    b: Float32Array.from(raw.b),
  }
}

export function decodeDinWeights(json: DinWeightsJson): DecodedDinWeights {
  return {
    maxHist: json.max_hist,
    projDim: json.proj_dim,
    nHeads: json.n_heads,
    headDim: Math.floor(json.proj_dim / json.n_heads),
    recencyBias: Float32Array.from(json.recency_bias),
    lnW: Float32Array.from(json.ln_w),
    lnB: Float32Array.from(json.ln_b),
    candProj: decodeLayer(json.layers.cand_proj),
    histProj: decodeLayer(json.layers.hist_proj),
    valProj: decodeLayer(json.layers.val_proj),
    scorer0: decodeLayer(json.layers["scorer.0"]),
    scorer4: decodeLayer(json.layers["scorer.4"]),
    scorer6: decodeLayer(json.layers["scorer.6"]),
  }
}

function erfApprox(x: number): number {
  // Abramowitz & Stegun 7.1.26 (max error < 1.5e-7)
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const t = 1.0 / (1.0 + 0.3275911 * ax)
  const y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax)
  return sign * y
}

function gelu(x: number): number {
  return 0.5 * x * (1.0 + erfApprox(x * 0.7071067811865476))
}

function linearRow(input: Float32Array, layer: DecodedLayer, out: Float32Array): void {
  const { inDim, outDim, W, b } = layer
  for (let o = 0; o < outDim; o++) {
    out[o] = b[o]
  }
  for (let i = 0; i < inDim; i++) {
    const xv = input[i]
    if (xv === 0) continue
    const base = i * outDim
    for (let o = 0; o < outDim; o++) {
      out[o] += xv * W[base + o]
    }
  }
}

function dot256(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) {
    s += a[i] * b[i]
  }
  return s
}

/**
 * Exact forward pass of trained NewsRanker-DIN (Multi-Head Target Attention + Recency Bias + MLP).
 * Returns raw DIN logits for every candidate cluster.
 */
export function runDinLogits(
  weights: DecodedDinWeights,
  candEmbs: Float32Array[],
  candTopics: number[][],
  candQcs: [number, number][],
  histEmbs: Float32Array[],
  histTopics: number[][],
  histQcs: [number, number][],
): Float32Array {
  const C = candEmbs.length
  const H = weights.maxHist
  const P = weights.projDim
  const nh = weights.nHeads
  const hd = weights.headDim
  const invSqrtHd = 1.0 / Math.sqrt(hd)

  const validLen = Math.min(H, histEmbs.length)
  const off = H - validLen
  const hCnt = Math.max(validLen, 1)

  // Pre-project history K and V for valid positions [off .. H-1]
  const K: Float32Array[] = Array.from({ length: validLen })
  const V: Float32Array[] = Array.from({ length: validLen })
  const uTopic = new Float32Array(12)
  let uQ = 0
  let uCb = 0

  for (let j = 0; j < validLen; j++) {
    const kRow = new Float32Array(P)
    const vRow = new Float32Array(P)
    linearRow(histEmbs[j], weights.histProj, kRow)
    linearRow(histEmbs[j], weights.valProj, vRow)
    K[j] = kRow
    V[j] = vRow
    const ht = histTopics[j]
    for (let t = 0; t < 12; t++) {
      uTopic[t] += ht[t] || 0
    }
    uQ += histQcs[j][0]
    uCb += histQcs[j][1]
  }
  for (let t = 0; t < 12; t++) uTopic[t] /= hCnt
  uQ /= hCnt
  uCb /= hCnt

  const logits = new Float32Array(C)
  const qRow = new Float32Array(P)
  const ctxRow = new Float32Array(P)
  const feat = new Float32Array(P * 3 + 8)
  const h0 = new Float32Array(128)
  const h1 = new Float32Array(48)
  const hOut = new Float32Array(1)
  const attnBuf = new Float32Array(validLen)

  for (let c = 0; c < C; c++) {
    const ce = candEmbs[c]
    // Cosine stats over valid history
    let maxSim = -1.0
    let sumSim = 0
    let top1 = -1.0
    let top2 = -1.0
    let top3 = -1.0
    for (let j = 0; j < validLen; j++) {
      const s = dot256(ce, histEmbs[j])
      sumSim += s
      if (s > maxSim) maxSim = s
      if (s >= top1) {
        top3 = top2
        top2 = top1
        top1 = s
      } else if (s >= top2) {
        top3 = top2
        top2 = s
      } else if (s > top3) {
        top3 = s
      }
    }
    const meanSim = sumSim / hCnt
    const top3Sim = (Math.max(top1, -1.0) + Math.max(top2, -1.0) + Math.max(top3, -1.0)) / 3.0

    let topicDot = 0
    const ct = candTopics[c]
    for (let t = 0; t < 12; t++) topicDot += (ct[t] || 0) * uTopic[t]

    // Candidate Q projection + Multi-Head Target Attention
    linearRow(ce, weights.candProj, qRow)
    ctxRow.fill(0)

    for (let head = 0; head < nh; head++) {
      const hStart = head * hd
      let maxScore = -1e9
      for (let j = 0; j < validLen; j++) {
        let dot = 0
        const kRow = K[j]
        for (let d = 0; d < hd; d++) {
          dot += qRow[hStart + d] * kRow[hStart + d]
        }
        const sc = dot * invSqrtHd + weights.recencyBias[off + j]
        attnBuf[j] = sc
        if (sc > maxScore) maxScore = sc
      }
      let sumExp = 0
      for (let j = 0; j < validLen; j++) {
        const ex = Math.exp(attnBuf[j] - maxScore)
        attnBuf[j] = ex
        sumExp += ex
      }
      const invSum = 1.0 / (sumExp || 1.0)
      for (let j = 0; j < validLen; j++) {
        const w = attnBuf[j] * invSum
        const vRow = V[j]
        for (let d = 0; d < hd; d++) {
          ctxRow[hStart + d] += w * vRow[hStart + d]
        }
      }
    }

    // Build fusion feature vector [qRow(128), ctxRow(128), qRow*ctxRow(128), stats(8)]
    for (let i = 0; i < P; i++) {
      feat[i] = qRow[i]
      feat[P + i] = ctxRow[i]
      feat[2 * P + i] = qRow[i] * ctxRow[i]
    }
    const base = 3 * P
    feat[base] = maxSim
    feat[base + 1] = meanSim
    feat[base + 2] = top3Sim
    feat[base + 3] = topicDot
    feat[base + 4] = candQcs[c][0]
    feat[base + 5] = candQcs[c][1]
    feat[base + 6] = uQ
    feat[base + 7] = uCb

    // scorer.0 -> LayerNorm -> GELU -> scorer.4 -> GELU -> scorer.6
    linearRow(feat, weights.scorer0, h0)
    let mu = 0
    for (let i = 0; i < 128; i++) mu += h0[i]
    mu /= 128
    let v = 0
    for (let i = 0; i < 128; i++) {
      const df = h0[i] - mu
      v += df * df
    }
    const invStd = 1.0 / Math.sqrt(v / 128 + 1e-5)
    for (let i = 0; i < 128; i++) {
      h0[i] = gelu((h0[i] - mu) * invStd * weights.lnW[i] + weights.lnB[i])
    }
    linearRow(h0, weights.scorer4, h1)
    for (let i = 0; i < 48; i++) {
      h1[i] = gelu(h1[i])
    }
    linearRow(h1, weights.scorer6, hOut)
    logits[c] = hOut[0]
  }
  return logits
}

export function rankFeedInBrowser(params: {
  clusters: FeedCluster[]
  clusterEmbs: Float32Array[]
  weights: DecodedDinWeights | null
  liked: HistoryItem[]
  disliked: HistoryItem[]
  persona: PersonaKey
  topK?: number
  mmrLambda?: number
}): { items: RankedCluster[], rankMs: number } {
  const t0 = performance.now()
  const { clusters, clusterEmbs, weights, liked, disliked, persona } = params
  const topK = params.topK ?? 50
  const mmrLambda = params.mmrLambda ?? 0.80
  const n = clusters.length
  if (n === 0) return { items: [], rankMs: 0 }

  const prof = PERSONA_PROFILES[persona] || PERSONA_PROFILES.balanced
  const tw = TOPICS.map(t => prof.topicWeights[t] ?? 0)

  const candTopics = clusters.map(c => c.topics)
  const candQcs: [number, number][] = clusters.map(c => [c.quality / 100.0, c.clickbait / 100.0])

  const personaScores = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let t = 0; t < 12; t++) s += (candTopics[i][t] || 0) * tw[t]
    personaScores[i] = s
  }

  // 1. DIN sequence personalization on liked reading history
  const dinScore = new Float32Array(n)
  const matchedTopicLabel: (string | null)[] = Array.from({ length: n }, () => null)
  const recentLikes = liked.slice(-30)
  const hasLikes = recentLikes.length > 0

  if (hasLikes) {
    const hEmbs = recentLikes.map(h => decodeEmbedding(h.emb_b64, h.emb_scale))
    const hTopics = recentLikes.map(h => h.topics)
    const hQcs: [number, number][] = recentLikes.map(h => [h.quality / 100.0, h.clickbait / 100.0])

    const dinZ = new Float32Array(n)
    if (weights) {
      const logits = runDinLogits(weights, clusterEmbs, candTopics, candQcs, hEmbs, hTopics, hQcs)
      let mean = 0
      for (let i = 0; i < n; i++) mean += logits[i]
      mean /= n
      let v = 0
      for (let i = 0; i < n; i++) v += (logits[i] - mean) ** 2
      const std = Math.sqrt(v / n) + 1e-5
      for (let i = 0; i < n; i++) dinZ[i] = (logits[i] - mean) / std
    }

    const bestSim = new Float32Array(n)
    const bestIdx = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      let mx = -2
      let mi = 0
      for (let j = 0; j < hEmbs.length; j++) {
        const s = dot256(clusterEmbs[i], hEmbs[j])
        if (s > mx) {
          mx = s
          mi = j
        }
      }
      bestSim[i] = mx
      bestIdx[i] = mi
    }
    let sMean = 0
    for (let i = 0; i < n; i++) sMean += bestSim[i]
    sMean /= n
    let sVar = 0
    for (let i = 0; i < n; i++) sVar += (bestSim[i] - sMean) ** 2
    const sStd = Math.sqrt(sVar / n) + 1e-5

    for (let i = 0; i < n; i++) {
      const simZ = (bestSim[i] - sMean) / sStd
      dinScore[i] = weights ? (0.65 * dinZ[i] + 0.55 * simZ) : simZ
      if (bestSim[i] >= 0.68 && dinScore[i] > 0.35) {
        matchedTopicLabel[i] = recentLikes[bestIdx[i]].topic_label
      }
    }
  }

  // 2. Negative feedback suppression
  const negPen = new Float32Array(n)
  const recentDislikes = disliked.slice(-20)
  if (recentDislikes.length > 0) {
    const dEmbs = recentDislikes.map(d => decodeEmbedding(d.emb_b64, d.emb_scale))
    for (let i = 0; i < n; i++) {
      let mx = -2
      for (let j = 0; j < dEmbs.length; j++) {
        const s = dot256(clusterEmbs[i], dEmbs[j])
        if (s > mx) mx = s
      }
      negPen[i] = Math.max(0, mx - 0.35) * 2.5
    }
  }

  // 3. Final utility score
  const rawScore = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const c = clusters[i]
    const qual = c.quality / 100.0
    const cb = c.clickbait / 100.0
    const resBonus = Math.log1p(Math.max(0, c.resonance - 1)) * 0.42
    const rankPrior = Math.max(0, (25 - c.rank) / 25.0) * 0.15
    if (hasLikes) {
      rawScore[i] = 1.15 * dinScore[i]
        + 0.45 * personaScores[i]
        + 0.90 * prof.minQualityPref * qual
        - 0.95 * prof.clickbaitPenalty * cb
        + resBonus
        + rankPrior
        - 1.40 * negPen[i]
    } else {
      rawScore[i] = 1.10 * personaScores[i]
        + 1.15 * prof.minQualityPref * qual
        - 1.10 * prof.clickbaitPenalty * cb
        + resBonus
        + rankPrior
        - 1.40 * negPen[i]
    }
  }

  const hiddenIds = new Set<string>()
  const hiddenTitles = new Set<string>()
  for (const x of disliked) {
    hiddenIds.add(x.id)
    hiddenTitles.add(x.title)
  }
  for (const x of liked) {
    hiddenIds.add(x.id)
    hiddenTitles.add(x.title)
  }

  const pool: number[] = []
  let sMin = Infinity
  let sMax = -Infinity
  for (let i = 0; i < n; i++) {
    if (hiddenIds.has(clusters[i].id) || hiddenTitles.has(clusters[i].title)) continue
    pool.push(i)
    if (rawScore[i] < sMin) sMin = rawScore[i]
    if (rawScore[i] > sMax) sMax = rawScore[i]
  }
  const sSpan = Math.max(sMax - sMin, 1e-5)

  // 4. MMR Diversity Reranking
  const selected: number[] = []
  const used = new Uint8Array(n)
  while (selected.length < topK && selected.length < pool.length) {
    let bestI = -1
    let bestVal = -1e9
    for (let p = 0; p < pool.length; p++) {
      const idx = pool[p]
      if (used[idx]) continue
      const normS = (rawScore[idx] - sMin) / sSpan
      if (selected.length === 0) {
        if (normS > bestVal) {
          bestVal = normS
          bestI = idx
        }
      } else {
        let maxRed = -1
        for (let s = 0; s < selected.length; s++) {
          const sim = dot256(clusterEmbs[idx], clusterEmbs[selected[s]])
          if (sim > maxRed) maxRed = sim
        }
        const mmrV = mmrLambda * normS - (1.0 - mmrLambda) * maxRed
        if (mmrV > bestVal) {
          bestVal = mmrV
          bestI = idx
        }
      }
    }
    if (bestI < 0) break
    used[bestI] = 1
    selected.push(bestI)
  }

  const items: RankedCluster[] = selected.map((idx, pos) => {
    const c = clusters[idx]
    const reasons: string[] = []
    if (c.resonance >= 2) reasons.push(`🔥 ${c.resonance}源共振`)
    if (matchedTopicLabel[idx]) {
      reasons.push(`🎯 匹配你的 ${matchedTopicLabel[idx]} 兴趣`)
    } else if (persona !== "balanced" && personaScores[idx] >= 0.45) {
      reasons.push(`📌 ${prof.name}`)
    }
    if (c.quality >= 75) reasons.push(`💎 含金量 ${c.quality}`)
    if (c.clickbait <= 20) reasons.push("✓ 零标题党")
    else if (c.clickbait >= 65) reasons.push(`⚠️ 标题党风险 ${c.clickbait}`)
    return {
      ...c,
      rec_rank: pos + 1,
      rec_score: Math.round(rawScore[idx] * 1000) / 1000,
      din_z: Math.round(dinScore[idx] * 100) / 100,
      reasons,
    }
  })

  return {
    items,
    rankMs: Math.round((performance.now() - t0) * 100) / 100,
  }
}
