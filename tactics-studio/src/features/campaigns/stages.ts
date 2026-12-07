// stages.ts — 内置演出背景目录的前端门面。
// 数据源：server/stages.mjs 的公开目录端点（GET /api/v1/stages/）。
// 纯展示用：目录拉取失败时回退为空数组，表单退化为「默认（不配置）」单项。

export interface StageBackdropInfo {
  id: string
  label: string
  /** 是否有独立背景贴图（original 舞台无图，复用游戏舞台地板）。 */
  hasImage: boolean
  allyCells: [number, number][]
  enemyCells: [number, number][]
  useStageFloor: boolean
}

export async function fetchStageBackdrops(apiBase = ""): Promise<StageBackdropInfo[]> {
  const response = await fetch(`${apiBase}/api/v1/stages/`)
  if (!response.ok) throw new Error(`读取演出背景目录失败：HTTP ${response.status}`)
  const payload = (await response.json()) as { backdrops?: StageBackdropInfo[] }
  return Array.isArray(payload.backdrops) ? payload.backdrops : []
}
