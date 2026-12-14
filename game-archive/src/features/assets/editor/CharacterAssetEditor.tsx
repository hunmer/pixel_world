// editor/CharacterAssetEditor.tsx — 角色编辑器：tabs（基本〔含立绘〕/ 渲染 /
// 动画〔精灵图拆帧预览 + 帧格 + 动作帧〕/ 语音 / 对话〔NPC 气泡对话组 profile.dialogues〕）。
// 动作帧表单：本地文本中间态，素材切换时回读描述符（无 effect）。
// 立绘/语音/对话页：角色档案（profile）= 头像 + 表情集 + 语音集 + 对话组，与精灵图同描述符整合。
import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Field, NumberInput } from "./formControls"
import { ModeAndCropFields, PivotFields, ScaleField } from "./renderFields"
import { AssetEditorShell, type EditorTabSpec } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import { DialogueTab } from "./DialogueTab"
import { ProfileTab, VoiceTab } from "./ProfilePanels"
import { UploadPanel } from "./UploadPanel"
import { NormalMapUploadPanel } from "./NormalMapUploadPanel"
import { CharacterFramesPreview } from "../previews/CharacterFramesPreview"
import { usePreviewProps } from "../previews/usePreviewProps"
import {
	ACTION_FPS_DEFAULT,
	ACTION_FPS_MAX,
	ACTION_FPS_MIN,
	ACTION_POSE_LABELS,
	UNIT_ACTION_POSES,
	animationActionsFromForm,
	animationActionsToForm,
	frameGrid,
	type ActionPoseForm,
} from "../descriptor.mjs"
import type { AssetsController } from "../useAssets"

/** 「动画」页：精灵图拆帧预览 + 帧格（帧宽/帧高）+ 动作帧表。 */
function AnimationTab({
	controller,
	preview,
	actionsView,
	actionsErrorShown,
	patchPose,
}: {
	controller: AssetsController
	preview: ReturnType<typeof usePreviewProps>
	actionsView: { [pose: string]: ActionPoseForm }
	actionsErrorShown: string | null
	patchPose: (pose: string, patch: Partial<ActionPoseForm>) => void
}) {
	const { form, patchAnimation } = controller
	if (!form) return null
	const animation = (form.animation as { frame_width?: number; frame_height?: number } | undefined) ?? {}
	const grid = frameGrid(form)
	return (
		<div className="space-y-5">
			{preview && <CharacterFramesPreview {...preview} />}

			<div className="border-t pt-4">
				<UploadPanel controller={controller} />
			</div>

			<div className="border-t pt-4">
				<NormalMapUploadPanel controller={controller} />
			</div>

			<div className="space-y-3 border-t pt-4">
				<h4 className="text-xs font-semibold text-muted-foreground">帧格</h4>
				<div className="grid gap-4 sm:grid-cols-2">
					<Field label="帧宽（px）">
						<NumberInput value={animation.frame_width} min={1} max={8192} step={1} onChange={(frameWidth) => patchAnimation({ frame_width: frameWidth ?? 64 })} />
					</Field>
					<Field label="帧高（px）">
						<NumberInput value={animation.frame_height} min={1} max={8192} step={1} onChange={(frameHeight) => patchAnimation({ frame_height: frameHeight ?? 64 })} />
					</Field>
				</div>
				<p className="text-xs text-muted-foreground">
					{grid
						? `按当前图片 ${form.width} × ${form.height}：${grid.cols} × ${grid.rows} = ${grid.cols * grid.rows} 帧。`
						: "帧格必须整除图片宽高（图片未上传或数值不整除时按整图显示）。"}
				</p>
			</div>

			<div className="space-y-2 border-t pt-4">
				<h4 className="text-xs font-semibold text-muted-foreground">动作帧</h4>
				<p className="text-xs text-muted-foreground">
					帧序为行优先索引（0 起，逗号分隔），播放速度 fps 缺省 {ACTION_FPS_DEFAULT}、范围 {ACTION_FPS_MIN}–{ACTION_FPS_MAX}；
					留空的动作不写入描述符，其余字段保持原值。动作语义对齐 studio_unit_visual.gd，可在上方动画帧预览播放。
				</p>
				<div className="grid grid-cols-[72px_1fr_92px] gap-2 text-[10px] text-muted-foreground">
					<span>动作</span>
					<span>帧序（如 0,1,2）</span>
					<span>fps</span>
				</div>
				<div className="space-y-1.5">
					{UNIT_ACTION_POSES.map((pose) => {
						const entry = actionsView[pose] ?? { framesText: "", fps: ACTION_FPS_DEFAULT }
						return (
							<div key={pose} className="grid grid-cols-[72px_1fr_92px] items-center gap-2">
								<span className="text-xs text-muted-foreground">{ACTION_POSE_LABELS[pose]}</span>
								<Input
									value={entry.framesText}
									placeholder="0,1,2"
									className="h-8 font-mono text-xs"
									onChange={(event) => patchPose(pose, { framesText: event.target.value })}
								/>
								<Input
									type="number"
									min={ACTION_FPS_MIN}
									max={ACTION_FPS_MAX}
									step={0.5}
									value={entry.fps}
									className="h-8 text-xs"
									onChange={(event) => {
										const raw = event.target.value
										const fps = raw === "" ? ACTION_FPS_DEFAULT : Number(raw)
										patchPose(pose, { fps: Number.isFinite(fps) ? fps : ACTION_FPS_DEFAULT })
									}}
								/>
							</div>
						)
					})}
				</div>
				{actionsErrorShown && <p className="text-xs text-red-600">{actionsErrorShown}</p>}
			</div>
		</div>
	)
}

