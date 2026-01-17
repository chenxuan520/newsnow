interface HotItem {
  id: string
  title: string
  url: string
  mobileUrl: string
}

export default defineSource(async () => {
  // BBC中文网中国主题页面（简体中文）
  const targetUrl = "https://www.bbc.com/zhongwen/topics/ckr7mn6r003t/simp"

  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    "Referer": "https://www.bbc.com/",
  }

  // 获取页面HTML内容
  const html = await myFetch(targetUrl, { headers })

  const result: HotItem[] = []

  // 1. 使用正则提取 <script id="__NEXT_DATA__"> 标签内的 JSON 内容
  // 匹配逻辑：找到 id="__NEXT_DATA__" 的 script 标签，捕获中间的所有字符直到 </script>
  const jsonRegex = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
  const match = jsonRegex.exec(html)

  if (match && match[1]) {
    try {
      // 2. 解析 JSON 数据
      const rawData = JSON.parse(match[1])

      // 3. 根据你提供的 JSON 结构定位文章列表
      // 路径: props -> pageProps -> pageData -> curations -> [数组] -> summaries -> [数组]
      const curations = rawData.props?.pageProps?.pageData?.curations || []

      // 遍历所有的 curation 块（通常第一个就是主要新闻流）
      for (const curation of curations) {
        const summaries = curation.summaries || []

        for (const item of summaries) {
          // 确保有标题和链接
          if (item.title && item.link) {
            result.push({
              id: item.id || item.link, // 优先使用 API 提供的 id
              title: item.title,
              url: item.link,
              mobileUrl: item.link,
            })
          }
        }
      }
    } catch (error) {
      console.error("解析 BBC Next.js 数据失败:", error)
    }
  }

  return result
})
