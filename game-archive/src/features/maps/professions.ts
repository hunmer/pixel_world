import professionsRaw from "../../../../game/data/professions.json?raw"

export interface Profession {
  id: string
  name: string
  title: string
  portraitCharacterId?: string
}

interface ProfessionSource {
  defaultId: string
  professions: Profession[]
}

let cache: ProfessionSource | null = null

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function load(): ProfessionSource {
  if (cache) return cache
  let defaultId = ""
  const professions: Profession[] = []
  try {
    const parsed: unknown = JSON.parse(professionsRaw)
    if (isRecord(parsed)) {
      if (typeof parsed.defaultProfession === "string") defaultId = parsed.defaultProfession
      if (Array.isArray(parsed.professions)) {
        for (const entry of parsed.professions) {
          if (!isRecord(entry)) continue
          if (typeof entry.id !== "string" || typeof entry.name !== "string") continue
          professions.push({
            id: entry.id,
            name: entry.name,
            title: typeof entry.title === "string" ? entry.title : "",
            portraitCharacterId: typeof entry.image === "string"
              ? /^characters\/busts\/([\w-]+)\.png$/.exec(entry.image)?.[1]
              : undefined,
          })
        }
      }
    }
  } catch {
    cache = { defaultId: "", professions: [] }
    return cache
  }
  if (!defaultId) defaultId = professions[0]?.id ?? ""
  cache = { defaultId, professions }
  return cache
}

export function listProfessions(): Profession[] {
  return load().professions
}

export function defaultProfessionId(): string {
  return load().defaultId
}

export function professionLabel(id: string | undefined): string {
  if (!id) return "未指定职业"
  const found = load().professions.find((profession) => profession.id === id)
  return found ? found.name : id
}
