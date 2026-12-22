import { createFileRoute } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { useTitle, useWindowSize } from "react-use"
import { NavBar } from "~/components/navbar"
import type {
  DecodedDinWeights,
  FeedCluster,
  FeedFeaturesPayload,
  HistoryItem,
  PersonaKey,
} from "~/utils/dinRanker"
import {
  PERSONA_PROFILES,
  decodeDinWeights,
  decodeEmbedding,
  rankFeedInBrowser,
} from "~/utils/dinRanker"

const LS_LIKED = "newsnow_rec_liked_v1"
const LS_DISLIKED = "newsnow_rec_disliked_v1"
const LS_PERSONA = "newsnow_rec_persona_v1"

function loadList(key: string): HistoryItem[] {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function loadPersona(): PersonaKey {
  try {
    const v = localStorage.getItem(LS_PERSONA)
    if (v === "tech_ai" || v === "finance_macro" || v === "balanced") return v
  } catch {
    //
  }
  return "balanced"
}

function toHistoryItem(c: FeedCluster): HistoryItem {
  return {
    id: c.id,
    source: c.source,
    title: c.title,
    topic_label: c.topic_label,
    quality: c.quality,
    clickbait: c.clickbait,
    topics: c.topics,
    emb_scale: c.emb_scale,
    emb_b64: c.emb_b64,
    ts: Date.now(),
  }
}

function sourceDisplayName(sid: string): string {
  const meta = (sources as Record<string, { name?: string, title?: string }>)[sid]
  if (!meta) return sid
  return meta.title ? `${meta.name}·${meta.title}` : (meta.name || sid)
}

export const Route = createFileRoute("/recommend")({
  component: RecommendPage,
})

function RecommendPage() {
  useTitle("NewsNow | 推荐")
  const { width } = useWindowSize()
  const [persona, setPersona] = useState<PersonaKey>(loadPersona)
  const [liked, setLiked] = useState<HistoryItem[]>(() => loadList(LS_LIKED))
  const [disliked, setDisliked] = useState<HistoryItem[]>(() => loadList(LS_DISLIKED))
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  useEffect(() => {
    try {
      localStorage.setItem(LS_PERSONA, persona)
    } catch {}
  }, [persona])

  useEffect(() => {
    try {
      localStorage.setItem(LS_LIKED, JSON.stringify(liked.slice(-30)))
    } catch {}
  }, [liked])

  useEffect(() => {
    try {
      localStorage.setItem(LS_DISLIKED, JSON.stringify(disliked.slice(-20)))
    } catch {}
  }, [disliked])

  const weightsQuery = useQuery<DecodedDinWeights>({
    queryKey: ["rec-din-weights"],
    queryFn: async () => {
      const resp = await fetch("/din-ranker-weights.json")
      if (!resp.ok) throw new Error(`weights_${resp.status}`)
      const json = await resp.json()
      return decodeDinWeights(json)
    },
    staleTime: Infinity,
    retry: 1,
  })

  const feedQuery = useQuery<FeedFeaturesPayload>({
    queryKey: ["rec-feed-features"],
    queryFn: async () => {
      const resp = await fetch("/api/recommend-feed")
      if (!resp.ok) throw new Error(`feed_${resp.status}`)
      return resp.json()
    },
    staleTime: 3 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  })

  const decodedFeed = useMemo(() => {
    const clusters = feedQuery.data?.clusters ?? []
    const embs = clusters.map(c => decodeEmbedding(c.emb_b64, c.emb_scale))
    return { clusters, embs }
  }, [feedQuery.data])

  const ranked = useMemo(() => {
    return rankFeedInBrowser({
      clusters: decodedFeed.clusters,
      clusterEmbs: decodedFeed.embs,
      weights: weightsQuery.data ?? null,
      liked,
      disliked,
      persona,
      topK: 50,
    })
  }, [decodedFeed, weightsQuery.data, liked, disliked, persona])

  const bottomClickbait = useMemo(() => {
    return [...decodedFeed.clusters]
      .sort((a, b) => (b.clickbait - 0.6 * b.quality) - (a.clickbait - 0.6 * a.quality))
      .slice(0, 6)
  }, [decodedFeed.clusters])

  const updatedRel = useRelativeTime(feedQuery.data?.updated_at ?? "")

  const recordLike = useCallback((c: FeedCluster) => {
    setLiked((prev) => {
      if (prev.some(x => x.id === c.id || x.title === c.title)) return prev
      return [...prev.slice(-29), toHistoryItem(c)]
    })
  }, [])

  const recordDislike = useCallback((c: FeedCluster) => {
    setDisliked((prev) => {
      if (prev.some(x => x.id === c.id || x.title === c.title)) return prev
      return [...prev.slice(-19), toHistoryItem(c)]
    })
  }, [])

  const removeLike = useCallback((id: string) => {
    setLiked(prev => prev.filter(x => x.id !== id))
  }, [])

  const clearHistory = useCallback(() => {
    setLiked([])
    setDisliked([])
  }, [])

  return (
    <div className="max-w-1160px mx-auto pb-8">
      <div className="flex justify-center md:hidden mb-6">
        <NavBar />
      </div>

      {/* Top channel & status bar matching NewsNow aesthetic */}
      <div className={$([
        "flex flex-wrap items-center justify-between gap-2 px-4 py-3 mb-4 rounded-2xl",
        "bg-primary/1 shadow shadow-primary/15",
      ])}
      >
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          {(["balanced", "tech_ai", "finance_macro"] as PersonaKey[]).map(key => (
            <button
              key={key}
              type="button"
              onClick={() => setPersona(key)}
              title={PERSONA_PROFILES[key].desc}
              className={$(
                "px-3 py-1 rounded-xl cursor-pointer transition-all",
                persona === key
                  ? "bg-primary/15 color-primary font-bold"
                  : "op-70 hover:(bg-primary/10 op-100)",
              )}
            >
              {PERSONA_PROFILES[key].name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs op-75">
          {feedQuery.data && (
            <span className="hidden sm:inline">
              {feedQuery.data.raw_count}
              {" 条热榜 → "}
              {feedQuery.data.cluster_count}
              {" 独立事件（合并 "}
              {feedQuery.data.merged_dups}
              {" 重复）· "}
              {ranked.rankMs}
              ms
              {updatedRel ? ` · ${updatedRel}更新` : ""}
            </span>
          )}
          {(liked.length > 0 || disliked.length > 0) && (
            <button
              type="button"
              onClick={clearHistory}
              className="px-2 py-1 rounded-lg hover:bg-neutral-400/15 cursor-pointer transition-all"
              title="清空本地阅读偏好"
            >
              重置偏好
            </button>
          )}
          <button
            type="button"
            onClick={() => feedQuery.refetch()}
            title="刷新推荐"
            className={$("i-ph:arrow-counter-clockwise-duotone text-base btn", feedQuery.isFetching && "animate-spin")}
          />
        </div>
      </div>

      {feedQuery.isLoading && (
        <div className="rounded-2xl bg-base bg-op-70! p-8 text-center op-70 text-sm">
          正在加载全网跨源事件与 AI 推荐模型...
        </div>
      )}

      {feedQuery.isError && (
        <div className="rounded-2xl bg-base bg-op-70! p-8 text-center text-sm">
          <p className="font-bold mb-1">推荐特征源暂未就绪</p>
          <p className="op-70 mb-3">请稍后点击右上角刷新重试（GitHub Actions 每 30 分钟自动更新全网热榜特征包）。</p>
          <button
            type="button"
            onClick={() => feedQuery.refetch()}
            className="px-3 py-1.5 rounded-xl bg-primary/15 color-primary font-bold cursor-pointer"
          >
            立即重试
          </button>
        </div>
      )}

      {!feedQuery.isLoading && !feedQuery.isError && (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_290px] gap-4 items-start">
          {/* Main personalized feed */}
          <div className="flex flex-col gap-2.5">
            {ranked.items.map(item => (
              <div
                key={item.id}
                className={$([
                  "rounded-2xl bg-base bg-op-70! px-4 py-3.5 transition-all",
                  "border border-neutral-400/15 hover:border-primary/35",
                ])}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs op-75 mb-1.5 flex-wrap">
                      <span
                        className="w-4 h-4 rounded-full bg-cover shrink-0 inline-block"
                        style={{ backgroundImage: `url(/icons/${item.source.split("-")[0]}.png)` }}
                      />
                      <span className="font-medium">{sourceDisplayName(item.source)}</span>
                      <span className="px-1.5 py-0.5 rounded bg-neutral-400/15">{item.topic_label}</span>
                      {item.reasons.map(r => (
                        <span
                          key={r}
                          className={$(
                            "px-1.5 py-0.5 rounded",
                            r.includes("共振")
                              ? "bg-orange-500/15 color-orange-600 dark:color-orange-300 font-medium"
                              : r.includes("匹配")
                                ? "bg-primary/15 color-primary font-medium"
                                : r.includes("含金量")
                                  ? "bg-emerald-500/15 color-emerald-700 dark:color-emerald-300"
                                  : r.includes("标题党风险")
                                    ? "bg-rose-500/15 color-rose-600 dark:color-rose-300"
                                    : "bg-neutral-400/12",
                          )}
                        >
                          {r}
                        </span>
                      ))}
                    </div>

                    <a
                      href={width < 768 ? (item.mobileUrl || item.url) : item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => recordLike(item)}
                      className="text-base font-medium leading-snug hover:color-primary visited:op-60 transition-colors block"
                    >
                      {item.title}
                    </a>
                  </div>

                  <div className="flex items-center gap-1 shrink-0 text-base pt-0.5">
                    <button
                      type="button"
                      title="感兴趣（实时调整推荐）"
                      onClick={() => recordLike(item)}
                      className="p-1.5 rounded-lg hover:bg-primary/15 hover:color-primary op-60 hover:op-100 cursor-pointer transition-all"
                    >
                      <span className="i-ph:thumbs-up-duotone block" />
                    </button>
                    <button
                      type="button"
                      title="不感兴趣（减少类似推荐）"
                      onClick={() => recordDislike(item)}
                      className="p-1.5 rounded-lg hover:bg-neutral-400/20 op-60 hover:op-100 cursor-pointer transition-all"
                    >
                      <span className="i-ph:thumbs-down-duotone block" />
                    </button>
                  </div>
                </div>

                {item.related.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-neutral-400/15">
                    <button
                      type="button"
                      onClick={() => setExpanded(prev => ({ ...prev, [item.id]: !prev[item.id] }))}
                      className="text-xs op-65 hover:op-100 cursor-pointer flex items-center gap-1"
                    >
                      <span className={expanded[item.id] ? "i-ph:caret-down-bold" : "i-ph:caret-right-bold"} />
                      <span>
                        已折叠同事件
                        {" "}
                        {item.related.length}
                        {" "}
                        条跨源报道（
                        {item.sources.slice(0, 4).map(sourceDisplayName).join(" / ")}
                        {item.sources.length > 4 ? " 等" : ""}
                        ）
                      </span>
                    </button>
                    {expanded[item.id] && (
                      <div className="mt-1.5 pl-3 flex flex-col gap-1 border-l-2 border-neutral-400/20">
                        {item.related.map(rel => (
                          <a
                            key={`${rel.source}-${rel.title}`}
                            href={width < 768 ? (rel.mobileUrl || rel.url) : rel.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs op-75 hover:(op-100 color-primary) truncate"
                          >
                            <span className="op-60 mr-1.5">
                              [
                              {sourceDisplayName(rel.source)}
                              ]
                            </span>
                            {rel.title}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Right sidebar: live DIN interest profile & demoted clickbait audit */}
          <aside className="flex flex-col gap-3">
            <div className="rounded-2xl bg-base bg-op-70! p-4 border border-neutral-400/15">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-bold flex items-center gap-1.5">
                  <span className="i-ph:sparkle-duotone color-primary" />
                  <span>你的实时阅读偏好</span>
                </h3>
                <span className="text-xs op-60">
                  {liked.length}
                  {" 条"}
                </span>
              </div>
              {liked.length === 0
                ? (
                    <p className="text-xs op-65 leading-relaxed">
                      点击任意新闻标题或 👍/👎，浏览器内的 DIN 序列排序模型会在 3ms 内按你的阅读轨迹重排整个信息流（仅存本机浏览器，无需登录）。
                    </p>
                  )
                : (
                    <div className="flex flex-col gap-1.5 max-h-240px overflow-y-auto">
                      {[...liked].reverse().slice(0, 12).map(h => (
                        <div key={h.id} className="flex items-start justify-between gap-2 text-xs bg-neutral-400/10 rounded-lg px-2 py-1.5">
                          <span className="line-clamp-2 op-85">{h.title}</span>
                          <button
                            type="button"
                            onClick={() => removeLike(h.id)}
                            className="op-50 hover:op-100 shrink-0 cursor-pointer"
                            title="移除此条轨迹"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
              {disliked.length > 0 && (
                <p className="text-xs op-60 mt-2 pt-2 border-t border-neutral-400/15">
                  已屏蔽
                  {" "}
                  {disliked.length}
                  {" "}
                  条及相似内容
                </p>
              )}
            </div>

            {bottomClickbait.length > 0 && (
              <div className="rounded-2xl bg-base bg-op-70! p-4 border border-neutral-400/15">
                <h3 className="text-sm font-bold mb-2 flex items-center gap-1.5">
                  <span className="i-ph:funnel-duotone op-75" />
                  <span>已降权的标题党 / 水文</span>
                </h3>
                <div className="flex flex-col gap-2">
                  {bottomClickbait.map(c => (
                    <a
                      key={c.id}
                      href={c.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs op-65 hover:op-100 transition-opacity block"
                    >
                      <span className="line-clamp-1">{c.title}</span>
                      <span className="text-11px op-65">
                        {sourceDisplayName(c.source)}
                        {" · 标题党 "}
                        {c.clickbait}
                        {" · 含金量 "}
                        {c.quality}
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}
