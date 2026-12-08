// editor/SimpleAssetEditor.tsx — 地皮 / 植物编辑器：左预览右 tabs（基本 / 渲染）。
// terrain 无额外缩放（按格尺寸铺设）；plant 与 terrain 共用该视图。
import { AssetEditorShell, type EditorTabSpec } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import { ModeAndCropFields, PivotFields, ScaleField } from "./renderFields"
import type { AssetsController } from "../useAssets"

export function SimpleAssetEditor({ controller }: { controller: AssetsController }) {
  const kind = controller.form?.kind
  const tabs: EditorTabSpec[] = [
    { value: "basic", label: "基本", content: <BasicFieldsForm controller={controller} /> },
    {
      value: "render",
      label: "渲染",
      content: (
        <div className="space-y-4">
          <PivotFields controller={controller} />
          {kind !== "terrain" && <ScaleField controller={controller} />}
          <ModeAndCropFields controller={controller} kind={kind === "plant" ? "plant" : "terrain"} />
        </div>
      ),
    },
  ]
  return <AssetEditorShell controller={controller} tabs={tabs} />
}
