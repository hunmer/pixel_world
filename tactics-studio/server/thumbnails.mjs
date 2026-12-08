// thumbnails.mjs — 素材缩略图核心（零依赖，纯 Node 内置）。
// 职责：PNG 解码 → 箱式平均下采样 → PNG 编码 → 内容寻址缓存（assets/thumbs/<xx>/<sha256>.png）。
// 只服务 PNG 的缩略图生成；JPEG/WebP/GIF 与小尺寸图一律回退原图字节（调用方决定回退方式）。
// 任何失败都不抛出到入库路径：ensureThumbnail 永远返回状态对象。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { deflateSync, inflateSync } from "node:zlib"

/** 缩略图最长边（像素）。原图最长边不超过它则不生成缩略图。 */
export const THUMBNAIL_MAX_SIDE = 512

/** 解码像素数上限：超过即放弃（防解压炸弹），回退原图。 */
const MAX_DECODE_PIXELS = 64 * 1024 * 1024

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = new Int32Array(256)
for (let n = 0; n < 256; n += 1) {
	let c = n
	for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
	CRC_TABLE[n] = c
}

function crc32(bytes) {
	let c = 0xffffffff
	for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
	return (c ^ 0xffffffff) >>> 0
}

/** 拼一个 PNG chunk（长度 + 类型 + 数据 + CRC）。测试也用它手工构造调色板 PNG。 */
export function pngChunk(type, data) {
	const header = Buffer.alloc(8)
	header.writeUInt32BE(data.length, 0)
	header.write(type, 4, "ascii")
	const crc = Buffer.alloc(4)
	crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 0)
	return Buffer.concat([header, data, crc])
}

/**
 * 把 RGBA8 像素编码成 PNG（colorType 6、filter 0、deflate 压缩）。
 * 测试用它生成真 PNG 字节流。
 */
export function encodeRgbaPng(width, height, rgba) {
	if (width <= 0 || height <= 0) throw new Error("尺寸必须为正数。")
	if (rgba.length < width * height * 4) throw new Error("像素缓冲不完整。")
	const stride = width * 4
	const raw = Buffer.alloc((stride + 1) * height)
	for (let y = 0; y < height; y += 1) {
		raw[y * (stride + 1)] = 0
		rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
	}
	const ihdr = Buffer.alloc(13)
	ihdr.writeUInt32BE(width, 0)
	ihdr.writeUInt32BE(height, 4)
	ihdr[8] = 8 // bitDepth
	ihdr[9] = 6 // colorType: RGBA
	ihdr[10] = 0 // compression
	ihdr[11] = 0 // filter
	ihdr[12] = 0 // interlace
	return Buffer.concat([
		PNG_SIGNATURE,
		pngChunk("IHDR", ihdr),
		pngChunk("IDAT", deflateSync(raw, { level: 9 })),
		pngChunk("IEND", Buffer.alloc(0)),
	])
}

const COLOR_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
const ALLOWED_DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }

/**
 * 解码 PNG 为 RGBA8（colorType 0/2/3/4/6、bitDepth 1/2/4/8/16、tRNS、非 interlace）。
 * 16 位样本取高 8 位（缩略图场景不需要全精度）。解码失败抛 Error，由调用方回退。
 */
