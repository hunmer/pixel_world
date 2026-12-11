import { createRoot } from "react-dom/client"
import { inspectBattlefield } from "../../../shared/battlefield.mjs"
import { Map3DView } from "./Map3DView"
import type { MapBundle } from "./mapBundle.mjs"
import { toAssetEntry } from "./useAssetLibrary"
import { useDocumentProjections } from "./useDocumentProjections"
import { useSceneLayers } from "./useSceneLayers"

type PreviewInput = {
  document: MapBundle["document"]
  assets: Array<MapBundle["assets"][number]["descriptor"] & Record<string, unknown>>
  quadrant: 0 | 1 | 2 | 3
  flatColor?: boolean
}

function sendResult(result: Blob | Error) {
  void fetch("/result", {
    method: "POST",
    body: result instanceof Error ? result.message : result,
  })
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
      units={input.flatColor ? [] : units} portraits={new Map()} pickPortraits={false} selection={null} targetCell={null}
      propsList={input.flatColor ? [] : sceneProps} buildings={sceneBuildings} assetSources={sceneAssetSources}
      flatColor={Boolean(input.flatColor)}
      onActivate={() => {}} onPreviewCapture={sendResult}
    />
  }

  createRoot(document.body).render(<Preview />)
}

window.addEventListener("error", (event) => sendResult(new Error(event.message)))
void main().catch((error) => sendResult(new Error(String(error))))
