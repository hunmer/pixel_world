// assets.test.mjs — P3 素材档案针对性测试：
// 成功建档/上传/读回、跨项目同 ID 隔离、替换保持 ID、缺四向与坏请求可定位字段、
// 坏引用可定位字段、character 帧格、与既有地图 API 共存。
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { access, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { createApp } from "./app.mjs"
import { collectReferencedAssetIds } from "./assets.mjs"
import { decodePngToRgba, encodeRgbaPng } from "./thumbnails.mjs"

async function fileExists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** 纯色 RGBA 像素缓冲（配合 encodeRgbaPng 生成真 PNG）。 */
function solidRgba(width, height, [r, g, b, a]) {
  const rgba = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = r
    rgba[i * 4 + 1] = g
    rgba[i * 4 + 2] = b
    rgba[i * 4 + 3] = a
  }
  return rgba
}

function makePng(width, height) {
  // 最小 PNG：签名 + IHDR（服务端只读魔数与 IHDR，不解码像素）。
  const header = Buffer.alloc(25)
  header.write("\x89PNG\r\n\x1a\n", 0, "binary")
  header.writeUInt32BE(13, 8) // IHDR 长度
  header.write("IHDR", 12, "ascii")
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return header
}

function makeGif(width, height) {
  const header = Buffer.alloc(13)
  header.write("GIF89a", 0, "ascii")
  header.writeUInt16LE(width, 6)
  header.writeUInt16LE(height, 8)
  return header
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

async function startStudio(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-assets-"))
  const server = createApp({ database: join(directory, "projects.json"), ...options }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const stop = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  const cleanup = async () => {
    await stop()
    await rm(directory, { force: true, recursive: true })
  }
  return { base, directory, stop, cleanup }
}

function request(base, method, path, body) {
  return fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function createProject(base, name) {
  const response = await request(base, "POST", "/api/v1/projects", { name })
  assert.equal(response.status, 201)
  return (await response.json()).project
}

function assetPath(projectId, assetId, suffix = "") {
  return `/api/v1/projects/${projectId}/assets/${assetId}${suffix}`
}

const plantDescriptor = {
  id: "oak.tree",
  kind: "plant",
  name: "橡树",
  image: "https://example.com/oak.png",
  render: { pivot: { x: 0.5, y: 1 }, scale: 1 },
}

const terrainDescriptor = {
  id: "grass.tile",
  kind: "terrain",
  name: "草地",
  image: "https://example.com/grass.png",
}

const buildingDescriptor = {
  id: "watch.tower",
  kind: "building",
  name: "哨塔",
  image: "https://example.com/tower.png",
  render: { footprint: { w: 2, h: 2 } },
}

const characterDescriptor = {
  id: "hero.knight",
  kind: "character",
  name: "骑士",
  image: "https://example.com/knight.png",
  animation: { frame_width: 64, frame_height: 64 },
}

test("素材建档、上传字节、读回与磁盘布局", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "素材项目")

    const created = await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
    assert.equal(created.status, 201)
    const { asset: createdAsset } = await created.json()
    assert.equal(createdAsset.id, "oak.tree")
    assert.equal(createdAsset.sha256 ?? "", "")

    const png = makePng(48, 64)
    const uploaded = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-SHA256": sha256(png) },
      body: png,
    })
    assert.equal(uploaded.status, 200)
    const { asset, format } = await uploaded.json()
    assert.equal(format, "png")
    assert.equal(asset.sha256, sha256(png))
    assert.equal(asset.bytes, png.length)
    assert.equal(asset.width, 48)
    assert.equal(asset.height, 64)
    assert.equal(asset.id, "oak.tree")

    // blob 落在全局内容寻址布局 <assetsRoot>/blobs/<sha 前 2>/<sha>
    const stored = await readFile(join(studio.directory, "assets", "blobs", asset.sha256.slice(0, 2), asset.sha256))
    assert.ok(stored.equals(png))

    const downloaded = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"))
    assert.equal(downloaded.status, 200)
    assert.equal(downloaded.headers.get("etag"), `"${asset.sha256}"`)
    assert.ok(Buffer.from(await downloaded.arrayBuffer()).equals(png))

    const listed = await request(studio.base, "GET", `/api/v1/projects/${project.id}/assets?kind=plant`)
    assert.equal(listed.status, 200)
    const { library } = await listed.json()
    assert.deepEqual(
      library.assets.map((entry) => entry.id),
      ["oak.tree"],
    )

    // 建档但未上传字节 → GET blob 409；下载端点不误报缺失文件
    await request(studio.base, "PUT", assetPath(project.id, "grass.tile"), terrainDescriptor)
    const pending = await fetch(studio.base + assetPath(project.id, "grass.tile", "/blob"))
    assert.equal(pending.status, 409)
  } finally {
    await studio.cleanup()
  }
})

test("地图包条件写入拦截并发建档和字节覆盖", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "地图素材")
    const url = studio.base + assetPath(project.id, terrainDescriptor.id)
    const createOnly = (descriptor) => fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "If-None-Match": "*" },
      body: JSON.stringify(descriptor),
    })
    const uploadPending = (bytes) => fetch(`${url}/blob`, {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-Previous-SHA256": "" },
      body: bytes,
    })
    assert.equal((await createOnly(terrainDescriptor)).status, 201)
    assert.equal((await createOnly({ ...terrainDescriptor, name: "覆盖" })).status, 412)
    const first = makePng(32, 32)
    assert.equal((await uploadPending(first)).status, 200)
    assert.equal((await uploadPending(makePng(64, 64))).status, 412)
    const response = await fetch(`${url}/blob`, { method: "HEAD" })
    assert.equal(response.headers.get("etag"), `"${sha256(first)}"`)
    const { asset } = await (await fetch(url)).json()
    assert.equal(asset.name, terrainDescriptor.name)
  } finally {
    await studio.cleanup()
  }
})

test("跨项目同 ID 互不可见且字节不串", async () => {
  const studio = await startStudio()
  try {
    const projectA = await createProject(studio.base, "项目 A")
    const projectB = await createProject(studio.base, "项目 B")
    const pngA = makePng(32, 32)
    const pngB = makeGif(32, 32)

    for (const [project, bytes] of [
      [projectA, pngA],
      [projectB, pngB],
    ]) {
      const created = await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
      assert.equal(created.status, 201)
      const uploaded = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"), {
        method: "POST",
        headers: { "Content-Type": bytes === pngA ? "image/png" : "image/gif" },
        body: bytes,
      })
      assert.equal(uploaded.status, 200)
    }

    for (const project of [projectA, projectB]) {
      const fetched = await request(studio.base, "GET", assetPath(project.id, "oak.tree"))
      assert.equal(fetched.status, 200)
    }

    const bytesA = Buffer.from(await (await fetch(studio.base + assetPath(projectA.id, "oak.tree", "/blob"))).arrayBuffer())
    const bytesB = Buffer.from(await (await fetch(studio.base + assetPath(projectB.id, "oak.tree", "/blob"))).arrayBuffer())
    assert.ok(bytesA.equals(pngA))
    assert.ok(bytesB.equals(pngB))
    assert.notEqual(sha256(bytesA), sha256(bytesB))

    // 各自项目库只有一个素材，互不泄漏
    for (const project of [projectA, projectB]) {
      const { library } = await (await request(studio.base, "GET", `/api/v1/projects/${project.id}/assets`)).json()
      assert.equal(library.assets.length, 1)
      assert.equal(library.assets[0].id, "oak.tree")
    }
  } finally {
    await studio.cleanup()
  }
})

