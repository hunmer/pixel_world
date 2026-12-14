// editor/SimpleAssetEditor.tsx — 方块（terrain）/ 植物编辑器：自带左侧整图预览
// （锚点 + 裁切框）+ 右侧 tabs（基本 / 渲染；plant 额外有占地页）。
// terrain 无额外缩放（按格尺寸铺设）；plant 与 terrain 共用该视图。
import { useState } from "react"
import { AssetEditorShell, type EditorTabSpec } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import { FootprintTab } from "./FootprintTab"
import { ModeAndCropFields, PivotFields, ScaleField } from "./renderFields"
import { SimplePreview } from "../previews/SimplePreview"
import { usePreviewProps } from "../previews/usePreviewProps"
import type { AssetsController } from "../useAssets"

export function SimpleAssetEditor({ controller }: { controller: AssetsController }) {
	const kind = controller.form?.kind
	const preview = usePreviewProps(controller)
	const [rotation, setRotation] = useState(0)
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
	if (kind === "dialogue_background") {
		return (
			<AssetEditorShell
				controller={controller}
				tabs={tabs.slice(0, 1)}
				preview={preview?.hasImage && <img className="w-full object-contain" src={preview.blobUrl} alt={preview.form.name} />}
			/>
		)
	}
	if (kind === "plant") {
		tabs.push({
			value: "footprint",
			label: "占地",
			content: (
				<FootprintTab controller={controller} rotation={rotation} onRotationChange={setRotation} />
			),
		})
	}
	return (
		<AssetEditorShell
			controller={controller}
			tabs={tabs}
			preview={preview && <SimplePreview {...preview} />}
		/>
	)
}
