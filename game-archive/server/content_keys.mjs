import { constants, createPrivateKey, createPublicKey, generateKeyPairSync, sign as signWithKey, verify as verifyWithKey } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

// content_keys.mjs — 通用内容清单签名密钥（P5）。签名 = RSA-2048 / SHA-256 /
// PKCS#1 v1.5，载荷为 GET manifest 返回的 payload 解码字节（与存盘清单逐字节同源）。
// 私钥仅发布端持有：<releasesRoot>/keys/content_signing_key.pem（0600，原子写入，
// 首次需要签名时生成并持久化）；公钥 SPKI PEM 随内容目录下发
//（catalog.publicKeyPem），客户端内置或从目录取得后验签。同一 releasesRoot
// 的密钥身份进程内缓存；keys 目录不是 UUID 目录，公共目录扫描自动排除。
const PRIVATE_KEY_NAME = "content_signing_key.pem"
const PUBLIC_KEY_NAME = "content_signing_public.pem"
const cache = new Map()

function writeAtomic(path, bytes, mode) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, bytes, { mode })
  renameSync(temporary, path)
}

function readTextOrNull(path) {
  try {
    const text = readFileSync(path, "utf8")
    return text === "" ? null : text
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

export function signingKeyPaths(releasesRoot) {
  const directory = join(releasesRoot, "keys")
  return { privatePath: join(directory, PRIVATE_KEY_NAME), publicPath: join(directory, PUBLIC_KEY_NAME) }
}

// 生成或载入内容签名身份：{ publicKeyPem, sign(bytes) → Buffer }。
// 任一半缺失时整套重新生成（避免公私不配对）；写入先私钥后公钥。
export function contentSigningIdentity(releasesRoot) {
  if (cache.has(releasesRoot)) return cache.get(releasesRoot)
  const { privatePath, publicPath } = signingKeyPaths(releasesRoot)
  let publicKeyPem = readTextOrNull(publicPath)
  let privateKeyPem = readTextOrNull(privatePath)
  if (publicKeyPem === null || privateKeyPem === null) {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    })
    writeAtomic(privatePath, Buffer.from(privateKey, "utf8"), 0o600)
    writeAtomic(publicPath, Buffer.from(publicKey, "utf8"), 0o644)
    publicKeyPem = publicKey
    privateKeyPem = privateKey
  }
  const privateKey = createPrivateKey(privateKeyPem)
  const identity = {
    publicKeyPem,
    // 显式 PKCS#1 v1.5：与客户端（游戏侧 SDK）验签约定一致，不依赖引擎默认。
    sign: (bytes) => signWithKey("sha256", bytes, { key: privateKey, padding: constants.RSA_PKCS1_PADDING }),
  }
  cache.set(releasesRoot, identity)
  return identity
}

// 客户端/测试侧验签：公钥 SPKI PEM + 载荷字节 + 签名字节 → 布尔（异常按 false）。
export function verifyContentSignature(publicKeyPem, payloadBytes, signatureBytes) {
  try {
    return verifyWithKey("sha256", payloadBytes, { key: createPublicKey(publicKeyPem), padding: constants.RSA_PKCS1_PADDING }, signatureBytes)
  } catch {
    return false
  }
}