test("替换保持 ID，元数据与字节均可换", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "替换项目")
    await request(studio.base, "PUT", assetPath(project.id, "watch.tower"), {
      ...buildingDescriptor,
      width: 256,
      height: 64,
    })

    const replaced = await request(studio.base, "PUT", assetPath(project.id, "watch.tower"), {
      ...buildingDescriptor,
      name: "石制哨塔",
      render: { footprint: { w: 2, h: 2 }, pivot: { x: 0.5, y: 1 } },
    })
    assert.equal(replaced.status, 200)
    const { asset } = await replaced.json()
    assert.equal(asset.id, "watch.tower")
    assert.equal(asset.name, "石制哨塔")
    assert.equal(asset.render.direction_mode, "four_directions")

    // 第一次上传 4:1 字节成功，第二次换 1:1 字节 → 422 且描述符回滚
    const good = makePng(256, 64)
    const first = await fetch(studio.base + assetPath(project.id, "watch.tower", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: good,
    })
    assert.equal(first.status, 200)
    const { asset: uploaded } = await first.json()
    assert.equal(uploaded.sha256, sha256(good))

    const bad = makePng(64, 64)
    const second = await fetch(studio.base + assetPath(project.id, "watch.tower", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: bad,
    })
    assert.equal(second.status, 422)
    const failure = await second.json()
    assert.equal(failure.path, "width")
    assert.match(failure.error, /四方向/)

    const { asset: afterFailure } = await (await request(studio.base, "GET", assetPath(project.id, "watch.tower"))).json()
    assert.equal(afterFailure.sha256, sha256(good))
    assert.equal(afterFailure.width, 256)

    // 图片网格编辑按当前版本覆盖，保留素材身份、原尺寸和其他元数据。
    const reordered = encodeRgbaPng(256, 64, solidRgba(256, 64, [255, 100, 10, 128]))
    const blobUrl = studio.base + assetPath(project.id, "watch.tower", "/blob")
    const overwrite = (bytes, previousSha256) => fetch(blobUrl, {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-Previous-SHA256": previousSha256 },
      body: bytes,
    })
    const success = await overwrite(reordered, uploaded.sha256)
    assert.equal(success.status, 200)
    const { asset: afterSave } = await success.json()
    assert.deepEqual(afterSave, { ...uploaded, sha256: sha256(reordered), bytes: reordered.length })
    const stale = await overwrite(good, uploaded.sha256)
    assert.equal(stale.status, 412)
    assert.deepEqual(Buffer.from(await (await fetch(blobUrl)).arrayBuffer()), Buffer.from(reordered))
  } finally {
    await studio.cleanup()
  }
})

const textScriptDescriptor = {
  id: "intro.script",
  kind: "text",
  name: "开场剧本",
  category: "script",
}

test("文本素材：建档、上传文本、读回与分类校验", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "文本项目")

    // 建档：text 可省略 image，category 必填
    const created = await request(studio.base, "PUT", assetPath(project.id, "intro.script"), textScriptDescriptor)
    assert.equal(created.status, 201)
    const { asset: createdAsset } = await created.json()
    assert.equal(createdAsset.kind, "text")
    assert.equal(createdAsset.category, "script")
    assert.equal(createdAsset.image ?? "", "")

    const missingCategory = await request(studio.base, "PUT", assetPath(project.id, "doc.setting"), {
      ...textScriptDescriptor,
      id: "doc.setting",
      category: undefined,
    })
    assert.equal(missingCategory.status, 400)
    assert.equal((await missingCategory.json()).path, "category")

    const withRender = await request(studio.base, "PUT", assetPath(project.id, "intro.script"), {
      ...textScriptDescriptor,
      render: { scale: 2 },
    })
    assert.equal(withRender.status, 400)
    assert.equal((await withRender.json()).path, "render")

    // 只有文本素材支持 category：plant 携带 → 400
    const plantWithCategory = await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), {
      ...plantDescriptor,
      category: "script",
    })
    assert.equal(plantWithCategory.status, 400)
    assert.equal((await plantWithCategory.json()).path, "category")

    // 上传 UTF-8 文本字节：format 按扩展名推断，尺寸归零
    const text = Buffer.from("# 开场\n\n骑士踏入迷雾森林。", "utf8")
    const uploaded = await fetch(studio.base + assetPath(project.id, "intro.script", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "text/markdown", "X-Asset-SHA256": sha256(text) },
      body: text,
    })
    assert.equal(uploaded.status, 200)
    const { asset: uploadedAsset, format } = await uploaded.json()
    assert.equal(format, "markdown")
    assert.equal(uploadedAsset.sha256, sha256(text))
    assert.equal(uploadedAsset.bytes, text.length)
    assert.equal(uploadedAsset.width, 0)
    assert.equal(uploadedAsset.height, 0)

    // 读回字节（blob 端点对所有 kind 统一 octet-stream，前端自行按扩展名/用途处理）
    const downloaded = await fetch(studio.base + assetPath(project.id, "intro.script", "/blob"))
    assert.equal(downloaded.status, 200)
    assert.equal(downloaded.headers.get("etag"), `"${sha256(text)}"`)
    assert.equal(downloaded.headers.get("content-type"), "application/octet-stream")
    assert.ok(Buffer.from(await downloaded.arrayBuffer()).equals(text))

    // text 素材拒绝图像字节：Content-Type 与 kind 交叉校验
    const pngToText = await fetch(studio.base + assetPath(project.id, "intro.script", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: makePng(32, 32),
    })
    assert.equal(pngToText.status, 415)

    // 非 text 素材拒绝文本字节
    await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
    const textToPlant = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: text,
    })
    assert.equal(textToPlant.status, 415)

    // 非 UTF-8 字节 → 415
    const binary = await fetch(studio.base + assetPath(project.id, "intro.script", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: Buffer.from([0xff, 0xfe, 0xfd, 0x00]),
    })
    assert.equal(binary.status, 415)

    // 超过 1 MiB → 413
    const oversized = await fetch(studio.base + assetPath(project.id, "intro.script", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: Buffer.alloc(1024 * 1024 + 1, 0x61),
    })
    assert.equal(oversized.status, 413)

    // 替换为 .txt 文本：format=txt、sha256 更新、ID 不变
    const plain = Buffer.from("第二版剧本。", "utf8")
    const replaced = await fetch(studio.base + assetPath(project.id, "intro.script", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "text/plain", "X-Asset-SHA256": sha256(plain) },
      body: plain,
    })
    assert.equal(replaced.status, 200)
    const { asset: replacedAsset, format: replacedFormat } = await replaced.json()
    assert.equal(replacedFormat, "txt")
    assert.equal(replacedAsset.sha256, sha256(plain))
    assert.equal(replacedAsset.id, "intro.script")
  } finally {
    await studio.cleanup()
  }
})

test("缺四向与坏请求可定位字段", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "校验项目")

    const cases = [
      [{ ...buildingDescriptor, id: "wide.house", width: 100, height: 40 }, 400, "width", /四方向/],
      [{ ...plantDescriptor, id: "Bad-ID" }, 400, "id", /小写字母开头/],
      [{ ...plantDescriptor, id: "oak.tree", kind: "unknown" }, 400, "kind", /kind 必须是/],
      [{ ...plantDescriptor, id: "oak.tree", render: { mode: "full", scale: 32 } }, 400, "render.scale", /scale/],
      [
        { ...plantDescriptor, id: "oak.tree", width: 32, height: 32, render: { mode: "crop", crop: { x: 4, y: 4, w: 64, h: 8 } } },
        400,
        "render.crop",
        /超出图片范围/,
      ],
      [{ ...plantDescriptor, id: "oak.tree", sha256: "ABC" }, 400, "sha256", /64 位小写/],
      [
        { ...characterDescriptor, id: "hero.knight", width: 100, height: 64 },
        400,
        "animation.frame_width",
        /整除/,
      ],
      [{ ...buildingDescriptor, id: "back.house", back_mode: "auto" }, 400, "back_mode", /back_mode/],
    ]
    for (const [body, status, path, pattern] of cases) {
      const response = await request(studio.base, "PUT", assetPath(project.id, body.id), body)
      assert.equal(response.status, status, JSON.stringify(body))
      const failure = await response.json()
      assert.equal(failure.path, path, JSON.stringify(body))
      assert.match(failure.error, pattern)
    }

    // body.id 与路径不一致
    const mismatch = await request(studio.base, "PUT", assetPath(project.id, "other.tree"), plantDescriptor)
    assert.equal(mismatch.status, 400)
    assert.equal((await mismatch.json()).path, "id")

    // 上传字节：非图片 Content-Type / 坏魔数 / 校验和不符
    await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
    const wrongType = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "not an image",
    })
    assert.equal(wrongType.status, 415)
    assert.equal((await wrongType.json()).path, "header[Content-Type]")

    const badMagic = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: Buffer.from("definitely not a png"),
    })
    assert.equal(badMagic.status, 415)

    const png = makePng(16, 16)
    const checksum = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-SHA256": sha256(makePng(8, 8)) },
      body: png,
    })
    assert.equal(checksum.status, 422)
    assert.equal((await checksum.json()).path, "header[X-Asset-SHA256]")

    // 非法 UUID / 合法但不存在的项目
    const badUuid = await request(
      studio.base,
      "GET",
      "/api/v1/projects/12345678-1234-1234-890a-bcdefabcdef0/assets",
    )
    assert.equal(badUuid.status, 400)
    const unknownProject = await request(
      studio.base,
      "GET",
      "/api/v1/projects/22345678-1234-4567-890a-bcdefabcdef0/assets",
    )
    assert.equal(unknownProject.status, 404)
    const missing = await request(studio.base, "GET", assetPath(project.id, "ghost.tree"))
    assert.equal(missing.status, 404)
  } finally {
    await studio.cleanup()
  }
})

