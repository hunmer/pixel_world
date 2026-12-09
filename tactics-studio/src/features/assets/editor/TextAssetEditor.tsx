// editor/TextAssetEditor.tsx — 文本素材（剧本 / 设定文档）编辑器：无图片预览，
// 单栏 tabs = 基本（基础字段 + 分类切换）+ 内容（文本字节上传 / 替换 / 下载）。
// 文本字节走与图像同一条 blob 路由（Content-Type 换成 text/plain | text/markdown，
// 客户端预检与消息分支见 useAssets.uploadImage）；下载需 Bearer 鉴权，
// 故经 studioFetch 取字节再以 object URL 触发保存。
import { useState } from "react"
import { Download, FileText, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { studioFetch } from "../../../studioFetch.mjs"
import { AssetEditorShell, type EditorTabSpec } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import {
	TEXT_CATEGORIES,
	TEXT_CATEGORY_LABELS,
	formatBytes,
	isTextFile,
	textContentType,
	type TextCategory,
} from "../descriptor.mjs"
import { useFeedback } from "../feedback"
import type { AssetsController } from "../useAssets"

/** 由来源文件名推断下载扩展名：.md/.markdown 保留，其余（含空）回退 .txt。 */
function downloadExtension(image: string | undefined): string {
	const source = (image ?? "").toLowerCase()
	if (source.endsWith(".md") || source.endsWith(".markdown")) return ".md"
	return ".txt"
}

function CategoryField({ controller }: { controller: AssetsController }) {
	const { form, patchForm, saving } = controller
	if (!form) return null
	return (
		<div>
			<span className="block pb-1.5 text-sm font-medium">分类</span>
			<div className="grid grid-cols-2 gap-2">
				{TEXT_CATEGORIES.map((candidate) => (
					<button
						key={candidate}
						type="button"
						disabled={saving}
						aria-pressed={form.category === candidate}
						onClick={() => patchForm({ category: candidate })}
						className={cn(
							"flex items-center gap-2 rounded-lg border p-3 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
							form.category === candidate && "border-primary bg-accent font-medium",
						)}
					>
						<FileText className="size-4 text-muted-foreground" aria-hidden />
						{TEXT_CATEGORY_LABELS[candidate]}
						<span className="ml-auto font-mono text-[10px] text-muted-foreground">{candidate}</span>
					</button>
				))}
			</div>
			<p className="mt-1.5 text-xs text-muted-foreground">剧本 = 对话/演出脚本文本；设定文档 = 世界观/规则说明文本。</p>
		</div>
	)
}

function TextUploadPanel({ controller }: { controller: AssetsController }) {
	const { form, uploading, uploadImage, blobUrl } = controller
	const feedback = useFeedback()
	const [downloading, setDownloading] = useState(false)
	if (!form) return null
	const hasText = typeof form.sha256 === "string" && form.sha256 !== ""

	async function download() {
		if (!form || !hasText) return
		setDownloading(true)
		try {
			const response = await studioFetch(blobUrl)
			if (!response.ok) {
				feedback.notify("error", `下载失败（HTTP ${response.status}）`, "blob")
				return
			}
			const blob = await response.blob()
			const url = URL.createObjectURL(blob)
			const anchor = document.createElement("a")
			anchor.href = url
			anchor.download = `${form.id}${downloadExtension(form.image)}`
			anchor.click()
			URL.revokeObjectURL(url)
		} catch (error) {
			feedback.notify("error", `下载失败：${error instanceof Error ? error.message : String(error)}`)
		} finally {
			setDownloading(false)
		}
	}

	function pickFile(event: React.ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0]
		event.target.value = ""
		if (!file) return
		if (!isTextFile(file)) {
			feedback.notify("error", "仅支持 TXT / Markdown 文本文件", "file.type")
			return
		}
		void uploadImage(file)
	}

	return (
		<div className="rounded-lg border bg-background p-4">
			<h4 className="text-sm font-semibold">文本字节</h4>
			<p className="mt-1 text-xs text-muted-foreground">
				{hasText
					? `已上传 ${formatBytes(form.bytes ?? 0)} · sha256 ${(form.sha256 ?? "").slice(0, 12)}…`
					: "尚未上传字节（描述符 sha256 为空）。上传或替换都不会改变素材 ID。"}
			</p>
			<div className="mt-3 flex flex-wrap items-center gap-2">
				<label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-muted">
					{uploading ? "上传中…" : hasText ? "替换文本…" : "上传文本…"}
					<input
						type="file"
						accept=".txt,.md,.markdown,text/plain,text/markdown"
						className="sr-only"
						disabled={uploading}
						onChange={pickFile}
					/>
				</label>
				{hasText && (
					<Button type="button" variant="outline" size="sm" onClick={() => void download()} disabled={downloading}>
						{downloading ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
						下载
					</Button>
				)}
			</div>
			<p className="mt-2 text-xs text-muted-foreground">
				支持 TXT / Markdown（{TEXT_CATEGORY_LABELS[form.category as TextCategory] ?? "文本"}），最大 1 MB；按内容哈希寻址存储，服务端校验 UTF-8。
			</p>
		</div>
	)
}

export function TextAssetEditor({ controller }: { controller: AssetsController }) {
	const tabs: EditorTabSpec[] = [
		{
			value: "basic",
			label: "基本",
			content: (
				<div className="space-y-4">
					<BasicFieldsForm controller={controller} />
					<CategoryField controller={controller} />
				</div>
			),
		},
		{ value: "content", label: "内容", content: <TextUploadPanel controller={controller} /> },
	]
	// 文本素材无图片：不传 preview（单栏），uploadPanel 传 null（内容 tab 自置文本上传）。
	return <AssetEditorShell controller={controller} tabs={tabs} uploadPanel={null} />
}
