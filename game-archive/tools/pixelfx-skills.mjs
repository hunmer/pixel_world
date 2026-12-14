// pixelfx-skills.mjs — 技能扩充特效烘焙清单（23 个去重源，映射 24 个技能）。
//
// 仅视觉素材：由 pixelfx-bake.mjs --skills 读取，输出到 .tmp/skill-fx/。
// slug 约定为 fx_<slug>；除盾击例外取 fx_shield_bash，其余为源末段连字符换下划线。
// pivot 覆盖用于演员/偏移源：取事件帧实际亮区质心 x 为 pivot.x，y 保持源脚点 origin.y；
// 环绕/地面中心特效（如 spin_slash、thunderclap）使用源 origin，不机械叠加 act.target.x。
// trimStart（秒）用于剪掉封喉的暗影移动前段，事件帧在裁剪后的图集上编号。

export const SKILL_EFFECTS = [
  { slug: "crit_hit", fxId: "impacts/crit-hit", fps: 30, name: "暴击命中", tags: ["builtin", "pixelfx", "skill", "impact", "one-shot"] },
  { slug: "acid_splash", fxId: "nature/acid-splash", fps: 30, name: "酸液飞溅", tags: ["builtin", "pixelfx", "skill", "nature", "one-shot"] },
  { slug: "double_slash", fxId: "melee/double-slash", fps: 30, name: "十字连斩", tags: ["builtin", "pixelfx", "skill", "melee", "slash", "one-shot"], pivot: [79, 92] },
  { slug: "spin_slash", fxId: "melee/spin-slash", fps: 30, name: "旋风斩", tags: ["builtin", "pixelfx", "skill", "melee", "aoe", "one-shot"] },
  { slug: "shield_bash", fxId: "impacts/shield-block", fps: 30, name: "盾击", tags: ["builtin", "pixelfx", "skill", "impact", "shield", "one-shot"], pivot: [57, 88] },
  { slug: "ground_slam", fxId: "impacts/ground-slam", fps: 15, name: "震地猛击", tags: ["builtin", "pixelfx", "skill", "impact", "ground", "aoe", "one-shot"] },
  { slug: "scythe_reap", fxId: "melee/scythe-reap", fps: 30, name: "嗜血斩", tags: ["builtin", "pixelfx", "skill", "melee", "reap", "one-shot"], pivot: [84, 98] },
  { slug: "heavy_cleave", fxId: "melee/heavy-cleave", fps: 30, name: "裂地斩", tags: ["builtin", "pixelfx", "skill", "melee", "cleave", "one-shot"], pivot: [97, 96] },
  { slug: "dagger_flurry", fxId: "melee/dagger-flurry", fps: 30, name: "毒刃", tags: ["builtin", "pixelfx", "skill", "melee", "dagger", "one-shot"], pivot: [77, 86] },
  { slug: "shadowstep_execution", fxId: "shadow/shadowstep-execution", fps: 30, name: "封喉", tags: ["builtin", "pixelfx", "skill", "shadow", "execution", "one-shot"], pivot: [134, 96], trimStart: 0.36 },
  { slug: "thrust", fxId: "melee/thrust", fps: 30, name: "贯穿突刺", tags: ["builtin", "pixelfx", "skill", "melee", "thrust", "one-shot"], pivot: [90, 62] },
  { slug: "spear_sweep", fxId: "melee/spear-sweep", fps: 30, name: "横扫千军", tags: ["builtin", "pixelfx", "skill", "melee", "spear", "aoe", "one-shot"], pivot: [126, 70] },
  { slug: "blunt_hit", fxId: "impacts/blunt-hit", fps: 30, name: "奋力一击", tags: ["builtin", "pixelfx", "skill", "impact", "blunt", "one-shot"] },
  { slug: "aura_burst", fxId: "arcane/aura-burst", fps: 20, name: "勇气觉醒", tags: ["builtin", "pixelfx", "skill", "arcane", "buff", "one-shot"] },
  { slug: "hit_spark", fxId: "impacts/hit-spark", fps: 30, name: "震慑", tags: ["builtin", "pixelfx", "skill", "impact", "spark", "one-shot"] },
  { slug: "heavy_landing", fxId: "impacts/heavy-landing", fps: 30, name: "俯冲突击", tags: ["builtin", "pixelfx", "skill", "impact", "landing", "one-shot"] },
  { slug: "feather_burst", fxId: "holy/feather-burst", fps: 20, name: "羽翼横扫", tags: ["builtin", "pixelfx", "skill", "holy", "wing", "aoe", "one-shot"] },
  { slug: "meteor", fxId: "fire/meteor", fps: 8, name: "烈焰陨石", tags: ["builtin", "pixelfx", "skill", "fire", "aoe", "one-shot"] },
  { slug: "thunderclap", fxId: "lightning/thunderclap", fps: 20, name: "雷霆震荡", tags: ["builtin", "pixelfx", "skill", "lightning", "aoe", "one-shot"] },
  { slug: "heal_aoe", fxId: "holy/heal-aoe", fps: 20, name: "群体治愈", tags: ["builtin", "pixelfx", "skill", "holy", "heal", "aoe", "one-shot"] },
  { slug: "healing_bloom", fxId: "nature/healing-bloom", fps: 24, name: "生命绽放", tags: ["builtin", "pixelfx", "skill", "nature", "heal", "one-shot"] },
  { slug: "life_steal", fxId: "shadow/life-steal", fps: 24, name: "灵魂汲取", tags: ["builtin", "pixelfx", "skill", "shadow", "drain", "one-shot"], pivot: [140, 92] },
  { slug: "grand_cross", fxId: "holy/grand-cross", fps: 15, name: "神圣裁决", tags: ["builtin", "pixelfx", "skill", "holy", "aoe", "one-shot"] },
];
