import { Box3, Matrix4, Vector3 } from "three"

const viewBounds = new Box3()
const terrainToView = new Matrix4()
const viewSize = new Vector3()

export function canEdgePan({ camera, terrain }) {
  if (!terrain || terrain.count === 0) return false
  if (!terrain.boundingBox) terrain.computeBoundingBox()
  camera.updateWorldMatrix(true, false)
  terrain.updateWorldMatrix(true, false)
  terrainToView.multiplyMatrices(camera.matrixWorldInverse, terrain.matrixWorld)
  viewBounds.copy(terrain.boundingBox).applyMatrix4(terrainToView).getSize(viewSize)

  // 只比较投影尺寸，不受手动平移影响；视口容得下整图时无需边缘滚动。
  const width = (camera.right - camera.left) / camera.zoom
  const height = (camera.top - camera.bottom) / camera.zoom
  return viewSize.x > width + 1e-6 || viewSize.y > height + 1e-6
}
