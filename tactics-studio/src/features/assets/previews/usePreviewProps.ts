// previews/usePreviewProps.ts — 编辑器侧预览数据源：主图经 useAssetImage
// 鉴权解码后组装统一 props，由各 kind 编辑器喂给自己的专项预览组件。
import { useAssetImage } from "../useAssetImage"
import type { AssetsController } from "../useAssets"
import type { AssetPreviewProps } from "./shared"

/** form 为空（未选中素材）时返回 null；调用方据此省略预览节点。 */
export function usePreviewProps(controller: AssetsController): AssetPreviewProps | null {
	const form = controller.form
	const hasRaw = typeof form?.sha256 === "string" && form.sha256 !== ""
	const url = useAssetImage(hasRaw ? controller.blobUrl : null)
	if (!form) return null
	return { form, blobUrl: url ?? "", hasImage: Boolean(url) }
}
