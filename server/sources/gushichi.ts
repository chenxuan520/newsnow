import { defineSource } from "../utils/source"
import { myFetch } from "../utils/fetch"

// 严格对齐原代码字段结构
interface PoetryItem {
  id: string
  title: string
  url: string
  mobileUrl: string
}

export default defineSource(async () => {
  const targetUrl = `https://api.fly63.com/api/poetry/api.php`
  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0",
    "Accept": "text/plain; charset=utf-8",
  }

  const result: PoetryItem[] = []
  const titleSet = new Set<string>()

  // 循环获取10条不重复的古诗词（保留原始获取顺序）
  while (result.length < 10) {
    try {
      const poetryText = await myFetch(targetUrl, { headers, method: "GET" })
      const cleanTitle = poetryText.trim()

      // 跳过空内容或重复内容
      if (!cleanTitle || titleSet.has(cleanTitle)) {
        continue
      }

      // 正确编码所有特殊字符（包括空格），生成合法Bing链接
      const encodedTitle = encodeURIComponent(cleanTitle)
      const searchUrl = `https://cn.bing.com/search?q=${encodedTitle}`

      // 生成唯一ID
      const id = `${Date.now()}-${Math.floor(Math.random() * 1000)}`

      // 严格对齐原代码字段，按获取顺序push
      result.push({
        id,
        title: cleanTitle,
        url: searchUrl,
        mobileUrl: searchUrl,
      })
      titleSet.add(cleanTitle)
    } catch (error) {
      console.error("获取古诗词失败:", error)
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }

  // 完全删除排序逻辑，返回获取的原始顺序
  // 👇 已删除排序代码，无任何额外排序操作
  return result
})