test("坏引用可定位字段且修复后通过", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "引用项目")
    const plant = await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
    assert.equal(plant.status, 201)
    const terrain = await request(studio.base, "PUT", assetPath(project.id, "grass.tile"), terrainDescriptor)
    assert.equal(terrain.status, 201)

    const document = {
      buildings: [{ instance_id: "b1", asset_id: "ghost.tower", x: 1, y: 1, rotation: 0 }],
      props: [{ x: 2, y: 2, asset_id: "grass.tile" }, { x: 3, y: 3, texture: "res://built/in.png" }],
      tile_overrides: { "2,3": { asset_id: "grass.tile" }, "4,5": { asset_id: "missing.tile" } },
      user_assets: { "oak.tree": { kind: "plant", name: "橡树" }, "old.bush": { kind: "plant" } },
    }
    const first = await request(studio.base, "POST", `/api/v1/projects/${project.id}/assets/validate-references`, {
      document,
    })
    assert.equal(first.status, 200)
    const { ok, errors } = await first.json()
    assert.equal(ok, false)
    const paths = errors.map((error) => error.path)
    assert.deepEqual(paths, [
      "buildings[0].asset_id",
      "props[0].asset_id",
      "tile_overrides[4,5].asset_id",
      "user_assets[old.bush]",
    ])
    assert.match(errors[1].message, /期望 plant 素材，实际是 terrain/)

    // 修正后全部通过（texture 条目始终跳过）
    const fixed = await request(studio.base, "POST", `/api/v1/projects/${project.id}/assets/validate-references`, {
      document: {
        buildings: [],
        props: [{ x: 2, y: 2, asset_id: "oak.tree" }],
        tile_overrides: { "2,3": { asset_id: "grass.tile" } },
        user_assets: { "oak.tree": { kind: "plant" } },
      },
    })
    const fixedBody = await fixed.json()
    assert.equal(fixedBody.ok, true)
    assert.deepEqual(fixedBody.errors, [])

    // 快照 kind 漂移可定位
    const drifted = await request(studio.base, "POST", `/api/v1/projects/${project.id}/assets/validate-references`, {
      document: { user_assets: { "oak.tree": { kind: "terrain" } } },
    })
    const driftBody = await drifted.json()
    assert.equal(driftBody.ok, false)
    assert.equal(driftBody.errors[0].path, "user_assets[oak.tree]")
    assert.match(driftBody.errors[0].message, /不一致/)
  } finally {
    await studio.cleanup()
  }
})

test("对话立绘引用参与校验与依赖收集", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "对话立绘项目")
    const character = await request(studio.base, "PUT", assetPath(project.id, "hero.knight"), characterDescriptor)
    assert.equal(character.status, 201)
    const plant = await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
    assert.equal(plant.status, 201)

    // 缺失 ID 与错误 kind 都能定位到 dialogues[i].字段路径
    const bad = await request(studio.base, "POST", `/api/v1/projects/${project.id}/assets/validate-references`, {
      document: {
        dialogues: [
          { id: "start", speaker: "骑士", text: "站住。", left_portrait: "ghost.hero", right_portrait: "oak.tree" },
          { id: "end", speaker: "旁白", text: "结束。" },
        ],
      },
    })
    assert.equal(bad.status, 200)
    const badBody = await bad.json()
    assert.equal(badBody.ok, false)
    assert.deepEqual(
      badBody.errors.map((error) => error.path),
      ["dialogues[0].left_portrait", "dialogues[0].right_portrait"],
    )
    assert.match(badBody.errors[0].message, /素材库中不存在 asset_id "ghost.hero"/)
    assert.match(badBody.errors[1].message, /期望 character 素材，实际是 plant/)

    // 正确引用通过；仅被对话引用的素材也进入发布依赖收集
    const good = await request(studio.base, "POST", `/api/v1/projects/${project.id}/assets/validate-references`, {
      document: {
        dialogues: [{ id: "start", speaker: "骑士", text: "站住。", left_portrait: "hero.knight" }],
      },
    })
    const goodBody = await good.json()
    assert.equal(goodBody.ok, true)

    const references = collectReferencedAssetIds({
      dialogues: [
        { id: "start", speaker: "骑士", text: "站住。", left_portrait: "hero.knight", right_portrait: "hero.knight" },
        { id: "end", speaker: "旁白", text: "结束。" },
      ],
    })
    assert.equal(references.size, 1)
    assert.equal(references.get("hero.knight"), "dialogues[0].left_portrait")

    // 角色档案复合引用：先上传头像 / 表情 / 语音字节，合法引用（含 voice 字段）通过校验。
    const avatar = makePng(96, 96)
    await fetch(studio.base + profilePath(project.id, "hero.knight", "avatar/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-SHA256": sha256(avatar) },
      body: avatar,
    })
    const smile = makePng(64, 64)
    await fetch(studio.base + profilePath(project.id, "hero.knight", "expressions/smile/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-SHA256": sha256(smile) },
      body: smile,
    })
    const hello = makeWav()
    await fetch(studio.base + profilePath(project.id, "hero.knight", "voices/hello/blob"), {
      method: "POST",
      headers: { "Content-Type": "audio/wav", "X-Asset-SHA256": sha256(hello) },
      body: hello,
    })
    const profiled = await request(studio.base, "POST", `/api/v1/projects/${project.id}/assets/validate-references`, {
      document: {
        dialogues: [{
          id: "start",
          speaker: "骑士",
          text: "站住。",
          left_portrait: "hero.knight#avatar",
          right_portrait: "hero.knight#expression:smile",
          voice: "hero.knight#voice:hello",
        }],
      },
    })
    const profiledBody = await profiled.json()
    assert.equal(profiledBody.ok, true, JSON.stringify(profiledBody.errors))

    // 槽位未上传 / 格式非法：均可定位到 dialogues[i].字段。
    const badSlot = await request(studio.base, "POST", `/api/v1/projects/${project.id}/assets/validate-references`, {
      document: {
        dialogues: [
          { id: "start", speaker: "骑士", text: "站住。", left_portrait: "hero.knight#expression:angry" },
          { id: "line", speaker: "骑士", text: "嗯。", voice: "hero.knight#bogus" },
        ],
      },
    })
    const badSlotBody = await badSlot.json()
    assert.equal(badSlotBody.ok, false)
    assert.deepEqual(
      badSlotBody.errors.map((error) => error.path),
      ["dialogues[0].left_portrait", "dialogues[1].voice"],
    )
    assert.match(badSlotBody.errors[0].message, /未上传档案槽位 expression:angry/)
    assert.match(badSlotBody.errors[1].message, /不是合法的角色素材或档案槽位格式/)

    // 依赖收集：复合引用剥掉槽位后仍只记 asset_id（发布按角色整体打包）。
    const profileReferences = collectReferencedAssetIds({
      dialogues: [{
        id: "start",
        speaker: "骑士",
        text: "站住。",
        left_portrait: "hero.knight#avatar",
        voice: "hero.knight#voice:hello",
      }],
    })
    assert.equal(profileReferences.size, 1)
    assert.equal(profileReferences.get("hero.knight"), "dialogues[0].left_portrait")
  } finally {
    await studio.cleanup()
  }
})

test("character 帧格与既有地图 API 共存", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "角色项目")
    const created = await request(studio.base, "PUT", assetPath(project.id, "hero.knight"), characterDescriptor)
    assert.equal(created.status, 201)

    const sheet = await fetch(studio.base + assetPath(project.id, "hero.knight", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: makePng(640, 128),
    })
    assert.equal(sheet.status, 200)
    const { asset } = await sheet.json()
    assert.equal(asset.width, 640)
    assert.equal(asset.height, 128)

    // 素材路由不影响草稿/项目 API：空草稿列表正常返回
    const maps = await request(studio.base, "GET", `/api/v1/projects/${project.id}/maps`)
    assert.equal(maps.status, 200)
    assert.deepEqual((await maps.json()).maps, [])
    const projects = await request(studio.base, "GET", "/api/v1/projects")
    assert.equal(projects.status, 200)
    assert.equal((await projects.json()).projects.length, 1)
  } finally {
    await studio.cleanup()
  }
})

