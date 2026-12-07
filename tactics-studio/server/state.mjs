import { createHash, randomBytes, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

// state.mjs — P5 事务状态存储：档案、账号与权限集中于单状态文件，原子替换提交。
// 设计（对齐 plans/tactics-studio-execution-plan.md §7 与 Lead 对齐简报）：
//   底层选择：engines ^20.19||>=22.12 下 node:sqlite 不可用（20.x 缺失、22.x 需实验开关），
//   不引原生依赖（better-sqlite3）。单状态文件 + 临时文件 rename 原子替换即可提供
//   多对象事务：要么全旧、要么全新；处理器全程同步 I/O，单进程内「读-改-写」在
//   一次事件循环里完成（与 maps.mjs / releases.mjs 同一约定）。
//   素材与发布 blob 不进状态文件：继续按 SHA 内容寻址、跨项目去重（不变）。
// 状态文件格式（v1）：
//   { "version": 1, "users": [...], "projects": [...] }
// 单机档案迁移：旧 database.json 顶层数组 → v1 状态对象（projects 原样保留，
// ownerId 为 null，账号模式下经 POST /api/v1/projects/:id/claim 认领）。

const STATE_VERSION = 1

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function emptyState() {
  return { version: STATE_VERSION, users: [], projects: [] }
}

// 兼容读取：不存在 → 空状态；旧格式（顶层数组）→ 迁移为 v1（migrated: true 由调用方固化）。
export function loadState(filename) {
  let raw
  try {
    raw = readFileSync(filename, "utf8")
  } catch (error) {
    if (error.code === "ENOENT") return { migrated: false, state: emptyState() }
    throw error
  }
  const parsed = JSON.parse(raw)
  if (Array.isArray(parsed)) {
    return { migrated: true, state: { ...emptyState(), projects: parsed } }
  }
  if (!isPlainObject(parsed) || parsed.version !== STATE_VERSION) {
    throw new Error(`无法识别的档案状态文件：${filename}`)
  }
  return { migrated: false, state: parsed }
}

// 原子写入：临时文件 + rename，与 app.mjs 原有 saveProjects 同一写法。
export function saveState(filename, state) {
  mkdirSync(dirname(filename), { recursive: true })
  const temporary = `${filename}.tmp`
  writeFileSync(temporary, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 })
  renameSync(temporary, filename)
}

// 崩溃残留清理：rename 原子性保证主文件永远完整，只需清未提交的 .tmp。
function clearLeftoverTemp(filename) {
  try {
    unlinkSync(`${filename}.tmp`)
  } catch (error) {
    if (error.code !== "ENOENT") throw error
  }
}

// 状态存储：内存快照 + 同步事务。transaction(mutator) 在同一事件循环段内
// 读-改-写主状态文件，mutator 返回值原样透传（用于取新建实体等）。
// 事务语义：mutator 作用于 staged copy（structuredClone），saveState 成功后才发布
// 为 live state——写盘失败或 mutator 中途抛错时，内存与磁盘都保持已提交状态。
export function createStateStore(filename) {
  const loaded = loadState(filename)
  let state = loaded.state
  if (loaded.migrated || !existsSync(filename)) saveState(filename, state)
  clearLeftoverTemp(filename)
  return {
    filename,
    read: () => state,
    transaction(mutator) {
      const staged = structuredClone(state)
      const result = mutator(staged)
      saveState(filename, staged)
      state = staged
      return result
    },
  }
}

// 账号工具：token 仅在创建时返回明文，库中只存 SHA-256（哈希不可逆，泄漏不等于冒充）。
export function hashToken(token) {
  return createHash("sha256").update(token, "utf8").digest("hex")
}

export function createUser(name) {
  const token = randomBytes(24).toString("hex")
  return { user: { id: randomUUID(), name, tokenHash: hashToken(token) }, token }
}

export function findUserByToken(state, token) {
  if (typeof token !== "string" || token.length === 0) return null
  const tokenHash = hashToken(token)
  return state.users.find((user) => user.tokenHash === tokenHash) ?? null
}

export function findUserById(state, userId) {
  return state.users.find((user) => user.id === userId) ?? null
}
