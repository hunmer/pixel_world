import { studioFetch } from "../../studioFetch.mjs"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Plus, RefreshCw, Swords } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { Project } from "../projects/types"
import { listProfessions, type Profession } from "../maps/professions"
import {
  CampaignApiError,
  createCampaignsClient,
  emptyLevelForm,
  levelDocumentToForm,
  levelFormToDocument,
  previewLevelError,
  unitCountPreview,
  type CampaignPublishResult,
  type LevelEnvelope,
  type LevelForm,
  type LevelSummary,
  type MapEnvelope,
  type MapSummary,
} from "./api"
import { CampaignLevelForm } from "./CampaignLevelForm"
import { fetchStageBackdrops, type StageBackdropInfo } from "./stages"
import type { PortraitAsset } from "./DialogueEditor"
import { listAssets } from "../assets/api"
import { SkillSnapshotEditor, type SkillSnapshot } from "./SkillSnapshotEditor"

type Side = "playerUnits" | "enemyUnits"

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" })

function describeMap(maps: MapSummary[] | null, mapId: string) {
  const map = maps?.find((entry) => entry.id === mapId)
  return map ? (map.name || "未命名地图") : "未知地图"
}

export function CampaignWorkspace(props: { project: Project; onExit: () => void }) {
  const { project } = props
  const client = useMemo(() => createCampaignsClient({ fetchImpl: studioFetch }), [])

  const [levels, setLevels] = useState<LevelSummary[] | null>(null)
  const [levelsError, setLevelsError] = useState<string | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [maps, setMaps] = useState<MapSummary[] | null>(null)

  const [selectedLevelId, setSelectedLevelId] = useState<string | null>(null)
  const [envelope, setEnvelope] = useState<LevelEnvelope | null>(null)
  const [form, setForm] = useState<LevelForm | null>(null)

  const [mapEnvelope, setMapEnvelope] = useState<MapEnvelope | null>(null)
  const [mapError, setMapError] = useState<string | null>(null)

  const [portraitAssets, setPortraitAssets] = useState<PortraitAsset[] | null>(null)
  const [stageBackdrops, setStageBackdrops] = useState<StageBackdropInfo[] | null>(null)

  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [errorPath, setErrorPath] = useState<string | null>(null)
  const [conflictRevision, setConflictRevision] = useState<number | null>(null)

  const [skillSnapshot, setSkillSnapshot] = useState<SkillSnapshot | null>(null)
  const [publishSelected, setPublishSelected] = useState<Set<string>>(new Set())
  const [publishing, setPublishing] = useState(false)
  const [publishResult, setPublishResult] = useState<CampaignPublishResult | null>(null)
  const [publishError, setPublishError] = useState<string | null>(null)

  const [creating, setCreating] = useState(false)
  const [createName, setCreateName] = useState("")
  const [createMapId, setCreateMapId] = useState("")
  const [createError, setCreateError] = useState<string | null>(null)
  const [createBusy, setCreateBusy] = useState(false)

  const professions = useMemo<Profession[]>(() => listProfessions(), [])

  const clearSaveFeedback = useCallback(() => {
    setErrorMessage(null)
    setErrorPath(null)
    setConflictRevision(null)
    setSavedAt(null)
  }, [])

  const loadLists = useCallback(async () => {
    setListLoading(true)
    setLevelsError(null)
    try {
      const [levelsPayload, mapsPayload] = await Promise.all([
        client.listLevels(project.id),
        client.listMaps(project.id),
      ])
      setLevels(levelsPayload.levels)
      setMaps(mapsPayload.maps)
    } catch (error) {
      setLevelsError(error instanceof CampaignApiError ? error.message : "加载关卡列表失败。")
    } finally {
      setListLoading(false)
    }
  }, [client, project.id])

  useEffect(() => {
    void loadLists()
  }, [loadLists])

  // 对话立绘/语音候选：拉一次角色素材列表（失败静默为 null，表单仍可手写 JSON）。
  // 自动展开角色档案（profile）：头像 + 表情集进立绘选项，语音集进语音选项。
  useEffect(() => {
    let cancelled = false
    listAssets(project.id, "character")
      .then((library) => {
        if (cancelled) return
        setPortraitAssets(library.assets.map((asset) => ({
          id: asset.id,
          name: asset.name || asset.id,
          sha256: asset.sha256,
          avatar: asset.profile?.avatar?.sha256
            ? { sha256: asset.profile.avatar.sha256, label: asset.profile.avatar.label }
            : undefined,
          expressions: Object.entries(asset.profile?.expressions ?? {}).flatMap(([key, entry]) => {
            const sha256 = typeof entry?.sha256 === "string" && entry.sha256 !== "" ? entry.sha256 : null
            return sha256 ? [{ key, sha256, label: entry.label }] : []
          }),
          voices: Object.entries(asset.profile?.voices ?? {}).flatMap(([key, entry]) => {
            const sha256 = typeof entry?.sha256 === "string" && entry.sha256 !== "" ? entry.sha256 : null
            return sha256 ? [{ key, sha256, label: entry.label }] : []
          }),
        })))
      })
      .catch(() => {
        if (!cancelled) setPortraitAssets(null)
      })
    return () => {
      cancelled = true
    }
  }, [project.id])

  // 内置演出背景目录：全局共享端点，拉一次（失败静默为 null，表单退化为默认单项）。
  useEffect(() => {
    let cancelled = false
    fetchStageBackdrops()
      .then((backdrops) => {
        if (!cancelled) setStageBackdrops(backdrops)
      })
      .catch(() => {
        if (!cancelled) setStageBackdrops(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const openLevel = useCallback(
    async (levelId: string) => {
      clearSaveFeedback()
      setPublishResult(null)
      setPublishError(null)
      setSelectedLevelId(levelId)
      try {
        const levelEnvelope = await client.getLevel(project.id, levelId)
        setEnvelope(levelEnvelope)
        setForm(levelDocumentToForm(levelEnvelope.document))
      } catch (error) {
        setEnvelope(null)
        setForm(null)
        setSelectedLevelId(null)
        setErrorMessage(error instanceof CampaignApiError ? error.message : "加载关卡失败。")
      }
    },
    [client, project.id, clearSaveFeedback],
  )

  // 表单选中的地图变化时拉取最新草稿，用于预览计数、深校验与「从地图复制」。
  const formMapId = form?.mapId ?? null
  useEffect(() => {
    if (!formMapId) {
      setMapEnvelope(null)
      setMapError(null)
      return
    }
    let cancelled = false
    setMapError(null)
    client
      .getMapDocument(project.id, formMapId)
      .then((payload) => {
        if (!cancelled) setMapEnvelope(payload)
      })
      .catch((error) => {
        if (cancelled) return
        setMapEnvelope(null)
        setMapError(error instanceof CampaignApiError ? error.message : "加载地图失败。")
      })
    return () => {
      cancelled = true
    }
  }, [client, project.id, formMapId])

  // 本地表单 → document（编辑中间态可能非法，容错展示）。
  const compiled = useMemo(() => (form ? levelFormToDocument(form) : null), [form])
  const previewDocument = compiled?.ok ? compiled.document : null
  const counts = useMemo(
    () => (previewDocument && mapEnvelope ? unitCountPreview(mapEnvelope.document, previewDocument) : null),
    [previewDocument, mapEnvelope],
  )
  const deepError = useMemo(
    () => (previewDocument && mapEnvelope ? previewLevelError(mapEnvelope.document, previewDocument) : null),
    [previewDocument, mapEnvelope],
  )

  async function save() {
    if (!form || !envelope) return
    clearSaveFeedback()
    const result = levelFormToDocument(form)
    if (!result.ok) {
      setErrorMessage(result.error)
      setErrorPath(result.path ?? null)
      return
    }
    if (mapEnvelope) {
      const deep = previewLevelError(mapEnvelope.document, result.document)
      if (deep) {
        setErrorMessage(`合成战场未通过校验：${deep.error}`)
        setErrorPath(deep.path ?? null)
        return
      }
    }
    setSaving(true)
    try {
      const saved = await client.saveLevel(project.id, envelope.id, envelope.revision, result.document)
      setEnvelope(saved)
      setSavedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }))
      await loadLists()
    } catch (error) {
      if (error instanceof CampaignApiError && error.status === 409) {
        setConflictRevision(error.revision ?? null)
        setErrorMessage(error.message)
      } else if (error instanceof CampaignApiError) {
        setErrorMessage(error.message)
        setErrorPath(error.path ?? null)
      } else {
        setErrorMessage("保存失败。")
      }
    } finally {
      setSaving(false)
    }
  }

  async function create() {
    setCreateError(null)
    if (!createMapId) {
      setCreateError("请选择关卡使用的地图。")
      return
    }
    setCreateBusy(true)
    try {
      const document = levelFormToDocument({ ...emptyLevelForm(createMapId), name: createName })
      const created = await client.createLevel(project.id, document.ok ? document.document : { mapId: createMapId })
      setCreating(false)
      setCreateName("")
      await loadLists()
      await openLevel(created.id)
    } catch (error) {
      setCreateError(error instanceof CampaignApiError ? error.message : "创建关卡失败。")
    } finally {
      setCreateBusy(false)
    }
  }

  async function publish() {
    if (!levels) return
    const levelIds = levels.map((level) => level.id).filter((id) => publishSelected.has(id))
    if (levelIds.length === 0) {
      setPublishError("请先勾选要发布的关卡。")
      return
    }
    setPublishing(true)
    setPublishError(null)
    setPublishResult(null)
    try {
      const result = await client.publishCampaign(project.id, levelIds, skillSnapshot ? { skills: skillSnapshot } : undefined)
      setPublishResult(result)
    } catch (error) {
      setPublishError(error instanceof CampaignApiError ? error.message : "发布失败。")
    } finally {
      setPublishing(false)
    }
  }

  function togglePublish(id: string) {
    setPublishSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function copyFromMap(side: Side) {
    if (!form || !mapEnvelope) return
    const raw = mapEnvelope.document[side]
    if (!Array.isArray(raw)) return
    setForm((current) => {
      if (!current) return current
      return {
        ...current,
        sides: {
          ...current.sides,
          [side]: {
            mode: "override",
            units: raw
              .filter((unit): unit is { class: unknown; x: unknown; y: unknown } => typeof unit === "object" && unit !== null)
              .map((unit) => ({
                class: typeof unit.class === "string" ? unit.class : (professions[0]?.id ?? "swordsman"),
                x: Number.isInteger(unit.x) ? unit.x : 0,
                y: Number.isInteger(unit.y) ? unit.y : 0,
              })),
          },
        },
      }
    })
  }

  const selectedSummary = levels?.find((level) => level.id === selectedLevelId) ?? null

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <Swords className="size-5 text-muted-foreground" aria-hidden />
          关卡编排
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          每个关卡引用一张地图，可覆盖单位、目标与奖励。
        </p>
      </header>

      <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9">
      <div className="grid gap-5 md:grid-cols-[280px_minmax(0,1fr)]">
        <div className="space-y-5">
          <aside className="h-fit rounded-xl border bg-card p-3">
            <div className="flex items-center justify-between px-2 pb-2 pt-1">
              <h2 className="text-xs font-medium text-muted-foreground">关卡 · {levels?.length ?? 0}</h2>
              <Button size="xs" variant="outline" disabled={!maps || maps.length === 0} onClick={() => {
                setCreateError(null)
                setCreateMapId(maps?.[0]?.id ?? "")
                setCreating(true)
              }}>
                <Plus />新建
              </Button>
            </div>
            {levelsError && (
              <div className="px-2 py-2 text-sm" role="alert">
                <p className="text-destructive">{levelsError}</p>
                <Button className="mt-2" variant="outline" size="sm" onClick={() => void loadLists()}>
                  重试
                </Button>
              </div>
            )}
            {listLoading && <p className="px-2 py-2 text-sm text-muted-foreground" role="status">正在加载…</p>}
            {!listLoading && !levelsError && levels?.length === 0 && (
              <p className="px-2 py-2 text-sm text-muted-foreground">还没有关卡，先在地图工作区准备一张地图。</p>
            )}
            <ul className="space-y-1">
              {(levels ?? []).map((level) => (
                <li key={level.id}>
                  <button
                    type="button"
                    aria-current={selectedLevelId === level.id ? "true" : undefined}
                    onClick={() => void openLevel(level.id)}
                    className={cn(
                      "w-full rounded-md border border-transparent px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                      selectedLevelId === level.id && "border-border bg-accent font-medium text-accent-foreground",
                    )}
                  >
                    <span className="block truncate">{level.name || "未命名关卡"}</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {describeMap(maps, level.mapId)}
                      {typeof level.mapRevision === "number" ? ` · 修订 ${level.mapRevision}` : " · 跟随最新"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <aside className="h-fit rounded-xl border bg-card p-4">
            <h2 className="text-sm font-semibold">发布战役</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              勾选要纳入的关卡（按列表顺序成章），发布后生成 Godot 可读取的战役清单。
            </p>
            {(levels ?? []).length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">先创建至少一个关卡。</p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {levels?.map((level, index) => (
                  <li key={level.id}>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={publishSelected.has(level.id)}
                        onChange={() => togglePublish(level.id)}
                      />
                      <span className="truncate">
                        {index + 1}. {level.name || "未命名关卡"}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <SkillSnapshotEditor value={skillSnapshot} onChange={setSkillSnapshot} />
            <Button className="mt-3 w-full" size="sm" disabled={publishing || publishSelected.size === 0} onClick={() => void publish()}>
              {publishing ? "发布中…" : `发布所选关卡（${publishSelected.size}）`}
            </Button>
            {publishError && (
              <p className="mt-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
                {publishError}
              </p>
            )}
            {publishResult && (
              <div className="mt-3 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                <p className="font-medium">已发布 {publishResult.version}</p>
                <p className="mt-1">{publishResult.release.levels.length} 个关卡已固化。</p>
                <a className="mt-1 block break-all underline underline-offset-2" href={publishResult.release.manifest}>
                  查看战役清单 manifest
                </a>
              </div>
            )}
          </aside>
        </div>

        <section>
          {!form || !envelope ? (
            <div className="grid min-h-72 place-items-center rounded-xl border border-dashed bg-card px-6 text-center">
              <div>
                <Swords className="mx-auto mb-3 size-6 text-muted-foreground" aria-hidden />
                <p className="text-sm font-medium">选择或新建一个关卡</p>
                <p className="mt-1 max-w-72 text-xs text-muted-foreground">
                  关卡在地图之上叠加单位编排、胜利条件与奖励；同一张地图可以搭出多个不同的关卡。
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-5 py-4">
                <div className="min-w-0">
                  <h2 className="break-words text-lg font-semibold tracking-tight">
                    {selectedSummary?.name || envelope.name || "未命名关卡"}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    修订 {envelope.revision}
                    {selectedSummary && ` · 更新于 ${dateFormat.format(new Date(selectedSummary.updatedAt))}`}
                    {savedAt && <span className="ml-2 text-emerald-700 dark:text-emerald-400">已保存 {savedAt}</span>}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {conflictRevision !== null && (
                    <Button variant="outline" size="sm" onClick={() => void openLevel(envelope.id)}>
                      <RefreshCw />重新载入
                    </Button>
                  )}
                  <Button size="sm" disabled={saving} onClick={() => void save()}>
                    {saving ? "保存中…" : "保存关卡"}
                  </Button>
                </div>
              </div>

              {conflictRevision !== null && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200" role="alert">
                  保存被拒绝：引用的地图已更新到修订 {conflictRevision}。重新载入后基于新地图继续编辑（未保存的表单修改会丢失）。
                </p>
              )}
              {errorMessage && conflictRevision === null && (
                <p className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
                  {errorMessage}
                  {errorPath && <span className="ml-2 font-mono text-xs opacity-70">{errorPath}</span>}
                </p>
              )}
              {deepError && !errorMessage && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200" role="status">
                  深校验提示：{deepError.path ?? ""} {deepError.error}
                </p>
              )}
              {compiled && !compiled.ok && (
                <p className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
                  {compiled.error}
                  {compiled.path && <span className="ml-2 font-mono text-xs opacity-70">{compiled.path}</span>}
                </p>
              )}
              {mapError && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200" role="status">
                  地图草稿暂不可用（{mapError}），保存时的深校验将由服务端完成。
                </p>
              )}

              <CampaignLevelForm
                form={form}
                maps={maps ?? []}
                mapEnvelope={mapEnvelope}
                mapError={mapError}
                professions={professions}
                errorPath={errorPath}
                errorMessage={errorMessage}
                counts={counts ?? { playerUnits: 0, enemyUnits: 0 }}
                projectId={project.id}
                portraitAssets={portraitAssets ?? undefined}
                stageBackdrops={stageBackdrops ?? undefined}
                onPatch={(updater) => setForm((current) => (current ? updater(current) : current))}
                onCopyFromMap={copyFromMap}
              />
            </div>
          )}
        </section>
      </div>
      </div>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>新建关卡</DialogTitle>
            <DialogDescription>选择基准地图；单位、目标与奖励在创建后继续编辑。</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-1.5">
              <Label htmlFor="create-map">地图</Label>
              <Select value={createMapId} onValueChange={setCreateMapId}>
                <SelectTrigger id="create-map">
                  <SelectValue placeholder="选择基准地图" />
                </SelectTrigger>
                <SelectContent>
                  {(maps ?? []).map((map) => (
                    <SelectItem key={map.id} value={map.id}>
                      {map.name || "未命名地图"}（修订 {map.revision}）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="create-name">关卡名</Label>
              <Input id="create-name" value={createName} placeholder="可留空" onChange={(event) => setCreateName(event.target.value)} />
            </div>
            {createError && (
              <p className="text-sm text-destructive" role="alert">
                {createError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)}>
              取消
            </Button>
            <Button disabled={createBusy} onClick={() => void create()}>
              {createBusy ? "创建中…" : "创建"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