// ---- 缩略图端点 ---------------------------------------------------------------

test("缩略图端点：大图入库生成 512 PNG，命中缓存返回；小图与 GIF 回退原图", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "缩略图项目")
    assert.equal(
      (await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)).status,
      201,
    )

    // 大图（1024×768 纯色真 PNG）：入库即生成缩略图。
    const big = encodeRgbaPng(1024, 768, solidRgba(1024, 768, [200, 40, 90, 255]))
    const uploaded = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: big,
    })
    assert.equal(uploaded.status, 200)
    const { asset, thumbnail } = await uploaded.json()
    assert.equal(thumbnail, "generated", "入库响应应报告缩略图已生成")
    const digest = asset.sha256

    // 缓存文件落在内容寻址布局 assets/thumbs/<前 2 位>/<sha256>.png。
    const cachedPath = join(studio.directory, "assets", "thumbs", digest.slice(0, 2), `${digest}.png`)
    assert.ok(await fileExists(cachedPath), "缩略图缓存文件应存在")

    const thumb = await fetch(studio.base + assetPath(project.id, "oak.tree", "/thumbnail"))
    assert.equal(thumb.status, 200)
    assert.equal(thumb.headers.get("content-type"), "image/png")
    assert.equal(thumb.headers.get("etag"), `"t:${digest}"`)
    assert.equal(thumb.headers.get("cache-control"), "private, max-age=31536000, immutable")
    const thumbBytes = Buffer.from(await thumb.arrayBuffer())
    const decoded = decodePngToRgba(thumbBytes)
    assert.equal(decoded.width, 512)
    assert.equal(decoded.height, 384)
    assert.equal(decoded.rgba[0], 200, "纯色缩略图应保持颜色")
    // 原图端点不受影响：仍是原尺寸字节。
    const original = await fetch(studio.base + assetPath(project.id, "oak.tree", "/blob"))
    assert.ok(Buffer.from(await original.arrayBuffer()).equals(big))

    // 惰性生成：删缓存后再 GET 仍能返回 PNG 并重建缓存。
    await rm(dirname(cachedPath), { force: true, recursive: true })
    const regenerated = await fetch(studio.base + assetPath(project.id, "oak.tree", "/thumbnail"))
    assert.equal(regenerated.status, 200)
    assert.equal(regenerated.headers.get("content-type"), "image/png")
    assert.ok(await fileExists(cachedPath), "惰性生成应重建缓存")

    // 小图（64×48）：不生成缩略图，回退原图字节。
    const small = encodeRgbaPng(64, 48, solidRgba(64, 48, [10, 20, 30, 255]))
    await request(studio.base, "PUT", assetPath(project.id, "grass.tile"), terrainDescriptor)
    const smallUpload = await fetch(studio.base + assetPath(project.id, "grass.tile", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: small,
    })
    assert.equal(smallUpload.status, 200)
    const smallThumb = await fetch(studio.base + assetPath(project.id, "grass.tile", "/thumbnail"))
    assert.equal(smallThumb.status, 200)
    assert.equal(smallThumb.headers.get("content-type"), "application/octet-stream")
    assert.ok(Buffer.from(await smallThumb.arrayBuffer()).equals(small), "小图应回退原字节")

    // GIF：不可处理格式，回退原字节。
    const gif = makeGif(600, 900)
    await request(studio.base, "PUT", assetPath(project.id, "fern.leaf"), {
      ...plantDescriptor,
      id: "fern.leaf",
      name: "蕨",
    })
    const gifUpload = await fetch(studio.base + assetPath(project.id, "fern.leaf", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/gif" },
      body: gif,
    })
    assert.equal(gifUpload.status, 200)
    const gifThumb = await fetch(studio.base + assetPath(project.id, "fern.leaf", "/thumbnail"))
    assert.equal(gifThumb.status, 200)
    assert.ok(Buffer.from(await gifThumb.arrayBuffer()).equals(gif), "GIF 应回退原字节")
  } finally {
    await studio.cleanup()
  }
})

test("缩略图端点：未上传字节 409、素材不存在 404", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "缩略图状态项目")
    await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
    const pending = await fetch(studio.base + assetPath(project.id, "oak.tree", "/thumbnail"))
    assert.equal(pending.status, 409)
    assert.equal((await pending.json()).error, "素材尚未上传字节。")
    const missing = await fetch(studio.base + assetPath(project.id, "ghost.shrub", "/thumbnail"))
    assert.equal(missing.status, 404)
  } finally {
    await studio.cleanup()
  }
})

function makeWav() {
  // 最小 RIFF/WAVE 头：probeAudio 只读魔数（RIFF + 偏移 8 的 WAVE）。
  const buffer = Buffer.alloc(44)
  buffer.write("RIFF", 0, "ascii")
  buffer.writeUInt32LE(36, 4)
  buffer.write("WAVE", 8, "ascii")
  return buffer
}

function makeMp3() {
  // ID3v2 头：probeAudio 只认 "ID3" 魔数。
  const buffer = Buffer.alloc(16)
  buffer.write("ID3", 0, "ascii")
  buffer.writeUInt32BE(0x04000000, 3)
  return buffer
}

function profilePath(projectId, assetId, suffix) {
  return `/api/v1/projects/${projectId}/assets/${assetId}/profile/${suffix}`
}

test("角色档案：头像 / 表情 / 语音上传、读回与状态码", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "角色档案项目")
    await request(studio.base, "PUT", assetPath(project.id, "hero.knight"), characterDescriptor)
    await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)

    // 头像：图片条目带 width/height，入库生成缩略图
    const avatar = makePng(96, 96)
    const avatarUpload = await fetch(studio.base + profilePath(project.id, "hero.knight", "avatar/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-SHA256": sha256(avatar) },
      body: avatar,
    })
    assert.equal(avatarUpload.status, 200)
    const avatarBody = await avatarUpload.json()
    assert.equal(avatarBody.format, "png")
    assert.equal(avatarBody.asset.profile.avatar.sha256, sha256(avatar))
    assert.equal(avatarBody.asset.profile.avatar.bytes, avatar.length)
    assert.equal(avatarBody.asset.profile.avatar.width, 96)
    assert.equal(avatarBody.asset.profile.avatar.height, 96)

    // 三视图：单值图片槽（同头像），宽幅整图带 width/height
    const turnaround = makePng(320, 180)
    const turnaroundUpload = await fetch(studio.base + profilePath(project.id, "hero.knight", "turnaround/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-SHA256": sha256(turnaround) },
      body: turnaround,
    })
    assert.equal(turnaroundUpload.status, 200)
    const turnaroundBody = await turnaroundUpload.json()
    assert.equal(turnaroundBody.format, "png")
    assert.equal(turnaroundBody.asset.profile.turnaround.sha256, sha256(turnaround))
    assert.equal(turnaroundBody.asset.profile.turnaround.width, 320)
    assert.equal(turnaroundBody.asset.profile.turnaround.height, 180)

    // 表情：键走素材 ID 规则，PUT 回填 label 后持久化
    const smile = makePng(64, 64)
    const smileUpload = await fetch(studio.base + profilePath(project.id, "hero.knight", "expressions/smile/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-SHA256": sha256(smile) },
      body: smile,
    })
    assert.equal(smileUpload.status, 200)
    const withLabel = await request(studio.base, "GET", assetPath(project.id, "hero.knight"))
    const { asset: labelled } = await withLabel.json()
    const nextDescriptor = {
      ...labelled,
      profile: {
        ...labelled.profile,
        expressions: { ...labelled.profile.expressions, smile: { ...labelled.profile.expressions.smile, label: "微笑" } },
      },
    }
    const relabelled = await request(studio.base, "PUT", assetPath(project.id, "hero.knight"), nextDescriptor)
    assert.equal(relabelled.status, 200)
    assert.equal((await relabelled.json()).asset.profile.expressions.smile.label, "微笑")

    // 语音：音频条目带 mime，缩略图跳过
    const hello = makeWav()
    const helloUpload = await fetch(studio.base + profilePath(project.id, "hero.knight", "voices/hello/blob"), {
      method: "POST",
      headers: { "Content-Type": "audio/wav", "X-Asset-SHA256": sha256(hello) },
      body: hello,
    })
    assert.equal(helloUpload.status, 200)
    const helloBody = await helloUpload.json()
    assert.equal(helloBody.format, "wav")
    assert.equal(helloBody.thumbnail, "skipped")
    assert.equal(helloBody.asset.profile.voices.hello.mime, "audio/wav")

    // 读回：三类槽位字节与 ETag 均按 sha256 定位
    for (const [suffix, bytes] of [
      ["avatar/blob", avatar],
      ["turnaround/blob", turnaround],
      ["expressions/smile/blob", smile],
      ["voices/hello/blob", hello],
    ]) {
      const downloaded = await fetch(studio.base + profilePath(project.id, "hero.knight", suffix))
      assert.equal(downloaded.status, 200, suffix)
      assert.equal(downloaded.headers.get("etag"), `"${sha256(bytes)}"`, suffix)
      assert.ok(Buffer.from(await downloaded.arrayBuffer()).equals(bytes), suffix)
    }

    // 非 character 素材拒绝档案；键非法可定位
    const plantUpload = await fetch(studio.base + profilePath(project.id, "oak.tree", "avatar/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: avatar,
    })
    assert.equal(plantUpload.status, 400)
    assert.equal((await plantUpload.json()).path, "kind")

    const badKey = await fetch(studio.base + profilePath(project.id, "hero.knight", "expressions/Smile!/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: smile,
    })
    assert.equal(badKey.status, 400)
    assert.equal((await badKey.json()).path, "key")

    // 坏魔数 / 校验和不符 / 待上传条目
    const badAudio = await fetch(studio.base + profilePath(project.id, "hero.knight", "voices/broken/blob"), {
      method: "POST",
      headers: { "Content-Type": "audio/mpeg" },
      body: Buffer.from("not audio at all"),
    })
    assert.equal(badAudio.status, 415)
    assert.equal((await badAudio.json()).path, "body")

    const checksum = await fetch(studio.base + profilePath(project.id, "hero.knight", "voices/broken/blob"), {
      method: "POST",
      headers: { "Content-Type": "audio/mpeg", "X-Asset-SHA256": sha256(makeMp3()) },
      body: makeWav(),
    })
    assert.equal(checksum.status, 422)
    assert.equal((await checksum.json()).path, "header[X-Asset-SHA256]")

    const pendingDescriptor = {
      ...characterDescriptor,
      id: "hero2.mage",
      profile: { voices: { pending: { sha256: "", bytes: 0 } } },
    }
    await request(studio.base, "PUT", assetPath(project.id, "hero2.mage"), pendingDescriptor)
    const pending = await fetch(studio.base + profilePath(project.id, "hero2.mage", "voices/pending/blob"))
    assert.equal(pending.status, 409)
    assert.equal((await pending.json()).path, "profile")
    const missingSlot = await fetch(studio.base + profilePath(project.id, "hero2.mage", "voices/absent/blob"))
    assert.equal(missingSlot.status, 409)
  } finally {
    await studio.cleanup()
  }
})

