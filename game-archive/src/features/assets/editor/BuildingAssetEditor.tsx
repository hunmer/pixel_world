// editor/BuildingAssetEditor.tsx — 建筑编辑器：左侧大容器预览（四方向帧 +
// 自动旋转开关 + 占地网格）+ 右侧 tabs（基本 / 渲染 / 占地，占地页含实例
// 旋转 select 与占地网格）。建筑契约：四方向帧 4:1 横排、整帧模式锁定 full、
// 占地 1–8 格。
import { useState, type ReactNode } from "react"
import { Field } from "./formControls"
import { ModeAndCropFields, PivotFields, ScaleField } from "./renderFields"
import { AssetEditorShell, type EditorTabSpec } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import { FootprintTab } from "./FootprintTab"
import { BuildingPreview } from "../previews/BuildingPreview"
import { usePreviewProps } from "../previews/usePreviewProps"
import type { AssetsController } from "../useAssets"

export function BuildingAssetEditor({ controller }: { controller: AssetsController }) {
  const preview = usePreviewProps(controller)
  const [rotation, setRotation] = useState(0)
  const tabs: { value: string; label: string; content: ReactNode }[] = [
    { value: "basic", label: "基本", content: <BasicFieldsForm controller={controller} /> },
    {
      value: "render",
      label: "渲染",
      content: (
        <div className="space-y-4">
          <Field label="方向模式">
            <span className="inline-flex items-center rounded-md border bg-muted/40 px-2.5 py-1.5 font-mono text-xs">
              four_directions
            </span>
          </Field>
          <PivotFields controller={controller} />
          <ScaleField controller={controller} />
          <ModeAndCropFields controller={controller} kind="building" />
        </div>
      ),
    },
    {
      value: "footprint",
      label: "占地",
      content: (
        <FootprintTab
          controller={controller}
          rotation={rotation}
          onRotationChange={setRotation}
          building
        />
      ),
    },
  ]
  return (
    <AssetEditorShell
      controller={controller}
      tabs={tabs satisfies EditorTabSpec[]}
      preview={preview && (
        <BuildingPreview
          key={`${controller.projectId}/${preview.form.id}`}
          {...preview}
          imageBusy={controller.saving || controller.uploading}
          onReplaceImage={controller.uploadImage}
        />
      )}
    />
  )
}
