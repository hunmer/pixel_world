import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { test } from "node:test"
import { zipSync } from "fflate"
import { encodeRgbaPng } from "../../../server/thumbnails.mjs"
import { prepareMapBundle, syncMapBundleAssets, zipBundleFiles } from "./mapBundle.mjs"

const root = "tmp/tactical_maps/crossing/"
const towerPath = "buildings/sheets_2048x512/tower_sheet.png"
const tilePath = "tiles/river.png"
const png = (w, h) => encodeRgbaPng(w, h, Buffer.alloc(w * h * 4))
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")
const json = (value) => Buffer.from(JSON.stringify(value))

function fixture() {
  const tower = png(8, 2)
  const river = png(2, 2)
  const document = {
    id: "crossing", name: "渡口", rows: ["...", "...", "..."],
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
    enemyUnits: [{ class: "archer", x: 2, y: 2 }],
    buildings: [{ instance_id: "t1", asset_id: "tower", x: 1, y: 1, rotation: 1 }],
    tile_overrides: { "0,1": { asset_id: "river" }, "1,1": { asset_id: "river" } },
    user_assets: {
      tower: { id: "tower", kind: "building", name: "石塔", image: "res://assets/tower/sheet.png", sha256: sha(tower), render: { ground_width_px: 4 } },
      river: { id: "river", kind: "terrain", name: "河水", image: "river.png", sha256: sha(river) },
    },
  }
  return {
    document,
    entries: {
      "manifest.json": json({ map_id: document.id, bundle_dir: root.slice(0, -1),
        battlefield_json: root + "crossing.json", tile_files: [root + tilePath],
        building_sheets_2048x512: [root + towerPath] }),
      "crossing.json": json(document),
      [towerPath]: tower,
      [tilePath]: river,
    },
  }
}

function folder(entries) {
  return Object.entries(entries).map(([path, bytes]) => ({
    path: `renamed-folder/${path}`, size: bytes.length, read: async () => bytes,
  }))
}

test("文件夹、裸 ZIP 和外层目录 ZIP 保留地图及素材元数据", async () => {
  const { document, entries } = fixture()
  const wrapped = Object.fromEntries(Object.entries(entries).map(([path, bytes]) => [`archive/${path}`, bytes]))
  const bundles = [folder(entries)]
  for (const files of [entries, wrapped]) bundles.push(await zipBundleFiles(new Blob([zipSync(files)])))
  for (const files of bundles) {
    const bundle = await prepareMapBundle(files)
    assert.deepEqual(bundle.document, document)
    assert.deepEqual(bundle.assets.map(({ descriptor }) => [descriptor.id, descriptor.width, descriptor.height]),
      [["tower", 8, 2], ["river", 2, 2]])
    assert.equal(bundle.assets[0].descriptor.render.ground_width_px, 4)
  }
})

test("缺失素材、错误校验和与不安全 ZIP 路径在写入前被拦截", async () => {
  const { entries } = fixture()
  await assert.rejects(prepareMapBundle(folder({ ...entries, [tilePath]: png(3, 3) })), /校验和/)
  delete entries[tilePath]
  await assert.rejects(prepareMapBundle(folder(entries)), /缺少文件.*river\.png/)
  await assert.rejects(zipBundleFiles(new Blob([zipSync({ "../manifest.json": json({}) })])), /无效路径/)
})

test("素材同步复用相同字节并阻止同 ID 覆盖", async (t) => {
  const { assets } = await prepareMapBundle(folder(fixture().entries))
  const [tower, river] = assets
  const writes = []
  let existing = [tower.descriptor]
  t.mock.method(globalThis, "fetch", async (path, options) => {
    if (!options?.method) return Response.json({ library: { assets: existing } })
    if (options.method === "HEAD") {
      return new Response(null, { headers: { etag: `"${tower.descriptor.sha256}"` } })
    }
    writes.push({ path, ...options })
    return Response.json({})
  })
  assert.deepEqual(await syncMapBundleAssets("p", assets), { uploaded: 1, reused: 1 })
  assert.equal(writes[0].headers["If-None-Match"], "*")
  assert.equal(writes[1].headers["X-Asset-Previous-SHA256"], "")
  assert.equal(writes[1].headers["X-Asset-SHA256"], river.descriptor.sha256)
  assert.deepEqual(writes[1].body, river.bytes)
  existing = [{ ...river.descriptor, sha256: "a".repeat(64) }]
  await assert.rejects(syncMapBundleAssets("p", assets), /同 ID 素材：river/)
  assert.equal(writes.length, 2)
})