test("角色档案描述符校验可定位字段", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "档案校验项目")
    const cases = [
      [{ ...characterDescriptor, profile: [] }, 400, "profile", /必须是对象/],
      [
        {
          ...characterDescriptor,
          profile: { avatar: { sha256: "ABC" } },
        },
        400,
        "profile.avatar.sha256",
        /64 位小写/,
      ],
      [
        {
          ...characterDescriptor,
          profile: { expressions: { "Bad-Key": { sha256: "a".repeat(64) } } },
        },
        400,
        "profile.expressions.Bad-Key",
        /键/,
      ],
      [
        {
          ...characterDescriptor,
          profile: { voices: { hello: { sha256: "a".repeat(64), mime: "audio/flac" } } },
        },
        400,
        "profile.voices.hello.mime",
        /mime/,
      ],
      [
        {
          ...characterDescriptor,
          profile: { avatar: { sha256: "a".repeat(64), label: "标".repeat(65) } },
        },
        400,
        "profile.avatar.label",
        /64/,
      ],
      [
        {
          ...characterDescriptor,
          profile: { turnaround: { sha256: "ABC" } },
        },
        400,
        "profile.turnaround.sha256",
        /64 位小写/,
      ],
      [
        {
          ...characterDescriptor,
          profile: { turnaround: { sha256: "a".repeat(64), width: 64 } },
        },
        400,
        "profile.turnaround.width",
        /同时已知或同时未知/,
      ],
      [
        { ...characterDescriptor, profile: { dialogues: "warm" } },
        400,
        "profile.dialogues",
        /数组/,
      ],
      [
        {
          ...characterDescriptor,
          profile: {
            dialogues: [
              { id: "welcome", name: "招呼", conditions: [], messages: [{ senderId: "", text: "早" }] },
              { id: "welcome", name: "重复", conditions: [], messages: [{ senderId: "", text: "早" }] },
            ],
          },
        },
        400,
        "profile.dialogues[1].id",
        /重复/,
      ],
      [
        {
          ...characterDescriptor,
          profile: {
            dialogues: [{ id: "welcome", name: "", conditions: [], messages: [{ senderId: "", text: "早" }] }],
          },
        },
        400,
        "profile.dialogues[0].name",
        /非空/,
      ],
      [
        {
          ...characterDescriptor,
          profile: {
            dialogues: [
              { id: "welcome", name: "招呼", conditions: [{ type: "mood", value: "happy" }], messages: [{ senderId: "", text: "早" }] },
            ],
          },
        },
        400,
        "profile.dialogues[0].conditions[0].type",
        /level \/ map/,
      ],
      [
        {
          ...characterDescriptor,
          profile: {
            dialogues: [
              { id: "welcome", name: "招呼", conditions: [], messages: [{ senderId: "Bad Key", text: "早" }] },
            ],
          },
        },
        400,
        "profile.dialogues[0].messages[0].senderId",
        /本人/,
      ],
      [
        {
          ...characterDescriptor,
          profile: {
            dialogues: [
              { id: "welcome", name: "招呼", conditions: [], messages: [{ senderId: "", text: "  " }] },
            ],
          },
        },
        400,
        "profile.dialogues[0].messages[0].text",
        /非空/,
      ],
      [
        {
          ...characterDescriptor,
          profile: { dialogues: [{ id: "welcome", name: "招呼", conditions: [], messages: [] }] },
        },
        400,
        "profile.dialogues[0].messages",
        /非空/,
      ],
    ]
    for (const [body, status, path, pattern] of cases) {
      const response = await request(studio.base, "PUT", assetPath(project.id, "hero.knight"), body)
      assert.equal(response.status, status, JSON.stringify(body))
      const failure = await response.json()
      assert.equal(failure.path, path, JSON.stringify(body))
      assert.match(failure.error, pattern)
    }
  } finally {
    await studio.cleanup()
  }
})

test("角色档案对话组：保存重载、改名 id 不变、删最后一组与旧档案无损", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "对话组项目")
    const guardDialogues = [
      {
        id: "welcome",
        name: "招呼",
        conditions: [
          { type: "level", value: "ch01" },
          { type: "map", value: "test_town" },
        ],
        messages: [
          { senderId: "", text: "早安，商人！" },
          { senderId: "merchant", text: "早安，守卫！" },
        ],
      },
      { id: "idle", name: "闲谈", conditions: [], messages: [{ senderId: "", text: "今天天气不错。" }] },
    ]
    const guard = { ...characterDescriptor, id: "town.guard", name: "守卫", profile: { dialogues: guardDialogues } }

    // 保存 + 重载：GET 读回的描述符携带两组完整对话（文字元数据原样持久化，非 blob）。
    const created = await request(studio.base, "PUT", assetPath(project.id, "town.guard"), guard)
    assert.equal(created.status, 201)
    const reloaded = await (await request(studio.base, "GET", assetPath(project.id, "town.guard"))).json()
    assert.deepEqual(reloaded.asset.profile.dialogues, guardDialogues)

    // 改名只动 name，id 不变；列表 library 同步固化。
    const renamed = {
      ...guard,
      profile: { dialogues: [{ ...guardDialogues[0], name: "问候" }, guardDialogues[1]] },
    }
    const renamedResponse = await request(studio.base, "PUT", assetPath(project.id, "town.guard"), renamed)
    assert.equal(renamedResponse.status, 200)
    const renamedBody = await renamedResponse.json()
    assert.equal(renamedBody.asset.profile.dialogues[0].id, "welcome")
    assert.equal(renamedBody.asset.profile.dialogues[0].name, "问候")

    // 旧档案（无 profile / 无 dialogues 键）照常建档，互不损伤。
    const plain = await request(studio.base, "PUT", assetPath(project.id, "hero.knight"), characterDescriptor)
    assert.equal(plain.status, 201)
    const plainBody = await plain.json()
    assert.equal(plainBody.asset.profile, undefined)

    // 删除最后一组：profile 无 dialogues 键，守卫档案其余字段无损。
    const emptied = await request(
      studio.base,
      "PUT",
      assetPath(project.id, "town.guard"),
      { ...guard, profile: {} },
    )
    assert.equal(emptied.status, 200)
    const emptiedBody = await emptied.json()
    assert.equal(emptiedBody.asset.profile.dialogues, undefined)
    assert.equal(emptiedBody.asset.id, "town.guard")
    assert.equal(emptiedBody.asset.name, "守卫")
  } finally {
    await studio.cleanup()
  }
})

