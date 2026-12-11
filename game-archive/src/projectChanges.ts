import { useEffect, useEffectEvent } from "react"
import { TOKEN_CHANGED_EVENT, TOKEN_STORAGE_KEY } from "./studioFetch.mjs"

type ProjectEvent =
  | { type: "ready"; projectId: string }
  | { type: "change"; projectId: string; resource: string; id: string; action: string; revision: number }

const projectEvents = new EventTarget()
const FIRST_RETRY_MS = 500
const MAX_RETRY_MS = 30_000

/** 每个网页维持当前档案的一条连接，工作区通过 useProjectChanges 订阅。 */
export function useProjectConnection(projectId: string | undefined) {
  useEffect(() => {
    if (!projectId) return
    let socket: WebSocket | null = null
    let timer: number | undefined
    let delay = FIRST_RETRY_MS
    const url = new URL("/api/v1/changes", window.location.href)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"

    function connect() {
      const client = new WebSocket(url)
      socket = client
      client.addEventListener("open", () => {
        if (socket !== client) return
        const token = window.localStorage.getItem(TOKEN_STORAGE_KEY) ?? ""
        client.send(JSON.stringify({ type: "subscribe", projectId, token }))
      })
      client.addEventListener("message", (message) => {
        if (socket !== client || typeof message.data !== "string") return
        let event: ProjectEvent
        try {
          event = JSON.parse(message.data)
        } catch {
          return
        }
        if (event?.projectId !== projectId || (event.type !== "ready" && event.type !== "change")) return
        if (event.type === "ready") delay = FIRST_RETRY_MS
        projectEvents.dispatchEvent(new CustomEvent("update", { detail: event }))
      })
      client.addEventListener("close", () => {
        if (socket !== client) return
        socket = null
        timer = window.setTimeout(connect, delay)
        delay = Math.min(delay * 2, MAX_RETRY_MS)
      })
    }

    function disconnect() {
      window.clearTimeout(timer)
      const previous = socket
      socket = null
      previous?.close()
    }
    function reconnect() {
      disconnect()
      delay = FIRST_RETRY_MS
      connect()
    }
    function onStorage(event: StorageEvent) {
      if (event.key === TOKEN_STORAGE_KEY || event.key === null) reconnect()
    }
    connect()
    window.addEventListener(TOKEN_CHANGED_EVENT, reconnect)
    window.addEventListener("storage", onStorage)
    return () => {
      disconnect()
      window.removeEventListener(TOKEN_CHANGED_EVENT, reconnect)
      window.removeEventListener("storage", onStorage)
    }
  }, [projectId])
}

export function useProjectChanges(projectId: string, onUpdate: (event: ProjectEvent) => void) {
  const handleUpdate = useEffectEvent(onUpdate)
  useEffect(() => {
    function receive({ detail }: CustomEvent<ProjectEvent>) {
      if (detail.projectId === projectId) handleUpdate(detail)
    }
    const listener: EventListener = (event) => receive(event as CustomEvent<ProjectEvent>)
    projectEvents.addEventListener("update", listener)
    return () => projectEvents.removeEventListener("update", listener)
  }, [projectId])
}
