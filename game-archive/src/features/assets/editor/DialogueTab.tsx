// editor/DialogueTab.tsx — 角色档案【对话】页：NPC 气泡对话组（profile.dialogues）。
// 组 id 创建后稳定（改名只动 name，删除不换 id）；条件 level / map 可增删；
// 消息按顺序播放，逐条增删 / 上移下移排序；逐条消息选说话者——默认本人
// （senderId 空串），其余为角色素材 ID（运行时素材缺席则跳过该句）。
// 编辑全部走不可变 patchForm 写回（同 ProfilePanels 的 patchProfileEntry 语义），
// 保存由统一保存行拦截：validateProfileDialogues 挂在 validateProfile 内，
// 空文本 / 重复 id / 非法条件在保存时反馈 path，不会发出 PUT。
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import {
  DIALOGUE_CONDITION_LABELS,
  DIALOGUE_CONDITION_TYPES,
  MAX_DIALOGUE_CONDITIONS,
  MAX_DIALOGUE_GROUPS,
  MAX_DIALOGUE_MESSAGES,
  MAX_DIALOGUE_TEXT_CHARS,
  dialoguesToForm,
  validateAssetId,
  type AssetDialogue,
  type AssetDialogueCondition,
  type AssetDialogueMessage,
  type DialogueConditionType,
} from "../descriptor.mjs"
import type { AssetsController } from "../useAssets"
import { AddKeyRow } from "./ProfilePanels"

// radix Select 不允许空字符串 value：本人（senderId ""）用哨兵值承载
// （同 campaigns/DialogueEditor 的 NONE 手法）。
const SELF_SENDER = "__self__"

/** 不可变写回 form.profile.dialogues：空数组删键（语义同语音集合删空）。 */
function patchDialogues(controller: AssetsController, next: AssetDialogue[]) {
  const form = controller.form
  if (!form) return
  const profile = { ...(form.profile ?? {}) }
  if (next.length === 0) delete profile.dialogues
  else profile.dialogues = next
  controller.patchForm({ profile })
}

/** 新增对话组：校验 id（本素材内唯一）与条数上限，登记即占位；成功返回 null。 */
function addDialogueGroup(controller: AssetsController, key: string): string | null {
  const form = controller.form
  if (!form) return "未选择素材"
  const trimmed = key.trim()
  const idError = validateAssetId(trimmed)
  if (idError) return idError
  const groups = dialoguesToForm(form.profile?.dialogues)
  if (groups.some((group) => group.id === trimmed)) return `组 id "${trimmed}" 已存在`
  if (groups.length >= MAX_DIALOGUE_GROUPS) return `对话组最多 ${MAX_DIALOGUE_GROUPS} 组`
  // 登记即占位：首条消息空文本会被保存行拦截（messages 必须非空）。
  patchDialogues(controller, [
    ...groups,
    { id: trimmed, name: "", conditions: [], messages: [{ senderId: "", text: "" }] },
  ])
  return null
}