export function CharacterAssetEditor({ controller }: { controller: AssetsController }) {
	const { form, patchAnimation } = controller
	// 动作帧表单：本地文本中间态，素材切换时回读描述符（无 effect）。
	const [actionsForm, setActionsForm] = useState<{ [pose: string]: ActionPoseForm }>({})
	const [actionsOwner, setActionsOwner] = useState<string | null>(null)
	const [actionsError, setActionsError] = useState<string | null>(null)
	const preview = usePreviewProps(controller)

	if (!form) return null
	const grid = frameGrid(form)
	const actionsView = actionsOwner === form.id ? actionsForm : animationActionsToForm(form.animation)
	const actionsErrorShown = actionsOwner === form.id ? actionsError : null
	const actionsFrameCount = grid ? grid.cols * grid.rows : Infinity

	function patchPose(pose: string, patch: Partial<ActionPoseForm>) {
		if (!form) return
		const next = { ...actionsView, [pose]: { ...(actionsView[pose] ?? { framesText: "", fps: ACTION_FPS_DEFAULT }), ...patch } }
		setActionsForm(next)
		setActionsOwner(form.id)
		const result = animationActionsFromForm(next, actionsFrameCount)
		if (result.error) {
			setActionsError(`${result.path}：${result.error}`)
			return
		}
		setActionsError(null)
		// 全部动作留空 → 不写 actions 键（JSON 序列化省略 undefined）。
		patchAnimation({ actions: result.actions ?? undefined })
	}

	const tabs: EditorTabSpec[] = [
		{
			value: "basic",
			label: "基本",
			content: (
				<div className="space-y-5">
					<BasicFieldsForm controller={controller} />
					<div className="border-t pt-4">
						<ProfileTab controller={controller} />
					</div>
				</div>
			),
		},
		{
			value: "render",
			label: "渲染",
			content: (
				<div className="space-y-4">
					<PivotFields controller={controller} />
					<ScaleField controller={controller} />
					<ModeAndCropFields controller={controller} kind="character" />
				</div>
			),
		},
		{
			value: "animation",
			label: "动画",
			content: (
				<AnimationTab
					controller={controller}
					preview={preview}
					actionsView={actionsView}
					actionsErrorShown={actionsErrorShown}
					patchPose={patchPose}
				/>
			),
		},
		{ value: "voice", label: "语音", content: <VoiceTab controller={controller} /> },
		{ value: "dialogue", label: "对话", content: <DialogueTab controller={controller} /> },
	]
	// 精灵图上传面板移入「动画」tab（与拆帧预览、帧格同页）；Shell 底部不再渲染。
	return <AssetEditorShell controller={controller} tabs={tabs} uploadPanel={null} />
}
