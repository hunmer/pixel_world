// thumbnails.test.mjs — 缩略图核心的针对性测试：
// PNG 编解码往返（RGBA/灰度/索引/tRNS/16 位）、箱式平均下采样（预乘 alpha）、
// 阈值跳过、缓存寻址与幂等、坏字节回退不抛错。
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { deflateSync } from "node:zlib"
import {
	THUMBNAIL_MAX_SIDE,
	decodePngToRgba,
	downscaleRgba,
	encodeRgbaPng,
	ensureThumbnail,
	pngChunk,
	readThumbnailBytes,
	thumbnailPath,
} from "./thumbnails.mjs"

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** 纯色 RGBA 图。 */
function solidImage(width, height, [r, g, b, a] = [200, 40, 90, 255]) {
	const rgba = Buffer.alloc(width * height * 4)
	for (let i = 0; i < width * height; i += 1) {
		rgba[i * 4] = r
		rgba[i * 4 + 1] = g
		rgba[i * 4 + 2] = b
		rgba[i * 4 + 3] = a
	}
	return rgba
}

function sha256(bytes) {
	return createHash("sha256").update(bytes).digest("hex")
}

function buildPng(ihdr, extraChunks, scanlines) {
	return Buffer.concat([
		PNG_SIGNATURE,
		pngChunk("IHDR", ihdr),
		...extraChunks.map(([type, data]) => pngChunk(type, data)),
		pngChunk("IDAT", deflateSync(scanlines)),
		pngChunk("IEND", Buffer.alloc(0)),
	])
}

function ihdrFor(width, height, bitDepth, colorType) {
	const ihdr = Buffer.alloc(13)
	ihdr.writeUInt32BE(width, 0)
	ihdr.writeUInt32BE(height, 4)
	ihdr[8] = bitDepth
	ihdr[9] = colorType
	return ihdr
}

test("编码 → 解码往返：RGBA 像素逐字节还原", () => {
	const width = 37
	const height = 23
	const rgba = Buffer.alloc(width * height * 4)
	for (let i = 0; i < width * height; i += 1) {
		rgba[i * 4] = (i * 7) % 256
		rgba[i * 4 + 1] = (i * 13) % 256
		rgba[i * 4 + 2] = (i * 29) % 256
		rgba[i * 4 + 3] = (i * 11) % 256
	}
	const png = encodeRgbaPng(width, height, rgba)
	assert.ok(png.subarray(0, 8).equals(PNG_SIGNATURE), "签名缺失")
	const decoded = decodePngToRgba(png)
	assert.equal(decoded.width, width)
	assert.equal(decoded.height, height)
	assert.deepEqual(decoded.rgba, rgba)
})

test("解码 8 位灰度 + tRNS：透明 key 命中", () => {
	const scanlines = Buffer.from([0, 10, 200, 0, 200, 10])
	const trns = Buffer.alloc(2)
	trns.writeUInt16BE(10, 0)
	const png = buildPng(ihdrFor(2, 2, 8, 0), [["tRNS", trns]], scanlines)
	const decoded = decodePngToRgba(png)
	assert.equal(decoded.rgba[0], 10)
	assert.equal(decoded.rgba[3], 0, "灰度 10 应透明")
	assert.equal(decoded.rgba[4], 200)
	assert.equal(decoded.rgba[7], 255, "灰度 200 不应透明")
})

test("解码索引色（bitDepth 8）+ 调色板 + tRNS", () => {
	const scanlines = Buffer.from([0, 0, 1, 2]) // filter 0 + 索引 0,1,2
	const palette = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255]) // 红绿蓝
	const trns = Buffer.from([255, 128, 0]) // 索引 2 全透明
	const png = buildPng(ihdrFor(3, 1, 8, 3), [["PLTE", palette], ["tRNS", trns]], scanlines)
	const decoded = decodePngToRgba(png)
	assert.deepEqual([...decoded.rgba.subarray(0, 4)], [255, 0, 0, 255])
	assert.deepEqual([...decoded.rgba.subarray(4, 8)], [0, 255, 0, 128])
	assert.deepEqual([...decoded.rgba.subarray(8, 12)], [0, 0, 255, 0])
})

test("解码 16 位 RGBA：取高 8 位", () => {
	// 1×1：R=0x1234 → 0x12，G=0x5678，B=0x9abc，A=0xab00 → 0xab。
	const sample = Buffer.alloc(8)
	sample.writeUInt16BE(0x1234, 0)
	sample.writeUInt16BE(0x5678, 2)
	sample.writeUInt16BE(0x9abc, 4)
	sample.writeUInt16BE(0xab00, 6)
	const png = buildPng(ihdrFor(1, 1, 16, 6), [], Buffer.concat([Buffer.from([0]), sample]))
	const decoded = decodePngToRgba(png)
	assert.deepEqual([...decoded.rgba], [0x12, 0x56, 0x9a, 0xab])
})

