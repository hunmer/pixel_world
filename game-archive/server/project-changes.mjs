import { WebSocket, WebSocketServer } from "ws"

const CHANGE_PATH = "/api/v1/changes"
const HEARTBEAT_MS = 30_000
const SUBSCRIBE_TIMEOUT_MS = 5_000
const MAX_BUFFERED_BYTES = 64 * 1024

function isSameOrigin(request) {
  const { origin, host } = request.headers
  // 非浏览器客户端可以省略 Origin。来自网页的连接须与页面同源。
  if (origin === undefined) return true
  try {
    const url = new URL(origin)
    return ["http:", "https:"].includes(url.protocol) && url.host === host?.toLowerCase()
  } catch {
    return false
  }
}

export function createProjectChanges({ identify, canPreview }) {
  const projects = new Map()

  function attach(server) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 })
    const alive = new WeakSet()

    server.on("upgrade", (request, socket, head) => {
      if (request.url !== CHANGE_PATH) {
        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
        return
      }
      if (!isSameOrigin(request)) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
        return
      }
      wss.handleUpgrade(request, socket, head, (client) => wss.emit("connection", client))
    })

    wss.on("connection", (client) => {
      alive.add(client)
      client.on("pong", () => alive.add(client))
      client.on("error", () => client.terminate())
      const timer = setTimeout(() => client.terminate(), SUBSCRIBE_TIMEOUT_MS)
      client.once("close", () => clearTimeout(timer))

      client.once("message", (bytes, binary) => {
        let subscription
        try {
          if (!binary) subscription = JSON.parse(bytes.toString())
        } catch {
          // 无效订阅与缺少字段使用相同的关闭状态。
        }
        const { type, projectId, token } = subscription ?? {}
        if (type !== "subscribe" || typeof projectId !== "string" || typeof token !== "string") {
          client.close(1008, "invalid subscription")
          return
        }
        const user = identify({ headers: { authorization: `Bearer ${token}` } })
        if (!canPreview(projectId, user)) {
          client.close(4403, "preview denied")
          return
        }
        clearTimeout(timer)
        const subscribers = projects.get(projectId) ?? new Map()
        subscribers.set(client, user)
        projects.set(projectId, subscribers)
        client.once("close", () => {
          subscribers.delete(client)
          if (subscribers.size === 0) projects.delete(projectId)
        })
        client.send(JSON.stringify({ type: "ready", projectId }))
      })
    })

    const heartbeat = setInterval(() => {
      for (const client of wss.clients) {
        if (!alive.delete(client) || client.readyState !== WebSocket.OPEN) client.terminate()
        else client.ping()
      }
    }, HEARTBEAT_MS)
    heartbeat.unref()
    server.once("close", () => {
      clearInterval(heartbeat)
      wss.close()
    })
  }

  function publish(projectId, change) {
    const subscribers = projects.get(projectId)
    if (!subscribers) return
    const payload = JSON.stringify({ ...change, type: "change", projectId })
    for (const [client, user] of subscribers) {
      if (client.readyState !== WebSocket.OPEN) continue
      if (!canPreview(projectId, user)) client.close(4403, "preview denied")
      else if (client.bufferedAmount > MAX_BUFFERED_BYTES) client.terminate()
      else client.send(payload)
    }
  }

  return { attach, publish }
}