test("素材列表渐进式分页：limit/offset 切片、hasMore、kind 过滤与非法分页 400", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "分页项目")
    // 6 个素材：3 plant + terrain + building + character，PUT 顺序即列表顺序。
    const ordered = [
      plantDescriptor,
      { ...plantDescriptor, id: "pine.tree", name: "松树" },
      { ...plantDescriptor, id: "fern.bush", name: "蕨丛" },
      terrainDescriptor,
      buildingDescriptor,
      characterDescriptor,
    ]
    for (const descriptor of ordered) {
      const response = await request(studio.base, "PUT", assetPath(project.id, descriptor.id), descriptor)
      assert.equal(response.status, 201, descriptor.id)
    }

    const listPath = `/api/v1/projects/${project.id}/assets`

    // 不传 limit/offset = 全量（旧调用方兼容），limit 为 null。
    const full = await (await request(studio.base, "GET", listPath)).json()
    assert.equal(full.total, 6)
    assert.equal(full.limit, null)
    assert.equal(full.hasMore, false)
    assert.deepEqual(
      full.library.assets.map((asset) => asset.id),
      ordered.map((descriptor) => descriptor.id),
    )

    // 首页 2 条：切片 + total + hasMore = 0+2 < 6。
    const page1 = await (await request(studio.base, "GET", `${listPath}?limit=2&offset=0`)).json()
    assert.deepEqual(
      page1.library.assets.map((asset) => asset.id),
      ["oak.tree", "pine.tree"],
    )
    assert.equal(page1.total, 6)
    assert.equal(page1.offset, 0)
    assert.equal(page1.limit, 2)
    assert.equal(page1.hasMore, true)

    // 尾页：offset 5 只剩 1 条，5+2=7 ≥ 6 → hasMore=false。
    const tail = await (await request(studio.base, "GET", `${listPath}?limit=2&offset=5`)).json()
    assert.deepEqual(
      tail.library.assets.map((asset) => asset.id),
      ["hero.knight"],
    )
    assert.equal(tail.hasMore, false)

    // 边界：offset=4&limit=2 取到末两条且 hasMore=false。
    const edge = await (await request(studio.base, "GET", `${listPath}?limit=2&offset=4`)).json()
    assert.deepEqual(
      edge.library.assets.map((asset) => asset.id),
      ["watch.tower", "hero.knight"],
    )
    assert.equal(edge.hasMore, false)

    // kind 过滤与分页叠加：plant 共 3 条，翻到第 2 条。
    const plants = await (await request(studio.base, "GET", `${listPath}?kind=plant&limit=1&offset=1`)).json()
    assert.deepEqual(
      plants.library.assets.map((asset) => asset.id),
      ["pine.tree"],
    )
    assert.equal(plants.total, 3)
    assert.equal(plants.hasMore, true)

    // 只传 offset（无 limit）= 从 offset 起全量，limit=null、hasMore=false。
    const suffix = await (await request(studio.base, "GET", `${listPath}?offset=2`)).json()
    assert.deepEqual(
      suffix.library.assets.map((asset) => asset.id),
      ["fern.bush", "grass.tile", "watch.tower", "hero.knight"],
    )
    assert.equal(suffix.limit, null)
    assert.equal(suffix.hasMore, false)

    // 超出末尾：空页但 total 不变。
    const beyond = await (await request(studio.base, "GET", `${listPath}?limit=5&offset=40`)).json()
    assert.deepEqual(beyond.library.assets, [])
    assert.equal(beyond.total, 6)
    assert.equal(beyond.hasMore, false)

    // 非法分页参数 → 400 {error, path}，可定位字段。
    const invalid = [
      ["limit=0", "limit", /1\.\.1000/],
      ["limit=1001", "limit", /1\.\.1000/],
      ["limit=abc", "limit", /整数/],
      ["limit=2.5", "limit", /整数/],
      ["offset=-1", "offset", /整数/],
      ["offset=abc", "offset", /整数/],
      ["limit=1&limit=2", "limit", /只能出现一次/],
    ]
    for (const [query, path, pattern] of invalid) {
      const response = await request(studio.base, "GET", `${listPath}?${query}`)
      assert.equal(response.status, 400, query)
      const failure = await response.json()
      assert.equal(failure.path, path, query)
      assert.match(failure.error, pattern, query)
    }
  } finally {
    await studio.cleanup()
  }
})

test("建筑不规则占地经保存、重读保持，拒绝空、越界和重复格", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "不规则地基")
    const path = assetPath(project.id, buildingDescriptor.id)
    const put = cells => request(studio.base, "PUT", path, {
      ...buildingDescriptor, width: 256, height: 64, render: { footprint: { w: 2, h: 2, cells } },
    })
    const shape = [[-1, 0], [0, 0], [0, 1], [0, 2]]
    assert.equal((await put(shape)).status, 201)
    for (const invalid of [[], [[0, 4]], [[1, 0], [1, 0]], [[1.5, 1]]]) {
      const response = await put(invalid)
      assert.equal(response.status, 400)
    }
    const { library } = await (await request(studio.base, "GET", `/api/v1/projects/${project.id}/assets`)).json()
    assert.deepEqual(library.assets[0].render.footprint.cells, shape)
  } finally {
    await studio.cleanup()
  }
})

// —— 沉浸舞台特效/技能纯描述符（effect / skill）—————————————————————————————

const atlasPng = makePng(128, 128) // 2 列 × 4 帧 64px → 128 × 128 横向优先 atlas。

const effectPayload = {
  version: 1,
  frameWidth: 64,
  frameHeight: 64,
  columns: 2,
  frameCount: 4,
  fps: 12,
  pivotX: 32,
  pivotY: 64,
  pngBase64: atlasPng.toString("base64"),
  gifBase64: makeGif(96, 96).toString("base64"),
  source: "pixelfx/sword_slash",
}

test("特效素材：空草稿建档、完整载荷往返与校验拒绝", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "特效项目")

    // 空草稿（effect 载荷省略）建档 + 读回。
    const draft = await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
      id: "fx_sword_slash",
      kind: "effect",
      name: "剑斩",
      tags: ["demo"],
    })
    assert.equal(draft.status, 201)
    assert.equal((await draft.json()).asset.effect, undefined)

    // 完整载荷更新（真实 API 往返）。
    const full = await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
      id: "fx_sword_slash",
      kind: "effect",
      name: "剑斩",
      tags: ["demo"],
      effect: effectPayload,
    })
    assert.equal(full.status, 200)
    const readBack = await request(studio.base, "GET", assetPath(project.id, "fx_sword_slash"))
    assert.equal(readBack.status, 200)
    assert.deepEqual((await readBack.json()).asset.effect, effectPayload)

    // effect 载荷字段非法 → 400 可定位 path=effect。
    const invalidFps = await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
      id: "fx_sword_slash",
      kind: "effect",
      name: "剑斩",
      effect: { ...effectPayload, fps: 0 },
    })
    assert.equal(invalidFps.status, 400)
    assert.equal((await invalidFps.json()).path, "effect")

    // 纯描述符字段拒收：image / sha256 / bytes / width / render。
    for (const [patch, path] of [
      [{ image: "https://example.com/fx.png" }, "image"],
      [{ sha256: "0".repeat(64) }, "sha256"],
      [{ bytes: 128 }, "bytes"],
      [{ width: 128, height: 128 }, "width"],
      [{ render: { pivot: { x: 0.5, y: 1 } } }, "render"],
    ]) {
      const response = await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
        id: "fx_sword_slash",
        kind: "effect",
        name: "剑斩",
        ...patch,
      })
      assert.equal(response.status, 400, JSON.stringify(patch))
      assert.equal((await response.json()).path, path, JSON.stringify(patch))
    }

    // kind 过滤：只列 effect。
    await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
    const filtered = await (
      await request(studio.base, "GET", `/api/v1/projects/${project.id}/assets?kind=effect`)
    ).json()
    assert.deepEqual(filtered.library.assets.map((asset) => asset.kind), ["effect"])
    assert.equal(filtered.total, 1)

    // 字节上传被拒（纯描述符无 blob）。
    const blob = await fetch(studio.base + assetPath(project.id, "fx_sword_slash", "/blob"), {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Asset-SHA256": sha256(atlasPng) },
      body: atlasPng,
    })
    assert.equal(blob.status, 415)

    // 生图任务被拒（不走生成队列）。
    const generation = await request(studio.base, "POST", `/api/v1/projects/${project.id}/assets/generations`, {
      kind: "effect",
      prompt: "剑光特效",
    })
    assert.equal(generation.status, 400)
    assert.equal((await generation.json()).path, "kind")
  } finally {
    await studio.cleanup()
  }
})

