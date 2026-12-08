// paging.mjs — 列表端点共用的分页查询参数解析（assets / media 目录）。
// 约定：limit 与 offset 都不传 → 返回全量（旧调用方兼容）；一旦出现 limit/offset
// 即进入分页语义：limit 必须是 1..1000 的整数，offset 必须是非负整数，
// 重复出现的参数（数组值）与非法值一律 400 且 path 指向参数名，便于定位。
//
// 返回三种形状之一：
//   { paged: false, offset: 0 }                              — 全量
//   { paged: true, limit, offset }                           — 分页
//   { error, path }                                           — 参数非法（调用方回 400）

/** 取单值查询参数：数组（参数重复出现）返回哨兵 "multi" 交由调用方判非法。 */
function singleQueryParam(value) {
  if (Array.isArray(value)) return "multi"
  if (value === undefined) return undefined
  return String(value)
}

/** 解析一个整数查询参数；返回 {value} 或 {error}（不合法即报错，不做静默截断）。 */
function parseIntegerParam(value, { path, min, max }) {
  if (!/^\d+$/.test(value)) return { error: `${path} 必须是整数。`, path }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return { error: `${path} 必须在 ${min}..${max} 范围内。`, path }
  }
  return { value: parsed }
}

/**
 * 解析 limit/offset 查询参数（Express request.query 形状）。
 * 只有 offset 没有 limit 时视为「从 offset 起全量」（客户端补齐语义），仍校验 offset。
 */
export function parseListPaging(query) {
  const rawLimit = singleQueryParam(query?.limit)
  const rawOffset = singleQueryParam(query?.offset)
  if (rawLimit === "multi") return { error: "limit 只能出现一次。", path: "limit" }
  if (rawOffset === "multi") return { error: "offset 只能出现一次。", path: "offset" }
  let offset = 0
  if (rawOffset !== undefined) {
    const parsed = parseIntegerParam(rawOffset, { path: "offset", min: 0, max: Number.MAX_SAFE_INTEGER })
    if (parsed.error) return parsed
    offset = parsed.value
  }
  if (rawLimit === undefined) return { paged: false, offset }
  const parsed = parseIntegerParam(rawLimit, { path: "limit", min: 1, max: 1000 })
  if (parsed.error) return parsed
  return { paged: true, limit: parsed.value, offset }
}

/**
 * 按分页参数切片列表并组装响应元数据：
 *   全量 → { items, total, offset, limit: null, hasMore: false }
 *   分页 → { items, total, offset, limit, hasMore }
 */
export function applyListPaging(items, paging) {
  const total = items.length
  if (!paging.paged) {
    return { items: items.slice(paging.offset), total, offset: paging.offset, limit: null, hasMore: false }
  }
  const itemsPage = items.slice(paging.offset, paging.offset + paging.limit)
  return {
    items: itemsPage,
    total,
    offset: paging.offset,
    limit: paging.limit,
    hasMore: paging.offset + paging.limit < total,
  }
}
