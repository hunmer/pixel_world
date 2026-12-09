// api.ts — 档案域 API 客户端：统一走 studioFetch（附带令牌头与失效事件）。
import { studioFetch } from "../../studioFetch.mjs"

const endpoint = "/api/v1/projects"

export async function api<T>(path = "", options?: RequestInit): Promise<T> {
  const response = await studioFetch(endpoint + path, options)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? "请求失败。")
  return result as T
}
