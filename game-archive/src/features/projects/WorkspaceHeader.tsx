// WorkspaceHeader.tsx — 各工作区 / 设置页共用的顶栏：档案切换器 + 新建档案按钮。
// 页面标题由各页自带；返回总览入口在顶栏面包屑（见 breadcrumbs.ts）。
import { ProjectSwitcher } from "@/features/home/StudioShell"
import type { Project } from "./types"

interface WorkspaceHeaderProps {
  projects: Project[]
  selected: Project | undefined
  loading: boolean
  onSelect: (projectId: string) => void
  onCreate: () => void
  onEdit: (project: Project) => void
}

export function WorkspaceHeader({ projects, selected, loading, onSelect, onCreate, onEdit }: WorkspaceHeaderProps) {
  return (
    <div className="flex items-center gap-2">
      <ProjectSwitcher
        projects={projects}
        selected={selected}
        loading={loading}
        onSelect={onSelect}
        onCreate={onCreate}
        onEdit={onEdit}
      />
    </div>
  )
}
