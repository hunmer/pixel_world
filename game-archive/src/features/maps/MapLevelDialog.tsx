import { useCallback, useEffect, useMemo, useState } from "react"
import { studioFetch } from "../../studioFetch.mjs"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { listProfessions, type Profession } from "./professions"
import {
  CampaignApiError,
  createCampaignsClient,
  levelDocumentToForm,
  levelFormToDocument,
  previewLevelError,
  unitCountPreview,
  type LevelEnvelope,
  type LevelForm,
  type MapEnvelope,
  type MapSummary,
} from "../campaigns/api"
import { CampaignLevelForm } from "../campaigns/CampaignLevelForm"
import { fetchStageBackdrops, type StageBackdropInfo } from "../campaigns/stages"
import type { PortraitAsset } from "../campaigns/DialogueEditor"
import { listAssets } from "../assets/api"
import { listBuiltinMedia, type BuiltinMediaEntry } from "../assets/mediaApi.mjs"

const INHERIT_ENVIRONMENT = "__inherit__"

// MapLevelDialog.tsx — 地图工作台内的「关卡设置」对话框（一个地图就是一个关卡）。
// 编辑逻辑从 CampaignWorkspace 拆移而来：打开时按 mapId 定位该地图的关卡（没有则自动
// 创建空关卡），复用 CampaignLevelForm 的【基本 / 战斗单位 / 胜利与演出 …】tabs 编辑；
// 地图固定为当前地图，发布标记与保存走同一套 level 文档契约。

type Side = "playerUnits" | "enemyUnits"

