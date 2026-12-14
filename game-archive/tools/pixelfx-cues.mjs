import { readFileSync } from "node:fs"

// 图集从 0 编号。火柱与冰环爆发、落雷与复闪、治疗光脉冲对应原动画帧。
// 同类事件按时间编号。音轨起点对齐第一次冲击，后续冲击写在同一轨内。
const cues = {
  sword_slash: ["damage", [1]],
  flame_pillar: ["damage", [7, 24]],
  frost_nova: ["damage", [7]],
  lightning_strike: ["damage", [11, 21, 26]],
  heal: ["heal", [18, 33]],
  shield_block: ["status", [5]],
}

// Seed Audio 1.0 成品已裁掉前导空白。多段音轨绑定帧间隔，改帧率时需重新对齐。
export function pixelCues(slug, fps, count) {
  const [type, frames] = cues[slug]
  const trackFps = { flame_pillar: 12, lightning_strike: 20, heal: 24 }
  if (frames.length > 1 && fps !== trackFps[slug]) throw new Error(`${slug} 帧率变化，请重新对齐音效`)
  if (frames.at(-1) >= count) throw new Error(`${slug} 事件帧超出图集`)
  const format = slug === "flame_pillar" ? "mp3" : "wav"
  const file = new URL(`./pixelfx-audio/${slug}.${format}`, import.meta.url)
  const base64 = readFileSync(file).toString("base64")
  return { events: frames.map(frame => ({ type, frame })), audio: { format, frame: frames[0], base64 } }
}

// 技能扩充 23 款（--skills）：按源动画在所选 fps 下实测的能量峰值帧（从 0 计）。
// 双斩有两次伤害峰（2、5）；两治疗用 heal；勇气觉醒用 status；其余 damage。
// Seed Audio 1.0 单轨从首个事件开始，双斩第二击在轨内偏移 100 ms。
const skillCueTable = {
  crit_hit: ["damage", [0]],
  acid_splash: ["damage", [9]],
  double_slash: ["damage", [2, 5]],
  spin_slash: ["damage", [6]],
  shield_bash: ["damage", [0]],
  ground_slam: ["damage", [0]],
  scythe_reap: ["damage", [12]],
  heavy_cleave: ["damage", [11]],
  dagger_flurry: ["damage", [13]],
  shadowstep_execution: ["damage", [4]],
  thrust: ["damage", [3]],
  spear_sweep: ["damage", [4]],
  blunt_hit: ["damage", [0]],
  aura_burst: ["status", [34]],
  hit_spark: ["damage", [0]],
  heavy_landing: ["damage", [8]],
  feather_burst: ["damage", [5]],
  meteor: ["damage", [5]],
  thunderclap: ["damage", [3]],
  heal_aoe: ["heal", [14]],
  healing_bloom: ["heal", [23]],
  life_steal: ["damage", [1]],
  grand_cross: ["damage", [10]],
}

/** --skills 专用，帧号对应裁剪/重采样后的图集帧。 */
export function skillCues(slug, count, fps) {
  const cue = skillCueTable[slug]
  if (!cue) throw new Error(`${slug} 缺少技能特效事件表`)
  const [type, frames] = cue
  if (frames.length === 0) throw new Error(`${slug} 事件表为空`)
  if (frames.at(-1) >= count) throw new Error(`${slug} 事件帧超出图集：${frames.at(-1)} >= ${count}`)
  if (frames.some((frame) => frame < 0 || !Number.isInteger(frame))) throw new Error(`${slug} 事件帧非法`)
  if (slug === "double_slash" && fps !== 30) throw new Error("双斩帧率变化，请重新对齐音效")
  const wav = readFileSync(new URL(`./pixelfx-audio/${slug}.wav`, import.meta.url))
  return {
    events: frames.map(frame => ({ type, frame })),
    audio: { format: "wav", frame: frames[0], base64: wav.toString("base64") },
  }
}