/** 单个对话组卡片：显示名（改名不换 id）、触发条件增删、消息增删排序。 */
function DialogueGroupCard({
  controller,
  groups,
  groupIndex,
  characterOptions,
}: {
  controller: AssetsController
  groups: AssetDialogue[]
  groupIndex: number
  characterOptions: { id: string; name: string }[]
}) {
  const { form } = controller
  if (!form) return null
  const group = groups[groupIndex]
  const patchGroup = (patch: Partial<AssetDialogue>) =>
    patchDialogues(
      controller,
      groups.map((candidate, index) => (index === groupIndex ? { ...candidate, ...patch } : candidate)),
    )
  const patchCondition = (conditionIndex: number, patch: Partial<AssetDialogueCondition>) =>
    patchGroup({
      conditions: group.conditions.map((condition, index) =>
        index === conditionIndex ? { ...condition, ...patch } : condition,
      ),
    })
  const patchMessage = (messageIndex: number, patch: Partial<AssetDialogueMessage>) =>
    patchGroup({
      messages: group.messages.map((message, index) => (index === messageIndex ? { ...message, ...patch } : message)),
    })
  const moveMessage = (messageIndex: number, delta: number) => {
    const target = messageIndex + delta
    if (target < 0 || target >= group.messages.length) return
    const messages = [...group.messages]
    const [moved] = messages.splice(messageIndex, 1)
    messages.splice(target, 0, moved)
    patchGroup({ messages })
  }
  const removeCondition = (conditionIndex: number) =>
    patchGroup({ conditions: group.conditions.filter((_, index) => index !== conditionIndex) })
  const removeMessage = (messageIndex: number) =>
    patchGroup({ messages: group.messages.filter((_, index) => index !== messageIndex) })
  return (
    <div className="rounded-lg border bg-background p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-xs font-medium text-muted-foreground">组</span>
          <code className="truncate text-xs">{group.id}</code>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-xs text-muted-foreground"
          onClick={() => patchDialogues(controller, groups.filter((_, index) => index !== groupIndex))}
        >
          删除组
        </Button>
      </div>
      <div className="mt-3 grid gap-1.5">
        <Label htmlFor={`dialogue-name-${group.id}`}>显示名（改名不影响 id）</Label>
        <Input
          id={`dialogue-name-${group.id}`}
          value={group.name}
          placeholder="如 招呼"
          className="h-8 text-xs"
          onChange={(event) => patchGroup({ name: event.target.value })}
        />
      </div>
      <div className="mt-3 grid gap-1.5">
        <Label>触发条件（全部满足才播放，留空不限）</Label>
        <p className="text-[10px] leading-tight text-muted-foreground">
          关卡 = 玩家最近一次成功出征的关卡 id（如 ch01）；地图 = 地图正文 id（章节 id，如
          test_town，非素材档案 UUID）。
        </p>
        {group.conditions.map((condition, conditionIndex) => (
          <div key={conditionIndex} className="flex items-center gap-2">
            <Select
              value={condition.type}
              onValueChange={(type) => patchCondition(conditionIndex, { type: type as DialogueConditionType })}
            >
              <SelectTrigger className="h-8 w-44 shrink-0 text-xs" aria-label={`条件类型 ${group.id}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DIALOGUE_CONDITION_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {DIALOGUE_CONDITION_LABELS[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              value={condition.value}
              placeholder={condition.type === "level" ? "关卡 id，如 ch01" : "地图正文 id，如 test_town"}
              className="h-8 text-xs"
              onChange={(event) => patchCondition(conditionIndex, { value: event.target.value })}
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 shrink-0 px-2 text-xs text-muted-foreground"
              onClick={() => removeCondition(conditionIndex)}
            >
              删除
            </Button>
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            disabled={group.conditions.length >= MAX_DIALOGUE_CONDITIONS}
            onClick={() => patchGroup({ conditions: [...group.conditions, { type: "level", value: "" }] })}
          >
            添加条件
          </Button>
        </div>
      </div>
      <div className="mt-3 grid gap-1.5">
        <Label>消息（按顺序播放，最多 {MAX_DIALOGUE_MESSAGES} 条）</Label>
        <div className="space-y-2">
          {group.messages.map((message, messageIndex) => (
            <div key={messageIndex} className="space-y-1.5 rounded-md border bg-muted/20 p-2">
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-[10px] text-muted-foreground">#{messageIndex + 1}</span>
                <Select
                  value={message.senderId === "" ? SELF_SENDER : message.senderId}
                  onValueChange={(sender) => patchMessage(messageIndex, { senderId: sender === SELF_SENDER ? "" : sender })}
                >
                  <SelectTrigger className="h-8 w-48 shrink-0 text-xs" aria-label={`消息 ${messageIndex + 1} 说话者`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={SELF_SENDER}>本人（{form.name}）</SelectItem>
                    {characterOptions.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.name} · {option.id}
                      </SelectItem>
                    ))}
                    {message.senderId !== "" &&
                      !characterOptions.some((option) => option.id === message.senderId) && (
                        <SelectItem value={message.senderId}>{message.senderId}（列表未加载）</SelectItem>
                      )}
                  </SelectContent>
                </Select>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs text-muted-foreground"
                    disabled={messageIndex === 0}
                    onClick={() => moveMessage(messageIndex, -1)}
                  >
                    上移
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs text-muted-foreground"
                    disabled={messageIndex === group.messages.length - 1}
                    onClick={() => moveMessage(messageIndex, 1)}
                  >
                    下移
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs text-muted-foreground"
                    onClick={() => removeMessage(messageIndex)}
                  >
                    删除
                  </Button>
                </div>
              </div>
              <Textarea
                value={message.text}
                placeholder="台词文本（空文本无法保存）"
                className="min-h-16 text-xs"
                maxLength={MAX_DIALOGUE_TEXT_CHARS}
                onChange={(event) => patchMessage(messageIndex, { text: event.target.value })}
              />
            </div>
          ))}
        </div>
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            disabled={group.messages.length >= MAX_DIALOGUE_MESSAGES}
            onClick={() => patchGroup({ messages: [...group.messages, { senderId: "", text: "" }] })}
          >
            添加消息
          </Button>
        </div>
      </div>
    </div>
  )
}

/** 【对话】页：角色 NPC 气泡对话组（profile.dialogues）。 */
export function DialogueTab({ controller }: { controller: AssetsController }) {
  const { form, assets } = controller
  if (!form) return null
  const groups = dialoguesToForm(form.profile?.dialogues)
  // 说话者候选：已加载素材列表中的其他角色（列表被 kind 过滤或单素材模式时
  // 仅显示现值选项，不阻塞编辑）。
  const characterOptions = (assets ?? [])
    .filter((asset) => asset.kind === "character" && asset.id !== form.id)
    .map((asset) => ({
      id: asset.id,
      name: typeof asset.name === "string" && asset.name !== "" ? asset.name : asset.id,
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-background p-4">
        <h4 className="text-sm font-semibold">对话组</h4>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          NPC 气泡对话：组 id 本素材内唯一（创建后稳定，改名 / 删除不换 id）；
          条件全部满足才播放，留空不限——关卡条件 = 玩家最近一次成功出征的关卡 id，
          地图条件 = 地图正文 id（章节 id，非素材档案 UUID）；消息按顺序播放，
          说话者默认本人（senderId 空串），选其他角色素材时运行时素材缺席则跳过该句。
          最多 {MAX_DIALOGUE_GROUPS} 组。
        </p>
        <div className="mt-3">
          <AddKeyRow label="添加对话组" placeholder="如 welcome" onAdd={(key) => addDialogueGroup(controller, key)} />
        </div>
      </div>
      {groups.map((group, groupIndex) => (
        <DialogueGroupCard
          key={group.id}
          controller={controller}
          groups={groups}
          groupIndex={groupIndex}
          characterOptions={characterOptions}
        />
      ))}
    </div>
  )
}
