import { useEffect, useState } from "react"
import { studioFetch, TOKEN_STORAGE_KEY } from "../../studioFetch.mjs"

export function useAssetImage(path: string | null): string | undefined {
  const token = typeof window === "undefined" ? null : window.localStorage.getItem(TOKEN_STORAGE_KEY)
  const [resolved, setResolved] = useState<{ path: string; token: string; url: string }>()
  useEffect(() => {
    if (!path || !token) return
    const abort = new AbortController()
    let objectUrl: string | undefined
    void studioFetch(path, { signal: abort.signal }).then(async (response) => {
      if (!response.ok) return
      const blob = await response.blob()
      if (abort.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setResolved({ path, token, url: objectUrl })
    }).catch(() => {})
    return () => {
      abort.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, token])
  if (!path) return undefined
  if (!token) return path
  return resolved && resolved.path === path && resolved.token === token ? resolved.url : undefined
}
