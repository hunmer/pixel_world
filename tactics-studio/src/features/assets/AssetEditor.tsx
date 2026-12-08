// AssetEditor.tsx — 素材编辑器分发入口：按 kind 路由到 editor/ 下的专项编辑器。
// 每个编辑器均为「左侧资源预览 + 右侧 tabs 表单」布局（AssetEditorShell），
// 表单按逻辑分组（基本 / 渲染 / 占地 / 动画 / 动作帧）；
// 客户端即时校验（descriptor.mjs 镜像服务端规则）；保存失败（PUT）与图像上传失败（blob POST）分开反馈。
import type { AssetsController } from "./useAssets"
import { BuildingAssetEditor } from "./editor/BuildingAssetEditor"
import { CharacterAssetEditor } from "./editor/CharacterAssetEditor"
import { SimpleAssetEditor } from "./editor/SimpleAssetEditor"

export function AssetEditor({ controller }: { controller: AssetsController }) {
  switch (controller.form?.kind) {
    case "building":
      return <BuildingAssetEditor controller={controller} />
    case "character":
      return <CharacterAssetEditor controller={controller} />
    default:
      return <SimpleAssetEditor controller={controller} />
  }
}
