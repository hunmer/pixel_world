import { useEffect, useMemo, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { profileBlobUrl } from "../assets/api"
import { studioFetch } from "../../studioFetch.mjs"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import { defaultProfessionId, listProfessions } from "./professions"
import type { UnitView } from "./types"

// 与内置档案播种和 Godot 工作室入口共用的固定档案 ID。
const BUILTIN_PROJECT_ID = "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
const professionPortraits = new Map(listProfessions().map((profession) => [profession.id, profession.portraitCharacterId]))

export const unitSideColor = { playerUnits: "#4a7bd0", enemyUnits: "#c05050", npcUnits: "#d5a33c" } as const
export type UnitPortraits = ReadonlyMap<string, HTMLImageElement>
export const unitKey = (unit: Pick<UnitView, "side" | "index">) => `${unit.side}:${unit.index}`

function portraitPaths(projectId: string, avatars: ReadonlyMap<string, string>, unit: UnitView): string[] {
  const paths = new Set<string>()
  // 小兵只显示自身头像，素材库加载中或缺图时保留阵营标记。
  if (unit.assetId && (unit.side === "npcUnits" || unit.assetId.startsWith("unit_"))) {
    const sha = avatars.get(unit.assetId)
    return sha ? [profileBlobUrl(projectId, unit.assetId, "avatar", sha)] : []
  }
  const characterAsset = unit.characterId
    ? unit.characterId.startsWith("char_") ? unit.characterId : `char_${unit.characterId}`
    : undefined
  for (const assetId of [unit.assetId, characterAsset]) {
    const sha = assetId && avatars.get(assetId)
    if (assetId && sha) paths.add(profileBlobUrl(projectId, assetId, "avatar", sha))
  }
  const profession = professionPortraits.get(unit.classId ?? defaultProfessionId())
  if (characterAsset && !(projectId === BUILTIN_PROJECT_ID && avatars.has(characterAsset))) {
    paths.add(profileBlobUrl(BUILTIN_PROJECT_ID, characterAsset, "avatar"))
  }
  if (profession) {
    const assetId = `char_${profession}`
    paths.add(profileBlobUrl(BUILTIN_PROJECT_ID, assetId, "avatar", projectId === BUILTIN_PROJECT_ID ? avatars.get(assetId) : undefined))
  }
  return [...paths]
}

async function loadPortrait(paths: string[], signal: AbortSignal): Promise<HTMLImageElement | undefined> {
  for (const path of paths) {
    let url: string | undefined
    try {
      const response = await studioFetch(path, { signal })
      if (!response.ok) continue
      const blob = await response.blob()
      if (signal.aborted) return
      url = URL.createObjectURL(blob)
      const image = new Image()
      image.src = url
      await image.decode()
      if (!signal.aborted) return image
    } catch {
      // 头像被移除或损坏时，继续尝试角色或职业的内置头像。
    }
    if (url) URL.revokeObjectURL(url)
    if (signal.aborted) return
  }
}

interface PortraitRequest {
  abort: AbortController
  image?: HTMLImageElement
}

function releasePortrait(request: PortraitRequest) {
  request.abort.abort()
  if (request.image) URL.revokeObjectURL(request.image.src)
}

/** 每种候选顺序只加载一次，单位移动时保留已经解码的图像。 */
export function useUnitPortraits(projectId: string, assets: AssetLibraryEntry[] | null, units: UnitView[]): UnitPortraits {
  const requests = useRef(new Map<string, PortraitRequest>())
  const [loaded, setLoaded] = useState(0)
  const keys = useMemo(() => {
    const avatars = new Map((assets ?? []).flatMap((asset) =>
      asset.kind === "character" && asset.avatarSha256 ? [[asset.id, asset.avatarSha256] as const] : [],
    ))
    return units.map((unit) => [unitKey(unit), JSON.stringify(portraitPaths(projectId, avatars, unit))] as const)
  }, [projectId, assets, units])

  useEffect(() => {
    const active = new Set(keys.map(([, source]) => source))
    const cache = requests.current
    for (const [source, request] of cache) {
      if (active.has(source)) continue
      releasePortrait(request)
      cache.delete(source)
    }
    for (const source of active) {
      if (cache.has(source)) continue
      const request: PortraitRequest = { abort: new AbortController() }
      cache.set(source, request)
      void loadPortrait(JSON.parse(source) as string[], request.abort.signal).then((image) => {
        if (!image) return
        if (request.abort.signal.aborted) {
          URL.revokeObjectURL(image.src)
          return
        }
        request.image = image
        setLoaded((count) => count + 1)
      })
    }
  }, [keys])

  useEffect(() => {
    const cache = requests.current
    return () => {
      for (const request of cache.values()) releasePortrait(request)
      cache.clear()
    }
  }, [])

  return useMemo(() => {
    const portraits = new Map<string, HTMLImageElement>()
    for (const [key, source] of keys) {
      const image = requests.current.get(source)?.image
      if (image) portraits.set(key, image)
    }
    return portraits
  }, [keys, loaded])
}

export function UnitPortrait({ unit, portraits, className }: { unit: UnitView; portraits: UnitPortraits; className?: string }) {
  const image = portraits.get(unitKey(unit))
  return (
    <span aria-hidden className={cn("pointer-events-none relative grid shrink-0 place-items-center rounded-full border bg-slate-900 text-[0.65rem] text-white", className)}
      style={{ borderColor: unitSideColor[unit.side] }}>
      {image
        ? <img src={image.src} alt="" className="absolute inset-0 size-full rounded-full object-cover object-top" draggable={false} />
        : unit.side === "npcUnits" ? "民" : unit.side === "playerUnits" ? "我" : "敌"}
      {unit.isBoss && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-amber-950 px-0.5 text-amber-300">★</span>}
    </span>
  )
}
