// 3D 地形材质：单图集 + 单实例批次，保留原柱体和射线拾取。
import * as THREE from "three"

export interface TerrainAtlasLayout {
  tileSize: number
  columns: number
  terrainIds: Array<string | null>
}

export const TERRAIN_DATA_ATTRIBUTE = "terrainMaterialData"
const FACE_ATTRIBUTE = "terrainAtlasFace"

/** BoxGeometry 面顺序：右、左、上、下、前、后；顶面和两组侧面分别取样。 */
export function addTerrainAtlasFaces(geometry: THREE.BoxGeometry): void {
  const faceColumns = [1, 2, 0, 0, 1, 2]
  const faces = new Float32Array(geometry.attributes.position.count)
  for (let face = 0; face < faceColumns.length; face += 1) {
    faces.fill(faceColumns[face], face * 4, (face + 1) * 4)
  }
  geometry.setAttribute(FACE_ATTRIBUTE, new THREE.BufferAttribute(faces, 1))
}

export function createTerrainMaterial(layout: TerrainAtlasLayout): THREE.MeshBasicMaterial {
  const { tileSize, columns, terrainIds } = layout
  const width = tileSize * columns
  const height = tileSize * terrainIds.length
  const material = new THREE.MeshBasicMaterial({ vertexColors: true })
  material.customProgramCacheKey = () => `tactics-terrain-atlas:${tileSize}:${width}:${height}`
  material.onBeforeCompile = (shader) => {
    const varyings = `
      #ifdef USE_MAP
        varying vec2 vTerrainUv;
        varying float vTerrainFace;
        varying vec3 vTerrainData;
      #endif
    `
    shader.vertexShader = `${varyings}
      #ifdef USE_MAP
        attribute float ${FACE_ATTRIBUTE};
        attribute vec3 ${TERRAIN_DATA_ATTRIBUTE};
      #endif
      ${shader.vertexShader}`.replace("#include <uv_vertex>", `
        #include <uv_vertex>
        #ifdef USE_MAP
          vTerrainUv = uv;
          vTerrainFace = ${FACE_ATTRIBUTE};
          vTerrainData = ${TERRAIN_DATA_ATTRIBUTE};
        #endif
      `)
    shader.fragmentShader = `${varyings}\n${shader.fragmentShader}`.replace("#include <map_fragment>", `
      #ifdef USE_MAP
        float face = floor(vTerrainFace + 0.5);
        float row = floor(vTerrainData.x + 0.5);
        // 顶面铺满一格。侧壁从柱顶向下按方块层重复，避免把低分辨率贴图拉成长条。
        float fromTop = (1.0 - clamp(vTerrainUv.y, 0.0, 1.0)) * vTerrainData.z;
        float v = face < 0.5 ? vTerrainUv.y : 1.0 - fract(max(0.0, fromTop - 0.0001));
        vec2 texel = vec2(face, row) * ${tileSize.toFixed(1)} +
          vec2(clamp(vTerrainUv.x, 0.0, 1.0), 1.0 - clamp(v, 0.0, 1.0)) * ${(tileSize - 1).toFixed(1)} + 0.5;
        vec2 atlasUv = vec2(texel.x / ${width.toFixed(1)}, 1.0 - texel.y / ${height.toFixed(1)});
        vec3 texelColor = texture2D(map, atlasUv).rgb;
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
