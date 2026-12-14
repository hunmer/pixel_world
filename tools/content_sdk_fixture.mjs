// Original Tide Pool art and audio. Only the temporary publisher directory receives these bytes.
import { crc32, deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function word(n) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(n)
  return bytes
}

function chunk(tag, bytes) {
  const body = Buffer.concat([Buffer.from(tag), bytes])
  return Buffer.concat([word(bytes.length), body, word(crc32(body))])
}

function png(w, h, paint) {
  const rows = Buffer.alloc(h * (1 + 4 * w))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      rows.writeUInt32BE(paint(x, y), y * (1 + 4 * w) + 1 + x * 4)
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([word(w), word(h), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ])
}

function coast(sky, light, wave, deep) {
  return png(160, 90, (x, y) => {
    if (y < 34) {
      if ((x - 117) ** 2 + (y - 23) ** 2 < 81) return 0xffecafff
      if (y > 30 - 9 * Math.sin(x / 19) && x < 65) return deep
      return y < 29 ? sky : light
    }
    const crest = Math.floor(y + 1.6 * Math.sin(x / 9 + Math.floor(y / 6)))
    if (Math.abs(x - 117) < 14 + 4 * Math.sin(y) && crest % 4 === 0) return 0xffecafff
    if (crest % 8 === 1 && x % 33 < 19) return light
    return y > 66 + 5 * Math.sin(x / 7) ? deep : wave
  })
}

function bell() {
  const rate = 22050
  const wav = Buffer.alloc(44 + rate)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(rate, 40)
  for (let i = 0; i < rate / 2; i++) {
    const t = i / rate
    wav.writeInt16LE(7000 * Math.exp(-10 * t) * Math.sin(2 * Math.PI * 660 * t), 44 + 2 * i)
  }
  return wav
}

export function makeContent(dir, sunset = false) {
  mkdirSync(dir, { recursive: true })
  const put = (path, data) => writeFileSync(join(dir, path), data)
  put('sea.png', sunset ? coast(0xe68374ff, 0xffc58fff, 0x9d648fff, 0x543968ff)
    : coast(0x74cedfff, 0xd5fff1ff, 0x2e91adff, 0x195073ff))
  put('lagoon.png', coast(0x85dfcfff, 0xe9fbcfff, 0x2dbaa5ff, 0x165e6dff))
  const sprite = ['    kkkk    ', '   kyyyyk   ', '  kywwyyyk  ', '  kykkkkkk  ', '  kykbwwbk  ', '  kykkkkkk  ', '   kyyyyk   ', '  kkkkkkkk  ', ' kykyyykyyk ', '  kkkykkk   ', '   kykyk    ', '  kkk kkk   ']
  const colors = { k: 0x172943ff, y: 0xffac45ff, w: 0xfffce5ff, b: 0x42b9cfff }
  put('diver.png', png(96, 96, (x, y) => colors[sprite[y >> 3][x >> 3]] ?? 0))
  put('bell.wav', bell())
  put('items.json', JSON.stringify({ shell: 'Pearl shell' }))
  for (let i = 1; i <= 6; i++) put(`tide${i}.json`, JSON.stringify({ hour: i, height: i % 3 }))
}