export function MapLevelDialog(props: {
  projectId: string
  mapId: string
  mapName: string
  onClose: () => void
  /** 保存成功后回调（父级可用来刷新关卡/发布状态）。 */
  onSaved?: () => void
}) {
  const { projectId, mapId, mapName, onClose } = props
  const client = useMemo(() => createCampaignsClient({ fetchImpl: studioFetch }), [])

  const [envelope, setEnvelope] = useState<LevelEnvelope | null>(null)
  const [form, setForm] = useState<LevelForm | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [mapEnvelope, setMapEnvelope] = useState<MapEnvelope | null>(null)
  const [mapError, setMapError] = useState<string | null>(null)

  const [portraitAssets, setPortraitAssets] = useState<PortraitAsset[] | null>(null)
  const [stageBackdrops, setStageBackdrops] = useState<StageBackdropInfo[] | null>(null)
  const [bgmEntries, setBgmEntries] = useState<BuiltinMediaEntry[] | null>(null)

  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [errorPath, setErrorPath] = useState<string | null>(null)
  const [conflictRevision, setConflictRevision] = useState<number | null>(null)

  const professions = useMemo<Profession[]>(() => listProfessions(), [])

  const clearSaveFeedback = useCallback(() => {
    setErrorMessage(null)
    setErrorPath(null)
    setConflictRevision(null)
    setSavedAt(null)
  }, [])

  const openLevel = useCallback(
    async (levelId: string) => {
      clearSaveFeedback()
      const levelEnvelope = await client.getLevel(projectId, levelId)
      setEnvelope(levelEnvelope)
      setForm(levelDocumentToForm(levelEnvelope.document))
    },
    [client, projectId, clearSaveFeedback],
  )

  // 打开时定位该地图的关卡；列表按 updatedAt 倒序，取该地图最新一个。
  // 没有关卡则自动创建空关卡（跟随地图最新修订），之后可直接编辑。
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    ;(async () => {
      try {
        const { levels } = await client.listLevels(projectId)
        if (cancelled) return
        const existing = levels.find((level) => level.mapId === mapId)
        if (existing) {
          await openLevel(existing.id)
        } else {
          const created = await client.createLevel(projectId, { mapId }).catch((error) => {
            // 只有主角出生点的地图可直接作为场景编辑，无需先放置临时敌军。
            if (!(error instanceof CampaignApiError) || error.path !== "enemyUnits" || cancelled) throw error
            return client.createLevel(projectId, { mapId, mapType: "scene" })
          })
          if (cancelled) return
          setEnvelope(created)
          setForm(levelDocumentToForm(created.document))
        }
      } catch (error) {
        if (!cancelled) {
          setEnvelope(null)
          setForm(null)
          setLoadError(error instanceof CampaignApiError ? error.message : "加载关卡失败。")
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [client, projectId, mapId, openLevel])

  // 当前地图草稿：预览计数、深校验与「从地图复制」的基准。
  useEffect(() => {
    let cancelled = false
    setMapError(null)
    client
      .getMapDocument(projectId, mapId)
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
  }, [client, projectId, mapId])

  // 对话立绘/语音候选：拉一次角色素材列表（失败静默为 null，表单仍可手写 JSON）。
  useEffect(() => {
    let cancelled = false
    listAssets(projectId, "character")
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
  }, [projectId])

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

  // 内置 BGM 目录不是每个档案都开放；无法读取时仍允许填写已有音轨 ID。
  useEffect(() => {
    let cancelled = false
    listBuiltinMedia(projectId, { kind: "audio", category: "audio-bgm", limit: 200 })
      .then((directory) => {
        if (!cancelled) setBgmEntries(directory.files)
      })
      .catch(() => {
        if (!cancelled) setBgmEntries(null)
      })
    return () => {
      cancelled = true
    }
  }, [projectId])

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

  // 基本页的地图下拉固定为当前地图（一个地图就是一个关卡）。
  const maps: MapSummary[] = useMemo(
    () => (mapEnvelope ? [{ id: mapId, name: mapName, revision: mapEnvelope.revision, updatedAt: mapEnvelope.updatedAt }] : []),
    [mapEnvelope, mapId, mapName],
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
      const saved = await client.saveLevel(projectId, envelope.id, envelope.revision, result.document)
      setEnvelope(saved)
      setSavedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }))
      props.onSaved?.()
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

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={!saving}
        className="flex max-h-[90vh] w-[min(64rem,94vw)] max-w-none flex-col gap-0 overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          document.getElementById("map-back")?.focus()
        }}
      >
        <DialogHeader className="px-6 pt-6">
          <DialogTitle>关卡设置{mapName ? ` · ${mapName}` : ""}</DialogTitle>
        </DialogHeader>

        <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          {loading ? (
            <p className="py-10 text-center text-sm text-muted-foreground" role="status">正在加载关卡…</p>
          ) : loadError ? (
            <div className="py-10 text-center text-sm" role="alert">
              <p className="text-destructive">{loadError}</p>
              <Button className="mt-3" variant="outline" size="sm" onClick={onClose}>
                关闭
              </Button>
            </div>
          ) : form && envelope ? (
            <div className="space-y-4">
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
              <section className="grid gap-3 rounded-md border p-4 sm:grid-cols-3" aria-label="战场环境设置">
                <div className="grid gap-1">
                  <Label htmlFor="map-level-bgm">BGM 音轨 ID</Label>
                  <Input
                    id="map-level-bgm"
                    list="map-level-bgm-options"
                    value={form.bgm}
                    disabled={saving}
                    placeholder="继承地图配置"
                    onChange={(event) => setForm((current) => current && ({ ...current, bgm: event.target.value }))}
                  />
                  <datalist id="map-level-bgm-options">
                    {(bgmEntries ?? []).map((entry) => {
                      const id = entry.path.split("/").at(-1)?.replace(/\.[^.]+$/, "") ?? ""
                      return <option key={entry.path} value={id}>{entry.name}</option>
                    })}
                  </datalist>
                </div>
                <div className="grid content-start gap-1">
                  <Label htmlFor="map-level-weather">天气</Label>
                  <Select value={form.weather || INHERIT_ENVIRONMENT} disabled={saving}
                    onValueChange={(value) => setForm((current) => current && ({ ...current, weather: value === INHERIT_ENVIRONMENT ? "" : value as LevelForm["weather"] }))}>
                    <SelectTrigger id="map-level-weather"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={INHERIT_ENVIRONMENT}>继承地图配置</SelectItem>
                      <SelectItem value="clear">晴朗</SelectItem>
                      <SelectItem value="rain">下雨</SelectItem>
                      <SelectItem value="snow">下雪</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid content-start gap-1">
                  <Label htmlFor="map-level-time">时间</Label>
                  <Select value={form.timeOfDay || INHERIT_ENVIRONMENT} disabled={saving}
                    onValueChange={(value) => setForm((current) => current && ({ ...current, timeOfDay: value === INHERIT_ENVIRONMENT ? "" : value }))}>
                    <SelectTrigger id="map-level-time"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={INHERIT_ENVIRONMENT}>继承地图配置</SelectItem>
                      {Array.from({ length: 24 }, (_, hour) => (
                        <SelectItem key={hour} value={String(hour)}>{String(hour).padStart(2, "0")}:00</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </section>
              <CampaignLevelForm
                form={form}
                maps={maps}
                mapEnvelope={mapEnvelope}
                mapError={mapError}
                professions={professions}
                errorPath={errorPath}
                errorMessage={errorMessage}
                counts={counts ?? { playerUnits: 0, enemyUnits: 0 }}
                projectId={projectId}
                portraitAssets={portraitAssets ?? undefined}
                stageBackdrops={stageBackdrops ?? undefined}
                onPatch={(updater) => setForm((current) => (current ? updater(current) : current))}
                onCopyFromMap={copyFromMap}
                hiddenTabs={["units"]}
              />
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
          <label className="flex items-center gap-2 text-sm">
            地图类型
            <select className="rounded-md border bg-background px-2 py-1" disabled={!form || saving}
              value={form?.mapType ?? "battle"}
              onChange={(event) => {
                const scene = event.target.value === "scene"
                setForm((current) => current && ({ ...current, mapType: scene ? "scene" : "battle", isDefault: scene && current.isDefault }))
              }}>
              <option value="battle">战斗地图</option>
              <option value="scene">场景地图（自由移动）</option>
            </select>
          </label>
          {form?.mapType === "scene" && (
            <label className="flex items-center gap-2 text-sm" title="选档后进入此场景。保存后替换原默认地图。">
              <input type="checkbox" className="size-4 accent-primary" checked={form.isDefault} disabled={saving}
                onChange={(event) => {
                  const checked = event.target.checked
                  setForm((current) => current && ({ ...current, isDefault: checked, published: checked || current.published }))
                }} />
              设为默认地图
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={form?.published ?? false}
              disabled={!form || saving}
              onChange={(event) =>
                setForm((current) => (current ? { ...current, published: event.target.checked } : current))
              }
            />
            <span>发布关卡（纳入战役发布选择）</span>
          </label>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            {savedAt && <span className="text-emerald-700 dark:text-emerald-400">已保存 {savedAt}</span>}
            {conflictRevision !== null && envelope && (
              <Button variant="outline" size="sm" disabled={saving} onClick={() => void openLevel(envelope.id)}>
                重新载入
              </Button>
            )}
            <Button variant="outline" size="sm" disabled={saving} onClick={onClose}>
              关闭
            </Button>
            <Button size="sm" disabled={saving || !form || !envelope} onClick={() => void save()}>
              {saving ? "保存中…" : "保存关卡"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
