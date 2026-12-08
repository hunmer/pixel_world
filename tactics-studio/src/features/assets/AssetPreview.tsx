// AssetPreview.tsx — 素材预览分发入口：按 kind 路由到 previews/ 下的专项视图。
// building：四方向帧 + 锚点十字 + 占地网格；character：帧格总览 + 动作播放；
// terrain/plant：整图 + 锚点 + 裁切框。图像经 useAssetImage 解码（失败回退空态）。
import { useAssetImage } from "./useAssetImage"
import { BuildingPreview } from "./previews/BuildingPreview"
import { CharacterPreview } from "./previews/CharacterPreview"
import { SimplePreview } from "./previews/SimplePreview"
import type { AssetPreviewProps } from "./previews/shared"

export function AssetPreview(input: AssetPreviewProps) {
  const url = useAssetImage(input.hasImage ? input.blobUrl : null)
  const props = { ...input, blobUrl: url ?? "", hasImage: Boolean(url) }
  switch (props.form.kind) {
    case "building":
      return <BuildingPreview {...props} />
    case "character":
      return <CharacterPreview {...props} />
    default:
      return <SimplePreview {...props} />
  }
}
