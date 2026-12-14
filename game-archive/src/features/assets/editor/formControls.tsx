// editor/formControls.tsx — 素材表单共享控件：字段容器 / 数字输入 / 按钮组单选。
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="block space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
      {hint && <p className="block text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  disabled,
}: {
  value: number | undefined
  onChange: (value: number | undefined) => void
  min?: number
  max?: number
  step?: number | "any"
  disabled?: boolean
}) {
  return (
    <Input
      type="number"
      value={value ?? ""}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onChange={(event) => {
        const raw = event.target.value
        if (raw === "") return onChange(undefined)
        const parsed = Number(raw)
        if (Number.isFinite(parsed)) onChange(parsed)
      }}
      className="max-w-36"
    />
  )
}

export function ToggleGroup<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: string }[]
  value: T | undefined
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((option) => (
        <Button
          key={String(option.value)}
          type="button"
          size="sm"
          variant={option.value === value ? "default" : "outline"}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          aria-pressed={option.value === value}
        >
          {option.label}
        </Button>
      ))}
    </div>
  )
}
