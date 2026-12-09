// campaigns/api.ts — 关卡编排模块对 React 侧的类型门面与客户端工厂。
// 纯逻辑与传输实现在 ./levelLogic.mjs（Node 测试直接覆盖）；本文件只提供类型导出，
// 组织方式对齐 features/releases/api.ts 的模块习惯。

export {
  CampaignApiError,
  compileLevelPreview,
  createCampaignsClient,
  emptyLevelForm,
  levelDocumentToForm,
  levelFormToDocument,
  previewLevelError,
  unitCountPreview,
} from "./levelLogic.mjs"
export type {
  CampaignPublishResult,
  CampaignsClient,
  FormError,
  LevelDocument,
  LevelEnvelope,
  LevelForm,
  LevelSummary,
  MapEnvelope,
  MapSummary,
  RewardBranchForm,
  SideForm,
  UnitEntryForm,
  VictoryForm,
} from "./levelLogic.mjs"
