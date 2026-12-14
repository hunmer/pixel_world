import type { StoryFlowNode } from "./api"

export type FlowDropItem = Pick<StoryFlowNode, "kind" | "refId">

export const FLOW_ITEM_TYPE = "application/x-game-archive-story-item"

export function writeFlowItem(transfer: DataTransfer, item: FlowDropItem) {
  transfer.effectAllowed = "copy"
  transfer.setData(FLOW_ITEM_TYPE, JSON.stringify(item))
}

export function readFlowItem(transfer: DataTransfer): FlowDropItem | null {
  try {
    const item = JSON.parse(transfer.getData(FLOW_ITEM_TYPE))
    if (
      (item?.kind === "chapter" || item?.kind === "map" || item?.kind === "scene" || item?.kind === "video")
      && typeof item.refId === "string" && item.refId
    ) {
      return { kind: item.kind, refId: item.refId }
    }
  } catch {
    return null
  }
  return null
}
