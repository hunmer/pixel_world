export interface UrlState {
  project: string | null
  map: string | null
}

function param(value: string | null): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

export function readUrlState(): UrlState {
  const params = new URLSearchParams(window.location.search)
  return { project: param(params.get("project")), map: param(params.get("map")) }
}

export function writeUrlState(next: Partial<UrlState>): void {
  const params = new URLSearchParams(window.location.search)
  for (const [key, value] of Object.entries(next)) {
    if (value === null || value === undefined || !value.trim()) params.delete(key)
    else params.set(key, value)
  }
  const query = params.toString()
  window.history.replaceState(null, "", query ? `?${query}` : window.location.pathname)
}
