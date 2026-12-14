export const difficulties = {
  squire: "见习骑士", regular: "正规军", veteran: "老兵", hero: "英雄", legend: "传奇",
}
export type Difficulty = keyof typeof difficulties
type Formation = { playerUnits?: unknown[]; enemyUnits?: unknown[]; deploymentLimit?: number }
type Draft = Formation & { difficultyUnits?: Partial<Record<Difficulty, Formation>> }

function formation(doc: Draft): Formation {
  return { playerUnits: doc.playerUnits ?? [], enemyUnits: doc.enemyUnits ?? [], deploymentLimit: doc.deploymentLimit }
}

// 老兵沿用顶层单位，旧地图在第一次修改其他难度时复制当前阵容。
export function difficultyView(doc: Draft, key: Difficulty): Draft {
  const override = doc.difficultyUnits?.[key]
  return override ? { ...doc, ...override } : doc
}

export function mergeDifficulty(doc: Draft, key: Difficulty, view: Draft, next: Draft): Draft {
  if (next === view) return doc
  if (key === "veteran") return next
  if (view.playerUnits === next.playerUnits && view.enemyUnits === next.enemyUnits &&
      view.deploymentLimit === next.deploymentLimit) return { ...next, ...formation(doc) }
  return { ...next, ...formation(doc), difficultyUnits: { ...doc.difficultyUnits, [key]: formation(next) } }
}
