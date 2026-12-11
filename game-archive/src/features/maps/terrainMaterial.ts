// 3D 地形材质：单图集 + 单实例批次，保留原柱体和射线拾取。
import * as THREE from "three"

export interface TerrainAtlasLayout {
  tileSize: number
  columns: number
  terrainIds: Array<string | null>
}

export const TERRAIN_DATA_ATTRIBUTE = "terrainMaterialData"
export const TERRAIN_STACK_ATTRIBUTE = "terrainStackRange"
const FACE_ATTRIBUTE = "terrainAtlasFace"

/** BoxGeometry 面顺序：右、左、上、下、前、后；顶面和两组侧面分别取样。 */
export function addTerrainAtlasFaces(geometry: THREE.BoxGeometry): void {
  const faceColumns = [[1, 1], [2, 1], [0, 0], [0, 0], [1, 2], [2, 2]]
  const faces = new Float32Array(geometry.attributes.position.count * 2)
  for (let face = 0; face < faceColumns.length; face += 1) {
    for (let vertex = 0; vertex < 4; vertex += 1) faces.set(faceColumns[face], (face * 4 + vertex) * 2)
  }
  geometry.setAttribute(FACE_ATTRIBUTE, new THREE.BufferAttribute(faces, 2))
}

export function createTerrainMaterial(
  layout: TerrainAtlasLayout,
  overrides: {
    texture: { value: THREE.Texture | null }
    size: { value: THREE.Vector2 }
    stacks: { value: THREE.DataTexture | null }
    stackWidth: { value: number }
  },
): THREE.MeshBasicMaterial {
  const { tileSize, columns, terrainIds } = layout
  const width = tileSize * columns
  const height = tileSize * terrainIds.length
  const material = new THREE.MeshBasicMaterial({ vertexColors: true })
  material.customProgramCacheKey = () => `terrain-atlas:${tileSize}:${width}:${height}`
  material.onBeforeCompile = (shader) => {
    shader.uniforms.terrainOverrides = overrides.texture
    shader.uniforms.terrainOverridesSize = overrides.size
    shader.uniforms.terrainStacks = overrides.stacks
    shader.uniforms.terrainStackWidth = overrides.stackWidth
    const varyings = `
      #ifdef USE_MAP
        varying vec2 vTerrainUv;
        varying vec2 vTerrainFace;
        varying vec3 vTerrainData;
        flat varying vec2 vTerrainStackRange;
      #endif
    `
    shader.vertexShader = `${varyings}
      #ifdef USE_MAP
        attribute vec2 ${FACE_ATTRIBUTE};
        attribute vec3 ${TERRAIN_DATA_ATTRIBUTE};
        attribute vec2 ${TERRAIN_STACK_ATTRIBUTE};
      #endif
      ${shader.vertexShader}`.replace("#include <uv_vertex>", `
        #include <uv_vertex>
        #ifdef USE_MAP
          vTerrainUv = uv;
          vTerrainFace = ${FACE_ATTRIBUTE};
          vTerrainData = ${TERRAIN_DATA_ATTRIBUTE};
          vTerrainStackRange = ${TERRAIN_STACK_ATTRIBUTE};
        #endif
      `)
    shader.fragmentShader = `${varyings}
      uniform sampler2D terrainOverrides;
      uniform vec2 terrainOverridesSize;
      uniform sampler2D terrainStacks;
      uniform int terrainStackWidth;
      vec3 sampleTerrainOverride(float slot, float face, vec2 sampleOffset) {
        float slotsPerRow = terrainOverridesSize.x / ${width.toFixed(1)};
        vec2 address = vec2(mod(slot, slotsPerRow) * ${columns.toFixed(1)} + face, floor(slot / slotsPerRow));
        vec2 texel = address * ${tileSize.toFixed(1)} + sampleOffset;
        return texture2D(terrainOverrides, vec2(texel.x, terrainOverridesSize.y - texel.y) / terrainOverridesSize).rgb;
      }
      ${shader.fragmentShader}`.replace("#include <map_fragment>", `
      #ifdef USE_MAP
        float row = floor(vTerrainData.x + 0.5);
        float face = floor(vTerrainFace.x + 0.5);
        float overrideFace = floor(vTerrainFace.y + 0.5);
        // 顶面铺满一格。侧壁从柱顶向下按方块层重复，避免把低分辨率贴图拉成长条。
        float fromTop = (1.0 - clamp(vTerrainUv.y, 0.0, 1.0)) * vTerrainData.z;
        float v = face < 0.5 ? vTerrainUv.y : 1.0 - fract(max(0.0, fromTop - 0.0001));
        vec2 sampleOffset = vec2(clamp(vTerrainUv.x, 0.0, 1.0), 1.0 - clamp(v, 0.0, 1.0)) * ${(tileSize - 1).toFixed(1)} + 0.5;
        vec3 texelColor;
        if (row < 0.0) {
          texelColor = sampleTerrainOverride(-row - 1.0, overrideFace, sampleOffset);
        } else {
          vec2 texel = vec2(face, row) * ${tileSize.toFixed(1)} + sampleOffset;
          texelColor = texture2D(map, vec2(texel.x / ${width.toFixed(1)}, 1.0 - texel.y / ${height.toFixed(1)})).rgb;
        }
        // Each texel stores an atlas slot and opacity. The range is shared by cells with identical stacks.
        int stackStart = int(vTerrainStackRange.x);
        int stackCount = int(vTerrainStackRange.y);
        for (int layer = 0; layer < stackCount; ++layer) {
          int index = stackStart + layer;
          vec2 entry = texelFetch(terrainStacks, ivec2(index % terrainStackWidth, index / terrainStackWidth), 0).rg;
          texelColor = mix(texelColor, sampleTerrainOverride(entry.x, overrideFace, sampleOffset), entry.y);
        }
        diffuseColor.rgb *= mix(texelColor, vec3(1.0), vTerrainData.y);
      #endif
    `)
  }
  return material
}

export function configureTerrainAtlasTexture(texture: THREE.Texture): void {
  texture.colorSpace = THREE.SRGBColorSpace
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
}
