import { useState } from "react"
import { ImageIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { isSkillIconId, skillIcons } from "../../../../shared/skill_icons.mjs"
import { resourceFileUrl } from "../resourceApi.mjs"
import { useAssetImage } from "../useAssetImage"
import type { AssetsController } from "../useAssets"

const ids = Object.keys(skillIcons).sort()

export function SkillAvatar({ projectId, iconId, className }: {
  projectId: string
  iconId?: string
  className: string
}) {
  const url = useAssetImage(isSkillIconId(iconId) ? resourceFileUrl(projectId, skillIcons[iconId]) : null)
  return url ? <img src={url} alt="" loading="lazy" className={cn("object-contain [image-rendering:pixelated]", className)} />
    : <ImageIcon aria-hidden className={cn("text-muted-foreground", className)} />
}

export function SkillAvatarField({ controller }: { controller: AssetsController }) {
  const [open, setOpen] = useState(false)
  const { projectId, form, patchForm, saving } = controller
  const id = form?.iconId
  return <fieldset disabled={saving} className="mb-4 space-y-3 border-b pb-4">
    <legend className="text-sm font-semibold">头像</legend>
    <div className="flex items-center gap-3">
      <SkillAvatar projectId={projectId} iconId={id} className="size-16 shrink-0 rounded-md border bg-muted" />
      <div className="min-w-0 space-y-2">
        <p className="break-all text-xs text-muted-foreground">{isSkillIconId(id) ? skillIcons[id] : "尚未绑定技能图标"}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "收起图标" : id ? "替换头像" : "选择头像"}
          </Button>
          {id && <Button type="button" size="sm" variant="ghost" onClick={() => patchForm({ iconId: undefined })}>解除绑定</Button>}
        </div>
      </div>
    </div>
    {open && <div className="grid max-h-64 grid-cols-[repeat(auto-fill,minmax(48px,1fr))] gap-1 overflow-y-auto p-1">
      {ids.map(iconId => <button type="button" key={iconId} title={skillIcons[iconId]}
        aria-label={`技能图标 ${iconId}`} aria-pressed={id === iconId}
        className="flex flex-col items-center rounded-md border border-transparent p-1 hover:bg-muted aria-pressed:border-primary aria-pressed:bg-accent"
        onClick={() => { patchForm({ iconId }); setOpen(false) }}>
        <SkillAvatar projectId={projectId} iconId={iconId} className="size-10" />
        <span className="text-xs tabular-nums">{iconId}</span>
      </button>)}
    </div>}
  </fieldset>
}
