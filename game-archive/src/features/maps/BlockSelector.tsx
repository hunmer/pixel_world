import { Combobox } from "@base-ui/react/combobox"
import { useId } from "react"
import { Check, ChevronsUpDown, Pipette, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group"
import { terrainTileStyle } from "./terrainThumbnail"

export interface MapBlock {
  kind: "terrain" | "asset"
  id: string
}

export interface BlockOption extends MapBlock {
  label: string
  thumbnailUrl?: string
}

export function sameBlock(a: MapBlock, b: MapBlock): boolean {
  return a.kind === b.kind && a.id === b.id
}

function BlockThumbnail({ block }: { block: BlockOption }) {
  const className = "size-5 shrink-0 rounded-sm border border-border"
  if (block.kind === "terrain") {
    return <span aria-hidden className={className} style={terrainTileStyle(block.id)} />
  }
  if (block.thumbnailUrl) {
    return <img alt="" className={`${className} object-contain [image-rendering:pixelated]`} src={block.thumbnailUrl} />
  }
  return <Square aria-hidden className={`${className} p-0.5 text-muted-foreground`} />
}

interface BlockSelectorProps {
  label: string
  options: BlockOption[]
  value: MapBlock
  picking?: boolean
  onChange: (value: MapBlock) => void
  onTogglePick?: () => void
}

export function BlockSelector({ label, options, value, picking, onChange, onTogglePick }: BlockSelectorProps) {
  const labelId = useId()
  const valueId = useId()
  const selected = options.find((option) => sameBlock(option, value)) ?? { ...value, label: value.id }
  return (
    <div className="grid min-w-0 gap-1">
      <span id={labelId} className="text-xs text-muted-foreground">{label}</span>
      <Combobox.Root<BlockOption>
        items={options}
        value={selected}
        isItemEqualToValue={sameBlock}
        itemToStringLabel={(option) => option.label}
        itemToStringValue={(option) => `${option.kind}:${option.id}`}
        onValueChange={(option) => {
          if (option) onChange({ kind: option.kind, id: option.id })
        }}
      >
        <InputGroup>
          <Combobox.Trigger
            aria-labelledby={`${labelId} ${valueId}`}
            className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-s-md px-1.5 text-left text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <BlockThumbnail block={selected} />
            <span id={valueId} className="flex-1 truncate">{selected.label}</span>
            <ChevronsUpDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          </Combobox.Trigger>
          {onTogglePick && <InputGroupAddon>
            <Button
              type="button"
              size="icon-xs"
              variant={picking ? "secondary" : "ghost"}
              aria-label={`从地图吸取${label}`}
              aria-pressed={picking}
              title={`从地图吸取${label}`}
              onClick={onTogglePick}
            >
              <Pipette aria-hidden />
            </Button>
          </InputGroupAddon>}
        </InputGroup>
        <Combobox.Portal>
          <Combobox.Positioner align="start" sideOffset={4} className="z-50">
            <Combobox.Popup className="w-[min(16rem,var(--available-width))] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md outline-none">
              <Combobox.Input
                aria-label={`搜索${label}`}
                placeholder="搜索方块"
                className="h-9 w-full border-b bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring"
              />
              <Combobox.Empty className="px-2.5 py-2 text-xs text-muted-foreground empty:hidden">无匹配方块</Combobox.Empty>
              <Combobox.List className="max-h-[min(14rem,calc(var(--available-height)_-_2.5rem))] overflow-y-auto p-1 empty:hidden">
                {(option: BlockOption) => (
                  <Combobox.Item key={`${option.kind}:${option.id}`} value={option} className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground">
                    <BlockThumbnail block={option} />
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    <Combobox.ItemIndicator><Check aria-hidden className="size-3.5" /></Combobox.ItemIndicator>
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </div>
  )
}
