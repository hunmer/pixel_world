// MapWorkspaceStates.tsx — 地图工作区的非编辑态视图：
// MapListStateView = 列表态（标题 + 打开/刷新/导入/新建/发布动作 + 地图列表 + 新建/
// 导入/发布对话框）；MapErrorStateView = 文档解析失败态（错误详情 + 返回列表/总览）。
// 编辑态（页头 + 画布 + 工具栏 + 右栏 Tabs）见 MapWorkspace。
// 「一个地图就是一个关卡」：关卡发布标记与战役发布入口从 CampaignWorkspace 移入此处。
import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { studioFetch } from "../../studioFetch.mjs"
import { EditMapDialog, MapBundleDialog, NewMapDialog } from "./dialogs"
import type { MapBundle } from "./mapBundle.mjs"
import { MapListPanel } from "./MapListPanel"
import type { MapMeta, SharedFailure } from "./types"
import type { NewMapInput } from "./useMapEditor"
import {
  CampaignApiError,
  createCampaignsClient,
  type CampaignPublishResult,
  type LevelSummary,
} from "../campaigns/api"
import { SkillSnapshotEditor, type SkillSnapshot } from "../campaigns/SkillSnapshotEditor"

export interface MapListStateViewProps {
  projectName: string
  projectId: string
  mapsCountLabel: string
  maps: MapMeta[] | null
  mapsError: string
  onRefresh: () => void
  onOpen: (mapId: string) => void
  onNew: () => void
  onImport: () => void
  showNew: boolean
  onCloseNew: () => void
  onCreateNewMap: (input: NewMapInput) => Promise<boolean>
  onImportBundle: (bundle: MapBundle) => Promise<void>
  onUpdateMapName: (mapId: string, name: string) => Promise<boolean>
  onDeleteMap: (mapId: string) => Promise<boolean>
}

export function MapListStateView({
  projectName,
  projectId,
  mapsCountLabel,
  maps,
  mapsError,
  onRefresh,
  onOpen,
  onNew,
  onImport,
  showNew,
  onCloseNew,
  onCreateNewMap,
  onImportBundle,
  onUpdateMapName,
  onDeleteMap,
}: MapListStateViewProps) {
  const [showBundleImport, setShowBundleImport] = useState(false)
  // 编辑基础属性对话框的目标地图快照；renameMap 内部会重新 GET 最新修订（乐观锁），
  // 列表刷新产生的旧快照不影响保存。
  const [editingMap, setEditingMap] = useState<MapMeta | null>(null)
  const [showPublish, setShowPublish] = useState(false)
  const [levels, setLevels] = useState<LevelSummary[] | null>(null)
  const [levelsError, setLevelsError] = useState<string | null>(null)
  const levelClient = useMemo(() => createCampaignsClient({ fetchImpl: studioFetch }), [])

  const refreshLevels = useCallback(() => {
    levelClient
      .listLevels(projectId)
      .then((payload) => {
        setLevels(payload.levels)
        setLevelsError(null)
      })
      .catch((error) => {
        setLevels(null)
        setLevelsError(error instanceof CampaignApiError ? error.message : "加载关卡列表失败。")
      })
  }, [levelClient, projectId])

  useEffect(() => {
    refreshLevels()
  }, [refreshLevels])

  const publishedCount = levels?.filter((level) => level.published).length ?? 0
  // 关卡按 updatedAt 倒序；同一地图取最新一个（一个地图就是一个关卡）。
  const latestLevelByMapId = useMemo(() => {
    const byMapId = new Map<string, LevelSummary>()
    for (const level of levels ?? []) {
      if (!byMapId.has(level.mapId)) byMapId.set(level.mapId, level)
    }
    return byMapId
  }, [levels])

  // 章节位次：关卡列表顺序即发布成章顺序（PublishLevelsDialog「按列表顺序成章」）。
  // 一张地图取其在列表中最先出现的关卡位次（列表按 updatedAt 倒序，首个即该地图
  // 最新关卡）；levels 未加载时返回 undefined，面板章节序回退按修改时间呈现。
  const chapterOrderOfMap = useMemo(() => {
    if (!levels) return undefined
    const rankByMapId = new Map<string, number>()
    for (const [index, level] of levels.entries()) {
      if (!rankByMapId.has(level.mapId)) rankByMapId.set(level.mapId, index)
    }
    return (mapId: string) => rankByMapId.get(mapId)
  }, [levels])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">地图工作区</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {projectName} · 网页战场地图编辑{mapsCountLabel}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onRefresh}>刷新</Button>
            <Button variant="outline" onClick={onImport}>导入 JSON</Button>
            <Button variant="outline" onClick={() => setShowBundleImport(true)}>导入地图包</Button>
            <Button variant="outline" disabled={!levels || levels.length === 0} title={levelsError ?? undefined} onClick={() => setShowPublish(true)}>
              发布战役{levels && levels.length > 0 ? `（${publishedCount}）` : ""}
            </Button>
            <Button onClick={onNew}>新建地图</Button>
          </div>
        </div>
      </div>
      <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9">
        <MapListPanel
          projectId={projectId}
          maps={maps}
          mapsError={mapsError}
          onRefresh={onRefresh}
          onOpen={onOpen}
          onNew={onNew}
          onImport={onImport}
          onEditMap={setEditingMap}
          levelOfMap={(mapId) => (levels ? latestLevelByMapId.get(mapId) ?? null : undefined)}
          chapterOrderOfMap={chapterOrderOfMap}
        />
        {showNew && <NewMapDialog onClose={onCloseNew} onCreate={onCreateNewMap} />}
        {showBundleImport && <MapBundleDialog onClose={() => setShowBundleImport(false)} onImport={onImportBundle} />}
        {showPublish && levels && (
          <PublishLevelsDialog
            projectId={projectId}
            levels={levels}
            maps={maps}
            onClose={() => {
              setShowPublish(false)
              refreshLevels()
            }}
          />
        )}
        {editingMap && (
          <EditMapDialog
            projectId={projectId}
            map={editingMap}
            level={latestLevelByMapId.get(editingMap.id) ?? null}
            onClose={() => {
              setEditingMap(null)
              refreshLevels()
            }}
            onSave={(name) => onUpdateMapName(editingMap.id, name)}
            onDelete={() => onDeleteMap(editingMap.id)}
          />
        )}
      </div>
    </div>
  )
}

