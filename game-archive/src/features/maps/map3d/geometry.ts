import * as THREE from "three"
import { CAMERA_PITCH_3D as PITCH, LEVEL_HEIGHT_3D } from "../isoProjection.mjs"

export const YAW = Math.PI / 4
export const PITCH_COS = Math.cos(PITCH)
export const PITCH_SIN = Math.sin(PITCH)
export const UP_AXIS = new THREE.Vector3(0, 1, 0)

export function cellKeyOf(x: number, y: number): string {
  return `${x},${y}`
}

/** 烘焙面色的单位盒（几何底部在 y=0）：顶面 1.0、+X 0.72、+Z 0.58，其余 0.5。 */
export function createBakedBoxGeometry(): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  geometry.translate(0, 0.5, 0)
  const faceShade = [0.72, 0.72, 1.0, 0.5, 0.58, 0.58]
  const colors = new Float32Array(geometry.attributes.position.count * 3)
  for (let face = 0; face < 6; face += 1) {
    const shade = faceShade[face]
    for (let vertex = 0; vertex < 4; vertex += 1) {
      const index = (face * 4 + vertex) * 3
      colors[index] = shade
      colors[index + 1] = shade
      colors[index + 2] = shade
    }
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3))
  return geometry
}

export function dragProjection(rotation: number, pixelsPerUnit: number) {
  const cos = Math.cos(rotation - YAW) * pixelsPerUnit
  const sin = Math.sin(rotation - YAW) * pixelsPerUnit
  return {
    xAxis: { x: cos, y: -sin * PITCH_SIN },
    depthAxis: { x: sin, y: cos * PITCH_SIN },
    pixelsPerLevel: pixelsPerUnit * LEVEL_HEIGHT_3D * PITCH_COS,
  }
}
