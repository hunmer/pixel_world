// useAudioPreview.ts — 列表视图音频试听：整页共用一个隐藏 <audio> 元素复用播放，
// 卡片播放按钮切换；播放态由元素事件驱动，项目/目录/视图切换时暂停旧播放。
import { useEffect, useRef, useState } from "react"
import type { ReactEventHandler } from "react"
import type { ResourceFileNode } from "../resourceApi.mjs"

export function useAudioPreview(projectId: string, path: string | undefined, listView: boolean) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playingUrl, setPlayingUrl] = useState<string | null>(null)
  const [playbackError, setPlaybackError] = useState("")

  // projectId / 目录 / 视图切换时停掉旧播放（清理函数读挂载时的元素）。
  useEffect(() => {
    const audio = audioRef.current
    return () => audio?.pause()
  }, [projectId, path, listView])

  function toggleAudioPreview(file: ResourceFileNode, src: string) {
    const audio = audioRef.current
    if (!audio) return
    setPlaybackError("")
    if (audio.getAttribute("src") === src && !audio.paused) {
      audio.pause()
      return
    }
    if (audio.getAttribute("src") !== src) audio.src = src
    void audio.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return
      if (audio.getAttribute("src") === src) setPlaybackError(`无法播放 ${file.name}`)
    })
  }

  /** <audio> 元素事件接线：onPlay 记当前源，暂停/播完/出错三个事件都清空播放态。 */
  const handlePlay: ReactEventHandler<HTMLAudioElement> = (event) => {
    setPlayingUrl(event.currentTarget.getAttribute("src"))
  }
  const handleStop = () => setPlayingUrl(null)

  return { audioRef, playingUrl, playbackError, toggleAudioPreview, handlePlay, handleStop }
}
