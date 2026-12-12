import { BoxGeometry, Color, Group, InstancedMesh, MeshBasicMaterial, Object3D, OctahedronGeometry } from "three"
import { DEFAULT_TORCH_LIGHT } from "../torchBrush.mjs"

/** 编辑标记，不参与光照或拾取。位置与地形柱使用同一坐标和顶面高度。 */
export function createTorchMarkers(torches, cols, rows, tops) {
  const visible = torches.filter(({ x, y }) => Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && x < cols && y >= 0 && y < rows && Number.isFinite(tops[y * cols + x]))
  if (visible.length === 0) return null

  const stem = new InstancedMesh(new BoxGeometry(0.14, 0.34, 0.14), new MeshBasicMaterial({ color: "#624331" }), visible.length)
  const flame = new InstancedMesh(new OctahedronGeometry(0.17), new MeshBasicMaterial(), visible.length)
  const group = new Group()
  group.name = "torch-markers"
  group.add(stem, flame)
  const transform = new Object3D()
  const color = new Color()
  for (const [index, torch] of visible.entries()) {
    const { x, y, light_color } = torch
    const top = tops[y * cols + x]
    transform.position.set(x + 0.5 - cols / 2, top + 0.18, y + 0.5 - rows / 2)
    transform.updateMatrix()
    stem.setMatrixAt(index, transform.matrix)
    transform.position.y = top + 0.46
    transform.updateMatrix()
    flame.setMatrixAt(index, transform.matrix)
    // 混入浅橙色，保证关闭照明或选择很暗的颜色时仍可辨认。
    color.set(/^#[0-9a-f]{6}$/i.test(light_color ?? "") ? light_color : DEFAULT_TORCH_LIGHT.light_color)
    flame.setColorAt(index, color.lerp(new Color("#ffd080"), 0.28))
  }
  return {
    group,
    dispose() {
      group.removeFromParent()
      for (const mesh of [stem, flame]) {
        mesh.dispose()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
