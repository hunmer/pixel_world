// editor/AssetEditorShell.tsx — 编辑骨架：左侧资源预览（宽屏粘性），
// 右侧 tabs 表单（各 kind 编辑器按逻辑分组传入）+ 图像替换面板 + 保存行。
// tabs 只是 UI 分组，全部字段都读 controller.form，跨页修改统一由保存行提交。
import type { FormEvent, ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import { AssetPreview } from "../AssetPreview"
import { KIND_LABELS, type AssetKind } from "../descriptor.mjs"
import type { AssetsController } from "../useAssets"
import { UploadPanel } from "./UploadPanel"

export interface EditorTabSpec {
  value: string
  label: string
  content: ReactNode
}

export interface AssetEditorShellProps {
  controller: AssetsController
  tabs: EditorTabSpec[]
}

export function AssetEditorShell({ controller, tabs }: AssetEditorShellProps) {
  const { form, dirty, saving, save, blobUrl } = controller
  if (!form) return null
  const kind = form.kind as AssetKind
  const hasImage = typeof form.sha256 === "string" && form.sha256 !== ""

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void save()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(320px,2fr)_minmax(0,3fr)]">
        <aside className="h-fit space-y-4 rounded-xl border bg-card p-5 xl:sticky xl:top-6">
          <h3 className="text-sm font-semibold">预览 · {KIND_LABELS[kind]}</h3>
          <AssetPreview form={form} blobUrl={blobUrl} hasImage={hasImage} />
        </aside>

        <section className="min-w-0 rounded-xl border bg-card p-5" aria-label={`${KIND_LABELS[kind]}参数`}>
          <Tabs defaultValue={tabs[0]?.value} className="w-full">
            <TabsList
              className="grid w-full"
              style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
              aria-label="素材表单分组"
            >
              {tabs.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {tabs.map((tab) => (
              <TabsContent key={tab.value} value={tab.value} className="mt-4 space-y-4">
                {tab.content}
              </TabsContent>
            ))}
          </Tabs>

          <div className="mt-5 border-t pt-4">
            <UploadPanel controller={controller} />
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={saving || !dirty}>
                {saving ? "保存中…" : "保存素材"}
              </Button>
              <span className={cn("text-xs", dirty ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>
                {dirty ? "有未保存的修改" : "与已保存版本一致"}
              </span>
            </div>
          </div>
        </section>
      </div>
    </form>
  )
}
