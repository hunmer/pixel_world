import { createRoot } from "react-dom/client"
import { inspectBattlefield } from "../../../shared/battlefield.mjs"
import { Map3DView } from "./Map3DView"
import type { MapBundle } from "./mapBundle.mjs"
import { cropToCanvas, type PreviewCaptureOptions } from "./mapPreviewCapture"
import type { Rect } from "./regionOps.mjs"
import { toAssetEntry } from "./useAssetLibrary"
import { useDocumentProjections } from "./useDocumentProjections"
import { useSceneLayers } from "./useSceneLayers"

type PreviewInput = PreviewCaptureOptions & {
  document: MapBundle["document"]
  assets: Array<MapBundle["assets"][number]["descriptor"] & Record<string, unknown>>
  quadrant: 0 | 1 | 2 | 3
  flatColor?: boolean
  hideUnits?: boolean
  referenceCrop?: Rect
}

async function captureReference(crop: Rect) {
  const response = await fetch("/reference")
  if (!response.ok) throw new Error(`无法读取原图（HTTP ${response.status}）。`)
  const bitmap = await createImageBitmap(await response.blob())
  try {
    if (crop.x + crop.width > bitmap.width || crop.y + crop.height > bitmap.height) {
      throw new Error(`原图裁切超出图片范围（${bitmap.width}×${bitmap.height}）。`)
    }
    const { canvas } = cropToCanvas(bitmap, crop)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((png) => png ? resolve(png) : reject(new Error("无法编码原图 PNG。")))
    })
  } finally {
    bitmap.close()
  }
}

let resultStarted = false
async function sendResult(result: Blob | Error, crop?: Rect, referenceCrop?: Rect) {
  if (resultStarted) return
  resultStarted = true
  try {
    if (result instanceof Error) throw result
    const headers = new Headers({ "X-Map-Preview-Bytes": String(result.size) })
    if (crop) headers.set("X-Map-Preview-Crop", JSON.stringify(crop))
    const body = referenceCrop
      ? new Blob([result, await captureReference(referenceCrop)], { type: "application/octet-stream" })
      : result
    await fetch("/result", { method: "POST", headers, body })
  } catch (error) {
    await fetch("/result", { method: "POST", body: error instanceof Error ? error.message : String(error) })
  }
}

const assetUrl = ({ id }: { id: string }) => `/asset/${encodeURIComponent(id)}`

async function main() {
  const response = await fetch("/input")
  if (!response.ok) throw new Error(`无法读取预览输入（HTTP ${response.status}）。`)
  const input: PreviewInput = await response.json()
  const grid = inspectBattlefield(input.document).grid
  const assets = input.assets.map(toAssetEntry)
  const buildingFootprints = Object.fromEntries(assets.flatMap((asset) =>
    asset.kind === "building" && asset.footprint ? [[asset.id, asset.footprint]] : [],
  ))

  function Preview() {
    const { docBuildings, docProps, docTileOverrides, blockLayout, units } = useDocumentProjections(input.document)
    const { sceneBuildings, sceneProps, sceneAssetSources } = useSceneLayers({
      projectId: "", assetLibrary: assets, assetUrl, docProps, docBuildings, buildingFootprints,
    })
    return <Map3DView
      grid={grid} blockLayout={blockLayout} tileOverrides={docTileOverrides} quadrant={input.quadrant}
      units={input.flatColor || input.hideUnits ? [] : units} portraits={new Map()} pickPortraits={false} selection={null} targetCell={null}
      propsList={input.flatColor ? [] : sceneProps} buildings={sceneBuildings} assetSources={sceneAssetSources}
      flatColor={Boolean(input.flatColor)} previewCaptureOptions={input}
      onActivate={() => {}} onPreviewCapture={(result, crop) => { void sendResult(result, crop, input.referenceCrop) }}
    />
  }

  createRoot(document.body).render(<Preview />)
}

window.addEventListener("error", (event) => sendResult(new Error(event.message)))
void main().catch((error) => sendResult(new Error(String(error))))
