import { useEffect, useRef, useState } from "react"
import { Music } from "lucide-react"
import { AudioWaveform } from "../AudioWaveform"
import { fetchResourceWaveform } from "../resourceApi.mjs"

export function ResourceAudioThumbnail({ projectId, path, sha256 }: {
  projectId: string
  path: string
  sha256?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [peaks, setPeaks] = useState<number[]>([])

  useEffect(() => {
    const target = ref.current
    if (!target) return
    const controller = new AbortController()
    // 只为进入视口附近的卡片加载波形，避免在大目录中同时解码全部音频。
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      fetchResourceWaveform(projectId, path, sha256, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setPeaks(data.peaks)
        })
        .catch(() => {})
    }, { rootMargin: "150px" })
    observer.observe(target)
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [projectId, path, sha256])

  return (
    <div ref={ref} className="grid size-full place-items-center overflow-hidden px-1">
      {peaks.length ? <AudioWaveform peaks={peaks} /> : <Music className="size-5 text-muted-foreground" aria-hidden />}
    </div>
  )
}
