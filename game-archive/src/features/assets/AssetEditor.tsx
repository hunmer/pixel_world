// AssetEditor.tsx — 素材编辑器分发入口：按 kind 路由到 editor/ 下的专项编辑器。
// 每种类型自带展示方式（AssetEditorShell 的 preview 槽位）：方块/植物/建筑为
// 左侧窄栏预览 + 右侧 tabs 表单；角色的动画帧预览内嵌在「动画」tab 里；
// 文本素材（剧本/设定文档）无图片，单栏 tabs 自带文本上传/下载。
// 表单按逻辑分组（基本〔含立绘〕/ 渲染 / 占地 / 动画 / 语音）；
// 客户端即时校验（descriptor.mjs 镜像服务端规则）；保存失败（PUT）与图像上传失败（blob POST）分开反馈。
import { lazy, Suspense } from "react"
import type { AssetsController } from "./useAssets"
import { BgmAssetEditor } from "./editor/BgmAssetEditor"
import { BuildingAssetEditor } from "./editor/BuildingAssetEditor"
import { CharacterAssetEditor } from "./editor/CharacterAssetEditor"
import { EffectAssetEditor } from "./editor/EffectAssetEditor"
import { StageAssetEditor } from "./editor/StageAssetEditor"
import { SkillAssetEditor } from "./editor/SkillAssetEditor"
import { SimpleAssetEditor } from "./editor/SimpleAssetEditor"
import { TextAssetEditor } from "./editor/TextAssetEditor"

const WeaponEditor = lazy(() => import("./editor/WeaponEditor"))

export function AssetEditor({ controller }: { controller: AssetsController }) {
  switch (controller.form?.kind) {
    case "bgm":
      return <BgmAssetEditor controller={controller} />
    case "weapon":
      return <Suspense fallback="加载动作…"><WeaponEditor key={controller.projectId + controller.form.id} controller={controller} /></Suspense>
    case "building":
      return <BuildingAssetEditor controller={controller} />
    case "character":
      return <CharacterAssetEditor controller={controller} />
    case "text":
      return <TextAssetEditor controller={controller} />
    case "effect":
      return <EffectAssetEditor key={controller.projectId + controller.form.id} controller={controller} />
    case "stage":
      return <StageAssetEditor key={controller.projectId + controller.form.id} controller={controller} />
    case "skill":
      return <SkillAssetEditor key={controller.projectId + controller.form.id} controller={controller} />
    default:
      return <SimpleAssetEditor controller={controller} />
  }
}
