import process from "node:process"

const DEFAULT_FEED_URL = "https://github.com/chenxuan520/newsnow/releases/download/rec-feed-latest/feed_features.json"

export default defineEventHandler(async (event) => {
  const feedUrl = process.env.NEWSREC_FEED_URL || DEFAULT_FEED_URL
  try {
    const resp = await fetch(feedUrl, {
      headers: {
        "User-Agent": "NewsNow-Recommend-Proxy/1.0",
        "Accept": "application/json",
      },
    })
    if (!resp.ok) {
      setResponseStatus(event, 502)
      return { ok: false, error: `upstream_${resp.status}` }
    }
    const text = await resp.text()
    setResponseHeader(event, "Content-Type", "application/json; charset=utf-8")
    setResponseHeader(event, "Cache-Control", "public, max-age=120, s-maxage=300")
    return text
  } catch (e: any) {
    setResponseStatus(event, 502)
    return { ok: false, error: e?.message || "fetch_failed" }
  }
})
