// 动画占满 [0, frameCount / fps)，标记停在帧的起点。
export function snapFrame(ratio, count) {
  return Math.max(0, Math.min(count - 1, Math.round(ratio * count)))
}

// 合并各声道的绝对峰值，避免反相立体声相互抵消。
export function waveformPeaks(channels, bins = 256) {
  const length = channels[0].length
  const count = Math.min(length, bins)
  const peaks = Array(count).fill(0)
  for (const samples of channels) {
    for (let i = 0; i < length; i++) {
      const index = Math.floor(i * count / length)
      peaks[index] = Math.max(peaks[index], Math.abs(samples[i]))
    }
  }
  const max = Math.max(0.001, ...peaks)
  return peaks.map(value => value / max)
}

// 输入已按帧排序，相邻标记过近时错开到下一行。
export function markerRows(events, count, width) {
  const ends = []
  return events.map(({ frame }) => {
    const x = frame * width / count
    const free = ends.findIndex(end => end <= x)
    const row = free === -1 ? ends.length : free
    ends[row] = x + 48
    return row
  })
}
