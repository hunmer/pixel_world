// Shared by the editor and the archive API. All tracks use the same 64px frame space.
export function sample(track, frame) {
  const keys = Object.keys(track.keyframes)
    .map(Number)
    .sort((a, b) => a - b)
  const lo = keys.filter((i) => i <= frame).at(-1) ?? keys[0]
  const hi = keys.find((i) => i >= frame) ?? keys.at(-1)
  const a = track.keyframes[lo],
    b = track.keyframes[hi]
  if (lo === hi || track.interp === "step") return { ...a }
  let t = (frame - lo) / (hi - lo)
  if (track.interp === "smooth") t = t * t * (3 - 2 * t)
  const angle = ((((b.rot - a.rot + 180) % 360) + 360) % 360) - 180
  return {
    ...a,
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    rot: a.rot + angle * t,
    scale: a.scale + (b.scale - a.scale) * t,
  }
}

export function bake(track) {
  return { ...track, bakedFrames: Array.from({ length: 16 }, (_, i) => sample(track, i)) }
}

export function validateWeapon(value) {
  if (value === undefined) return null // Newly created asset, no attachment yet.
  const bad = (error, path = "") => ({ error, path: "weapon" + path })
  const point = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
  const index = (k) => /^(?:[0-9]|1[0-5])$/.test(k)
  const pose = (p) =>
    p &&
    [p.x, p.y, p.rot, p.scale].every(Number.isFinite) &&
    Math.abs(p.x) <= 128 &&
    Math.abs(p.y) <= 128 &&
    p.scale >= 0.05 &&
    p.scale <= 8 &&
    ["front", "behind"].includes(p.zOrder) &&
    [p.flipX, p.flipY, p.visible].every((v) => typeof v === "boolean")
  if (!point(value?.pivot)) return bad("握点必须是二维坐标", ".pivot")
  if (!value.tracks || typeof value.action !== "string" || !Object.hasOwn(value.tracks, value.action))
    return bad("缺少默认动作", ".action")
  for (const [id, tr] of Object.entries(value.tracks)) {
    const path = ".tracks." + id
    if (
      !/^[a-z][a-z0-9_]{0,63}$/.test(id) ||
      !tr?.keyframes ||
      !Object.keys(tr.keyframes).length ||
      !["linear", "smooth", "step"].includes(tr.interp) ||
      !Object.entries(tr.keyframes).every(([k, v]) => index(k) && pose(v))
    )
      return bad("关键帧或插值无效", path)
    if (!Array.isArray(tr.bakedFrames) || tr.bakedFrames.length !== 16 || !tr.bakedFrames.every(pose))
      return bad("需要 16 帧有效变换", path)
    if (tr.masks != null && (typeof tr.masks !== "object" || Array.isArray(tr.masks)))
      return bad("遮罩必须按帧保存", path)
    for (const [k, pts] of Object.entries(tr.masks ?? {})) {
      if (
        !index(k) ||
        !Array.isArray(pts) ||
        !pts.every((p) => point(p) && p.every((n) => Number.isInteger(n) && n >= 0 && n < 64))
      )
        return bad("遮罩像素越界", path)
    }
  }
  return null
}
