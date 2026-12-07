// releases/api.ts — 发布模块对 React 侧的类型门面与客户端工厂。
// 纯逻辑与传输实现在 ./logic.mjs（Node 测试直接覆盖）；本文件只提供类型导出，
// 组织方式对齐 features/maps/api.ts 的模块习惯。

export {
	canPublish,
	createAccessClient,
	createReleasesClient,
	describeReleaseSummary,
	isValidUuid,
	normalizeBaseUrl,
	releaseErrorDetail,
	ReleaseApiError,
	sortReleasesNewestFirst,
} from "./logic.mjs"
export type {
	CatalogProject,
	CatalogSummary,
	CollaboratorsResult,
	PublishGate,
	PublishResult,
	RecommendedResult,
	ReleaseErrorDetail,
	ReleaseHistory,
	ReleaseHistoryEntry,
	ReleaseManifest,
	RegisteredUser,
	SessionSummary,
} from "./logic.mjs"
