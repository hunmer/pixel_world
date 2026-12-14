import { bgmMediaPath, formatBytes } from "../descriptor.mjs"
import { builtinMediaFileUrl, fetchAudioWaveform } from "../mediaApi.mjs"
import { AudioPlayback } from "../resource-manager/AudioPlayback"
import type { AssetsController } from "../useAssets"
import { AssetEditorShell } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"

export function BgmAssetEditor({ controller }: { controller: AssetsController }) {
  const { projectId, form } = controller
  if (!form) return null
  const path = bgmMediaPath(form)
  return (
    <AssetEditorShell
      controller={controller}
      uploadPanel={null}
      previewLayout="top"
      preview={
        <div className="space-y-3">
          <p className="break-all font-mono text-xs text-muted-foreground">
            {form.id} · MP3 · {formatBytes(form.bytes ?? 0)}
          </p>
          {path ? (
            <AudioPlayback
              src={builtinMediaFileUrl(projectId, path, form.sha256)}
              name={form.name}
              fetchPeaks={() => fetchAudioWaveform(projectId, path, form.sha256)}
            />
          ) : (
            <p role="alert" className="text-sm text-destructive">曲目路径与 ID 不匹配，无法试听。</p>
          )}
        </div>
      }
      tabs={[{ value: "basic", label: "曲目信息", content: <BasicFieldsForm controller={controller} /> }]}
    />
  )
}
