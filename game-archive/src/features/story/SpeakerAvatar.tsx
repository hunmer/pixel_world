// SpeakerAvatar.tsx — 台词说话人头像（ChapterDetailDialog 台词行左侧）。
// 数据源：章节 JSON speakers.<id>.portrait 是 Godot res:// 路径
// （res://assets/characters/busts/<id>.png）；内置档案媒体库镜像了同一素材树
// （game_data/projects/<固定档案>/content/characters/busts，16 张 LibTV 半身立绘，
// 均列入 media_manifest.json 白名单），因此 res://assets/<rest> 直接映射为内置媒体
// 相对路径，走 /media/thumbnail 512 缩略图端点（服务端纯 JS PNG 解码、内容寻址
// 缓存、immutable 头）。portrait 为空 / 前缀不匹配 / 立绘缺失（404）→ 说话人
// 配色的首字符圆标（与人名同色系，颜色来自章节 JSON 的 speakers.<id>.color）。
import { useState } from "react"
import { builtinMediaThumbnailUrl } from "@/features/assets/mediaApi.mjs"
import { cn } from "@/lib/utils"

/** 与内置档案播种、Godot 工作室入口共用的固定档案 ID（同 maps/unitPortraits）。 */
export const BUILTIN_PROJECT_ID = "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"

const PORTRAIT_PREFIX = "res://assets/"
const MEDIA_PATH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_\-./]*\.(?:png|webp|jpe?g)$/i
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

/** res://assets/<rest> → 内置媒体库相对路径；其余（空 / 非法字符 / 其它前缀）无头像。
 *  端点本身是 manifest 白名单 + 根目录边界双保险，这里只做前置剔除，避免明显无效请求。 */
export function portraitMediaPath(portrait: string | null | undefined): string | null {
  const trimmed = portrait?.trim()
  if (!trimmed?.startsWith(PORTRAIT_PREFIX)) return null
  const rest = trimmed.slice(PORTRAIT_PREFIX.length)
  return MEDIA_PATH_PATTERN.test(rest) ? rest : null
}

/** 首字符：去掉角色名的包裹括号（如「[上任圣座]」→「上」）；空则退回说话人 id。 */
function initialOf(name: string, speakerId: string): string {
  const stripped = name.replace(/^[\s[【（(]+/, "").replace(/[\s\]】）)]+$/, "").trim()
  return (stripped || speakerId).charAt(0) || "?"
}

export function SpeakerAvatar({
  speakerId,
  name,
  color,
  portrait,
  title,
  className,
}: {
  speakerId: string
  name: string
  color: string | null
  portrait: string | null
  /** 鼠标悬停提示（与台词人名列共用：角色头衔或说话人 id）。 */
  title?: string
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  const mediaPath = portraitMediaPath(portrait)
  const src = mediaPath ? builtinMediaThumbnailUrl(BUILTIN_PROJECT_ID, mediaPath) : null
  // 立绘加载失败后回退首字符圆标；换说话人（跨章节）时 key 由调用方控制重挂载。
  const showImage = src !== null && !failed
  const tint = color && HEX_COLOR_PATTERN.test(color) ? color : null
  return (
    // 装饰性头像：语义由人名文本承担（aria-hidden），title 只服务鼠标悬停。
    <span
      aria-hidden
      title={title}
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-full border border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-500 dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-slate-400",
        className,
      )}
      style={tint ? { borderColor: `${tint}80`, backgroundColor: `${tint}1a` } : undefined}
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="absolute inset-0 size-full object-cover object-top"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="max-w-full truncate px-0.5" style={tint ? { color: tint } : undefined}>
          {initialOf(name, speakerId)}
        </span>
      )}
    </span>
  )
}
