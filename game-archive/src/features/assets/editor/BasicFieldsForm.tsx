// editor/BasicFieldsForm.tsx — 「基本」页内容：稳定 ID / 名称 / 来源 / 标签（所有 kind 共有）。
import { Input } from "@/components/ui/input"
import { PURE_DESCRIPTOR_KINDS } from "../descriptor.mjs"
import { Field } from "./formControls"
import type { AssetsController } from "../useAssets"

export function BasicFieldsForm({ controller }: { controller: AssetsController }) {
  const { form, patchForm } = controller
  if (!form) return null
  // 纯描述符素材（特效/技能）无来源图：不渲染来源输入（image 必须保持留空）。
  const isPure = PURE_DESCRIPTOR_KINDS.includes(form.kind)
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="稳定 ID（创建后不可修改）">
        <Input value={form.id} readOnly className="max-w-full font-mono text-xs" />
      </Field>
      <Field label="名称">
        <Input value={form.name} onChange={(event) => patchForm({ name: event.target.value })} />
      </Field>
      {!isPure && (
        <Field label={form.kind === "bgm" ? "内置曲目路径（只读）" : "来源（URL 或文件名）"}>
          <Input value={form.image} readOnly={form.kind === "bgm"} onChange={(event) => patchForm({ image: event.target.value })} />
        </Field>
      )}
      <Field label="标签（逗号分隔）">
        <Input
          value={(form.tags ?? []).join(", ")}
          onChange={(event) =>
            patchForm({
              tags: event.target.value
                .split(",")
                .map((tag) => tag.trim())
                .filter((tag) => tag !== ""),
            })
          }
        />
      </Field>
    </div>
  )
}