test("解码拒绝：坏签名 / interlace / 截断", () => {
	assert.throws(() => decodePngToRgba(Buffer.from("not a png at all")))
	const png = buildPng(ihdrFor(2, 2, 8, 6), [], Buffer.alloc(0))
	const ihdr = png.subarray(8, 8 + 4 + 13)
	assert.equal(ihdr[12], 0)
	// 直接手拼 interlaced 头。
	const interlaced = Buffer.concat([
		PNG_SIGNATURE,
		pngChunk("IHDR", (() => {
			const header = ihdrFor(2, 2, 8, 6)
			header[12] = 1
			return header
		})()),
		pngChunk("IEND", Buffer.alloc(0)),
	])
	assert.throws(() => decodePngToRgba(interlaced), /interlace/)
	const truncated = encodeRgbaPng(4, 4, solidImage(4, 4)).subarray(0, 30)
	assert.throws(() => decodePngToRgba(truncated))
})

test("下采样：纯色图保持纯色，半透明混合取预乘均值", () => {
	const source = solidImage(64, 64, [100, 150, 200, 255])
	const scaled = downscaleRgba(source, 64, 64, 32)
	assert.equal(scaled.width, 32)
	assert.equal(scaled.height, 32)
	assert.equal(scaled.rgba[0], 100)
	assert.equal(scaled.rgba[3], 255)
	// 不超阈值：原样返回同一缓冲。
	const same = downscaleRgba(source, 64, 64, THUMBNAIL_MAX_SIDE)
	assert.equal(same.rgba, source, "不超阈值不应拷贝")

	// 半透明混合：一半不透明红 + 一半全透明 → 平均 alpha=128，颜色不拖黑（预乘）。
	const mixed = Buffer.alloc(2 * 2 * 4)
	mixed[0] = 255; mixed[3] = 255 // (0,0) 红 不透明
	mixed[8] = 0; mixed[11] = 0 // (1,0) 透明
	mixed[4] = 255; mixed[7] = 255 // (0,1)
	mixed[12] = 0; mixed[15] = 0 // (1,1)
	const merged = downscaleRgba(mixed, 2, 2, 1)
	assert.equal(merged.width, 1)
	assert.equal(merged.height, 1)
	assert.equal(merged.rgba[3], 128)
	assert.equal(merged.rgba[0], 255, "预乘 alpha 下红色不应被透明像素拖黑")
})

test("ensureThumbnail：超阈值生成 512 PNG，缓存幂等；小图与坏字节跳过", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-thumbs-"))
	try {
		const big = encodeRgbaPng(1024, 768, solidImage(1024, 768))
		const digest = sha256(big)
		const first = ensureThumbnail(directory, digest, big)
		assert.equal(first.status, "generated")
		assert.equal(first.width, 512)
		assert.equal(first.height, 384)
		const cached = readThumbnailBytes(directory, digest)
		assert.ok(cached, "缓存应存在")
		const decoded = decodePngToRgba(cached)
		assert.equal(decoded.width, 512)
		assert.equal(decoded.height, 384)
		assert.equal(decoded.rgba[0], 200, "纯色缩放应保持颜色")
		// 幂等：第二次调用命中 exists，不再生成。
		const second = ensureThumbnail(directory, digest, big)
		assert.equal(second.status, "exists")
		// 缓存路径符合内容寻址布局。
		assert.equal(thumbnailPath(directory, digest), join(directory, "thumbs", digest.slice(0, 2), `${digest}.png`))
		assert.ok(existsSync(thumbnailPath(directory, digest)))

		// 小图：不生成。
		const small = encodeRgbaPng(300, 200, solidImage(300, 200))
		const smallResult = ensureThumbnail(directory, sha256(small), small)
		assert.equal(smallResult.status, "skipped")
		assert.equal(smallResult.reason, "within-limit")

		// 非 PNG：不生成不抛错。
		const webpish = Buffer.from("RIFF0000WEBPVP8 something")
		assert.equal(ensureThumbnail(directory, sha256(webpish), webpish).reason, "not-png")

		// 坏 PNG：failed 而非抛错。
		const broken = ensureThumbnail(directory, "a".repeat(64), Buffer.concat([PNG_SIGNATURE, Buffer.from([1, 2, 3])]))
		assert.equal(broken.status, "failed")

		// 非法 sha256：抛错由 thumbnailPath 把关，ensureThumbnail 捕获为 failed。
		assert.equal(ensureThumbnail(directory, "zz", big).status, "failed")
	} finally {
		await rm(directory, { force: true, recursive: true })
	}
})
