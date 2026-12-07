import assert from "node:assert/strict"
import { test } from "node:test"
import { validateDialogue } from "./dialogue.mjs"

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
  assert.equal(validateDialogue([line("start", { left_portrait: "charA", right_portrait: "charB" })]), null)
  assert.equal(validateDialogue([line("start", { right_portrait: "charB" })]), null)
  assert.equal(validateDialogue([line("start", { left_portrait: "   " })])?.path, "dialogues[0].left_portrait")
  assert.equal(validateDialogue([line("start", { right_portrait: "x".repeat(65) })])?.path, "dialogues[0].right_portrait")
  assert.equal(validateDialogue([line("start", { left_portrait: 42 })])?.path, "dialogues[0].left_portrait")
})
