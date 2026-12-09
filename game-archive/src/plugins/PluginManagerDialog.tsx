import { FolderOpen, Puzzle } from "lucide-react"
import { useRef, useState, type ChangeEvent } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog"
import { studioFetch } from "@/studioFetch.mjs"
import { usePluginRegistry } from "./registry"

const SOURCE_LABEL = { builtin: "内置", shared: "公共目录", project: "当前档案" }

function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "")
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}。`))
    reader.readAsDataURL(file)
  })
}

export function PluginManagerDialog() {
  const { projectId } = usePluginRegistry()
  return <PluginManager key={projectId} />
}

function PluginManager() {
  const { installed, projectId, status, error, reload, openPlugin } = usePluginRegistry()
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [result, setResult] = useState<{ message: string; failed: boolean } | null>(null)

  async function install(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ""
    if (!projectId || files.length === 0 || installing) return

    setInstalling(true)
    setResult(null)
    try {
      const relativePaths = files.map(({ webkitRelativePath }) => webkitRelativePath.slice(webkitRelativePath.indexOf("/") + 1))
      if (!relativePaths.includes("plugin.json")) throw new Error("请选择根目录包含 plugin.json 的插件文件夹。")
      if (files.length > 2000 || files.reduce((size, file) => size + file.size, 0) > 32 * 1024 * 1024) {
        throw new Error("插件文件夹最多可包含 2000 个文件，总大小不超过 32 MB。")
      }
      const entries = []
      for (const [index, file] of files.entries()) {
        entries.push({ path: relativePaths[index], data: await encodeFile(file) })
      }
      const response = await studioFetch(`/api/v1/editor-plugins/projects/${encodeURIComponent(projectId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: entries }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error ?? `安装失败（HTTP ${response.status}）。`)
      setResult({ message: `已安装「${payload.label}」。`, failed: false })
      reload()
    } catch (error) {
      setResult({ message: error instanceof Error ? error.message : "安装失败。", failed: true })
    } finally {
      setInstalling(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next) reload() }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="shrink-0">
          <Puzzle aria-hidden /> 插件
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>插件管理</DialogTitle>
          <DialogDescription>
            {projectId ? "公共插件会自动加载。选择含 plugin.json 的文件夹，可为当前档案加载定制插件。" : "创建或选择一个档案后即可加载定制插件。"}
          </DialogDescription>
        </DialogHeader>
        <ul aria-label="已安装的插件" className="max-h-[45dvh] divide-y overflow-y-auto rounded-md border">
          {installed.map(({ id, label, source }) => (
            <li key={id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium">{label}</p>
                <p className="text-xs text-muted-foreground">{SOURCE_LABEL[source]}</p>
              </div>
              <Button type="button" size="sm" variant="ghost" disabled={!projectId} aria-label={`打开${label}`} onClick={() => {
                setOpen(false)
                openPlugin(id)
              }}>打开</Button>
            </li>
          ))}
        </ul>
        {status === "loading" && <p role="status" className="text-sm text-muted-foreground">正在读取插件…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && <p role={result.failed ? "alert" : "status"} className={result.failed ? "text-sm text-destructive" : "text-sm"}>{result.message}</p>}
        <DialogFooter>
          <input type="file" hidden multiple {...{ webkitdirectory: "" }} ref={input} onChange={(event) => void install(event)} />
          <Button type="button" disabled={!projectId || installing} onClick={() => input.current?.click()}>
            <FolderOpen aria-hidden /> {installing ? "正在安装…" : "加载插件文件夹"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
