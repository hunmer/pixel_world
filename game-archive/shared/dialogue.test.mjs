import assert from "node:assert/strict"
import { test } from "node:test"
import { splitAssetRef, validateDialogue } from "./dialogue.mjs"

const line = (id, links = {}) => ({ id, speaker: "守卫", text: "请通行。", ...links })

test("允许空对话、线性推进与汇合分支", () => {
  assert.equal(validateDialogue(undefined), null)
  assert.equal(validateDialogue([]), null)
  assert.equal(validateDialogue([
    line("start", { choices: [{ text: "继续", to: "end" }, { text: "询问", to: "question" }] }),
    line("question", { next: "end" }),
    line("end"),
  ]), null)
})

test("定位缺失目标、重复 ID、循环和不可达对话", () => {
  assert.equal(validateDialogue([line("start", { next: "missing" })])?.path, "dialogues[0].next")
  assert.equal(validateDialogue([line("start"), line("start")])?.path, "dialogues[1].id")
  assert.equal(validateDialogue([line("start", { next: "next" }), line("next", { next: "start" })])?.path, "dialogues[1].next")
  assert.equal(validateDialogue([line("start"), line("orphan")])?.path, "dialogues[1]")
})

test("对话节点可声明左右立绘素材 ID，清除即删键", () => {
  assert.equal(validateDialogue([line("start", { left_portrait: "char.a", right_portrait: "char.b" })]), null)
  assert.equal(validateDialogue([line("start", { right_portrait: "char.b" })]), null)
  assert.equal(validateDialogue([line("start", { left_portrait: "   " })])?.path, "dialogues[0].left_portrait")
  assert.equal(validateDialogue([line("start", { right_portrait: "x".repeat(65) })])?.path, "dialogues[0].right_portrait")
  assert.equal(validateDialogue([line("start", { left_portrait: 42 })])?.path, "dialogues[0].left_portrait")
})

test("立绘/语音支持角色档案复合引用与语音字段", () => {
  // 合法：#avatar、#expression:键、纯 assetId（旧语义）。
  assert.equal(validateDialogue([line("start", { left_portrait: "hero.knight#avatar", right_portrait: "hero.knight#expression:smile" })]), null)
  assert.equal(validateDialogue([line("start", { voice: "hero.knight#voice:attack" })]), null)
  // 立绘不允许引用语音槽；语音必须带 #voice: 槽位；槽位前缀未知即拒绝。
  assert.equal(validateDialogue([line("start", { left_portrait: "hero.knight#voice:attack" })])?.path, "dialogues[0].left_portrait")
  assert.equal(validateDialogue([line("start", { voice: "hero.knight" })])?.path, "dialogues[0].voice")
  assert.equal(validateDialogue([line("start", { voice: "hero.knight#avatar" })])?.path, "dialogues[0].voice")
  assert.equal(validateDialogue([line("start", { left_portrait: "hero.knight#bogus:x" })])?.path, "dialogues[0].left_portrait")
  assert.equal(validateDialogue([line("start", { left_portrait: "Hero.Knight#avatar" })])?.path, "dialogues[0].left_portrait")
  assert.equal(validateDialogue([line("start", { left_portrait: "hero.knight#expression:Bad-Key" })])?.path, "dialogues[0].left_portrait")
  // 复合引用总长上限 128。
  const longId = "a".repeat(64)
  assert.equal(validateDialogue([line("start", { left_portrait: `${longId}#expression:${"b".repeat(64)}` })]), null)
  assert.equal(validateDialogue([line("start", { left_portrait: `${longId}#expression:${"b".repeat(64)}x` })])?.path, "dialogues[0].left_portrait")
})

test("splitAssetRef 解析复合引用", () => {
  assert.deepEqual(splitAssetRef("hero.knight"), { assetId: "hero.knight", slot: null, key: null })
  assert.deepEqual(splitAssetRef("hero.knight#avatar"), { assetId: "hero.knight", slot: "avatar", key: null })
  assert.deepEqual(splitAssetRef("hero.knight#expression:smile"), { assetId: "hero.knight", slot: "expression", key: "smile" })
  assert.deepEqual(splitAssetRef("hero.knight#voice:hello"), { assetId: "hero.knight", slot: "voice", key: "hello" })
  assert.equal(splitAssetRef("hero.knight#bogus"), null)
  assert.equal(splitAssetRef("hero.knight##avatar"), null)
  assert.equal(splitAssetRef(""), null)
  assert.equal(splitAssetRef(42), null)
})
