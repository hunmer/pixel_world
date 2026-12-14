// api.ts — 素材档案 API 客户端类型化门面（逻辑在 api.mjs，node --test 直接测；
// 形状对齐 server/assets.mjs registerAssetRoutes，见 api.mjs 头注释）。
export {
  AssetApiError,
  assetBlobUrl,
  assetThumbnailUrl,
  assetsPath,
  deleteAsset,
  getAsset,
  listAssets,
  listAssetsPage,
  normalMapBlobUrl,
  previewEffectInGodot,
  previewAssetInGodot,
  profileBlobUrl,
  putAsset,
  requestJson,
  uploadAssetBlob,
  uploadNormalMapBlob,
  uploadProfileBlob,
  validateReferences,
} from "./api.mjs"
export type { AssetListPage, ReferenceIssue } from "./api.mjs"
