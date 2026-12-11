import { useEffect, useState, type ReactElement } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { spritePosition } from "../descriptor.mjs"
import { drawReorderedGrid, gridDivisors, originalGridOrder, swapGridTiles } from "./buildingImageGrid.mjs"
import { PIXELATED } from "./shared"

type ImageSource = { blobUrl: string; sha256: string }
type GridDialogProps = ImageSource & {
  assetId: string
  trigger: ReactElement
  onSave: (file: File, previousSha256: string) => Promise<boolean>
}

export function BuildingImageGridDialog({ assetId, blobUrl, sha256, trigger, onSave }: GridDialogProps) {
  const [source, setSource] = useState<ImageSource | null>(null)
  return (
    <Dialog open={source !== null} onOpenChange={(open) => {
      if (!open) setSource(null)
      else if (blobUrl && sha256) setSource({ blobUrl, sha256 })
    }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      {source && <GridEditor assetId={assetId} source={source} onSave={onSave} onClose={() => setSource(null)} />}
    </Dialog>
  )
}

function GridEditor({ assetId, source, onSave, onClose }: {
  assetId: string
  source: ImageSource
  onSave: GridDialogProps["onSave"]
  onClose: () => void
}) {
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [rows, setRows] = useState(1)
  const [cols, setCols] = useState(4)
  const [order, setOrder] = useState(() => originalGridOrder(1, 4))
  const [selected, setSelected] = useState<number | null>(null)
  const [dragged, setDragged] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    let active = true
    const decoded = new Image()
    decoded.src = source.blobUrl
    void decoded.decode().then(() => {
      if (!active) return
      if (decoded.naturalHeight <= 0 || decoded.naturalWidth !== decoded.naturalHeight * 4) {
        setError("建筑图片必须是宽为高四倍的四方向横排精灵图。")
        return
      }
      setImage(decoded)
    }).catch(() => {
      if (active) setError("无法读取原图，请关闭后重试。")
    })
    return () => { active = false }
  }, [source.blobUrl])

  const changed = order.some((tile, index) => tile !== index)
  function resetGrid(nextRows: number, nextCols: number) {
    setRows(nextRows)
    setCols(nextCols)
    setOrder(originalGridOrder(nextRows, nextCols))
    setSelected(null)
    setDragged(null)
    setError("")
  }

  function swap(first: number, second: number) {
    if (first !== second) setOrder((current) => swapGridTiles(current, first, second))
    setSelected(null)
    setDragged(null)
  }

  async function save() {
    if (!image || !changed || busy) return
    setBusy(true)
    setError("")
    try {
      const canvas = document.createElement("canvas")
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext("2d")
      if (!context) throw new Error("浏览器无法创建图片画布。")
      drawReorderedGrid(context, image, canvas.width, canvas.height, rows, cols, order)
      const png = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob)
          else reject(new Error("无法生成 PNG 文件。"))
        }, "image/png")
      })
      if (await onSave(new File([png], `${assetId}.png`, { type: "image/png" }), source.sha256)) onClose()
      else setError("替换失败，当前排布未丢失。请查看页面提示；若原图已被更新，请刷新素材后重试。")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法保存图片。")
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogContent
      className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl"
      showCloseButton={!busy}
      onEscapeKeyDown={(event) => { if (busy) event.preventDefault() }}
      onInteractOutside={(event) => { if (busy) event.preventDefault() }}
    >
      <DialogHeader>
        <DialogTitle>编辑建筑图片顺序</DialogTitle>
        <DialogDescription>
          拖动图片到另一格，或依次点击两格，即可交换位置。更改行列会重置顺序。保存会将拼好的 PNG 替换到当前素材，保持原图尺寸。
        </DialogDescription>
      </DialogHeader>

      {image ? (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2">
              行数
              <select className="rounded-md border bg-background px-2 py-1" value={rows} disabled={busy}
                onChange={(event) => resetGrid(Number(event.target.value), cols)}>
                {gridDivisors(image.naturalHeight).map((count) => <option key={count}>{count}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2">
              列数
              <select className="rounded-md border bg-background px-2 py-1" value={cols} disabled={busy}
                onChange={(event) => resetGrid(rows, Number(event.target.value))}>
                {gridDivisors(image.naturalWidth).map((count) => <option key={count}>{count}</option>)}
              </select>
            </label>
            <span className="text-muted-foreground">原图 {image.naturalWidth} × {image.naturalHeight}</span>
            <Button className="ml-auto" type="button" variant="outline" size="sm"
              disabled={busy || (!changed && selected === null)} onClick={() => resetGrid(rows, cols)}>
              重置顺序
            </Button>
          </div>
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {order.map((tile, index) => {
              const directionLabel = rows === 1 && cols === 4
              const position = directionLabel ? `${index * 90}°` : `${index + 1}`
              return (
                <button
                  key={index}
                  type="button"
                  disabled={busy}
                  aria-label={`位置 ${position}，原图第 ${tile + 1} 格`}
                  aria-pressed={selected === index}
                  className={cn("min-w-0 overflow-hidden rounded-md border bg-muted/30 text-xs outline-offset-2 hover:border-primary focus-visible:outline-primary disabled:opacity-60",
                    (selected === index || dragged === index) && "border-primary ring-1 ring-inset ring-primary")}
                  draggable={!busy}
                  onClick={() => selected === null ? setSelected(index) : swap(selected, index)}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", String(index))
                    event.dataTransfer.effectAllowed = "move"
                    setDragged(index)
                  }}
                  onDragOver={(event) => {
                    if (dragged === null || busy) return
                    event.preventDefault()
                    event.dataTransfer.dropEffect = "move"
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    if (dragged !== null && !busy) swap(dragged, index)
                  }}
                  onDragEnd={() => setDragged(null)}
                >
                  <span className="block bg-[repeating-conic-gradient(hsl(var(--muted))_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]" aria-hidden>
                    <span className="block" style={{
                      aspectRatio: `${image.naturalWidth / cols} / ${image.naturalHeight / rows}`,
                      backgroundImage: `url(${source.blobUrl})`,
                      backgroundSize: `${cols * 100}% ${rows * 100}%`,
                      backgroundPosition: `${spritePosition(tile % cols, cols)} ${spritePosition(Math.floor(tile / cols), rows)}`,
                      backgroundRepeat: "no-repeat",
                      ...PIXELATED,
                    }} />
                  </span>
                  <span className="block truncate py-1" aria-hidden>{position}</span>
                </button>
              )
            })}
          </div>
        </>
      ) : !error && <p role="status" className="text-sm text-muted-foreground">正在读取原图…</p>}

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="button" disabled={!image || !changed || busy} onClick={() => void save()}>
          {busy ? "正在保存…" : "保存并覆盖"}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