export function decodePngToRgba(bytes) {
	const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
	if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
		throw new Error("不是 PNG 字节流（签名不匹配）。")
	}
	let offset = 8
	let ihdr = null
	let palette = null
	let transparency = null
	const idat = []
	while (offset + 8 <= buffer.length) {
		const length = buffer.readUInt32BE(offset)
		const type = buffer.toString("latin1", offset + 4, offset + 8)
		const data = buffer.subarray(offset + 8, offset + 8 + length)
		if (data.length !== length) throw new Error("PNG chunk 数据截断。")
		if (type === "IHDR") ihdr = data
		else if (type === "PLTE") palette = data
		else if (type === "tRNS") transparency = data
		else if (type === "IDAT") idat.push(data)
		else if (type === "IEND") break
		offset += 12 + length
	}
	if (!ihdr || ihdr.length < 13) throw new Error("PNG 缺少 IHDR。")
	const width = ihdr.readUInt32BE(0)
	const height = ihdr.readUInt32BE(4)
	const bitDepth = ihdr[8]
	const colorType = ihdr[9]
	const interlace = ihdr[12]
	if (width === 0 || height === 0) throw new Error("PNG 尺寸为 0。")
	if (width * height > MAX_DECODE_PIXELS) throw new Error("PNG 像素数超出解码上限。")
	if (interlace !== 0) throw new Error("不支持 interlaced PNG。")
	if (idat.length === 0) throw new Error("PNG 缺少 IDAT。")
	const channels = COLOR_CHANNELS[colorType]
	if (!channels || !ALLOWED_DEPTHS[colorType].includes(bitDepth)) {
		throw new Error(`不支持的 PNG 像素格式（colorType=${colorType} bitDepth=${bitDepth}）。`)
	}
	if (colorType === 3 && (!palette || palette.length === 0 || palette.length % 3 !== 0)) {
		throw new Error("索引色 PNG 缺少合法 PLTE。")
	}

	const inflated = inflateSync(Buffer.concat(idat))
	const bytesPerLine = Math.ceil((width * channels * bitDepth) / 8)
	const filterUnit = Math.max(1, Math.floor((channels * bitDepth) / 8))
	const stride = bytesPerLine + 1
	if (inflated.length < stride * height) throw new Error("PNG 像素数据不完整。")

	// 反滤波（原地展开）。注意必须基于已还原的前一行/前一字节。
	for (let y = 0; y < height; y += 1) {
		const rowStart = y * stride + 1
		const filter = inflated[y * stride]
		const prevStart = rowStart - stride
		for (let x = 0; x < bytesPerLine; x += 1) {
			const left = x >= filterUnit ? inflated[rowStart + x - filterUnit] : 0
			const up = y > 0 ? inflated[prevStart + x] : 0
			const upLeft = y > 0 && x >= filterUnit ? inflated[prevStart + x - filterUnit] : 0
			let value = inflated[rowStart + x]
			if (filter === 1) value = (value + left) & 0xff
			else if (filter === 2) value = (value + up) & 0xff
			else if (filter === 3) value = (value + Math.floor((left + up) / 2)) & 0xff
			else if (filter === 4) {
				const p = left + up - upLeft
				const pa = Math.abs(p - left)
				const pb = Math.abs(p - up)
				const pc = Math.abs(p - upLeft)
				const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
				value = (value + predictor) & 0xff
			} else if (filter > 4) throw new Error(`未知 PNG 滤波类型 ${filter}。`)
			inflated[rowStart + x] = value
		}
	}

	// 按行读取任意位深样本。
	const mask = (1 << bitDepth) - 1
	const sample = (y, index) => {
		const base = y * stride + 1
		if (bitDepth === 8) return inflated[base + index]
		if (bitDepth === 16) return inflated.readUInt16BE(base + index * 2)
		const bitPosition = index * bitDepth
		const byte = inflated[base + (bitPosition >> 3)]
		return (byte >> (8 - bitDepth - (bitPosition & 7))) & mask
	}

	const grayScale = bitDepth < 8 ? 255 / mask : null
	const rgba = Buffer.alloc(width * height * 4)
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const out = (y * width + x) * 4
			if (colorType === 0) {
				const value = sample(y, x)
				const level = bitDepth === 16 ? value >> 8 : bitDepth === 8 ? value : Math.round(value * grayScale)
				rgba[out] = level
				rgba[out + 1] = level
				rgba[out + 2] = level
				rgba[out + 3] = 255
				if (transparency && transparency.length >= 2 && transparency.readUInt16BE(0) === value) rgba[out + 3] = 0
			} else if (colorType === 2) {
				const shift = bitDepth === 16 ? 8 : 0
				const r = sample(y, x * 3)
				const g = sample(y, x * 3 + 1)
				const b = sample(y, x * 3 + 2)
				rgba[out] = r >> shift
				rgba[out + 1] = g >> shift
				rgba[out + 2] = b >> shift
				rgba[out + 3] = 255
				if (
					transparency &&
					transparency.length >= 6 &&
					transparency.readUInt16BE(0) === r &&
					transparency.readUInt16BE(2) === g &&
					transparency.readUInt16BE(4) === b
				) {
					rgba[out + 3] = 0
				}
			} else if (colorType === 3) {
				const index = sample(y, x)
				if (index * 3 + 2 >= palette.length) throw new Error("调色板索引越界。")
				rgba[out] = palette[index * 3]
				rgba[out + 1] = palette[index * 3 + 1]
				rgba[out + 2] = palette[index * 3 + 2]
				if (transparency && index < transparency.length) rgba[out + 3] = transparency[index]
			} else if (colorType === 4) {
				const shift = bitDepth === 16 ? 8 : 0
				const level = sample(y, x * 2) >> shift
				rgba[out] = level
				rgba[out + 1] = level
				rgba[out + 2] = level
				rgba[out + 3] = sample(y, x * 2 + 1) >> shift
			} else {
				const shift = bitDepth === 16 ? 8 : 0
				rgba[out] = sample(y, x * 4) >> shift
				rgba[out + 1] = sample(y, x * 4 + 1) >> shift
				rgba[out + 2] = sample(y, x * 4 + 2) >> shift
				rgba[out + 3] = sample(y, x * 4 + 3) >> shift
			}
		}
	}
	return { width, height, rgba }
}

