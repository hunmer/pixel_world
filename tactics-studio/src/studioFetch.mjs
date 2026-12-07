export const TOKEN_STORAGE_KEY = "tactics-studio.token"
export const TOKEN_CHANGED_EVENT = "tactics-studio:token-changed"

/** 创作请求的访问凭据只用于当前服务的 API。 */
export function studioFetch(path, init) {
  if (typeof window === "undefined") return fetch(path, init)
  const request = path instanceof Request ? path : null
  const url = new URL(request?.url ?? path, window.location.href)
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/v1/")) {
    return fetch(path, init)
  }
  const token = window.localStorage.getItem(TOKEN_STORAGE_KEY)
  if (!token) return fetch(path, init)
  const headers = new Headers(init?.headers ?? request?.headers)
  headers.set("Authorization", `Bearer ${token}`)
  return fetch(path, { ...init, headers, redirect: "error" })
}