test("特效 Godot 预览：临时快照注入、校验拒绝、503 与不落盘", async () => {
  const snapshots = []
  const studio = await startStudio({ launchEffectPreview: async (snapshot) => snapshots.push(snapshot) })
  try {
    const project = await createProject(studio.base, "特效预览项目")

    // 完整载荷的特效素材（预览目标必须已建档）。
    await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
      id: "fx_sword_slash",
      kind: "effect",
      name: "剑斩",
      effect: effectPayload,
    })
    // 一个植物素材（错类目标）。
    await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)

    const previewDocument = { id: "fx_sword_slash", kind: "effect", name: "剑斩", tags: ["demo"], effect: effectPayload }
    const preview = await request(studio.base, "POST", assetPath(project.id, "fx_sword_slash", "/godot-preview"), {
      document: previewDocument,
    })
    assert.equal(preview.status, 204)
    // 快照与 context/testbutton 约定完全一致：临时技能库（内存态，不写档案）。
    assert.deepEqual(snapshots, [
      {
        version: 1,
        assets: [
          previewDocument,
          { id: "studio_preview_skill", kind: "skill", name: "剑斩", effectId: "fx_sword_slash" },
        ],
      },
    ])

    // 特效 id 撞上合成技能名 → 合成技能换 id，保证快照内两者互不覆盖。
    await request(studio.base, "PUT", assetPath(project.id, "studio_preview_skill"), {
      id: "studio_preview_skill",
      kind: "effect",
      name: "同名特效",
      effect: effectPayload,
    })
    await request(studio.base, "POST", assetPath(project.id, "studio_preview_skill", "/godot-preview"), {
      document: { id: "studio_preview_skill", kind: "effect", name: "同名特效", effect: effectPayload },
    })
    assert.deepEqual(snapshots[1].assets[1], {
      id: "studio_preview_skill_alt",
      kind: "skill",
      name: "同名特效",
      effectId: "studio_preview_skill",
    })
    // 预览不落盘：素材库没有新增任何 skill 条目。
    const listed = await (await request(studio.base, "GET", `/api/v1/projects/${project.id}/assets`)).json()
    assert.equal(listed.library.assets.filter((asset) => asset.kind === "skill").length, 0)

    // 未知素材 → 404。
    const missing = await request(studio.base, "POST", assetPath(project.id, "fx_missing", "/godot-preview"), {
      document: previewDocument,
    })
    assert.equal(missing.status, 404)

    // 错类：非 effect 素材不支持预览 → 400 path=kind。
    const wrongKind = await request(studio.base, "POST", assetPath(project.id, "oak.tree", "/godot-preview"), {
      document: { id: "oak.tree", kind: "plant", name: "橡树" },
    })
    assert.equal(wrongKind.status, 400)
    assert.equal((await wrongKind.json()).path, "kind")

    // document 缺失 / 非对象 → 400 path=document。
    for (const body of [{}, { document: "剑斩" }]) {
      const response = await request(studio.base, "POST", assetPath(project.id, "fx_sword_slash", "/godot-preview"), body)
      assert.equal(response.status, 400, JSON.stringify(body))
      assert.equal((await response.json()).path, "document", JSON.stringify(body))
    }

    // document.id 与路径不一致 → 400 path=id。
    const mismatched = await request(studio.base, "POST", assetPath(project.id, "fx_sword_slash", "/godot-preview"), {
      document: { ...previewDocument, id: "fx_other" },
    })
    assert.equal(mismatched.status, 400)
    assert.equal((await mismatched.json()).path, "id")

    // document.kind 不是 effect → 400 path=kind。
    const wrongDocumentKind = await request(studio.base, "POST", assetPath(project.id, "fx_sword_slash", "/godot-preview"), {
      document: { id: "fx_sword_slash", kind: "skill", name: "剑斩", effectId: "fx_sword_slash" },
    })
    assert.equal(wrongDocumentKind.status, 400)
    assert.equal((await wrongDocumentKind.json()).path, "kind")

    // 草稿（无 effect 载荷）不可预览 → 400 path=effect。
    const draft = await request(studio.base, "POST", assetPath(project.id, "fx_sword_slash", "/godot-preview"), {
      document: { id: "fx_sword_slash", kind: "effect", name: "剑斩" },
    })
    assert.equal(draft.status, 400)
    assert.equal((await draft.json()).path, "effect")

    // 坏图集（fps 非法）→ 400 path=effect。
    const badAtlas = await request(studio.base, "POST", assetPath(project.id, "fx_sword_slash", "/godot-preview"), {
      document: { id: "fx_sword_slash", kind: "effect", name: "剑斩", effect: { ...effectPayload, fps: 0 } },
    })
    assert.equal(badAtlas.status, 400)
    assert.equal((await badAtlas.json()).path, "effect")

    // 非 JSON 请求体 → 415。
    const plain = await fetch(studio.base + assetPath(project.id, "fx_sword_slash", "/godot-preview"), {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "not json",
    })
    assert.equal(plain.status, 415)

    // 启动器失败 → 503 且错误信息可读。
    const broken = await startStudio({
      launchEffectPreview: async () => {
        throw new Error("无法启动 Godot，请检查 PATH 或在 .env 中设置 GODOT_BIN。")
      },
    })
    try {
      const other = await createProject(broken.base, "坏启动器项目")
      await request(broken.base, "PUT", assetPath(other.id, "fx_sword_slash"), {
        id: "fx_sword_slash",
        kind: "effect",
        name: "剑斩",
        effect: effectPayload,
      })
      const failure = await request(broken.base, "POST", assetPath(other.id, "fx_sword_slash", "/godot-preview"), {
        document: { id: "fx_sword_slash", kind: "effect", name: "剑斩", effect: effectPayload },
      })
      assert.equal(failure.status, 503)
      assert.equal((await failure.json()).error, "无法启动 Godot，请检查 PATH 或在 .env 中设置 GODOT_BIN。")
    } finally {
      await broken.cleanup()
    }
  } finally {
    await studio.cleanup()
  }
})

test("特效 Godot 预览：账号模式无权限 401/403", async () => {
  const snapshots = []
  const studio = await startStudio({
    access: "accounts",
    launchEffectPreview: async (snapshot) => snapshots.push(snapshot),
  })
  try {
    const owner = await (await request(studio.base, "POST", "/api/v1/users", { name: "作者" })).json()
    const outsider = await (await request(studio.base, "POST", "/api/v1/users", { name: "路人" })).json()
    const project = (
      await (
        await fetch(studio.base + "/api/v1/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
          body: JSON.stringify({ name: "账号预览项目" }),
        })
      ).json()
    ).project
    await fetch(studio.base + assetPath(project.id, "fx_sword_slash"), {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ id: "fx_sword_slash", kind: "effect", name: "剑斩", effect: effectPayload }),
    })
    const document = { id: "fx_sword_slash", kind: "effect", name: "剑斩", effect: effectPayload }
    const preview = (token) =>
      fetch(studio.base + assetPath(project.id, "fx_sword_slash", "/godot-preview"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ document }),
      })
    // 匿名 → 401；无成员资格 → 403；作者 → 204 且快照注入。
    assert.equal((await preview()).status, 401)
    assert.equal((await preview(outsider.token)).status, 403)
    assert.equal((await preview(owner.token)).status, 204)
    assert.equal(snapshots.length, 1)
  } finally {
    await studio.cleanup()
  }
})

