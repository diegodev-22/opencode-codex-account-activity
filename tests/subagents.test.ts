import { describe, expect, test } from "bun:test"
import { clearSubagents, visibleSubagents, type ClearedSubagents } from "../src/sidebar/subagents"

type Session = NonNullable<ReturnType<Parameters<typeof visibleSubagents>[0]["get"]>>

function session(id: string, changes: Partial<Session> = {}): Session {
  return {
    id,
    parentID: "root",
    projectID: "test",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 2 },
    location: { directory: "/test" },
    ...changes,
  }
}

/** Models one family and supplies live status separately from each child's last recorded outcome. */
function sessionCache() {
  const records = [
    session("root", { parentID: undefined }),
    session("done", { outcome: "succeeded" }),
    session("waiting"),
    session("failed", { outcome: "failed" }),
    session("interrupted", { outcome: "interrupted" }),
    // A running child can still carry the successful outcome of its preceding run.
    session("working", { outcome: "succeeded" }),
    session("archived", { outcome: "succeeded", time: { created: 1, updated: 2, archived: 3 } }),
    session("other", { parentID: "other-root", outcome: "succeeded" }),
  ]
  const running = new Set(["working"])
  const children = records.filter((entry) => entry.parentID === "root").map((entry) => entry.id)
  const cache: Parameters<typeof visibleSubagents>[0] = {
    family: (id) => (id === "root" ? [id, ...children] : ["other"]),
    get: (id) => records.find((entry) => entry.id === id),
    status: (id) => (running.has(id) ? "running" : "idle"),
  }
  return { cache, running }
}

describe("subagent list cleanup", () => {
  test.each([
    ["clearCompleted", ["done"]],
    ["clearWaiting", ["waiting"]],
    ["clearInactive", ["done", "waiting", "failed", "interrupted"]],
  ] as const)("%s only clears the matching inactive entries in the current family", (mode, ids) => {
    const { cache } = sessionCache()
    const cleared: ClearedSubagents = {}

    expect(clearSubagents(cache, "root", mode, cleared)).toBe(ids.length)
    expect(Object.keys(cleared)).toEqual([...ids])
    expect(clearSubagents(cache, "root", mode, cleared)).toBe(0)
    expect(visibleSubagents(cache, "root", cleared).map(({ id }) => id)).toContain("working")
  })

  test("a cleared entry reappears during and after a new run", () => {
    const { cache, running } = sessionCache()
    const cleared: ClearedSubagents = {}
    const getDone = () => visibleSubagents(cache, "root", cleared).find(({ id }) => id === "done")

    clearSubagents(cache, "root", "clearCompleted", cleared)
    expect(getDone()).toBeUndefined()
    running.add("done")
    expect(getDone()?.state).toBe("running")

    const child = cache.get("done")!
    // Advance only the idle timestamp to isolate the effect of a new execution on the cleared revision.
    child.time.idle = 3
    running.delete("done")
    expect(getDone()?.state).toBe("succeeded")
  })
})
