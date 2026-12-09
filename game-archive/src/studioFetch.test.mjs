import assert from "node:assert/strict"
import { test } from "node:test"
import { studioFetch, TOKEN_STORAGE_KEY } from "./studioFetch.mjs"

test("浏览器凭据仅发给同源工作室 API，且不跟随跳转", async (t) => {
  const calls = []
  const location = new URL("http://localhost:5731/")
  const savedFetch = globalThis.fetch
  const savedWindow = globalThis.window
  t.after(() => {
    globalThis.fetch = savedFetch
    if (savedWindow === undefined) delete globalThis.window
    else globalThis.window = savedWindow
  })
  globalThis.window = {
    location,
    localStorage: { getItem: (key) => key === TOKEN_STORAGE_KEY ? "sample-session" : null },
  }
  globalThis.fetch = async (input, init) => {
    calls.push({ input, init })
    return new Response(null, { status: 204 })
  }

  const request = new Request(new URL("/api/v1/projects", location), { headers: { Accept: "application/json" } })
  await studioFetch(request)
  assert.equal(calls[0].input, request)
  assert.equal(calls[0].init.headers.get("Accept"), "application/json")
  assert.equal(calls[0].init.headers.get("Authorization"), "Bearer sample-session")
  assert.equal(calls[0].init.redirect, "error")

  await studioFetch("http://localhost:5732/api/v1/catalog")
  await studioFetch("/assets/example.png")
  assert.equal(calls[1].init, undefined)
  assert.equal(calls[2].init, undefined)
})