/**
 * 箱式平均下采样（预乘 alpha，避免半透明像素拖色）。最长边不超 maxSide 时不拷贝直接原样返回。
 */
export function downscaleRgba(source, width, height, maxSide) {
	const side = Math.max(width, height)
	if (side <= maxSide) return { width, height, rgba: source }
	const scale = maxSide / side
	const targetWidth = Math.max(1, Math.round(width * scale))
	const targetHeight = Math.max(1, Math.round(height * scale))
	const out = Buffer.alloc(targetWidth * targetHeight * 4)
	for (let ty = 0; ty < targetHeight; ty += 1) {
		const y0 = Math.floor((ty * height) / targetHeight)
		let y1 = Math.floor(((ty + 1) * height) / targetHeight)
		if (y1 <= y0) y1 = y0 + 1
		if (y1 > height) y1 = height
		for (let tx = 0; tx < targetWidth; tx += 1) {
			const x0 = Math.floor((tx * width) / targetWidth)
			let x1 = Math.floor(((tx + 1) * width) / targetWidth)
			if (x1 <= x0) x1 = x0 + 1
			if (x1 > width) x1 = width
			let accA = 0
			let accR = 0
			let accG = 0
			let accB = 0
			let count = 0
			for (let y = y0; y < y1; y += 1) {
				for (let x = x0; x < x1; x += 1) {
					const i = (y * width + x) * 4
					const a = source[i + 3] / 255
					accA += source[i + 3]
					accR += source[i] * a
					accG += source[i + 1] * a
					accB += source[i + 2] * a
					count += 1
				}
			}
			const o = (ty * targetWidth + tx) * 4
			const alpha = accA / count
			out[o + 3] = Math.round(Math.min(255, alpha))
			if (alpha > 0) {
				out[o] = Math.round((accR / count) * (255 / alpha))
				out[o + 1] = Math.round((accG / count) * (255 / alpha))
				out[o + 2] = Math.round((accB / count) * (255 / alpha))
			}
		}
	}
	return { width: targetWidth, height: targetHeight, rgba: out }
}

/** 缩略图缓存路径：assets/thumbs/<sha256 前 2 位>/<sha256>.png（内容寻址，一次生成永久命中）。 */
export function thumbnailPath(assetsRoot, sha256) {
	if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("非法 sha256。")
	return join(assetsRoot, "thumbs", sha256.slice(0, 2), `${sha256}.png`)
}

/** 读缓存。无缓存或读失败返回 null（调用方走惰性生成或回退原图）。 */
export function readThumbnailBytes(assetsRoot, sha256) {
	try {
		const path = thumbnailPath(assetsRoot, sha256)
		return existsSync(path) ? readFileSync(path) : null
	} catch {
		return null
	}
}

/**
 * 为入库字节生成缩略图（幂等）。永不抛错：失败返回 { status: "failed", reason }，
 * 入库路径与读端点都据此回退原图，不阻塞主流程。
 */
export function ensureThumbnail(assetsRoot, sha256, bytes) {
	try {
		const target = thumbnailPath(assetsRoot, sha256)
		if (existsSync(target)) return { status: "exists", path: target }
		if (!Buffer.isBuffer(bytes) || bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
			return { status: "skipped", reason: "not-png" }
		}
		const decoded = decodePngToRgba(bytes)
		if (Math.max(decoded.width, decoded.height) <= THUMBNAIL_MAX_SIDE) {
			return { status: "skipped", reason: "within-limit", width: decoded.width, height: decoded.height }
		}
		const scaled = downscaleRgba(decoded.rgba, decoded.width, decoded.height, THUMBNAIL_MAX_SIDE)
		const encoded = encodeRgbaPng(scaled.width, scaled.height, scaled.rgba)
		mkdirSync(dirname(target), { recursive: true })
		const temporary = `${target}.${process.pid}.${Date.now()}.tmp`
		writeFileSync(temporary, encoded)
		renameSync(temporary, target)
		return {
			status: "generated",
			path: target,
			width: scaled.width,
			height: scaled.height,
			sourceWidth: decoded.width,
			sourceHeight: decoded.height,
		}
	} catch (error) {
		return { status: "failed", reason: String(error?.message ?? error) }
	}
}
