// Drafts from the removed scene-layer editor already contain their flattened map.
// Keep those fields authoritative so subsequent edits cannot revive old layer content.
export function stripRetiredMapMetadata(document) {
  if (!document || typeof document !== "object" || Array.isArray(document) ||
      (!Object.hasOwn(document, "editor_scene_layers") && !Object.hasOwn(document, "editor_scene_placement_layer"))) {
    return document
  }
  const { editor_scene_layers: _layers, editor_scene_placement_layer: _placement, ...map } = document
  return map
}
