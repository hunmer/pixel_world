// levelLogic.d.mts — levelLogic.mjs 的类型门面（deno check / tsc 消费）。

export interface CampaignApiErrorShape {
  status: number
  revision?: number
  path?: string
}

export declare class CampaignApiError extends Error {
  status: number
  revision?: number
  path?: string
}

export interface UnitEntryForm {
  class: string
  x: number
  y: number
}

export interface SideForm {
  mode: "inherit" | "override"
  units: UnitEntryForm[]
}

export interface VictoryForm {
  type: "rout" | "seize" | "defend_turns"
  cell: { x: number; y: number }
  turns: number
}

export interface RewardItemForm {
  id: string
  count: number
}

export interface RewardLootForm {
  id: string
  count: number
  weight: number
}

export interface RewardBranchForm {
  gold: string
  items: RewardItemForm[]
  loot: RewardLootForm[]
  lootRolls: string
}

export interface LevelForm {
  mapId: string
  lockMapRevision: boolean
  mapRevision: number
  name: string
  /** 发布标记：勾选后该关卡纳入战役发布选择；只影响 studio 侧，不进战场 JSON。 */
  published: boolean
  testMap: boolean
  mapType: "battle" | "scene"
  isDefault: boolean
  sides: { playerUnits: SideForm; enemyUnits: SideForm }
  victoryMode: "inherit" | "override"
  victory: VictoryForm
  json: { defeat: string; reinforcements: string; dialogues: string; unlock: string }
  rewards: { first_clear: RewardBranchForm; repeat: RewardBranchForm }
  /** 内置演出背景 ID；空串 = 不配置（默认舞台花海）。 */
  backdrop: string
  /** BGM 音轨 ID；空串 = 继承地图配置。 */
  bgm: string
  /** clear/rain/snow；空串 = 继承地图配置。 */
  weather: "" | "clear" | "rain" | "snow"
  /** 0..23 小时；空串 = 继承地图配置。 */
  timeOfDay: string
}

/** 服务端关卡 document（未知字段宽松保留）。 */
export type LevelDocument = { [key: string]: unknown }

export interface LevelSummary {
  id: string
  name: string
  mapId: string
  mapRevision?: number
  /** 列表接口返回的发布标记；旧客户端缺省视为未发布。 */
  published?: boolean
  testMap?: boolean
  revision: number
  updatedAt: string
}

export interface LevelEnvelope {
  id: string
  name: string
  revision: number
  updatedAt: string
  document: LevelDocument
}

export interface MapSummary {
  id: string
  name: string
  revision: number
  updatedAt: string
}

export interface MapEnvelope {
  id: string
  name: string
  revision: number
  updatedAt: string
  document: LevelDocument
}

export interface CampaignReleaseLevel {
  id: string
  mapId: string
  mapRevision: number
}

export interface CampaignReleaseManifestLevel {
  index: number
  id: string
  name: string
  source: string
}

export interface CampaignPublishResult {
  version: string
  release: {
    kind: "campaign"
    levels: CampaignReleaseLevel[]
    createdAt: string
    manifest: string
  }
  manifest: { [key: string]: unknown }
  validation: { ok: boolean; requires?: { [key: string]: unknown } }
}

export interface FormError {
  error: string
  path?: string
}

export interface CampaignsClient {
  listLevels(projectId: string): Promise<{ levels: LevelSummary[] }>
  createLevel(projectId: string, document: LevelDocument): Promise<LevelEnvelope>
  getLevel(projectId: string, levelId: string): Promise<LevelEnvelope>
  saveLevel(
    projectId: string,
    levelId: string,
    revision: number,
    document: LevelDocument,
  ): Promise<LevelEnvelope>
  listMaps(projectId: string): Promise<{ maps: MapSummary[] }>
  getMapDocument(projectId: string, mapId: string): Promise<MapEnvelope>
  publishCampaign(projectId: string, levelIds: string[], content?: { skills: { skills: object[] } }): Promise<CampaignPublishResult>
}

export declare function emptyLevelForm(mapId?: string): LevelForm
export declare function levelDocumentToForm(document: LevelDocument): LevelForm
export declare function levelFormToDocument(
  form: LevelForm,
): { ok: true; document: LevelDocument } | { ok: false; error: string; path?: string }
export declare function compileLevelPreview(
  mapDocument: LevelDocument,
  levelDocument: LevelDocument,
): LevelDocument
export declare function previewLevelError(
  mapDocument: LevelDocument,
  levelDocument: LevelDocument,
): FormError | null
export declare function unitCountPreview(
  mapDocument: LevelDocument,
  levelDocument: LevelDocument,
): { playerUnits: number; enemyUnits: number }
export declare function createCampaignsClient(options?: {
  baseUrl?: string
  fetchImpl?: typeof fetch
}): CampaignsClient
