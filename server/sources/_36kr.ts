interface Hot36KrItem {
  id: number
  timestamp: string
  title: string
  statRead: number
  statCollect: number
  statPraise: number
  statFormat: string
  author: string
  head_pic: string
  url: string
  mobileUrl: string
}

interface Res {
  msg: string
  name: string
  title: string
  type: string
  update_time: string
  total: number
  data: Hot36KrItem[]
}

export default defineSource(async () => {
  const api = "https://api.guiguiya.com/api/hotlist/36kr?type=hot"

  const res: Res = await myFetch(api)

  return res.data.map(item => ({
    id: `36kr-${item.id}`,
    title: item.title,
    url: item.url, // 直接用接口给的 36kr 正文链接
  }))
})
