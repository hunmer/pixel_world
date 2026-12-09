import { findUserByToken } from "./state.mjs"

// access.mjs — P5 身份与权限：本地模式（显式、默认）与账号模式（Bearer token）。
// 权限矩阵（对齐 Lead 对齐简报）：
//   本地模式 STUDIO_ACCESS=local（默认）：完全无鉴权，所有请求视为本地作者，
//     行为与 P1–P4 完全一致（现有 API 与测试零改动）。
//   账号模式 STUDIO_ACCESS=accounts：Authorization: Bearer <token>。
//     写入（草稿/关卡/素材/发布/切推荐/改档案）与草稿预览（GET maps/levels/assets）
//       = 作者或协作者；匿名 401、已登录无权限 403。
//     协作者管理与认领判定 = 仅作者。
//     公开只读（匿名可用）：目录、manifest、package.zip、blob、版本历史、档案元数据。
// 项目权限字段：project.ownerId（null = 迁移档案，待认领）+ project.collaborators[]。

const LOCAL_USER = Object.freeze({ id: "local", name: "本地作者", local: true })

export function createAccessGuard({ store, mode = "local" }) {
  const accounts = mode === "accounts"

  function identify(request) {
    if (!accounts) return LOCAL_USER
    const header = request.headers.authorization ?? ""
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : ""
    return findUserByToken(store.read(), token)
  }

  function projectOf(projectId) {
    return store.read().projects.find((project) => project.id === projectId) ?? null
  }

  function isMember(project, user) {
    if (!user || !project) return false
    if (project.ownerId === user.id) return true
    return Array.isArray(project.collaborators) && project.collaborators.includes(user.id)
  }

  function requireMembership(request, response, projectId, action) {
    if (!accounts) return true
    const user = identify(request)
    if (!user) {
      response.status(401).json({ error: `需要登录后才能${action}。` })
      return false
    }
    if (!isMember(projectOf(projectId), user)) {
      response.status(403).json({ error: `只有作者或协作者可以${action}。` })
      return false
    }
    return true
  }

  return {
    mode: accounts ? "accounts" : "local",
    identify,
    isMember,
    // 写入权限：作者或协作者。
    requireWrite(request, response, projectId) {
      return requireMembership(request, response, projectId, "执行此操作")
    },
    // 草稿预览权限：与写入同一成员集合（草稿属于未发布的私有内容）。
    requirePreview(request, response, projectId) {
      return requireMembership(request, response, projectId, "预览草稿")
    },
    // 仅作者：协作者管理、认领冲突判定。
    requireOwner(request, response, projectId) {
      if (!accounts) return true
      const user = identify(request)
      if (!user) {
        response.status(401).json({ error: "需要登录后才能执行此操作。" })
        return false
      }
      const project = projectOf(projectId)
      if (!project || project.ownerId !== user.id) {
        response.status(403).json({ error: "只有档案作者可以执行此操作。" })
        return false
      }
      return true
    },
  }
}
