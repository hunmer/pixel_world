// editor/AssetEditorShell.tsx — 编辑骨架：tabs 表单（各 kind 编辑器按逻辑
// 分组传入）+ 保存行。预览与上传面板都不内建：每种类型自带展示方式，
// 由编辑器传 preview 节点（previewLayout "side" = 左侧窄栏，方块/植物/建筑；
// "top" = 顶部通栏；也可不传、把预览内嵌进某个 tab，如角色的「动画」页）。
// uploadPanel 同理：缺省渲染在保存行上方；编辑器可传节点接管（角色把
// 精灵图上传放进「动画」tab，传 null 表示完全由编辑器自置）。
// tabs 只是 UI 分组，全部字段都读 controller.form，
// 跨页修改统一由保存行提交（保存行左：重置 + 状态，右：保存）。
import { useState } from "react"
import { previewAssetInGodot } from "../api"
import type { FormEvent, ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import { KIND_LABELS, type AssetKind } from "../descriptor.mjs"
import type { AssetsController } from "../useAssets"
import { SkillAvatarField } from "./SkillAvatar"
import { UploadPanel } from "./UploadPanel"

export interface EditorTabSpec {
	value: string
	label: string
	content: ReactNode
}

export interface AssetEditorShellProps {
	controller: AssetsController
	tabs: EditorTabSpec[]
	/** 该 kind 专属的预览内容（展示方式由编辑器决定）；缺省则单栏无预览。 */
	preview?: ReactNode
	/** 预览摆放：side = 左侧窄栏（默认，方块/植物/建筑）；top = 顶部通栏。 */
	previewLayout?: "side" | "top"
	/** 图像上传面板：缺省渲染在保存行上方；传节点接管位置，传 null 表示编辑器已自置。 */
	uploadPanel?: ReactNode | null
	pendingMask?: boolean
}

export function AssetEditorShell({
	controller,
	tabs,
	preview,
	previewLayout = "side",
	uploadPanel,
	pendingMask = false,
}: AssetEditorShellProps) {
	const [testing, setTesting] = useState(false)
	const [message, setMessage] = useState("")
	const { form, dirty, saving, uploading, save, resetForm } = controller
	if (!form) return null
	const kind = form.kind as AssetKind

	function onSubmit(event: FormEvent) {
		event.preventDefault()
		if (saving || uploading || pendingMask || !dirty) return
		void save()
	}

	return (
		<form onSubmit={onSubmit} className="space-y-6">
			{preview && previewLayout === "top" && (
				<aside className="space-y-4 rounded-xl border bg-card p-5" aria-label={`${KIND_LABELS[kind]}预览`}>
					<h3 className="text-sm font-semibold">预览 · {KIND_LABELS[kind]}</h3>
					{preview}
				</aside>
			)}

			<div
				className={cn(
					preview && previewLayout === "side" && "grid items-start gap-5 xl:grid-cols-[minmax(320px,2fr)_minmax(0,3fr)]",
				)}
			>
				{preview && previewLayout === "side" && (
					<aside className="h-fit space-y-4 rounded-xl border bg-card p-5 xl:sticky xl:top-6">
						<h3 className="text-sm font-semibold">预览 · {KIND_LABELS[kind]}</h3>
						{preview}
					</aside>
				)}

				<section className="min-w-0 rounded-xl border bg-card p-5" aria-label={`${KIND_LABELS[kind]}参数`}>
					{kind === "skill" && <SkillAvatarField controller={controller} />}
					<Tabs defaultValue={tabs[0]?.value} className="w-full">
						<TabsList
							className="grid w-full"
							style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
							aria-label="素材表单分组"
						>
							{tabs.map((tab) => (
								<TabsTrigger key={tab.value} value={tab.value}>
									{tab.label}
								</TabsTrigger>
							))}
						</TabsList>
						{tabs.map((tab) => (
							<TabsContent key={tab.value} value={tab.value} className="mt-4 space-y-4">
								{tab.content}
							</TabsContent>
						))}
					</Tabs>

					<div className="mt-5 border-t pt-4">
						{uploadPanel === undefined ? <UploadPanel controller={controller} /> : uploadPanel}
						<div className="mt-4 flex flex-wrap items-center gap-3">
							<Button type="button" variant="outline" onClick={resetForm} disabled={!dirty || saving || uploading || pendingMask}>
								重置表单
							</Button>
							<span className={cn("text-xs", dirty ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>
								{pendingMask ? "请先应用或放弃遮罩草稿" : dirty ? "有未保存的修改" : "与已保存版本一致"}
							</span>
							{kind === "stage" && (
								<Button type="button" variant="outline" disabled={testing || saving || uploading || pendingMask} onClick={async () => {
									setTesting(true)
									setMessage("")
									try {
										await previewAssetInGodot(controller.projectId, form.id, form)
										setMessage("已启动 Godot，使用当前表单快照。")
									} catch (error) {
										setMessage(error instanceof Error ? error.message : "场景测试启动失败")
									} finally {
										setTesting(false)
									}
								}}>
									{testing ? "启动中…" : "测试场景"}
								</Button>
							)}
							{message && <span role="status" className="text-xs">{message}</span>}
							<Button type="submit" className="ml-auto" disabled={saving || uploading || pendingMask || !dirty}>
								{saving ? "保存中…" : "保存素材"}
							</Button>
						</div>
					</div>
				</section>
			</div>
		</form>
	)
}