// 战役发布对话框：从 CampaignWorkspace 的「发布战役」面板移入（一个地图就是一个关卡）。
// 勾选要纳入的关卡（按列表顺序成章，默认勾选带发布标记的），可选技能快照，发布生成
// Godot 可读取的战役清单 manifest。
export function PublishLevelsDialog({
  projectId,
  levels,
  maps,
  onClose,
}: {
  projectId: string
  levels: LevelSummary[]
  maps: MapMeta[] | null
  onClose: () => void
}) {
  const client = useMemo(() => createCampaignsClient({ fetchImpl: studioFetch }), [])
  const [skillSnapshot, setSkillSnapshot] = useState<SkillSnapshot | null>(null)
  const [publishSelected, setPublishSelected] = useState<Set<string>>(
    () => new Set(levels.filter((level) => level.published).map((level) => level.id)),
  )
  const [publishing, setPublishing] = useState(false)
  const [publishResult, setPublishResult] = useState<CampaignPublishResult | null>(null)
  const [publishError, setPublishError] = useState<string | null>(null)

  function describeMap(mapId: string) {
    const map = maps?.find((entry) => entry.id === mapId)
    return map?.name || "未命名地图"
  }

  function togglePublish(id: string) {
    setPublishSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function publish() {
    const levelIds = levels.map((level) => level.id).filter((id) => publishSelected.has(id))
    if (levelIds.length === 0) {
      setPublishError("请先勾选要发布的关卡。")
      return
    }
    setPublishing(true)
    setPublishError(null)
    setPublishResult(null)
    try {
      const result = await client.publishCampaign(projectId, levelIds, skillSnapshot ? { skills: skillSnapshot } : undefined)
      setPublishResult(result)
    } catch (error) {
      setPublishError(error instanceof CampaignApiError ? error.message : "发布失败。")
    } finally {
      setPublishing(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={!publishing} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>发布战役</DialogTitle>
          <DialogDescription>
            勾选要纳入的关卡（按列表顺序成章），发布后生成 Godot 可读取的战役清单。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <ul className="space-y-1.5">
            {levels.map((level, index) => (
              <li key={level.id}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={publishSelected.has(level.id)}
                    onChange={() => togglePublish(level.id)}
                  />
                  <span className="truncate">
                    {index + 1}. {describeMap(level.mapId)} · {level.name || "未命名关卡"}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <SkillSnapshotEditor projectId={projectId} value={skillSnapshot} onChange={setSkillSnapshot} />
          {publishError && (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
              {publishError}
            </p>
          )}
          {publishResult && (
            <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
              <p className="font-medium">已发布 {publishResult.version}</p>
              <p className="mt-1">{publishResult.release.levels.length} 个关卡已固化。</p>
              <a className="mt-1 block break-all underline underline-offset-2" href={publishResult.release.manifest}>
                查看战役清单 manifest
              </a>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={publishing} onClick={onClose}>关闭</Button>
          <Button disabled={publishing || publishSelected.size === 0} onClick={() => void publish()}>
            {publishing ? "发布中…" : `发布所选关卡（${publishSelected.size}）`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface MapErrorStateViewProps {
  failure: SharedFailure
  goToList: () => void
  exitToOverview: () => void
}

export function MapErrorStateView({ failure, goToList, exitToOverview }: MapErrorStateViewProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">地图工作区</h1>
            <p className="mt-1 text-sm text-muted-foreground">无法解析地图文档</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={goToList}>返回列表</Button>
            <Button variant="outline" onClick={exitToOverview}>返回总览</Button>
          </div>
        </div>
      </div>
      <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9">
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4" role="alert">
          <p className="text-sm text-destructive">{failure.message}</p>
          {failure.path && (
            <p className="mt-1 font-mono text-xs text-muted-foreground">{failure.path}</p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            可以返回列表重新打开，或导入修正后的 JSON。
          </p>
        </div>
      </div>
    </div>
  )
}
