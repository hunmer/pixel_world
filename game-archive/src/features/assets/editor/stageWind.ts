import forest from "../../../../../game/shaders/forest_stage_wind.gdshader?raw"
import flowers from "../../../../../game/shaders/flower_meadow_wind.gdshader?raw"
import { findStageBackdrop, windFields, type StageConfig } from "../../../../shared/stages.mjs"

const vertex = `#version 300 es
out vec2 UV;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  UV = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

// 复用 Godot 两个 canvas_item 着色器的函数体。WebGL 的 uniform 从 JS 赋值。
function fragment(source: string) {
  return `#version 300 es
precision highp float;
const float TAU = 6.28318530718;
uniform float TIME;
uniform sampler2D TEXTURE;
in vec2 UV;
out vec4 COLOR;
` + source.replace(/^(shader_type|render_mode).*$/gm, "")
    .replace(/^(uniform \w+ \w+).*;$/gm, "$1;")
    .replace("void fragment()", "void main()")
}

export type Mask = "canopy_mask" | "foreground_grass_mask"
type Images = { background: HTMLImageElement; grass?: HTMLImageElement } & Partial<Record<Mask, HTMLImageElement>>

export function createWind(canvas: HTMLCanvasElement, stage: StageConfig, images: Images) {
  const context = canvas.getContext("webgl2", { alpha: false, antialias: false })
  if (!context) throw new Error("浏览器未启用 WebGL 2")
  const gl = context
  const preset = findStageBackdrop(stage.preset)!
  const program = gl.createProgram()!
  const textures: WebGLTexture[] = []
  function dispose() {
    textures.forEach(texture => gl.deleteTexture(texture))
    gl.useProgram(null)
    gl.deleteProgram(program)
  }
  const location = (name: string) => gl.getUniformLocation(program, name)
  function bind(unit: number, name: string, image?: TexImageSource) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    if (!textures[unit]) {
      textures[unit] = gl.createTexture()!
      gl.uniform1i(location(name), unit)
    }
    gl.bindTexture(gl.TEXTURE_2D, textures[unit])
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    if (image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    if (name === "canopy_mask") gl.uniform1i(location("use_canopy_mask"), image ? 1 : 0)
  }
  try {
    const source = preset.id === "flower_meadow" ? flowers : forest
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment(source)]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, code)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "着色器编译失败")
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "着色器链接失败")
    gl.useProgram(program)
    gl.viewport(0, 0, canvas.width, canvas.height)
    bind(0, "TEXTURE", images.background)
    if (images.grass) bind(3, "foreground_grass", images.grass)
    gl.uniform2fv(location("canopy_bounds"), preset.wind.canopy_bounds ?? [0.02, 0.35])
    gl.uniform2fv(location("trunk_bounds"), preset.wind.trunk_bounds ?? [0, 0])
    gl.uniform3fv(location("shafts"), preset.wind.shafts ?? [0.3, 0.6, 0.25])
  } catch (error) {
    dispose()
    throw error
  }

  const time = location("TIME")
  const fields = windFields(preset).map(field => ({ ...field, uniform: location(field.key) }))
  return {
    dispose,
    mask(slot: Mask, draft?: HTMLCanvasElement) {
      bind(slot === "canopy_mask" ? 1 : 2, slot, draft ?? images[slot])
    },
    draw(seconds: number, settings: StageConfig) {
      gl.uniform1f(time, seconds)
      for (const field of fields) gl.uniform1f(field.uniform, settings.wind?.[field.key] ?? field.initial)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}