test("技能素材：关联校验、时序与错类拒绝、解绑与防悬空删除", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "技能项目")
    const skillPath = assetPath(project.id, "demo_sword_slash")

    // 非法时序：特效尚未建档，技能先引用 → 400。
    const premature = await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
      effectId: "fx_sword_slash",
    })
    assert.equal(premature.status, 400)
    const prematureBody = await premature.json()
    assert.equal(prematureBody.path, "effectId")
    assert.match(prematureBody.error, /fx_sword_slash.*不存在/)

    const invalidIcon = await request(studio.base, "PUT", skillPath, {
      kind: "skill", name: "演示·剑斩", iconId: "../bad.png",
    })
    assert.equal(invalidIcon.status, 400)
    assert.equal((await invalidIcon.json()).path, "iconId")

    // 空草稿（未绑定 effectId）可建档重读。
    const draft = await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
      tags: ["demo"],
    })
    assert.equal(draft.status, 201)
    assert.equal((await draft.json()).asset.effectId, undefined)

    // effectId 空串视为未绑定（与 sha256 留空语义一致）。
    const blank = await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
      effectId: "",
    })
    assert.equal(blank.status, 200)

    // 特效建档 + 技能合法关联 → 201，读回保持。
    assert.equal(
      (await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
        id: "fx_sword_slash",
        kind: "effect",
        name: "剑斩",
        effect: effectPayload,
      })).status,
      201,
    )
    const bound = await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
      effectId: "fx_sword_slash",
      iconId: "37",
    })
    assert.equal(bound.status, 200)
    const readBack = await request(studio.base, "GET", skillPath)
    const savedSkill = (await readBack.json()).asset
    assert.equal(savedSkill.effectId, "fx_sword_slash")
    assert.equal(savedSkill.iconId, "37")
    const cleared = await request(studio.base, "PUT", skillPath, { ...savedSkill, iconId: undefined })
    assert.equal(cleared.status, 200)
    assert.equal((await cleared.json()).asset.iconId, undefined)

    // 错类引用：effectId 指向 plant 素材 → 400。
    await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), plantDescriptor)
    const wrongKind = await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
      effectId: "oak.tree",
    })
    assert.equal(wrongKind.status, 400)
    const wrongKindBody = await wrongKind.json()
    assert.equal(wrongKindBody.path, "effectId")
    assert.match(wrongKindBody.error, /必须引用 effect 素材.*plant/)

    // 防悬空：特效被技能引用 → 删除 409；解除关联后可删。
    const guarded = await request(studio.base, "DELETE", assetPath(project.id, "fx_sword_slash"))
    assert.equal(guarded.status, 409)
    assert.match((await guarded.json()).error, /demo_sword_slash/)
    const unbound = await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
    })
    assert.equal(unbound.status, 200)
    assert.equal((await request(studio.base, "DELETE", assetPath(project.id, "fx_sword_slash"))).status, 200)
    assert.equal((await request(studio.base, "GET", assetPath(project.id, "fx_sword_slash"))).status, 404)

    // 技能不反向引用任何人：引用特效的技能可直接删（特效需带图集，草稿不可被绑定）。
    await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
      id: "fx_sword_slash",
      kind: "effect",
      name: "剑斩",
      effect: effectPayload,
    })
    await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
      effectId: "fx_sword_slash",
    })
    assert.equal((await request(studio.base, "DELETE", skillPath)).status, 200)

    // 纯描述符与其他类型不得相互覆盖（含 effect ↔ skill 互换）。
    await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
    })
    const plantOverEffect = await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
      ...plantDescriptor,
      id: "fx_sword_slash",
    })
    assert.equal(plantOverEffect.status, 409)
    const effectOverPlant = await request(studio.base, "PUT", assetPath(project.id, "oak.tree"), {
      id: "oak.tree",
      kind: "effect",
      name: "伪特效",
    })
    assert.equal(effectOverPlant.status, 409)
    const skillOverEffect = await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
      id: "fx_sword_slash",
      kind: "skill",
      name: "伪技能",
    })
    assert.equal(skillOverEffect.status, 409)
    // 同类型覆盖不受影响：effect 更新 effect。
    assert.equal(
      (await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
        id: "fx_sword_slash",
        kind: "effect",
        name: "剑斩·改",
        effect: { ...effectPayload, fps: 24 },
      })).status,
      200,
    )
  } finally {
    await studio.cleanup()
  }
})

test("特效/技能载荷字段互斥：effect 载荷与 effectId 不得串位", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "互斥项目")

    // 技能携带 effect 载荷 → 400（技能只通过 effectId 引用特效）。
    const skillWithPayload = await request(studio.base, "PUT", assetPath(project.id, "demo_sword_slash"), {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
      effect: effectPayload,
    })
    assert.equal(skillWithPayload.status, 400)
    assert.equal((await skillWithPayload.json()).path, "effect")

    // 特效携带 effectId → 400（特效自带 effect 载荷，不引用别人）。
    const effectWithRef = await request(studio.base, "PUT", assetPath(project.id, "fx_sword_slash"), {
      id: "fx_sword_slash",
      kind: "effect",
      name: "剑斩",
      effectId: "fx_flame_pillar",
    })
    assert.equal(effectWithRef.status, 400)
    assert.equal((await effectWithRef.json()).path, "effectId")
  } finally {
    await studio.cleanup()
  }
})

test("无图集载荷拒收：草稿不可被技能绑定、被引特效不可清空回草稿", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base, "空动画防护")
    const effectPath = assetPath(project.id, "fx_sword_slash")
    const skillPath = assetPath(project.id, "demo_sword_slash")

    // 载荷存在但缺 pngBase64 → 400（缺 PNG 拒绝）。
    const { pngBase64, ...payloadWithoutPng } = effectPayload
    const missingPng = await request(studio.base, "PUT", effectPath, {
      id: "fx_sword_slash",
      kind: "effect",
      name: "剑斩",
      effect: payloadWithoutPng,
    })
    assert.equal(missingPng.status, 400)
    const missingPngBody = await missingPng.json()
    assert.equal(missingPngBody.path, "effect")
    assert.match(missingPngBody.error, /pngBase64/)

    // 草稿（effect 整体省略）本身仍可保存。
    assert.equal(
      (await request(studio.base, "PUT", effectPath, {
        id: "fx_sword_slash",
        kind: "effect",
        name: "剑斩",
      })).status,
      201,
    )

    // 绑定空草稿特效 → 400（绑定空草稿拒绝）。
    const bindDraft = await request(studio.base, "PUT", skillPath, {
      id: "demo_sword_slash",
      kind: "skill",
      name: "演示·剑斩",
      effectId: "fx_sword_slash",
    })
    assert.equal(bindDraft.status, 400)
    const bindDraftBody = await bindDraft.json()
    assert.equal(bindDraftBody.path, "effectId")
    assert.match(bindDraftBody.error, /还没有动画图集/)

    // 补全图集后绑定成功（技能首次建档 → 201），再清空被引特效 → 409 并点名引用技能。
    assert.equal(
      (await request(studio.base, "PUT", effectPath, {
        id: "fx_sword_slash",
        kind: "effect",
        name: "剑斩",
        effect: effectPayload,
      })).status,
      200,
    )
    assert.equal(
      (await request(studio.base, "PUT", skillPath, {
        id: "demo_sword_slash",
        kind: "skill",
        name: "演示·剑斩",
        effectId: "fx_sword_slash",
      })).status,
      201,
    )
    const clearReferenced = await request(studio.base, "PUT", effectPath, {
      id: "fx_sword_slash",
      kind: "effect",
      name: "剑斩",
    })
    assert.equal(clearReferenced.status, 409)
    const clearReferencedBody = await clearReferenced.json()
    assert.equal(clearReferencedBody.path, "effect")
    assert.match(clearReferencedBody.error, /仍被 1 个技能引用/)
    assert.match(clearReferencedBody.error, /demo_sword_slash/)

    // 解除技能绑定后，清空回草稿成功；再存完整载荷也成功（正常保存通过）。
    assert.equal(
      (await request(studio.base, "PUT", skillPath, {
        id: "demo_sword_slash",
        kind: "skill",
        name: "演示·剑斩",
      })).status,
      200,
    )
    assert.equal(
      (await request(studio.base, "PUT", effectPath, {
        id: "fx_sword_slash",
        kind: "effect",
        name: "剑斩",
      })).status,
      200,
    )
    assert.equal(
      (await request(studio.base, "PUT", effectPath, {
        id: "fx_sword_slash",
        kind: "effect",
        name: "剑斩",
        effect: effectPayload,
      })).status,
      200,
    )
  } finally {
    await studio.cleanup()
  }
})
