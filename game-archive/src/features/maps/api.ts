import { studioFetch } from "../../studioFetch.mjs"
import type { BattlefieldDocument } from "./shared"
import type { MapMeta, MapRecord } from "./types"

const BASE = "/api/v1/projects"

export class ApiError extends Error {
  readonly status: number
  readonly revision?: number
  readonly path?: string

  constructor(message: string, status: number, details?: { revision?: number; path?: string }) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.revision = details?.revision
    this.path = details?.path
  }
}

async function parseErrorPayload(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text().catch(() => "")
  if (!text) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // 忽略非 JSON 响应体
  }
  return {}
}

async function raiseApiError(response: Response): Promise<never> {
  const payload = await parseErrorPayload(response)
  const message = typeof payload.error === "string" ? payload.error : `请求失败（HTTP ${response.status}）`
  throw new ApiError(message, response.status, {
    revision: typeof payload.revision === "number" ? payload.revision : undefined,
    path: typeof payload.path === "string" ? payload.path : undefined,
  })
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await studioFetch(path, init)
  } catch {
    throw new ApiError("网络请求失败，请确认开发服务正在运行。", 0)
  }
  if (!response.ok) await raiseApiError(response)
  const text = await response.text()
  if (!text) return null as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ApiError("服务返回了无法解析的内容。", response.status)
  }
}

function mapsPath(projectId: string, mapId?: string): string {
  const base = `${BASE}/${encodeURIComponent(projectId)}/maps`
  return mapId ? `${base}/${encodeURIComponent(mapId)}` : base
}

export async function listMaps(projectId: string): Promise<MapMeta[]> {
  const result = await requestJson<{ maps: MapMeta[] }>(mapsPath(projectId))
  return result?.maps ?? []
}

export async function createMap(projectId: string, document: BattlefieldDocument): Promise<MapRecord> {
  return requestJson<MapRecord>(mapsPath(projectId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document }),
  })
}

export async function getMap(projectId: string, mapId: string, signal?: AbortSignal): Promise<MapRecord> {
  return requestJson<MapRecord>(mapsPath(projectId, mapId), { signal })
}

export async function updateMap(
  projectId: string,
  mapId: string,
  revision: number,
  document: BattlefieldDocument,
): Promise<MapRecord> {
  return requestJson<MapRecord>(mapsPath(projectId, mapId), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision, document }),
  })
}

/** 删除草稿（基础属性编辑入口用）；204 无响应体。 */
export async function deleteMap(projectId: string, mapId: string): Promise<void> {
  await requestJson<void>(mapsPath(projectId, mapId), { method: "DELETE" })
}

/** 在系统资源管理器中定位地图草稿 JSON（Windows 选中文件）；204 无响应体。 */
export async function revealMap(projectId: string, mapId: string): Promise<void> {
  await requestJson<void>(`${mapsPath(projectId, mapId)}/reveal`, { method: "POST" })
}

export async function previewMapInGodot(projectId: string, mapId: string, document: BattlefieldDocument): Promise<void> {
  await requestJson<void>(`${mapsPath(projectId, mapId)}/godot-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document }),
  })
}

export async function exportMapBlob(projectId: string, mapId: string): Promise<{ blob: Blob; filename: string }> {
  let response: Response
  try {
    response = await studioFetch(`${mapsPath(projectId, mapId)}/export`)
  } catch {
    throw new ApiError("网络请求失败，请确认开发服务正在运行。", 0)
  }
  if (!response.ok) await raiseApiError(response)
  const blob = await response.blob()
  const disposition = response.headers.get("Content-Disposition") ?? ""
  // RFC 5987：优先取 filename*（UTF-8 百分号编码，可携带中文地图名），
  // 解码失败或缺失时回退 ASCII filename，最终兜底 battlefield.json。
  let filename = "battlefield.json"
  const extended = /filename\*=(?:utf-8|UTF-8)''([^;\r\n]+)/.exec(disposition)
  if (extended) {
    try {
      const decoded = decodeURIComponent(extended[1].trim())
      if (decoded) filename = decoded
    } catch {
      // percent 编码损坏：回退 filename。
    }
  } else {
    const plain = /filename=(?:"([^";\r\n]+)"|([^";\r\n]+))/i.exec(disposition)
    if (plain) {
      const value = (plain[1] ?? plain[2] ?? "").trim()
      if (value) filename = value
    }
  }
  return { blob, filename }
}
