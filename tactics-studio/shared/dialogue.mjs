const nodeKeys = new Set(["id", "speaker", "text", "next", "choices", "left_portrait", "right_portrait", "voice"])
const choiceKeys = new Set(["text", "to"])
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value)
const isText = (value, limit) => typeof value === "string" && value.trim().length > 0 && value.length <= limit

// 角色档案复合引用：<assetId>（旧语义=主图）| <assetId>#avatar | <assetId>#expression:<key> | <assetId>#voice:<key>。
// 与素材 ID 同字符规则（小写字母开头，a-z0-9_.-，≤64）；总长上限 160（最长合法形态 64 + "#expression:" + 64 = 140，留余量）。
const ID_PATTERN = "[a-z][a-z0-9_.-]{0,63}"
const portraitRefPattern = new RegExp(`^${ID_PATTERN}(#(avatar|expression:${ID_PATTERN}))?$`)
const voiceRefPattern = new RegExp(`^${ID_PATTERN}#voice:${ID_PATTERN}$`)
// splitAssetRef 用宽松口径（三槽均可解析）：字段级限制由 portraitRefPattern / voiceRefPattern 把关。
const anySlotRefPattern = new RegExp(`^${ID_PATTERN}(#(avatar|expression:${ID_PATTERN}|voice:${ID_PATTERN}))?$`)

/** 解析复合引用；不合法返回 null。纯 assetId（无 #）= 主图语义。 */
export function splitAssetRef(value) {
  if (typeof value !== "string" || !anySlotRefPattern.test(value)) return null
  const hashIndex = value.indexOf("#")
  if (hashIndex === -1) return { assetId: value, slot: null, key: null }
  const ref = value.slice(hashIndex + 1)
  if (ref === "avatar") return { assetId: value.slice(0, hashIndex), slot: "avatar", key: null }
  const colonIndex = ref.indexOf(":")
  return { assetId: value.slice(0, hashIndex), slot: ref.slice(0, colonIndex), key: ref.slice(colonIndex + 1) }
}

export function validateDialogue(nodes, root = "dialogues") {
  const fail = (path, error) => ({ path, error })
  if (nodes === undefined) return null
  if (!Array.isArray(nodes) || nodes.length > 128) return fail(root, "对话必须为数组，最多 128 节。")
  if (nodes.length === 0) return null
  const indexById = new Map()
  const edgesByNode = []
  for (const [index, node] of nodes.entries()) {
    const path = `${root}[${index}]`
    if (!isObject(node)) return fail(path, "对话节必须为对象。")
    const unknownKey = Object.keys(node).find(key => !nodeKeys.has(key))
    if (unknownKey !== undefined) return fail(`${path}.${unknownKey}`, "未知的对话字段。")
    if (!isText(node.id, 64) || indexById.has(node.id)) return fail(`${path}.id`, "对话 ID 必须非空且唯一，最多 64 字符。")
    if (!isText(node.speaker, 80)) return fail(`${path}.speaker`, "说话者必须非空，最多 80 字符。")
    if (!isText(node.text, 2000)) return fail(`${path}.text`, "台词必须非空，最多 2000 字符。")
    indexById.set(node.id, index)
    for (const portraitKey of ["left_portrait", "right_portrait"]) {
      if (node[portraitKey] !== undefined && !(isText(node[portraitKey], 160) && portraitRefPattern.test(node[portraitKey]))) {
        return fail(`${path}.${portraitKey}`, "对话立绘必须引用角色素材 ID 或档案槽位（#avatar / #expression:键），最多 128 字符。")
      }
    }
    if (node.voice !== undefined && !(isText(node.voice, 160) && voiceRefPattern.test(node.voice))) {
      return fail(`${path}.voice`, "对话语音必须引用角色档案语音槽位（素材ID#voice:键），最多 128 字符。")
    }
    const edges = []
    if (node.next !== undefined) {
      if (!isText(node.next, 64)) return fail(`${path}.next`, "下一节必须引用对话 ID。")
      edges.push({ to: node.next, path: `${path}.next` })
    }
    if (node.choices !== undefined) {
      if (!Array.isArray(node.choices) || node.choices.length > 8) return fail(`${path}.choices`, "选项必须为数组，最多 8 个。")
      if (edges.length && node.choices.length) return fail(`${path}.choices`, "请在下一节和分支选项中选择一种。")
      for (const [choiceIndex, choice] of node.choices.entries()) {
        const choicePath = `${path}.choices[${choiceIndex}]`
        if (!isObject(choice) || Object.keys(choice).some(key => !choiceKeys.has(key))) return fail(choicePath, "选项必须只包含文本和目标 ID。")
        if (!isText(choice.text, 200)) return fail(`${choicePath}.text`, "选项文字必须非空，最多 200 字符。")
        if (!isText(choice.to, 64)) return fail(`${choicePath}.to`, "选项必须引用对话 ID。")
        edges.push({ to: choice.to, path: `${choicePath}.to` })
      }
    }
    edgesByNode.push(edges)
  }
  for (const edges of edgesByNode) {
    for (const edge of edges) {
      if (!indexById.has(edge.to)) return fail(edge.path, "引用的对话 ID 不存在。")
    }
  }
  const active = new Set()
  const visited = new Set()
  function visit(index) {
    if (visited.has(index)) return null
    active.add(index)
    for (const edge of edgesByNode[index]) {
      const next = indexById.get(edge.to)
      if (active.has(next)) return fail(edge.path, "对话分支存在循环。")
      const issue = visit(next)
      if (issue) return issue
    }
    active.delete(index)
    visited.add(index)
    return null
  }
  const issue = visit(0)
  if (issue) return issue
  const unreachable = nodes.findIndex((_, index) => !visited.has(index))
  return unreachable === -1 ? null : fail(`${root}[${unreachable}]`, "从第一节无法到达此对话节。")
}
